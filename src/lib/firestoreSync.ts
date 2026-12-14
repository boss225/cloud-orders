import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
  query,
  orderBy,
  where,
  limit,
  writeBatch,
  QueryConstraint,
} from 'firebase/firestore';
import { getFirebaseInstance } from './firebase';
import { DailySheet, Dish, OrderRow } from '@/types';
import { getOrderPaymentCode } from '@/lib/payment';
import { BankEvent } from './bankNotification';

export type BankEventsRangeFilter = 'today' | 'yesterday' | '7d';

export const BANK_EVENTS_FILTER_LIMITS: Record<BankEventsRangeFilter, number> = {
  today: 100,
  yesterday: 100,
  '7d': 400,
};

const MAX_ACTIVE_SALES_DAYS = 10;
const CLEANED_SALES_DATES_STORAGE_KEY = 'cloud_order_cleaned_sales_dates';
const BANK_EVENTS_COLLECTION = 'bank_events';
export const MAX_BANK_EVENTS = 500;
const BATCH_LIMIT = 450;

// Theo dõi các ngày đã có đơn từ listener và các ngày đã chạy cleanup trong phiên
// để tránh gọi getDocs(daily_sheets) trên mỗi lần lưu đơn.
let knownSalesDates: Set<string> | null = null;
const cleanedSalesDatesInSession = new Set<string>();
let cleanupInFlight: Promise<void> | null = null;

function loadCleanedDatesFromSessionStorage(): Set<string> {
  if (typeof window === 'undefined') return cleanedSalesDatesInSession;
  try {
    const raw = window.sessionStorage.getItem(CLEANED_SALES_DATES_STORAGE_KEY);
    if (!raw) return cleanedSalesDatesInSession;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const d of parsed) {
        if (typeof d === 'string') cleanedSalesDatesInSession.add(d);
      }
    }
  } catch {
    // Bỏ qua lỗi đọc sessionStorage (ví dụ chế độ ẩn danh bị chặn)
  }
  return cleanedSalesDatesInSession;
}

function persistCleanedDatesToSessionStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    const recent = Array.from(cleanedSalesDatesInSession).slice(-30);
    window.sessionStorage.setItem(CLEANED_SALES_DATES_STORAGE_KEY, JSON.stringify(recent));
  } catch {
    // Bỏ qua lỗi ghi sessionStorage
  }
}

function hasCleanedDateInSession(dateStr: string): boolean {
  return loadCleanedDatesFromSessionStorage().has(dateStr);
}

function markDateCleanedInSession(dateStr: string): void {
  loadCleanedDatesFromSessionStorage().add(dateStr);
  persistCleanedDatesToSessionStorage();
}

function unmarkDateCleanedInSession(dateStr: string): void {
  loadCleanedDatesFromSessionStorage().delete(dateStr);
  persistCleanedDatesToSessionStorage();
}

function shouldRunCleanupForDate(dateStr: string): boolean {
  // Nếu listener subscribeAllSheets đã đồng bộ danh sách ngày có đơn:
  // ngày này đã có đơn sẵn và tổng số ngày chưa vượt quá MAX_ACTIVE_SALES_DAYS => chắc chắn không cần dọn.
  if (
    knownSalesDates !== null &&
    knownSalesDates.has(dateStr) &&
    knownSalesDates.size <= MAX_ACTIVE_SALES_DAYS
  ) {
    return false;
  }

  // Mỗi ngày mới chỉ chạy kiểm tra dọn dẹp tối đa 1 lần trong phiên.
  return !hasCleanedDateInSession(dateStr);
}

// Firestore không chấp nhận giá trị undefined
function clean<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

function normalizeSheet(raw: any, date: string): DailySheet {
  const dishIds: string[] = raw?.dishIds || [];
  return {
    date,
    dishIds,
    morningDishIds: raw?.morningDishIds ?? dishIds,
    afternoonDishIds: raw?.afternoonDishIds ?? dishIds,
    orders: (raw?.orders || []).map((o: any) => ({ ...o, session: o.session || 'morning' })),
    notes: raw?.notes,
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

// ===== Danh mục món ăn =====
export async function pushDishesToFirestore(dishes: Dish[]): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(doc(db, 'meta', 'dishes'), clean({ dishes, updatedAt: new Date().toISOString() }));
}

// Lắng nghe realtime danh mục món. Trả về null nếu chưa có dữ liệu trên cloud
export function subscribeDishes(onData: (dishes: Dish[] | null) => void): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  return onSnapshot(
    doc(db, 'meta', 'dishes'),
    (snap) => {
      const data = snap.data();
      onData(snap.exists() && Array.isArray(data?.dishes) ? (data!.dishes as Dish[]) : null);
    },
    (err) => console.warn('[Firebase] Lỗi đọc menu:', err)
  );
}

