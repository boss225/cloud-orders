import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
  getDocFromServer,
  getDocsFromServer,
  getCountFromServer,
  runTransaction,
  query,
  orderBy,
  where,
  limit,
  writeBatch,
  QueryConstraint,
} from 'firebase/firestore';
import { getFirebaseInstance } from './firebase';
import { DailySheet, Dish, MenuSession, OrderRow, StoredPushSubscription } from '@/types';
import { getOrderPaymentCode } from '@/lib/payment';
import { BankEvent } from './bankNotification';
import {
  archiveSheetBeforeCleanup,
  getMonthFromDate,
  scheduleDailyLedgerSyncFromSheet,
  settleArchivedDebtFromBankEvent,
  syncDailyLedgerFromSheet,
  syncMonthlyLedger,
} from './ledgerSync';

export type BankEventsRangeFilter = 'today' | 'yesterday' | '7d';

export interface SnapshotMeta {
  fromCache: boolean;
  hasPendingWrites: boolean;
}

export const BANK_EVENTS_FILTER_LIMITS: Record<BankEventsRangeFilter, number> = {
  today: 100,
  yesterday: 100,
  '7d': 300,
};

export const MAX_ACTIVE_SALES_DAYS = 60;
const CLEANED_SALES_DATES_STORAGE_KEY = 'cloud_order_cleaned_sales_dates';
const BANK_EVENTS_COLLECTION = 'bank_events';
const PUSH_SUBSCRIPTIONS_COLLECTION = 'push_subscriptions';
export const MAX_BANK_EVENTS = 300;
const BANK_EVENTS_PRUNE_BUFFER = 20;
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
    const recent = Array.from(cleanedSalesDatesInSession).slice(-80);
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
  const rawRevision = raw?.revision;
  return {
    date,
    dishIds,
    morningDishIds: raw?.morningDishIds ?? dishIds,
    afternoonDishIds: raw?.afternoonDishIds ?? dishIds,
    orders: (raw?.orders || []).map((o: any) => ({ ...o, session: o.session || 'morning' })),
    notes: raw?.notes,
    ...(typeof rawRevision === 'number' && Number.isFinite(rawRevision)
      ? { revision: rawRevision }
      : {}),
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
export function subscribeDishes(
  onData: (dishes: Dish[] | null, meta?: { fromCache: boolean }) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    doc(db, 'meta', 'dishes'),
    (snap) => {
      const data = snap.data();
      onData(
        snap.exists() && Array.isArray(data?.dishes) ? (data!.dishes as Dish[]) : null,
        { fromCache: snap.metadata.fromCache }
      );
    },
    (err) => {
      console.warn('[Firebase] Lỗi đọc menu:', err);
      onError?.(err);
    }
  );
}

// ===== Sheet theo ngày =====
export type DailySheetMutator = (current: DailySheet) => DailySheet | null;

export interface MutateDailySheetResult {
  changed: boolean;
  deleted: boolean;
  sheet: DailySheet;
}

