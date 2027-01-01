import {
  ArchivedDebt,
  DailySheet,
  Dish,
  MenuSession,
  MergedBillOrderRef,
  OrderRow,
  PaymentMethod,
} from '@/types';
import { calculateOrderTotal, isSampleOrderId, roundQuantity } from '@/lib/utils';
import { getMergedBillPaymentCode } from '@/lib/payment';

export interface MergeableOrderItem {
  id: string;
  source: 'sheet' | 'archived';
  date: string; // YYYY-MM-DD
  session: MenuSession;
  stt: number;
  customerName: string;
  roomOrAddress: string;
  phone?: string;
  isPaid: boolean;
  isDelivered: boolean;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  createdAt: string;
  subtotal: number;
  discountAmount: number;
  shippingAmount: number;
  totalAmount: number;
  lines: Array<{
    dishId: string;
    name: string;
    shortName: string;
    qty: number;
    unitPrice: number;
  }>;
}

export interface AggregatedBillLine {
  key: string;
  dishId: string;
  name: string;
  qty: number;
  price: number;
  subtotal: number;
  orderIndex: number;
}

export interface MergedBillSummary {
  paymentCode: string;
  invoiceNo: string;
  roomOrAddress: string;
  customerName: string;
  phone?: string;
  orderCount: number;
  dateFrom: string;
  dateTo: string;
  dateRangeLabel: string;
  lines: AggregatedBillLine[];
  subtotal: number;
  discount: number;
  shipping: number;
  payable: number;
  allPaid: boolean;
  paidCount: number;
  unpaidCount: number;
  paymentMethods: PaymentMethod[];
  orderRefs: MergedBillOrderRef[];
}

function normalizeMatchText(str?: string | null): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeRoomCode(room?: string | null): string {
  return normalizeMatchText(room)
    .replace(/\s*\.\s*/g, '.')
    .replace(/\s*-\s*/g, '-');
}

/**
 * Sinh khóa gom nhóm khách hàng ổn định để tự gom nhiều đơn nhiều ngày/ca của cùng 1 khách:
 * - Nếu địa chỉ/phòng có số (vd: 9.10.15, 1.19.2, lla 8, P102) -> gom theo mã phòng (không bị tách khi 1 đơn quên ghi tên khách).
 * - Nếu địa chỉ là tên chung không chứa số và có tên khách -> gom theo cả địa chỉ + tên khách.
 * - Nếu chỉ có tên khách -> gom theo tên khách.
 * - Nếu trống cả 2 -> không tự gom với đơn trống khác.
 */
export function getCustomerGroupKey(
  customerName?: string | null,
  roomOrAddress?: string | null,
  fallbackId?: string
): string {
  const normRoom = normalizeRoomCode(roomOrAddress);
  const normName = normalizeMatchText(customerName);

  if (normRoom && /\d/.test(normRoom)) {
    return `room:${normRoom}`;
  }
  if (normRoom && normName) {
    return `room:${normRoom}|name:${normName}`;
  }
  if (normRoom) {
    return `room:${normRoom}`;
  }
  if (normName) {
    return `name:${normName}`;
  }
  return `single:${fallbackId || ''}`;
}

export function isSameCustomerOrder(
  a: { id?: string; customerName?: string; roomOrAddress?: string },
  b: { id?: string; customerName?: string; roomOrAddress?: string }
): boolean {
  const keyA = getCustomerGroupKey(a.customerName, a.roomOrAddress, a.id || 'a');
  const keyB = getCustomerGroupKey(b.customerName, b.roomOrAddress, b.id || 'b');
  if (keyA.startsWith('single:') || keyB.startsWith('single:')) return false;
  return keyA === keyB;
}