// ===== Sheet theo ngày =====
export async function pushDailySheetToFirestore(sheet: DailySheet): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const docRef = doc(db, 'daily_sheets', sheet.date);
  const hasMenu =
    (sheet.morningDishIds?.length ?? 0) > 0 || (sheet.afternoonDishIds?.length ?? 0) > 0;

  // Không có đơn và không chọn món nào thì không lưu
  if ((!sheet.orders || sheet.orders.length === 0) && !hasMenu) {
    await deleteDoc(docRef);
    knownSalesDates?.delete(sheet.date);
    unmarkDateCleanedInSession(sheet.date);
    return;
  }

  await setDoc(docRef, clean({ ...sheet, updatedAt: new Date().toISOString() }));

  if (sheet.orders && sheet.orders.length > 0) {
    if (shouldRunCleanupForDate(sheet.date)) {
      markDateCleanedInSession(sheet.date);
      try {
        await cleanupOldSalesDays();
      } catch (err) {
        unmarkDateCleanedInSession(sheet.date);
        console.warn('[Firebase] Lỗi dọn dẹp 10 ngày bán:', err);
      }
    }
    knownSalesDates?.add(sheet.date);
  } else {
    knownSalesDates?.delete(sheet.date);
  }
}

// Lắng nghe realtime sheet 1 ngày. Trả về null nếu ngày đó chưa có dữ liệu
export function subscribeDailySheet(
  dateStr: string,
  onData: (sheet: DailySheet | null) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  return onSnapshot(
    doc(db, 'daily_sheets', dateStr),
    (snap) => onData(snap.exists() ? normalizeSheet(snap.data(), dateStr) : null),
    (err) => console.warn(`[Firebase] Lỗi đọc sheet ${dateStr}:`, err)
  );
}

// Lắng nghe realtime toàn bộ các ngày (dùng để liệt kê các ngày có đơn)
export function subscribeAllSheets(onData: (sheets: DailySheet[]) => void): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  return onSnapshot(
    collection(db, 'daily_sheets'),
    (snap) => {
      const sheets = snap.docs.map((d) => normalizeSheet(d.data(), d.id));
      knownSalesDates = new Set(
        sheets.filter((s) => s.orders && s.orders.length > 0).map((s) => s.date)
      );
      onData(sheets);
    },
    (err) => console.warn('[Firebase] Lỗi đọc danh sách ngày:', err)
  );
}

export async function deleteDailySheetFromFirestore(dateStr: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await deleteDoc(doc(db, 'daily_sheets', dateStr));
  knownSalesDates?.delete(dateStr);
  unmarkDateCleanedInSession(dateStr);
}

// Quy tắc giữ tối đa 10 ngày có đơn: xóa ngày cũ nhất nếu vượt quá
async function cleanupOldSalesDays(): Promise<void> {
  if (cleanupInFlight) {
    return cleanupInFlight;
  }

  const { db } = getFirebaseInstance();
  if (!db) return;

  cleanupInFlight = (async () => {
    const snapshot = await getDocs(collection(db, 'daily_sheets'));
    const salesDates: string[] = [];
    snapshot.forEach((d) => {
      const orders = d.data().orders;
      if (Array.isArray(orders) && orders.length > 0) salesDates.push(d.id);
    });
    salesDates.sort();
    const excess = Math.max(0, salesDates.length - MAX_ACTIVE_SALES_DAYS);
    const datesToDelete = salesDates.slice(0, excess);
    for (const date of datesToDelete) {
      await deleteDoc(doc(db, 'daily_sheets', date));
    }
    const remainingDates = salesDates.slice(excess);
    knownSalesDates = new Set(remainingDates);
  })();

  try {
    await cleanupInFlight;
  } finally {
    cleanupInFlight = null;
  }
}

// ===== Biến động số dư (Bank Webhook Events) =====
export async function saveBankEventToFirestore(event: BankEvent): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(doc(db, BANK_EVENTS_COLLECTION, event.id), clean(event));
}