function createBlankSheet(date: string): DailySheet {
  return {
    date,
    dishIds: [],
    morningDishIds: [],
    afternoonDishIds: [],
    orders: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Cập nhật nguyên tử (atomic) một phần của `daily_sheets/{dateStr}` bằng Firestore Transaction.
 * Luôn đọc bản mới nhất từ server trước khi áp dụng thay đổi -> không bao giờ ghi đè mất
 * tích "Đã giao", đơn mới tạo từ thiết bị khác, hoặc trạng thái "Đã CK" từ bank webhook.
 */
export async function mutateDailySheetInFirestore(
  dateStr: string,
  mutator: DailySheetMutator,
  dishes?: Dish[]
): Promise<MutateDailySheetResult> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const docRef = doc(db, 'daily_sheets', dateStr);

  const txOutcome = await runTransaction(
    db,
    async (tx) => {
      const snap = await tx.get(docRef);
      const baseSheet: DailySheet = snap.exists()
        ? normalizeSheet(snap.data(), dateStr)
        : createBlankSheet(dateStr);

      const nextSheet = mutator(baseSheet);
      if (!nextSheet) {
        return { changed: false, deleted: !snap.exists(), sheet: baseSheet };
      }

      const now = new Date().toISOString();
      const nextRevision =
        (typeof baseSheet.revision === 'number' && Number.isFinite(baseSheet.revision)
          ? baseSheet.revision
          : 0) + 1;

      const normalizedNext: DailySheet = {
        ...nextSheet,
        date: dateStr,
        dishIds: nextSheet.dishIds || nextSheet.morningDishIds || [],
        morningDishIds: nextSheet.morningDishIds ?? nextSheet.dishIds ?? [],
        afternoonDishIds: nextSheet.afternoonDishIds ?? nextSheet.dishIds ?? [],
        orders: nextSheet.orders || [],
        revision: nextRevision,
        updatedAt: now,
      };

      const hasMenu =
        (normalizedNext.morningDishIds?.length ?? 0) > 0 ||
        (normalizedNext.afternoonDishIds?.length ?? 0) > 0;
      const hasOrders = normalizedNext.orders.length > 0;

      // Không có đơn và không chọn món nào thì xóa document
      if (!hasOrders && !hasMenu) {
        if (snap.exists()) {
          tx.delete(docRef);
        }
        return { changed: true, deleted: true, sheet: normalizedNext };
      }

      tx.set(docRef, clean(normalizedNext));
      return { changed: true, deleted: false, sheet: normalizedNext };
    },
    { maxAttempts: 8 }
  );

  if (txOutcome.changed) {
    // Debounced + coalesced sync sổ cái ngày (0 lượt đọc Firestore, gộp các lần bấm +1 liên tiếp)
    scheduleDailyLedgerSyncFromSheet(txOutcome.sheet, dishes);

    if (txOutcome.deleted) {
      knownSalesDates?.delete(dateStr);
      unmarkDateCleanedInSession(dateStr);
    } else if (txOutcome.sheet.orders.length > 0) {
      if (shouldRunCleanupForDate(dateStr)) {
        markDateCleanedInSession(dateStr);
        try {
          await cleanupOldSalesDays(dishes);
        } catch (err) {
          unmarkDateCleanedInSession(dateStr);
          console.warn(`[Firebase] Lỗi dọn dẹp ${MAX_ACTIVE_SALES_DAYS} ngày bán:`, err);
        }
      }
      knownSalesDates?.add(dateStr);
    } else {
      knownSalesDates?.delete(dateStr);
    }
  }

  return txOutcome;
}

export async function pushDailySheetToFirestore(
  sheet: DailySheet,
  dishes?: Dish[]
): Promise<void> {
  await mutateDailySheetInFirestore(sheet.date, () => sheet, dishes);
}

// Lắng nghe realtime sheet 1 ngày. Trả về null nếu ngày đó chưa có dữ liệu
export function subscribeDailySheet(
  dateStr: string,
  onData: (sheet: DailySheet | null, meta?: SnapshotMeta) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    doc(db, 'daily_sheets', dateStr),
    (snap) =>
      onData(snap.exists() ? normalizeSheet(snap.data(), dateStr) : null, {
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
      }),
    (err) => {
      console.warn(`[Firebase] Lỗi đọc sheet ${dateStr}:`, err);
      onError?.(err);
    }
  );
}

// Đọc trực tiếp sheet 1 ngày từ server Firestore (bỏ qua cache cục bộ)
export async function fetchDailySheetFromServer(dateStr: string): Promise<DailySheet | null> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const snap = await getDocFromServer(doc(db, 'daily_sheets', dateStr));
  return snap.exists() ? normalizeSheet(snap.data(), dateStr) : null;
}

// Lắng nghe realtime toàn bộ các ngày (dùng để liệt kê các ngày có đơn)
export function subscribeAllSheets(
  onData: (sheets: DailySheet[], meta?: SnapshotMeta) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    collection(db, 'daily_sheets'),
    (snap) => {
      const sheets = snap.docs.map((d) => normalizeSheet(d.data(), d.id));
      knownSalesDates = new Set(
        sheets.filter((s) => s.orders && s.orders.length > 0).map((s) => s.date)
      );
      onData(sheets, {
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
      });
    },
    (err) => {
      console.warn('[Firebase] Lỗi đọc danh sách ngày:', err);
      onError?.(err);
    }
  );
}

