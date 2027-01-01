import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { DailySheet, Dish, MenuSession, OrderRow } from "@/types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function roundQuantity(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 1000) / 1000;
}

export function formatQuantity(value: number): string {
  return String(roundQuantity(value));
}

export function isValidQuantityDraft(raw: string): boolean {
  return /^\d*[.,]?\d*$/.test(raw.trim());
}

export function parseQuantityInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return 0;
  const normalized = trimmed.replace(',', '.');
  if (!/^\d*\.?\d*$/.test(normalized) || normalized === '.') return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return roundQuantity(parsed);
}

export function normalizeOrderItems(
  items?: Record<string, number>
): Record<string, number> {
  const normalized: Record<string, number> = {};
  if (!items) return normalized;
  Object.entries(items).forEach(([dishId, qty]) => {
    const cleanQty = roundQuantity(Number(qty));
    if (cleanQty > 0) {
      normalized[dishId] = cleanQty;
    }
  });
  return normalized;
}

export function getTodayString(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}

export function getCurrentHourVN(): number {
  try {
    const str = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: 'numeric',
      hour12: false,
    }).format(new Date());
    return parseInt(str, 10);
  } catch {
    return new Date().getHours();
  }
}

export function formatDateVN(dateStr: string): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  const dateObj = new Date(parseInt(y), parseInt(m) - 1, parseInt(d));
  const days = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dayName = days[dateObj.getDay()];
  return `${dayName}, ${d}/${m}/${y}`;
}

export function generateKitchenSummary(
  sheet: DailySheet, 
  dishes: Dish[], 
  session: MenuSession | 'all' = 'all'
): string {
  const dishMap = new Map<string, Dish>();
  dishes.forEach(d => dishMap.set(d.id, d));

  const regularOrders = (sheet.orders || []).filter(o => !o.isQuickOrder);
  const relevantOrders = session === 'all'
    ? regularOrders
    : regularOrders.filter(o => (o.session || 'morning') === session);

  const relevantDishIds = session === 'morning'
    ? (sheet.morningDishIds ?? sheet.dishIds ?? [])
    : session === 'afternoon'
      ? (sheet.afternoonDishIds ?? sheet.dishIds ?? [])
      : Array.from(new Set([
          ...(sheet.morningDishIds ?? sheet.dishIds ?? []),
          ...(sheet.afternoonDishIds ?? sheet.dishIds ?? []),
          ...sheet.dishIds,
        ]));

  const totals: Record<string, number> = {};
  relevantDishIds.forEach(id => {
    totals[id] = 0;
  });

  const extraNotes: string[] = [];

  relevantOrders.forEach(order => {
    Object.entries(order.items).forEach(([dishId, qty]) => {
      const cleanQty = roundQuantity(Number(qty));
      if (cleanQty > 0) {
        totals[dishId] = roundQuantity((totals[dishId] || 0) + cleanQty);
      }
    });
    if (order.extraNote && order.extraNote.trim()) {
      const sessionLabel = session === 'all' ? (order.session === 'afternoon' ? '[Chiều] ' : '[Sáng] ') : '';
      const orderLabel = order.roomOrAddress || order.customerName || `Đơn #${order.stt}`;
      extraNotes.push(`• ${sessionLabel}[${orderLabel}]: ${order.extraNote}`);
    }
  });

  const sessionTitle = session === 'morning'
    ? 'CA SÁNG'
    : session === 'afternoon'
      ? 'CA CHIỀU'
      : 'CẢ NGÀY';

  let text = `📋 TỔNG HỢP BẾP LÀM MÓN - ${sessionTitle} (${formatDateVN(sheet.date)})\n`;
  text += `--------------------------------------\n`;

  let totalDishesCount = 0;
  relevantDishIds.forEach(id => {
    const dish = dishMap.get(id);
    const count = roundQuantity(totals[id] || 0);
    if (count > 0 && dish) {
      text += `👉 ${dish.shortName} (${dish.name}): ${formatQuantity(count)} phần\n`;
      totalDishesCount = roundQuantity(totalDishesCount + count);
    }
  });

  text += `--------------------------------------\n`;
  text += `🔢 Tổng số phần món: ${formatQuantity(totalDishesCount)}\n`;
  text += `👥 Tổng số đơn khách: ${relevantOrders.length} đơn\n`;

  if (extraNotes.length > 0) {
    text += `\n📝 MÓN THÊM / GHI CHÚ RIÊNG:\n`;
    text += extraNotes.join('\n') + '\n';
  }

  return text;
}

export function buildOrderUnitPrices(
  items: Record<string, number> | undefined,
  dishesMap: Map<string, Dish>,
  existingUnitPrices?: Record<string, number>
): Record<string, number> {
  const result: Record<string, number> = {};
  if (!items) return result;
  Object.entries(items).forEach(([dishId, rawQty]) => {
    const qty = roundQuantity(Number(rawQty));
    if (qty <= 0) return;
    const existing = existingUnitPrices?.[dishId];
    if (typeof existing === 'number' && Number.isFinite(existing) && existing >= 0) {
      result[dishId] = Math.round(existing);
    } else {
      const dish = dishesMap.get(dishId);
      if (dish) {
        result[dishId] = Math.max(0, Math.round(Number(dish.price) || 0));
      }
    }
  });
  return result;
}

export function calculateOrderTotal(
  order: Pick<OrderRow, "items" | "unitPrices" | "discountAmount" | "shippingAmount">,
  dishesMap: Map<string, Dish>
): { subtotal: number; shipping: number; discount: number; total: number } {
  const subtotal = Math.round(
    Object.entries(order.items || {}).reduce((sum, [dishId, rawQty]) => {
      const qty = roundQuantity(Number(rawQty));
      if (qty <= 0) return sum;
      const snapshotPrice = order.unitPrices?.[dishId];
      const price =
        typeof snapshotPrice === 'number' && Number.isFinite(snapshotPrice)
          ? snapshotPrice
          : dishesMap.get(dishId)?.price || 0;
      return sum + qty * price;
    }, 0)
  );
  const shipping = Math.max(0, Math.round(order.shippingAmount || 0));
  const discount = Math.min(subtotal, Math.max(0, Math.round(order.discountAmount || 0)));
  const total = Math.max(0, subtotal + shipping - discount);
  return { subtotal, shipping, discount, total };
}

// Đơn mẫu cũ có id dạng row-1..row-99 (đơn thật có dạng row-<timestamp>-xxxx)
export function isSampleOrderId(id?: string): boolean {
  return !!id && /^row-\d{1,2}$/.test(id);
}
