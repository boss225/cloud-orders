/** Mã thanh toán ngắn, ổn định theo id đơn và đủ ngắn để khách nhập nội dung CK. */
export function getOrderPaymentCode(orderId: string): string {
  const compact = (orderId || '')
    .replace(/^row-/i, '')
    .replace(/[^a-z0-9]/gi, '')
    .toUpperCase();
  return `KOVQRCO${compact.slice(-18)}`;
}

export function getVietQrUrl(amount: number, orderId: string): string {
  const params = new URLSearchParams({
    amount: String(Math.max(0, Math.round(amount))),
    addInfo: getOrderPaymentCode(orderId),
  });
  return `https://img.vietqr.io/image/vcb-0651000791618-qr_only.svg?${params.toString()}`;
}