export async function deleteDailySheetFromFirestore(dateStr: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await deleteDoc(doc(db, 'daily_sheets', dateStr));
  knownSalesDates?.delete(dateStr);
  unmarkDateCleanedInSession(dateStr);

  // Đồng bộ lại sổ cái ngày & tháng khi xóa thủ công một ngày bán
  const emptyDaySheet: DailySheet = {
    date: dateStr,
    dishIds: [],
    morningDishIds: [],
    afternoonDishIds: [],
    orders: [],
    updatedAt: new Date().toISOString(),
  };
  await syncDailyLedgerFromSheet(emptyDaySheet, [])
    .then(() => syncMonthlyLedger(getMonthFromDate(dateStr)))
    .catch((err) => console.warn(`[Ledger] Lỗi cập nhật sổ cái sau khi xóa ngày ${dateStr}:`, err));
}

// Quy tắc giữ tối đa 60 ngày có đơn: CHỐT SỔ CÁI & LƯU CÔNG NỢ trước khi xóa ngày cũ nhất
async function cleanupOldSalesDays(dishes?: Dish[]): Promise<void> {
  if (cleanupInFlight) {
    return cleanupInFlight;
  }

  const { db } = getFirebaseInstance();
  if (!db) return;

  cleanupInFlight = (async () => {
    const snapshot = await getDocs(collection(db, 'daily_sheets'));
    const salesSheets = new Map<string, DailySheet>();
    const salesDates: string[] = [];
    snapshot.forEach((d) => {
      const sheet = normalizeSheet(d.data(), d.id);
      if (Array.isArray(sheet.orders) && sheet.orders.length > 0) {
        salesDates.push(d.id);
        salesSheets.set(d.id, sheet);
      }
    });
    salesDates.sort();
    const excess = Math.max(0, salesDates.length - MAX_ACTIVE_SALES_DAYS);
    const datesToDelete = salesDates.slice(0, excess);
    const deletedDates = new Set<string>();

    for (const date of datesToDelete) {
      const sheet = salesSheets.get(date);
      if (!sheet) continue;
      try {
        // BẮT BUỘC chốt sổ cái + tách đơn chưa trả sang archived_debts trước khi xóa
        await archiveSheetBeforeCleanup(sheet, dishes);
        await deleteDoc(doc(db, 'daily_sheets', date));
        deletedDates.add(date);
      } catch (err) {
        console.warn(`[Ledger] Bỏ qua xóa daily_sheets/${date} vì chưa chốt lưu trữ được:`, err);
      }
    }

    const remainingDates = salesDates.filter((d) => !deletedDates.has(d));
    knownSalesDates = new Set(remainingDates);
  })();

  try {
    await cleanupInFlight;
  } finally {
    cleanupInFlight = null;
  }
}

// ===== Biến động số dư (Bank Webhook Events) =====
async function cleanupOldBankEvents(): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) return;

  const col = collection(db, BANK_EVENTS_COLLECTION);
  const countSnap = await getCountFromServer(col);
  const total = countSnap.data().count;
  if (total <= MAX_BANK_EVENTS + BANK_EVENTS_PRUNE_BUFFER) return;

  let remaining = total - MAX_BANK_EVENTS;
  while (remaining > 0) {
    const batchSize = Math.min(remaining, BATCH_LIMIT);
    const oldestSnap = await getDocs(
      query(col, orderBy('receivedAt', 'asc'), limit(batchSize))
    );
    if (oldestSnap.empty) break;

    const batch = writeBatch(db);
    oldestSnap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();

    remaining -= oldestSnap.docs.length;
    if (oldestSnap.docs.length < batchSize) break;
  }
}

