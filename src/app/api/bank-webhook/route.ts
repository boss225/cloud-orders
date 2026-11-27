import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import { appendFile, mkdir } from 'fs/promises';
import path from 'path';
import { parseBankNotification, ParsedBankNotification } from '@/lib/bankNotification';

/**
 * Webhook nhận thông báo biến động số dư từ iOS Shortcuts (mọi ngân hàng).
 *
 *   POST /api/bank-webhook
 *   Header: x-webhook-secret: <BANK_WEBHOOK_SECRET>
 *   Body (JSON): { "content": "<Notification>", "bank": "MB Bank", "device": "iphone-shop", ... }
 *          hoặc { "title": "...", "body": "..." } hoặc text/plain nguyên văn.
 *   => Lưu MỌI tin nhắn (kể cả không đọc được số tiền) để xem lại trên trang /invoice.
 *
 *   GET /api/bank-webhook?key=<secret>[&since=<ISO>]  -> danh sách tin nhắn (mới nhất trước)
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export interface BankEvent extends ParsedBankNotification {
  id: string; // duy nhất cho mỗi lần nhận
  contentHash: string; // trùng nhau nếu nội dung y hệt
  receivedAt: string;
  duplicate: boolean;
  title: string | null;
  body: string | null;
  meta: Record<string, unknown>;
}

// Bộ nhớ tạm (mất khi restart / serverless cold start). Trang /invoice sẽ lưu bền vào localStorage.
const store = globalThis as unknown as {
  __bankEvents?: BankEvent[];
  __bankSeen?: Map<string, number>;
};
store.__bankEvents ??= [];
store.__bankSeen ??= new Map();

const DEDUPE_WINDOW_MS = 10 * 60 * 1000;
const MAX_EVENTS = 500;
const LOG_FILE = path.join(process.cwd(), 'data', 'bank-webhook-events.jsonl');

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

/** TODO: nối vào nghiệp vụ thật (xác nhận đơn trong Firestore, ghi sổ thu chi...). */
async function handleTransaction(evt: BankEvent) {
  if (evt.duplicate || evt.direction !== 'in' || !evt.amount) return;
  if (evt.orderCode) {
    // Ví dụ: tìm đơn evt.orderCode, so khớp CHÍNH XÁC số tiền evt.amount rồi mới đánh dấu đã thanh toán.
    console.log(`[bank-webhook] Đơn ${evt.orderCode} nhận ${evt.amount.toLocaleString('vi-VN')}đ`);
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

  const parsed = parseBankNotification(incoming.text, incoming.bank);
  const contentHash = createHash('sha256').update(parsed.raw).digest('hex').slice(0, 16);
  const now = Date.now();

  const seen = store.__bankSeen!;
  seen.forEach((t, k) => {
    if (now - t > DEDUPE_WINDOW_MS) seen.delete(k);
  });
  const duplicate = seen.has(contentHash);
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

  store.__bankEvents!.unshift(evt);
  store.__bankEvents!.length = Math.min(store.__bankEvents!.length, MAX_EVENTS);

  try {
    await mkdir(path.dirname(LOG_FILE), { recursive: true });
    await appendFile(LOG_FILE, JSON.stringify(evt) + '\n', 'utf8');
  } catch (e) {
    // Môi trường serverless read-only: bỏ qua ghi file
    console.warn('[bank-webhook] Không ghi được log file:', (e as Error).message);
  }

  await handleTransaction(evt);

  return NextResponse.json({ ok: true, event: evt });
}

export async function GET(req: NextRequest) {
  if (!checkSecret(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const since = req.nextUrl.searchParams.get('since');
  const events = since
    ? store.__bankEvents!.filter((e) => e.receivedAt > since)
    : store.__bankEvents!;
  return NextResponse.json({ ok: true, count: events.length, events });
}
