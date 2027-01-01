import { createHash } from 'crypto';
import { sendNotification } from 'web-push';
import { BankEvent } from '@/lib/bankNotification';
import {
  deletePushSubscriptionFromFirestore,
  fetchPushSubscriptionsFromFirestore,
  SettleOrderResult,
} from '@/lib/firestoreSync';
import { PushNotificationPayload } from '@/types';

const DEFAULT_VAPID_SUBJECT = 'mailto:admin@cloud-order.app';

export function getVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || '';
  return key.trim() || null;
}

function getVapidPrivateKey(): string | null {
  const key = process.env.VAPID_PRIVATE_KEY || '';
  return key.trim() || null;
}

/**
 * Apple Web Push (web.push.apple.com) từ chối subject dùng domain `.local` hoặc `localhost`
 * với lỗi `400 BadJwtToken`. Tự động chuyển về domain production hoặc email hợp lệ nếu gặp.
 */
export function getVapidSubject(): string {
  const raw = (process.env.VAPID_SUBJECT || '').trim();
  const isInvalidForApple =
    !raw ||
    /\.local\b/i.test(raw) ||
    /\blocalhost\b/i.test(raw) ||
    (!raw.startsWith('mailto:') && !raw.startsWith('https://'));

  if (!isInvalidForApple) return raw;

  const vercelProd = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  if (vercelProd && !vercelProd.includes('localhost')) {
    return vercelProd.startsWith('https://') ? vercelProd : `https://${vercelProd}`;
  }

  return DEFAULT_VAPID_SUBJECT;
}

export function isWebPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

export function subscriptionIdFromEndpoint(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

function getVapidDetails(): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) return null;
  return {
    subject: getVapidSubject(),
    publicKey,
    privateKey,
  };
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

function formatCustomerLabel(order?: SettleOrderResult['order']): string | null {
  if (!order) return null;
  const parts = [order.customerName?.trim(), order.roomOrAddress?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

function formatShortDate(dateStr?: string): string {
  if (!dateStr) return '';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : dateStr;
}

function formatSessionDateLabel(order?: SettleOrderResult['order']): string | null {
  if (!order) return null;
  const dateLabel = formatShortDate(order.date);
  if (order.isQuickOrder) {
    return dateLabel ? `Đơn ngoài ${dateLabel}` : 'Đơn ngoài';
  }
  const sessionLabel = order.session === 'afternoon' ? 'Chiều' : 'Sáng';
  return dateLabel ? `${sessionLabel} ${dateLabel}` : sessionLabel;
}

function getEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'unknown-host';
  }
}

export function buildBankTransferPushPayload(
  evt: BankEvent,
  settleResult?: SettleOrderResult | null,
): PushNotificationPayload {
  const amountText = evt.amount != null ? `+${formatVnd(evt.amount)}` : 'Tiền vào';
  const bankLabel = evt.bank || 'Chuyển khoản QR';
  const customerLabel = formatCustomerLabel(settleResult?.order);
  const sessionDateLabel = formatSessionDateLabel(settleResult?.order);
  const sessionSuffix = sessionDateLabel ? ` (Đơn ${sessionDateLabel})` : '';

  let title = `Nhận ${amountText} · ${customerLabel || evt?.orderCode || bankLabel}`;
  let body = evt.content || evt.raw.slice(0, 140);
  let url = '/admin/invoice';

  const mergedCount = settleResult?.mergedOrderCount;
  const isMerged = typeof mergedCount === 'number' && mergedCount > 1;

  if (settleResult?.settled && settleResult.order) {
    if (isMerged) {
      body = customerLabel
        ? `${customerLabel} đã chuyển khoản bill gộp ${mergedCount} đơn`
        : `Bill gộp ${mergedCount} đơn (${evt.orderCode}) đã chuyển khoản thanh toán`;
      url = '/admin/finance';
    } else {
      body = customerLabel
        ? `${customerLabel} đã chuyển khoản thanh toán${sessionSuffix}`
        : `Đơn ${evt.orderCode} đã chuyển khoản thanh toán${sessionSuffix}`;
      url = settleResult.order.isQuickOrder
        ? `/admin?date=${encodeURIComponent(settleResult.order.date)}&quickOrder=${encodeURIComponent(settleResult.order.id)}`
        : `/admin?date=${encodeURIComponent(settleResult.order.date)}`;
    }
  } else if (settleResult?.reason === 'amount_mismatch' && settleResult.order) {
    title = isMerged
      ? `Nhận ${amountText} · Lệch tiền bill gộp (${mergedCount} đơn)`
      : `Nhận ${amountText} · Lệch số tiền đơn`;
    body = isMerged
      ? `${customerLabel || evt.orderCode} · Cần ${formatVnd(settleResult.order.expectedAmount)} (${bankLabel})`
      : `${customerLabel || evt.orderCode}${sessionSuffix} · Cần ${formatVnd(settleResult.order.expectedAmount)} (${bankLabel})`;
    url = '/admin/invoice';
  } else if (customerLabel) {
    body = isMerged
      ? `${customerLabel} đã chuyển khoản bill gộp ${mergedCount} đơn`
      : `${customerLabel} đã chuyển khoản ${sessionSuffix}`;
  }

  return {
    title,
    body,
    url,
    tag: `bank-event-${evt.id}`,
    eventId: evt.id,
    amount: evt.amount,
    orderCode: evt.orderCode,
    bank: evt.bank,
    customerLabel,
  };
}

export interface SendPushSummary {
  total: number;
  sent: number;
  failed: number;
  removed: number;
  errors: string[];
  skipped?: string;
}

export async function sendPushNotificationToAll(
  payload: PushNotificationPayload,
): Promise<SendPushSummary> {
  const vapidDetails = getVapidDetails();
  if (!vapidDetails) {
    return { total: 0, sent: 0, failed: 0, removed: 0, errors: [], skipped: 'vapid_not_configured' };
  }

  const subscriptions = await fetchPushSubscriptionsFromFirestore();
  if (subscriptions.length === 0) {
    return { total: 0, sent: 0, failed: 0, removed: 0, errors: [], skipped: 'no_subscriptions' };
  }

  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  let removed = 0;
  const errors: string[] = [];

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      const host = getEndpointHost(sub.endpoint);
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
            expirationTime: sub.expirationTime ?? null,
          },
          body,
          { TTL: 60 * 60, urgency: 'high', vapidDetails },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const errObj =
          typeof err === 'object' && err !== null
            ? (err as { statusCode?: unknown; body?: unknown; message?: unknown })
            : {};
        const statusCode = Number(errObj.statusCode) || 0;
        const errBody =
          typeof errObj.body === 'string' && errObj.body.trim()
            ? errObj.body.trim().slice(0, 120)
            : typeof errObj.message === 'string'
              ? errObj.message.slice(0, 120)
              : 'unknown_error';

        errors.push(`${host}: ${statusCode ? `HTTP ${statusCode} ` : ''}${errBody}`);

        if (statusCode === 404 || statusCode === 410) {
          removed += 1;
          await deletePushSubscriptionFromFirestore(sub.id).catch(() => undefined);
        } else {
          console.warn(`[web-push] Gửi thất bại tới ${host}:`, statusCode || errBody, errBody);
        }
      }
    }),
  );

  return { total: subscriptions.length, sent, failed, removed, errors };
}