export function sheetOrderToMergeableItem(
  date: string,
  order: OrderRow,
  dishMap: Map<string, Dish>
): MergeableOrderItem {
  const totals = calculateOrderTotal(order, dishMap);
  const lines: MergeableOrderItem['lines'] = [];

  for (const [dishId, rawQty] of Object.entries(order.items || {})) {
    const qty = roundQuantity(Number(rawQty));
    if (qty <= 0) continue;
    const dish = dishMap.get(dishId);
    const snapshotPrice = order.unitPrices?.[dishId];
    const unitPrice =
      typeof snapshotPrice === 'number' && Number.isFinite(snapshotPrice)
        ? Math.round(snapshotPrice)
        : Math.max(0, Math.round(dish?.price || 0));
    lines.push({
      dishId,
      name: dish?.name || dishId,
      shortName: dish?.shortName || dish?.name || dishId,
      qty,
      unitPrice,
    });
  }

  return {
    id: order.id,
    source: 'sheet',
    date,
    session: order.session || 'morning',
    stt: order.stt,
    customerName: (order.customerName || '').trim(),
    roomOrAddress: (order.roomOrAddress || '').trim(),
    phone: order.phone?.trim() || undefined,
    isPaid: Boolean(order.isPaid),
    isDelivered: Boolean(order.isDelivered),
    paymentMethod: order.paymentMethod,
    paidAt: order.paidAt,
    createdAt: order.createdAt || '',
    subtotal: totals.subtotal,
    discountAmount: totals.discount,
    shippingAmount: totals.shipping,
    totalAmount: totals.total,
    lines,
  };
}

export function archivedDebtToMergeableItem(debt: ArchivedDebt): MergeableOrderItem {
  const lines = (debt.itemsSnapshot || [])
    .map((it) => ({
      dishId: it.dishId,
      name: it.name || it.dishId,
      shortName: it.shortName || it.name || it.dishId,
      qty: roundQuantity(Number(it.qty)),
      unitPrice: Math.max(0, Math.round(Number(it.unitPrice) || 0)),
    }))
    .filter((it) => it.qty > 0);

  return {
    id: debt.id,
    source: 'archived',
    date: debt.date,
    session: debt.session || 'morning',
    stt: debt.stt,
    customerName: (debt.customerName || '').trim(),
    roomOrAddress: (debt.roomOrAddress || '').trim(),
    phone: debt.phone?.trim() || undefined,
    isPaid: Boolean(debt.isPaid),
    isDelivered: true,
    paymentMethod: debt.paymentMethod,
    paidAt: debt.paidAt,
    createdAt: debt.createdAt || '',
    subtotal: Math.max(0, Math.round(debt.subtotal || 0)),
    discountAmount: Math.max(0, Math.round(debt.discountAmount || 0)),
    shippingAmount: Math.max(0, Math.round(debt.shippingAmount || 0)),
    totalAmount: Math.max(0, Math.round(debt.totalAmount || 0)),
    lines,
  };
}

/**
 * Lấy toàn bộ đơn ĐÃ GIAO và CHƯA TRẢ trên hệ thống (60 ngày gần nhất + công nợ lưu trữ nếu có),
 * trừ các orderId trong excludeOrderIds. Sắp xếp mới nhất lên trước.
 */
export function getAllDeliveredUnpaidOrders(params: {
  allDailySheets: DailySheet[];
  dishes: Dish[];
  unpaidArchivedDebts?: ArchivedDebt[];
  excludeOrderIds?: Iterable<string>;
}): MergeableOrderItem[] {
  const { allDailySheets, dishes, unpaidArchivedDebts = [], excludeOrderIds } = params;
  const excluded = new Set<string>(excludeOrderIds || []);
  const dishMap = new Map(dishes.map((d) => [d.id, d]));
  const seenIds = new Set<string>();
  const results: MergeableOrderItem[] = [];

  for (const sheet of allDailySheets) {
    for (const order of sheet.orders || []) {
      if (isSampleOrderId(order.id)) continue;
      if (excluded.has(order.id) || seenIds.has(order.id)) continue;
      if (order.isPaid || !order.isDelivered) continue;
      seenIds.add(order.id);
      results.push(sheetOrderToMergeableItem(sheet.date, order, dishMap));
    }
  }

  for (const debt of unpaidArchivedDebts) {
    if (debt.isPaid || excluded.has(debt.id) || seenIds.has(debt.id)) continue;
    seenIds.add(debt.id);
    results.push(archivedDebtToMergeableItem(debt));
  }

  return results.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      (a.session === b.session ? b.stt - a.stt : b.session === 'afternoon' ? 1 : -1)
  );
}

function scoreOrderRelevance(
  candidate: MergeableOrderItem,
  reference?: { id?: string; customerName?: string; roomOrAddress?: string } | null
): number {
  if (!reference) return 0;
  let score = 0;
  const refKey = getCustomerGroupKey(reference.customerName, reference.roomOrAddress, reference.id);
  const candKey = getCustomerGroupKey(candidate.customerName, candidate.roomOrAddress, candidate.id);
  if (!refKey.startsWith('single:') && refKey === candKey) {
    score += 100;
  }

  const refRoom = normalizeRoomCode(reference.roomOrAddress);
  const candRoom = normalizeRoomCode(candidate.roomOrAddress);
  if (refRoom && candRoom && (candRoom.includes(refRoom) || refRoom.includes(candRoom))) {
    score += 40;
  }

  const refName = normalizeMatchText(reference.customerName);
  const candName = normalizeMatchText(candidate.customerName);
  if (refName && candName) {
    if (candName === refName) score += 50;
    else if (candName.includes(refName) || refName.includes(candName)) score += 25;
  }
  return score;
}

