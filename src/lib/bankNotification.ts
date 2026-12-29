/**
 * Parser cho nội dung thông báo biến động số dư (push notification) của app ngân hàng.
 * Dùng được cả server (API) lẫn client (trang /invoice).
 *
 * Ví dụ:
 *   MB:   "TK 05xxx120|GD: +50,000VND 27/11/26 14:20 |SD: 1,250,000VND|ND: NGUYEN VAN A chuyen tien DH1024"
 *   VCB:  "Số dư TK VCB 0123456789 +50,000 VND lúc 27-11-2026 14:20:12. Số dư 1,250,000 VND. Ref MBVCB.123.DH1024"
 *   Khác: "TK 1903xxxx; +50,000 VND; 27/11/2026 14:20; SD: 1,250,000 VND; ND: DH1024"
 *
 * Nguyên tắc an toàn: số tiền / số dư CHỈ được đọc ở phần TRƯỚC nội dung chuyển khoản
 * (ND / Nội dung / Ref / Mô tả), vì phần đó do người chuyển tự gõ — có thể chèn "GD: +5,000,000VND".
 */

export type BankDirection = 'in' | 'out' | 'unknown';

export interface ParsedBankNotification {
  bank: string | null;
  direction: BankDirection;
  amount: number | null; // VND, luôn dương
  balance: number | null;
  account: string | null;
  transactedAt: string | null; // chuỗi ngày giờ gốc trong thông báo
  content: string | null; // nội dung chuyển khoản
  orderCode: string | null;
  raw: string;
}

export interface BankEvent extends ParsedBankNotification {
  id: string; // duy nhất cho mỗi lần nhận
  contentHash: string; // trùng nhau nếu nội dung y hệt
  receivedAt: string;
  duplicate: boolean;
  title: string | null;
  body: string | null;
  meta: Record<string, unknown>;
}

const CONTENT_MARKER =
  /(?:^|[|\n\s.;,])(?:ND\s*GD|ND|N[ộo]i\s*dung(?:\s*GD)?|M[ôo]\s*t[ảa]|Ref|Di[ễe]n\s*gi[ảa]i)(?:\s*[:：]\s*|\s+)/i;

const BANK_PATTERNS: [string, RegExp][] = [
  ['Vietcombank', /\b(VCB|Vietcombank)\b/i],
  ['MB Bank', /\b(MB\s?Bank|MBB)\b/i],
  ['Techcombank', /\b(TCB|Techcombank)\b/i],
  ['VietinBank', /\b(VietinBank|CTG|iPay)\b/i],
  ['BIDV', /\bBIDV\b/i],
  ['Agribank', /\bAgribank\b/i],
  ['ACB', /\bACB\b/i],
  ['VPBank', /\bVPBank\b/i],
  ['TPBank', /\bTPBank\b/i],
  ['Sacombank', /\b(Sacombank|STB)\b/i],
  ['OCB', /\bOCB\b/i],
  ['VIB', /\bVIB\b/i],
  ['HDBank', /\bHDBank\b/i],
  ['Cake', /\bCake\b/i],
  ['Timo', /\bTimo\b/i],
];

export function detectBank(text: string, hint?: string | null): string | null {
  if (hint && hint.trim()) return hint.trim();
  for (const [name, re] of BANK_PATTERNS) if (re.test(text)) return name;
  return null;
}

function parseVnd(input: string): number | null {
  let s = input.trim().replace(/[.,]$/, '');
  // Bỏ phần thập phân ",00" / ".00" nếu phía trước đã có dấu phân cách hàng nghìn
  s = s.replace(/[.,]\d{2}$/, (m) => (/[.,]\d{3}/.test(s.slice(0, -m.length)) ? '' : m));
  const digits = s.replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isFinite(n) ? n : null;
}

const DEFAULT_ORDER_CODE = '\\b(?:KOVQRCO[A-Z0-9]{6,18}|DH\\s?-?\\d{3,})\\b';
export const CLOUD_ORDER_QR_PREFIX = 'KOVQRCO';

