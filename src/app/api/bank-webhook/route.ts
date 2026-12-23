import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import {
  parseBankNotification,
  isCloudOrderQrPaymentEvent,
  BankEvent,
} from '@/lib/bankNotification';
import {
  saveBankEventToFirestore,
  hasRecentBankEventHash,
  fetchBankEventsFromFirestore,
  settleOrderFromBankEvent,
  SettleOrderResult,
  BANK_EVENTS_FILTER_LIMITS,
  MAX_BANK_EVENTS,
} from '@/lib/firestoreSync';
import { buildBankTransferPushPayload, sendPushNotificationToAll } from '@/lib/webPush';

/**
 * Webhook nhận thông báo biến động số dư từ iOS Shortcuts (mọi ngân hàng).
 *
 *   POST /api/bank-webhook
 *   Header: x-webhook-secret: <BANK_WEBHOOK_SECRET>
 *   Body (JSON): { "content": "<Notification>", "bank": "MB Bank", "device": "iphone-shop", ... }
 *          hoặc { "title": "...", "body": "..." } hoặc text/plain nguyên văn.
 *   => Chỉ nhận & lưu lên Firebase Firestore tin nhắn có chứa "KOVQR" để đồng bộ realtime trên trang /invoice.
 *
 *   GET /api/bank-webhook?key=<secret>[&since=<ISO>]  -> danh sách tin nhắn từ Firebase (mới nhất trước)
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export type { BankEvent };

// Cache chống trùng nhanh trong RAM (kết hợp kiểm tra lại trên Firestore khi cold start)
const store = globalThis as unknown as {
  __bankSeen?: Map<string, number>;
};
store.__bankSeen ??= new Map();

const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const REQUIRED_KEYWORD = 'KOVQR';

function checkSecret(req: NextRequest): boolean {
  const expected = process.env.BANK_WEBHOOK_SECRET;
  if (!expected) return false; // chưa cấu hình secret => từ chối tất cả
  const given =
    req.headers.get('x-webhook-secret') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    req.nextUrl.searchParams.get('key') ||
    '';
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

interface Incoming {
  text: string;
  title: string | null;
  body: string | null;
  bank: string | null;
  meta: Record<string, unknown>;
}

async function readIncoming(req: NextRequest): Promise<Incoming> {
  const ctype = req.headers.get('content-type') || '';
  const bodyText = await req.text();
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

  if (ctype.includes('application/json') || /^\s*\{/.test(bodyText)) {
    try {
      const json = JSON.parse(bodyText) as Record<string, unknown>;
      const title = str(json.title);
      const body = str(json.body);
      const content = str(json.content) || str(json.message) || str(json.text);
      // Ghép tất cả những gì có để không mất thông tin
      const parts = [title, body].filter(Boolean) as string[];
      if (content && !parts.some((p) => p.includes(content) || content.includes(p))) parts.push(content);
      const text = parts.join('\n');
      const { content: _c, title: _t, body: _b, message: _m, text: _x, secret: _s, ...meta } = json;
      return { text, title, body, bank: str(json.bank) || str(json.app), meta };
    } catch {
      /* rơi xuống xử lý như text thường */
    }
  }
  if (ctype.includes('application/x-www-form-urlencoded')) {
    const form = new URLSearchParams(bodyText);
    const text = form.get('content') || form.get('body') || '';
    return { text, title: form.get('title'), body: form.get('body'), bank: form.get('bank'), meta: {} };
  }
  return { text: bodyText, title: null, body: null, bank: req.nextUrl.searchParams.get('bank'), meta: {} };
}

async function handleTransaction(evt: BankEvent) {
  if (evt.duplicate || evt.direction !== 'in' || !evt.amount) return;

  let settleResult: SettleOrderResult | null = null;
  if (evt.orderCode) {
    settleResult = await settleOrderFromBankEvent(evt.orderCode, evt.amount, evt.id);
    console.log(
      `[bank-webhook] ${evt.orderCode}: ${settleResult.settled ? 'đã xác nhận' : settleResult.reason || 'không xác nhận'}`
    );
  }

  if (!isCloudOrderQrPaymentEvent(evt)) return;

  try {
    const payload = buildBankTransferPushPayload(evt, settleResult);
    const pushResult = await sendPushNotificationToAll(payload);
    if (pushResult.sent > 0 || pushResult.failed > 0) {
      console.log(
        `[bank-webhook] Push: sent=${pushResult.sent}, failed=${pushResult.failed}, removed=${pushResult.removed}`
      );
    }
  } catch (err) {
    console.warn('[bank-webhook] Gửi push notification thất bại:', (err as Error).message);
  }
}

export async function POST(req: NextRequest) {
  if (!checkSecret(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const incoming = await readIncoming(req);
  if (!incoming.text.trim()) {
    return NextResponse.json({ ok: false, error: 'empty content' }, { status: 400 });
  }
  if (incoming.text.length > 4000) {
    return NextResponse.json({ ok: false, error: 'content too long' }, { status: 413 });
  }
  if (!incoming.text.toUpperCase().includes(REQUIRED_KEYWORD)) {
    return NextResponse.json({ ok: true, ignored: true, reason: `missing ${REQUIRED_KEYWORD}` });
  }

  const parsed = parseBankNotification(incoming.text, incoming.bank);
  const contentHash = createHash('sha256').update(parsed.raw).digest('hex').slice(0, 16);
  const now = Date.now();

  const seen = store.__bankSeen!;
  seen.forEach((t, k) => {
    if (now - t > DEDUPE_WINDOW_MS) seen.delete(k);
  });

  let duplicate = seen.has(contentHash);
  if (!duplicate) {
    try {
      duplicate = await hasRecentBankEventHash(contentHash, DEDUPE_WINDOW_MS);
    } catch (e) {
      console.warn('[bank-webhook] Không kiểm tra được trùng lặp trên Firebase:', (e as Error).message);
    }
  }
  seen.set(contentHash, now);

  const evt: BankEvent = {
    ...parsed,
    id: randomUUID(),
    contentHash,
    receivedAt: new Date(now).toISOString(),
    duplicate,
    title: incoming.title,
    body: incoming.body,
    meta: incoming.meta,
  };

  try {
    await saveBankEventToFirestore(evt);
  } catch (e) {
    console.error('[bank-webhook] Lưu Firebase thất bại:', e);
    return NextResponse.json(
      { ok: false, error: 'firebase_write_failed', message: (e as Error).message },
      { status: 500 }
    );
  }

  await handleTransaction(evt);

  return NextResponse.json({ ok: true, event: evt });
}

export async function GET(req: NextRequest) {
  if (!checkSecret(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const since = req.nextUrl.searchParams.get('since');
  const rawLimit = Number(req.nextUrl.searchParams.get('limit'));
  const maxCount =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), MAX_BANK_EVENTS)
      : BANK_EVENTS_FILTER_LIMITS.today;
  try {
    const events = await fetchBankEventsFromFirestore(since, maxCount);
    return NextResponse.json({ ok: true, count: events.length, events });
  } catch (e) {
    console.error('[bank-webhook] Đọc Firebase thất bại:', e);
    return NextResponse.json(
      { ok: false, error: 'firebase_read_failed', message: (e as Error).message },
      { status: 500 }
    );
  }
}
