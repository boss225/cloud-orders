export const MERGED_BILL_CODE_PREFIX = 'KOVQRCOG';

/** Mã thanh toán ngắn, ổn định theo id đơn và đủ ngắn để khách nhập nội dung CK. */
export function getOrderPaymentCode(orderId: string): string {
  const compact = (orderId || '')
    .replace(/^row-/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();
  return `KOVQRCO${compact.slice(-18)}`;
}

function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Mã thanh toán ổn định (deterministic) cho Bill gộp nhiều đơn:
 * Bắt đầu bằng KOVQRCOG + 12 ký tự [0-9A-Z] => tổng 20 ký tự, khớp regex KOVQRCO[A-Z0-9]{6,18}
 * của bank webhook và không thể trùng với mã đơn lẻ (bắt đầu bằng chữ số timestamp).
 */
export function getMergedBillPaymentCode(orderIds: string[]): string {
  const normalized = Array.from(
    new Set(orderIds.map((id) => (id || '').trim()).filter(Boolean))
  ).sort();
  const payload = normalized.join('|');
  const h1 = fnv1a32(`mb1:${payload}`, 2166136261).toString(36).toUpperCase().padStart(6, '0').slice(-6);
  const h2 = fnv1a32(`mb2:${payload}`, 3735928559).toString(36).toUpperCase().padStart(6, '0').slice(-6);
  return `${MERGED_BILL_CODE_PREFIX}${h1}${h2}`;
}

export function isMergedBillPaymentCode(code: string | null | undefined): boolean {
  if (!code) return false;
  return code.trim().toUpperCase().startsWith(MERGED_BILL_CODE_PREFIX);
}

export function getVietQrUrlForCode(amount: number, paymentCode: string): string {
  const params = new URLSearchParams({
    amount: String(Math.max(0, Math.round(amount))),
    addInfo: paymentCode.trim().toUpperCase(),
  });
  return `https://img.vietqr.io/image/vcb-0651000791618-qr_only.svg?${params.toString()}`;
}

export function getVietQrUrl(amount: number, orderId: string): string {
  return getVietQrUrlForCode(amount, getOrderPaymentCode(orderId));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load QR image"));
    img.src = src;
  });
}

function normalizeSvgDimensions(svgText: string, size = 490): { svg: string; width: number; height: number } {
  const widthMatch = svgText.match(/<svg[^>]*\bwidth=["'](\d+(?:\.\d+)?)["']/i);
  const heightMatch = svgText.match(/<svg[^>]*\bheight=["'](\d+(?:\.\d+)?)["']/i);
  const width = widthMatch ? Math.max(1, Math.round(Number(widthMatch[1]))) : size;
  const height = heightMatch ? Math.max(1, Math.round(Number(heightMatch[1]))) : size;

  let normalized = svgText;
  if (!widthMatch || !heightMatch) {
    normalized = svgText.replace(/<svg\b/i, `<svg width="${width}" height="${height}"`);
  }
  return { svg: normalized, width, height };
}

/**
 * Chuyển QR SVG từ VietQR sang PNG data URL để tránh lỗi crop SVG của html2canvas trên mobile WebKit.
 */
export async function rasterizeQrToPngDataUrl(
  qrUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(qrUrl, { mode: "cors", signal });
  if (!res.ok) {
    throw new Error(`QR fetch failed: ${res.status}`);
  }

  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("svg") || qrUrl.toLowerCase().includes(".svg")) {
    const rawSvg = await res.text();
    if (!rawSvg.includes("<svg")) {
      throw new Error("Invalid SVG payload");
    }
    const { svg, width, height } = normalizeSvgDimensions(rawSvg);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const img = await loadImage(svgDataUrl);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return svgDataUrl;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    // Dùng drawImage 5 tham số (không crop sx/sy/sw/sh) để tránh bug WebKit khi vẽ SVG lên canvas
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  }

  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Failed to read QR blob"));
    reader.onerror = () => reject(new Error("Failed to read QR blob"));
    reader.readAsDataURL(blob);
  });
}