/** Chỉ đúng khi là giao dịch tiền vào mới (không trùng) có mã chuyển khoản QR Cloud Order (KOVQRCO). */
export function isCloudOrderQrPaymentEvent(
  evt: Pick<BankEvent, 'duplicate' | 'direction' | 'amount' | 'orderCode' | 'content' | 'raw'>,
): boolean {
  if (evt.duplicate || evt.direction !== 'in' || !evt.amount || evt.amount <= 0) {
    return false;
  }
  if (evt.orderCode && evt.orderCode.toUpperCase().startsWith(CLOUD_ORDER_QR_PREFIX)) {
    return true;
  }
  const haystack = `${evt.content || ''} ${evt.raw || ''}`.toUpperCase();
  return haystack.includes(CLOUD_ORDER_QR_PREFIX);
}

export function getOrderCodeRegex(): RegExp {
  const configured = typeof process !== 'undefined' && process.env?.BANK_ORDER_CODE_REGEX;
  // Luôn nhận KOVQRCO, kể cả khi cửa hàng còn cấu hình regex mã đơn cũ (DH...).
  const src = configured
    ? `(?:\\bKOVQRCO[A-Z0-9]{6,18}\\b|${configured})`
    : DEFAULT_ORDER_CODE;
  return new RegExp(src, 'i');
}

const CLOUD_ORDER_CODE_REGEX = /(?:^|[^A-Z0-9])(KOVQRCO[A-Z0-9]{6,18})(?=$|[^A-Z0-9])/i;

function extractOrderCode(text: string | null | undefined): string | null {
  if (!text) return null;
  const qrMatch = CLOUD_ORDER_CODE_REGEX.exec(text);
  if (qrMatch?.[1]) {
    return qrMatch[1].toUpperCase();
  }
  const configuredMatch = getOrderCodeRegex().exec(text);
  return configuredMatch ? configuredMatch[0].replace(/[\s-]/g, '').toUpperCase() : null;
}

export function parseBankNotification(rawInput: string, bankHint?: string | null): ParsedBankNotification {
  const raw = (rawInput || '').normalize('NFC').replace(/\r\n?/g, '\n').trim();

  const markerMatch = CONTENT_MARKER.exec(raw);
  const header = markerMatch ? raw.slice(0, markerMatch.index) : raw;
  const content = markerMatch
    ? raw.slice(markerMatch.index + markerMatch[0].length).trim().replace(/\.$/, '') || null
    : null;

  // Số tiền: "GD: +50,000VND", "+50,000 VND", "- 20.000 đ", "tăng 50,000 VND", "giảm 20,000 VND"
  let direction: BankDirection = 'unknown';
  let amount: number | null = null;
  const signed =
    /\b(?:GD|PS|S[ốo]\s*ti[ềe]n(?:\s*GD)?)\s*[:：]?\s*([+-])\s*(\d[\d.,]*)/i.exec(header) ||
    /([+-])\s*(\d[\d.,]*)\s*(?:VND|VNĐ|đ|d\b)/i.exec(header);
  if (signed) {
    direction = signed[1] === '+' ? 'in' : 'out';
    amount = parseVnd(signed[2]);
  } else {
    const worded = /(t[ăa]ng|gi[ảa]m|nh[ậa]n|tr[ừu]|chuy[ểe]n\s*đi)\s*(\d[\d.,]*)\s*(?:VND|VNĐ|đ)/i.exec(header);
    if (worded) {
      direction = /^(t[ăa]ng|nh[ậa]n)/i.test(worded[1]) ? 'in' : 'out';
      amount = parseVnd(worded[2]);
    }
  }

  const balanceMatch = /(?:\bSD|S[ốo]\s*d[ưu](?:\s*cu[ốo]i)?)\s*[:：]?\s*(\d[\d.,]*)/i.exec(header);
  const accountMatch = /(?:\bTK|T[àa]i\s*kho[ảa]n)\s*[:：]?\s*(?:[A-Za-z]{2,10}\s+)?([\dxX*]{4,})/i.exec(header);
  const dateMatch = /(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4})(?:\s+(?:l[úu]c\s+)?(\d{1,2}:\d{2}(?::\d{2})?))?/.exec(header);

  const orderCode = extractOrderCode(content) || extractOrderCode(raw);

  return {
    bank: detectBank(raw, bankHint),
    direction,
    amount,
    balance: balanceMatch ? parseVnd(balanceMatch[1]) : null,
    account: accountMatch ? accountMatch[1] : null,
    transactedAt: dateMatch ? [dateMatch[1], dateMatch[2]].filter(Boolean).join(' ') : null,
    content,
    orderCode,
    raw,
  };
}