/**
 * Tìm kiếm đơn đã giao chưa trả theo tên khách, nơi ship/phòng, số điện thoại, ngày, ca hoặc tên món.
 * Hỗ trợ gõ không dấu và nhiều từ khóa cách nhau bởi dấu cách.
 */
export function filterMergeableOrders(
  orders: MergeableOrderItem[],
  rawQuery: string,
  reference?: { id?: string; customerName?: string; roomOrAddress?: string } | null
): MergeableOrderItem[] {
  const normQuery = normalizeMatchText(rawQuery);
  const tokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];

  const matched =
    tokens.length === 0
      ? orders
      : orders.filter((order) => {
          const [y, m, d] = (order.date || '').split('-');
          const dmy = d && m && y ? `${d}/${m}/${y} ${d}/${m}` : order.date;
          const sessionText = order.session === 'afternoon' ? 'chieu afternoon' : 'sang morning';
          const itemsText = order.lines.map((l) => `${l.name} ${l.shortName}`).join(' ');
          const haystack = normalizeMatchText(
            `${order.roomOrAddress} ${order.customerName} ${order.phone || ''} ${order.date} ${dmy} ${sessionText} ${itemsText} ${order.totalAmount}`
          );
          const normRoomCompact = normalizeRoomCode(order.roomOrAddress);
          return tokens.every(
            (tok) => haystack.includes(tok) || normRoomCompact.includes(tok.replace(/\s+/g, ''))
          );
        });

  if (!reference) return matched;

  return [...matched].sort((a, b) => {
    const scoreDiff = scoreOrderRelevance(b, reference) - scoreOrderRelevance(a, reference);
    if (scoreDiff !== 0) return scoreDiff;
    return b.date.localeCompare(a.date) || b.stt - a.stt;
  });
}

/**
 * Tìm tất cả đơn ĐÃ GIAO và CHƯA TRẢ của cùng một khách hàng trên toàn bộ dữ liệu đang có.
 */
export function findCustomerDeliveredUnpaidOrders(params: {
  target: { id?: string; customerName?: string; roomOrAddress?: string };
  allDailySheets: DailySheet[];
  dishes: Dish[];
  unpaidArchivedDebts?: ArchivedDebt[];
  excludeOrderId?: string;
}): MergeableOrderItem[] {
  const { target, allDailySheets, dishes, unpaidArchivedDebts = [], excludeOrderId } = params;
  const targetKey = getCustomerGroupKey(target.customerName, target.roomOrAddress, target.id);
  if (targetKey.startsWith('single:')) return [];

  const dishMap = new Map(dishes.map((d) => [d.id, d]));
  const seenIds = new Set<string>();
  const results: MergeableOrderItem[] = [];

  for (const sheet of allDailySheets) {
    for (const order of sheet.orders || []) {
      if (isSampleOrderId(order.id)) continue;
      if (order.id === excludeOrderId) continue;
      if (order.isPaid || !order.isDelivered) continue;
      const key = getCustomerGroupKey(order.customerName, order.roomOrAddress, order.id);
      if (key !== targetKey) continue;
      seenIds.add(order.id);
      results.push(sheetOrderToMergeableItem(sheet.date, order, dishMap));
    }
  }

  for (const debt of unpaidArchivedDebts) {
    if (debt.id === excludeOrderId || debt.isPaid || seenIds.has(debt.id)) continue;
    const key = getCustomerGroupKey(debt.customerName, debt.roomOrAddress, debt.id);
    if (key !== targetKey) continue;
    seenIds.add(debt.id);
    results.push(archivedDebtToMergeableItem(debt));
  }

  return results.sort((a, b) => a.date.localeCompare(b.date) || a.stt - b.stt);
}

function formatShortDM(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr;
  const [, m, d] = dateStr.split('-');
  return `${d}/${m}`;
}