export async function saveBankEventToFirestore(event: BankEvent): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(doc(db, BANK_EVENTS_COLLECTION, event.id), clean(event));
  await cleanupOldBankEvents().catch((err) => {
    console.warn(`[Firebase] Lỗi dọn dẹp ${MAX_BANK_EVENTS} biến động số dư:`, err);
  });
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

function buildBankEventsQueryConstraints(options: SubscribeBankEventsOptions): QueryConstraint[] {
  const safeLimit = Math.max(1, Math.min(options.maxCount, MAX_BANK_EVENTS));
  const constraints: QueryConstraint[] = [];
  if (options.fromIso) {
    constraints.push(where('receivedAt', '>=', options.fromIso));
  }
  if (options.toIso) {
    constraints.push(where('receivedAt', '<', options.toIso));
  }
  constraints.push(orderBy('receivedAt', 'desc'), limit(safeLimit));
  return constraints;
}

export async function fetchBankEventsFromServer(
  options: SubscribeBankEventsOptions
): Promise<BankEvent[]> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const q = query(
    collection(db, BANK_EVENTS_COLLECTION),
    ...buildBankEventsQueryConstraints(options)
  );
  const snap = await getDocsFromServer(q);
  return snap.docs.map((d) => ({ ...(d.data() as BankEvent), id: d.id }));
}

export function subscribeBankEvents(
  onData: (events: BankEvent[], meta?: SnapshotMeta) => void,
  onError: ((err: Error) => void) | undefined,
  options: SubscribeBankEventsOptions
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  const q = query(
    collection(db, BANK_EVENTS_COLLECTION),
    ...buildBankEventsQueryConstraints(options)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as BankEvent), id: d.id }));
      onData(list, {
        fromCache: snap.metadata.fromCache,
        hasPendingWrites: snap.metadata.hasPendingWrites,
      });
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

export interface SettleOrderResult {
  settled: boolean;
  reason?: string;
  order?: {
    id: string;
    customerName: string;
    roomOrAddress: string;
    expectedAmount: number;
    date: string;
    session?: MenuSession;
  };
}

