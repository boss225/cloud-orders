import { createHash } from 'crypto';
import { sendNotification, setVapidDetails } from 'web-push';
import { BankEvent } from '@/lib/bankNotification';
import {
  deletePushSubscriptionFromFirestore,
  fetchPushSubscriptionsFromFirestore,
  SettleOrderResult,
} from '@/lib/firestoreSync';
import { PushNotificationPayload } from '@/types';

const DEFAULT_VAPID_SUBJECT = 'mailto:cloud-order@nhamay.local';

export function getVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || '';
  return key.trim() || null;
}

function getVapidPrivateKey(): string | null {
  const key = process.env.VAPID_PRIVATE_KEY || '';
  return key.trim() || null;
}

export function isWebPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

export function subscriptionIdFromEndpoint(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

function configureVapid(): boolean {
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) return false;
  const subject = (process.env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT).trim();
  setVapidDetails(subject, publicKey, privateKey);
  return true;
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')}đ`;
}

function formatCustomerLabel(order?: SettleOrderResult['order']): string | null {
  if (!order) return null;
  const parts = [order.customerName?.trim(), order.roomOrAddress?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function buildBankTransferPushPayload(
  evt: BankEvent,
  settleResult?: SettleOrderResult | null,
): PushNotificationPayload {
  const amountText = evt.amount != null ? `+${formatVnd(evt.amount)}` : 'Tiền vào';
  const bankLabel = evt.bank || 'Chuyển khoản QR';
  const customerLabel = formatCustomerLabel(settleResult?.order);

  let title = `Nhận ${amountText} · ${bankLabel}`;
  let body = evt.content || evt.raw.slice(0, 140);
  let url = '/invoice';

  if (settleResult?.settled && settleResult.order) {
    title = `Nhận ${amountText} · Đã gạch nợ`;
    body = customerLabel
      ? `${customerLabel} đã thanh toán QR (${bankLabel})`
      : `Đơn ${evt.orderCode} đã thanh toán QR (${bankLabel})`;
    url = `/?date=${encodeURIComponent(settleResult.order.date)}`;
  } else if (settleResult?.reason === 'amount_mismatch' && settleResult.order) {
    title = `Nhận ${amountText} · Lệch số tiền đơn`;
    body = `${customerLabel || evt.orderCode} · Cần ${formatVnd(settleResult.order.expectedAmount)} (${bankLabel})`;
    url = '/invoice';
  } else if (customerLabel) {
    body = `${customerLabel} · ${evt.content || bankLabel}`;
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

export async function sendPushNotificationToAll(
  payload: PushNotificationPayload,
): Promise<{ sent: number; failed: number; removed: number; skipped?: string }> {
  if (!configureVapid()) {
    return { sent: 0, failed: 0, removed: 0, skipped: 'vapid_not_configured' };
  }

  const subscriptions = await fetchPushSubscriptionsFromFirestore();
  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, removed: 0, skipped: 'no_subscriptions' };
  }

  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;
  let removed = 0;

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
            expirationTime: sub.expirationTime ?? null,
          },
          body,
          { TTL: 60 * 60, urgency: 'high' },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          removed += 1;
          await deletePushSubscriptionFromFirestore(sub.id).catch(() => undefined);
        } else {
          console.warn('[web-push] Gửi thất bại tới endpoint:', statusCode || (err as Error).message);
        }
      }
    }),
  );

  return { sent, failed, removed };
}