export async function hasRecentBankEventHash(contentHash: string, windowMs: number): Promise<boolean> {
  const { db } = getFirebaseInstance();
  if (!db) return false;
  const cutoffIso = new Date(Date.now() - windowMs).toISOString();
  const snap = await getDocs(
    query(collection(db, BANK_EVENTS_COLLECTION), where('receivedAt', '>=', cutoffIso))
  );
  return snap.docs.some((d) => d.data().contentHash === contentHash);
}

export async function fetchBankEventsFromFirestore(
  since?: string | null,
  maxCount = BANK_EVENTS_FILTER_LIMITS.today
): Promise<BankEvent[]> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const safeLimit = Math.max(1, Math.min(maxCount, MAX_BANK_EVENTS));
  const col = collection(db, BANK_EVENTS_COLLECTION);
  const q = since
    ? query(col, where('receivedAt', '>', since), orderBy('receivedAt', 'desc'), limit(safeLimit))
    : query(col, orderBy('receivedAt', 'desc'), limit(safeLimit));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ ...(d.data() as BankEvent), id: d.id }));
}

export interface SubscribeBankEventsOptions {
  fromIso?: string;
  toIso?: string;
  maxCount: number;
}

export function subscribeBankEvents(
  onData: (events: BankEvent[]) => void,
  onError: ((err: Error) => void) | undefined,
  options: SubscribeBankEventsOptions
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  const safeLimit = Math.max(1, Math.min(options.maxCount, MAX_BANK_EVENTS));
  const constraints: QueryConstraint[] = [];
  if (options.fromIso) {
    constraints.push(where('receivedAt', '>=', options.fromIso));
  }
  if (options.toIso) {
    constraints.push(where('receivedAt', '<', options.toIso));
  }
  constraints.push(orderBy('receivedAt', 'desc'), limit(safeLimit));

  const q = query(collection(db, BANK_EVENTS_COLLECTION), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as BankEvent), id: d.id }));
      onData(list);
    },
    (err) => {
      console.warn('[Firebase] Lỗi đọc biến động số dư:', err);
      onError?.(err);
    }
  );
}

export async function deleteBankEventFromFirestore(id: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await deleteDoc(doc(db, BANK_EVENTS_COLLECTION, id));
}

export async function clearBankEventsInFirestore(): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const snap = await getDocs(collection(db, BANK_EVENTS_COLLECTION));
  for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const d of snap.docs.slice(i, i + BATCH_LIMIT)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
}

/** Đánh dấu chuyển khoản chỉ khi mã nội dung và số tiền của đơn khớp chính xác. */
export async function settleOrderFromBankEvent(
  paymentCode: string,
  amount: number,
  eventId: string
): Promise<{ settled: boolean; reason?: string }> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const sheets = await getDocs(collection(db, 'daily_sheets'));
  const dishesDoc = await getDocs(collection(db, 'meta'));
  const dishesData = dishesDoc.docs.find((d) => d.id === 'dishes')?.data();
  const dishPrices = new Map<string, number>(
    (Array.isArray(dishesData?.dishes) ? dishesData.dishes : []).map((dish: Dish) => [
      dish.id,
      Number(dish.price) || 0,
    ])
  );
  for (const sheetDoc of sheets.docs) {
    const sheet = normalizeSheet(sheetDoc.data(), sheetDoc.id);
    const order = sheet.orders.find((candidate) => getOrderPaymentCode(candidate.id) === paymentCode);
    if (!order) continue;
    if (order.isPaid) return { settled: false, reason: 'already_paid' };
    const subtotal = Math.round(
      Object.entries(order.items || {}).reduce(
        (sum, [dishId, qty]) => sum + (Number(qty) || 0) * (dishPrices.get(dishId) || 0),
        0
      )
    );
    const expectedAmount = Math.max(0, subtotal - Math.max(0, Math.round(order.discountAmount || 0)));
    if (expectedAmount !== amount) return { settled: false, reason: 'amount_mismatch' };

    const now = new Date().toISOString();
    const orders = sheet.orders.map((candidate: OrderRow) =>
      candidate.id === order.id
        ? {
            ...candidate,
            isPaid: true,
            status: 'paid' as const,
            paymentMethod: 'bank_transfer' as const,
            paidAt: now,
            paymentEventId: eventId,
            updatedAt: now,
          }
        : candidate
    );
    await setDoc(sheetDoc.ref, clean({ ...sheet, orders, updatedAt: now }));
    return { settled: true };
  }
  return { settled: false, reason: 'order_not_found' };
}