/** Đánh dấu chuyển khoản chỉ khi mã nội dung và số tiền của đơn khớp chính xác. */
export async function settleOrderFromBankEvent(
  paymentCode: string,
  amount: number,
  eventId: string
): Promise<SettleOrderResult> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const sheets = await getDocs(collection(db, 'daily_sheets'));
  const dishesDoc = await getDocs(collection(db, 'meta'));
  const dishesData = dishesDoc.docs.find((d) => d.id === 'dishes')?.data();
  const dishesList: Dish[] = Array.isArray(dishesData?.dishes) ? (dishesData.dishes as Dish[]) : [];
  const dishPrices = new Map<string, number>(
    dishesList.map((dish: Dish) => [
      dish.id,
      Number(dish.price) || 0,
    ])
  );

  let matchedSheetRef: (typeof sheets.docs)[number]['ref'] | null = null;
  let matchedDate: string | null = null;
  let matchedOrderId: string | null = null;

  for (const sheetDoc of sheets.docs) {
    const sheet = normalizeSheet(sheetDoc.data(), sheetDoc.id);
    const order = sheet.orders.find((candidate) => getOrderPaymentCode(candidate.id) === paymentCode);
    if (order) {
      matchedSheetRef = sheetDoc.ref;
      matchedDate = sheetDoc.id;
      matchedOrderId = order.id;
      break;
    }
  }

  if (matchedSheetRef && matchedDate && matchedOrderId) {
    // Dùng transaction để tránh 2 webhook liên tiếp hoặc admin sửa đơn khác ghi đè mất trạng thái Đã CK
    const txOutcome = await runTransaction(db, async (tx) => {
      const freshSnap = await tx.get(matchedSheetRef!);
      if (!freshSnap.exists()) {
        return { result: { settled: false, reason: 'order_not_found' } as SettleOrderResult, updatedSheet: null };
      }

      const freshSheet = normalizeSheet(freshSnap.data(), matchedDate!);
      const order = freshSheet.orders.find((candidate) => candidate.id === matchedOrderId);
      if (!order) {
        return { result: { settled: false, reason: 'order_not_found' } as SettleOrderResult, updatedSheet: null };
      }

      const subtotal = Math.round(
        Object.entries(order.items || {}).reduce((sum, [dishId, qty]) => {
          const snapshotPrice = order.unitPrices?.[dishId];
          const unitPrice =
            typeof snapshotPrice === 'number' && Number.isFinite(snapshotPrice)
              ? snapshotPrice
              : dishPrices.get(dishId) || 0;
          return sum + (Number(qty) || 0) * unitPrice;
        }, 0)
      );
      const effectiveDiscount = Math.min(subtotal, Math.max(0, Math.round(order.discountAmount || 0)));
      const shipping = Math.max(0, Math.round(order.shippingAmount || 0));
      const expectedAmount = Math.max(0, subtotal - effectiveDiscount + shipping);
      const orderMeta = {
        id: order.id,
        customerName: order.customerName || '',
        roomOrAddress: order.roomOrAddress || '',
        expectedAmount,
        date: freshSheet.date,
        session: order.session || ('morning' as MenuSession),
      };

      if (order.isPaid) {
        return { result: { settled: false, reason: 'already_paid', order: orderMeta } as SettleOrderResult, updatedSheet: null };
      }
      if (expectedAmount !== amount) {
        return { result: { settled: false, reason: 'amount_mismatch', order: orderMeta } as SettleOrderResult, updatedSheet: null };
      }

      const now = new Date().toISOString();
      const nextRevision =
        (typeof freshSheet.revision === 'number' && Number.isFinite(freshSheet.revision)
          ? freshSheet.revision
          : 0) + 1;
      const orders = freshSheet.orders.map((candidate: OrderRow) =>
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
      const updatedSheet: DailySheet = {
        ...freshSheet,
        orders,
        revision: nextRevision,
        updatedAt: now,
      };
      tx.set(matchedSheetRef!, clean(updatedSheet));
      return { result: { settled: true, order: orderMeta } as SettleOrderResult, updatedSheet };
    }, { maxAttempts: 8 });

    if (txOutcome.result.settled && txOutcome.updatedSheet) {
      await syncDailyLedgerFromSheet(txOutcome.updatedSheet, dishesList)
        .then(() => syncMonthlyLedger(getMonthFromDate(txOutcome.updatedSheet!.date)))
        .catch((err) => console.warn('[Ledger] Đồng bộ sổ cái sau bank webhook lỗi:', err));
    }
    return txOutcome.result;
  }

  // Fallback: nếu đơn đã quá 60 ngày và được chuyển sang archived_debts, vẫn tự chốt chuyển khoản
  return settleArchivedDebtFromBankEvent(paymentCode, amount);
}

// ===== Đăng ký Web Push Notifications =====
export async function savePushSubscriptionToFirestore(sub: StoredPushSubscription): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(doc(db, PUSH_SUBSCRIPTIONS_COLLECTION, sub.id), clean(sub));
}

export async function deletePushSubscriptionFromFirestore(id: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await deleteDoc(doc(db, PUSH_SUBSCRIPTIONS_COLLECTION, id));
}

export async function fetchPushSubscriptionsFromFirestore(): Promise<StoredPushSubscription[]> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  const snap = await getDocs(collection(db, PUSH_SUBSCRIPTIONS_COLLECTION));
  return snap.docs.map((d) => ({ ...(d.data() as StoredPushSubscription), id: d.id }));
}

export function subscribeNewBankEvents(
  sinceIso: string,
  onNewEvent: (event: BankEvent) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) return () => {};
  const seenIds = new Set<string>();
  const q = query(
    collection(db, BANK_EVENTS_COLLECTION),
    where('receivedAt', '>', sinceIso),
    orderBy('receivedAt', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      for (const change of snap.docChanges()) {
        if (change.type !== 'added') continue;
        if (seenIds.has(change.doc.id)) continue;
        seenIds.add(change.doc.id);
        onNewEvent({ ...(change.doc.data() as BankEvent), id: change.doc.id });
      }
    },
    (err) => console.warn('[Firebase] Lỗi lắng nghe biến động mới:', err)
  );
}