function formatShortDMY(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr;
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Tổng hợp nhiều đơn thành 1 Bill gộp cộng dồn theo món (bill ngắn gọn).
 * Nơi nhận lấy theo đơn đầu tiên trong danh sách (ví dụ đơn được bấm mở modal).
 */
export function buildMergedBillSummary(
  orders: MergeableOrderItem[],
  dishes: Dish[]
): MergedBillSummary {
  const dishIndexMap = new Map(dishes.map((d, idx) => [d.id, d.orderIndex ?? idx]));
  const primaryOrder =
    orders[0] && (orders[0].roomOrAddress?.trim() || orders[0].customerName?.trim())
      ? orders[0]
      : orders.find((o) => o.roomOrAddress?.trim() || o.customerName?.trim()) || orders[0];

  const sortedOrders = [...orders].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.session === b.session ? a.stt - b.stt : a.session === 'morning' ? -1 : 1)
  );

  const lineMap = new Map<string, AggregatedBillLine>();
  let subtotal = 0;
  let discount = 0;
  let shipping = 0;
  let payable = 0;
  let paidCount = 0;
  const methodSet = new Set<PaymentMethod>();

  for (const order of sortedOrders) {
    subtotal += order.subtotal;
    discount += order.discountAmount;
    shipping += order.shippingAmount;
    payable += order.totalAmount;
    if (order.isPaid) {
      paidCount += 1;
      methodSet.add(order.paymentMethod || 'cash');
    }

    for (const item of order.lines) {
      const key = `${item.dishId}::${item.unitPrice}`;
      const existing = lineMap.get(key);
      if (existing) {
        existing.qty = roundQuantity(existing.qty + item.qty);
        existing.subtotal = Math.round(existing.qty * existing.price);
      } else {
        lineMap.set(key, {
          key,
          dishId: item.dishId,
          name: item.name,
          qty: item.qty,
          price: item.unitPrice,
          subtotal: Math.round(item.qty * item.unitPrice),
          orderIndex: dishIndexMap.get(item.dishId) ?? 9999,
        });
      }
    }
  }

  const lines = Array.from(lineMap.values()).sort(
    (a, b) => a.orderIndex - b.orderIndex || a.name.localeCompare(b.name, 'vi') || a.price - b.price
  );

  const paymentCode = getMergedBillPaymentCode(sortedOrders.map((o) => o.id));
  const invoiceNo = paymentCode.replace(/^KOVQRCO/i, '');
  const dateFrom = sortedOrders[0]?.date || '';
  const dateTo = sortedOrders[sortedOrders.length - 1]?.date || '';

  let dateRangeLabel = '';
  if (dateFrom && dateTo) {
    if (dateFrom === dateTo) {
      const sessions = new Set(sortedOrders.map((o) => o.session));
      const sessionSuffix =
        sessions.size === 2
          ? ' (Sáng & Chiều)'
          : sessions.has('afternoon')
            ? ' (Chiều)'
            : ' (Sáng)';
      dateRangeLabel = `${formatShortDMY(dateFrom)}${sessionSuffix}`;
    } else if (dateFrom.slice(0, 4) === dateTo.slice(0, 4)) {
      dateRangeLabel = `${formatShortDM(dateFrom)} – ${formatShortDMY(dateTo)}`;
    } else {
      dateRangeLabel = `${formatShortDMY(dateFrom)} – ${formatShortDMY(dateTo)}`;
    }
  }

  const roomOrAddress = primaryOrder?.roomOrAddress?.trim() || '';
  const customerName = primaryOrder?.customerName?.trim() || '';
  const phone = primaryOrder?.phone || orders.find((o) => o.phone)?.phone;

  // Giữ đúng thứ tự đầu vào (đơn gốc đầu tiên) để khi mở lại bill gộp vẫn giữ nguyên tên nơi nhận
  const orderRefs: MergedBillOrderRef[] = orders.map((o) => ({
    orderId: o.id,
    source: o.source,
    date: o.date,
    session: o.session,
    stt: o.stt,
    amount: o.totalAmount,
  }));

  return {
    paymentCode,
    invoiceNo,
    roomOrAddress,
    customerName,
    phone,
    orderCount: sortedOrders.length,
    dateFrom,
    dateTo,
    dateRangeLabel,
    lines,
    subtotal,
    discount,
    shipping,
    payable,
    allPaid: sortedOrders.length > 0 && paidCount === sortedOrders.length,
    paidCount,
    unpaidCount: sortedOrders.length - paidCount,
    paymentMethods: Array.from(methodSet),
    orderRefs,
  };
}
