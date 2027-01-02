import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  getDoc,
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
import {
  ArchivedDebt,
  DailyLedger,
  DailySheet,
  Dish,
  MenuSession,
  MergedBillRecord,
  OrderRow,
  PaymentMethod,
  StoredPushSubscription,
} from '@/types';
import { getOrderPaymentCode, isMergedBillPaymentCode } from '@/lib/payment';
import { BankEvent } from './bankNotification';
import {
  ARCHIVED_DEBTS_COLLECTION,
  DAILY_LEDGERS_COLLECTION,
  archiveSheetBeforeCleanup,
  getMonthFromDate,
  normalizeDailyLedger,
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
export const MERGED_BILLS_COLLECTION = 'merged_bills';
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

export interface MoveSessionParams {
  sourceDate: string;
  sourceSession: MenuSession;
  targetDate: string;
  targetSession: MenuSession;
}

export interface MoveSessionSheetOutcome {
  date: string;
  deleted: boolean;
  sheet: DailySheet;
}

export interface MoveSessionResult {
  changed: boolean;
  movedOrderCount: number;
  movedDishCount: number;
  source: MoveSessionSheetOutcome;
  target: MoveSessionSheetOutcome;
}

function hasSheetContent(sheet: DailySheet): boolean {
  const hasMenu =
    (sheet.morningDishIds?.length ?? 0) > 0 ||
    (sheet.afternoonDishIds?.length ?? 0) > 0;
  const hasOrders = (sheet.orders?.length ?? 0) > 0;
  return hasOrders || hasMenu;
}

/**
 * Chuyển nguyên tử (atomic) toàn bộ đơn chính và menu của 1 ca (sourceDate, sourceSession)
 * sang (targetDate, targetSession), GHI ĐÈ toàn bộ đơn chính và menu hiện có ở ca đích.
 * Đơn ngoài (isQuickOrder) và ca còn lại ở cả ngày nguồn lẫn ngày đích đều được giữ nguyên.
 */
export async function moveSessionInFirestore(
  params: MoveSessionParams,
  dishes?: Dish[]
): Promise<MoveSessionResult> {
  const { sourceDate, sourceSession, targetDate, targetSession } = params;
  if (sourceDate === targetDate && sourceSession === targetSession) {
    throw new Error('Ngày và ca đích không được trùng với ngày và ca hiện tại');
  }

  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const isSameDate = sourceDate === targetDate;
  const sourceRef = doc(db, 'daily_sheets', sourceDate);
  const targetRef = doc(db, 'daily_sheets', targetDate);

  const txOutcome = await runTransaction(
    db,
    async (tx) => {
      const now = new Date().toISOString();

      if (isSameDate) {
        const snap = await tx.get(sourceRef);
        const baseSheet: DailySheet = snap.exists()
          ? normalizeSheet(snap.data(), sourceDate)
          : createBlankSheet(sourceDate);

        const morningIds = [...(baseSheet.morningDishIds ?? baseSheet.dishIds ?? [])];
        const afternoonIds = [...(baseSheet.afternoonDishIds ?? baseSheet.dishIds ?? [])];
        const movingDishIds = sourceSession === 'morning' ? morningIds : afternoonIds;

        const allOrders = baseSheet.orders || [];
        const movingOrders = allOrders.filter(
          (o) => !o.isQuickOrder && (o.session || 'morning') === sourceSession
        );

        if (movingDishIds.length === 0 && movingOrders.length === 0) {
          const outcome: MoveSessionSheetOutcome = {
            date: sourceDate,
            deleted: !snap.exists(),
            sheet: baseSheet,
          };
          return {
            changed: false,
            movedOrderCount: 0,
            movedDishCount: 0,
            source: outcome,
            target: outcome,
          };
        }

        const quickOrders = allOrders.filter((o) => Boolean(o.isQuickOrder));
        const movedOrders: OrderRow[] = movingOrders.map((o) => ({
          ...o,
          session: targetSession,
          updatedAt: now,
        }));

        const nextMorningIds = targetSession === 'morning' ? [...movingDishIds] : [];
        const nextAfternoonIds = targetSession === 'afternoon' ? [...movingDishIds] : [];
        const nextRevision =
          (typeof baseSheet.revision === 'number' && Number.isFinite(baseSheet.revision)
            ? baseSheet.revision
            : 0) + 1;

        const nextSheet: DailySheet = {
          ...baseSheet,
          date: sourceDate,
          dishIds: nextMorningIds,
          morningDishIds: nextMorningIds,
          afternoonDishIds: nextAfternoonIds,
          orders: [...quickOrders, ...movedOrders],
          revision: nextRevision,
          updatedAt: now,
        };

        const empty = !hasSheetContent(nextSheet);
        if (empty) {
          if (snap.exists()) tx.delete(sourceRef);
        } else {
          tx.set(sourceRef, clean(nextSheet));
        }

        const outcome: MoveSessionSheetOutcome = {
          date: sourceDate,
          deleted: empty,
          sheet: nextSheet,
        };
        return {
          changed: true,
          movedOrderCount: movedOrders.length,
          movedDishCount: movingDishIds.length,
          source: outcome,
          target: outcome,
        };
      }

      // Cross-date atomic move: READ BOTH DOCUMENTS FIRST
      const [sourceSnap, targetSnap] = await Promise.all([
        tx.get(sourceRef),
        tx.get(targetRef),
      ]);

      const sourceBase: DailySheet = sourceSnap.exists()
        ? normalizeSheet(sourceSnap.data(), sourceDate)
        : createBlankSheet(sourceDate);
      const targetBase: DailySheet = targetSnap.exists()
        ? normalizeSheet(targetSnap.data(), targetDate)
        : createBlankSheet(targetDate);

      const sourceMorningIds = [...(sourceBase.morningDishIds ?? sourceBase.dishIds ?? [])];
      const sourceAfternoonIds = [...(sourceBase.afternoonDishIds ?? sourceBase.dishIds ?? [])];
      const movingDishIds = sourceSession === 'morning' ? sourceMorningIds : sourceAfternoonIds;

      const sourceAllOrders = sourceBase.orders || [];
      const movingOrders = sourceAllOrders.filter(
        (o) => !o.isQuickOrder && (o.session || 'morning') === sourceSession
      );

      if (movingDishIds.length === 0 && movingOrders.length === 0) {
        return {
          changed: false,
          movedOrderCount: 0,
          movedDishCount: 0,
          source: { date: sourceDate, deleted: !sourceSnap.exists(), sheet: sourceBase },
          target: { date: targetDate, deleted: !targetSnap.exists(), sheet: targetBase },
        };
      }

      const remainingSourceOrders = sourceAllOrders.filter(
        (o) => Boolean(o.isQuickOrder) || (o.session || 'morning') !== sourceSession
      );
      const nextSourceMorningIds = sourceSession === 'morning' ? [] : sourceMorningIds;
      const nextSourceAfternoonIds = sourceSession === 'afternoon' ? [] : sourceAfternoonIds;
      const nextSourceRevision =
        (typeof sourceBase.revision === 'number' && Number.isFinite(sourceBase.revision)
          ? sourceBase.revision
          : 0) + 1;

      const nextSourceSheet: DailySheet = {
        ...sourceBase,
        date: sourceDate,
        dishIds: nextSourceMorningIds,
        morningDishIds: nextSourceMorningIds,
        afternoonDishIds: nextSourceAfternoonIds,
        orders: remainingSourceOrders,
        revision: nextSourceRevision,
        updatedAt: now,
      };

      const targetMorningIds = [...(targetBase.morningDishIds ?? targetBase.dishIds ?? [])];
      const targetAfternoonIds = [...(targetBase.afternoonDishIds ?? targetBase.dishIds ?? [])];
      const nextTargetMorningIds =
        targetSession === 'morning' ? [...movingDishIds] : targetMorningIds;
      const nextTargetAfternoonIds =
        targetSession === 'afternoon' ? [...movingDishIds] : targetAfternoonIds;

      const preservedTargetOrders = (targetBase.orders || []).filter(
        (o) => Boolean(o.isQuickOrder) || (o.session || 'morning') !== targetSession
      );
      const movedOrders: OrderRow[] = movingOrders.map((o) => ({
        ...o,
        session: targetSession,
        updatedAt: now,
      }));
      const nextTargetRevision =
        (typeof targetBase.revision === 'number' && Number.isFinite(targetBase.revision)
          ? targetBase.revision
          : 0) + 1;

      const nextTargetSheet: DailySheet = {
        ...targetBase,
        date: targetDate,
        dishIds: nextTargetMorningIds,
        morningDishIds: nextTargetMorningIds,
        afternoonDishIds: nextTargetAfternoonIds,
        orders: [...preservedTargetOrders, ...movedOrders],
        revision: nextTargetRevision,
        updatedAt: now,
      };

      const sourceEmpty = !hasSheetContent(nextSourceSheet);
      if (sourceEmpty) {
        if (sourceSnap.exists()) tx.delete(sourceRef);
      } else {
        tx.set(sourceRef, clean(nextSourceSheet));
      }

      const targetEmpty = !hasSheetContent(nextTargetSheet);
      if (targetEmpty) {
        if (targetSnap.exists()) tx.delete(targetRef);
      } else {
        tx.set(targetRef, clean(nextTargetSheet));
      }

      return {
        changed: true,
        movedOrderCount: movedOrders.length,
        movedDishCount: movingDishIds.length,
        source: { date: sourceDate, deleted: sourceEmpty, sheet: nextSourceSheet },
        target: { date: targetDate, deleted: targetEmpty, sheet: nextTargetSheet },
      };
    },
    { maxAttempts: 8 }
  );

  if (txOutcome.changed) {
    const affectedOutcomes = isSameDate
      ? [txOutcome.target]
      : [txOutcome.source, txOutcome.target];
    const affectedMonths = new Set<string>();

    for (const outcome of affectedOutcomes) {
      affectedMonths.add(getMonthFromDate(outcome.date));
      if (outcome.deleted) {
        knownSalesDates?.delete(outcome.date);
        unmarkDateCleanedInSession(outcome.date);
      } else if (outcome.sheet.orders.length > 0) {
        if (shouldRunCleanupForDate(outcome.date)) {
          markDateCleanedInSession(outcome.date);
          try {
            await cleanupOldSalesDays(dishes);
          } catch (err) {
            unmarkDateCleanedInSession(outcome.date);
            console.warn(`[Firebase] Lỗi dọn dẹp ${MAX_ACTIVE_SALES_DAYS} ngày bán:`, err);
          }
        }
        knownSalesDates?.add(outcome.date);
      } else {
        knownSalesDates?.delete(outcome.date);
      }
    }

    // Đồng bộ sổ cái ngày & tháng cho cả ngày nguồn và ngày đích (chạy nền an toàn)
    void (async () => {
      for (const outcome of affectedOutcomes) {
        await syncDailyLedgerFromSheet(outcome.sheet, dishes);
      }
      for (const month of Array.from(affectedMonths)) {
        await syncMonthlyLedger(month);
      }
    })().catch((err) => {
      console.warn('[Ledger] Lỗi đồng bộ sổ cái sau khi chuyển ca:', err);
    });
  }

  return txOutcome;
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
  mergedOrderCount?: number;
  order?: {
    id: string;
    customerName: string;
    roomOrAddress: string;
    expectedAmount: number;
    date: string;
    session?: MenuSession;
    isQuickOrder?: boolean;
  };
}

// ===== Hóa đơn gộp nhiều đơn (Merged QR Bills) =====
export async function upsertMergedBillToFirestore(
  record: Omit<MergedBillRecord, 'createdAt' | 'updatedAt'> & { createdAt?: string }
): Promise<MergedBillRecord> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const now = new Date().toISOString();
  const payload: MergedBillRecord = {
    ...record,
    id: record.paymentCode,
    paymentCode: record.paymentCode,
    createdAt: record.createdAt || now,
    updatedAt: now,
  };

  await setDoc(doc(db, MERGED_BILLS_COLLECTION, payload.id), clean(payload), { merge: true });
  return payload;
}

export async function markMergedBillPaymentInFirestore(
  paymentCode: string,
  paymentMethod: PaymentMethod | null,
  restoreRecord?: Omit<MergedBillRecord, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db || !paymentCode) return;

  const ref = doc(db, MERGED_BILLS_COLLECTION, paymentCode);
  // Khi đã thanh toán xong toàn bộ bill gộp -> tự động xóa khỏi merged_bills để tránh phình database
  if (paymentMethod) {
    await deleteDoc(ref);
    return;
  }

  // Khi Hoàn tác thanh toán: khôi phục lại document merged_bills để mã QR đã gửi khách vẫn tự gạch nợ được
  const snap = await getDoc(ref);
  const now = new Date().toISOString();
  if (snap.exists()) {
    const current = snap.data() as MergedBillRecord;
    await setDoc(
      ref,
      clean({
        ...current,
        isPaid: false,
        paymentMethod: undefined,
        paidAt: undefined,
        paymentEventId: undefined,
        updatedAt: now,
      })
    );
    return;
  }

  if (restoreRecord && restoreRecord.orderCount >= 2) {
    await upsertMergedBillToFirestore({
      ...restoreRecord,
      id: paymentCode,
      paymentCode,
      isPaid: false,
    });
  }
}

export function subscribeMergedBills(
  onData: (bills: MergedBillRecord[]) => void,
  onError?: (err: Error) => void,
  maxCount = 60
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  const q = query(
    collection(db, MERGED_BILLS_COLLECTION),
    orderBy('updatedAt', 'desc'),
    limit(Math.max(1, Math.min(maxCount, 100)))
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({ ...(d.data() as MergedBillRecord), id: d.id }));
      onData(list);
    },
    (err) => {
      console.warn('[MergedBill] Lỗi đọc danh sách bill gộp:', err);
      onError?.(err);
    }
  );
}

export async function deleteMergedBillFromFirestore(paymentCode: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db || !paymentCode) return;
  await deleteDoc(doc(db, MERGED_BILLS_COLLECTION, paymentCode));
}

export async function fetchArchivedDebtsByIds(ids: string[]): Promise<ArchivedDebt[]> {
  const { db } = getFirebaseInstance();
  if (!db || ids.length === 0) return [];
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  const snaps = await Promise.all(
    uniqueIds.map((id) => getDoc(doc(db, ARCHIVED_DEBTS_COLLECTION, id)))
  );
  return snaps
    .filter((s) => s.exists())
    .map((s) => ({ ...(s.data() as ArchivedDebt), id: s.id }));
}

function computeOrderExpectedAmount(order: OrderRow, dishPrices: Map<string, number>): number {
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
  return Math.max(0, subtotal - effectiveDiscount + shipping);
}

/**
 * Tự động gạch nợ nguyên tử cho toàn bộ các đơn thuộc 1 Bill gộp (nhiều ngày, nhiều ca,
 * bao gồm cả đơn trong daily_sheets lẫn đơn lưu trữ archived_debts) khi mã QR và số tiền khớp chính xác.
 */
async function settleMergedBillFromBankEvent(
  paymentCode: string,
  amount: number,
  eventId: string
): Promise<SettleOrderResult> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const mergedBillRef = doc(db, MERGED_BILLS_COLLECTION, paymentCode);
  const [billSnap, dishesSnap] = await Promise.all([
    getDoc(mergedBillRef),
    getDoc(doc(db, 'meta', 'dishes')),
  ]);

  if (!billSnap.exists()) {
    return { settled: false, reason: 'order_not_found' };
  }

  const mergedBill = { ...(billSnap.data() as MergedBillRecord), id: billSnap.id };
  const dishesData = dishesSnap.exists() ? dishesSnap.data() : null;
  const dishesList: Dish[] = Array.isArray(dishesData?.dishes) ? (dishesData!.dishes as Dish[]) : [];
  const dishPrices = new Map<string, number>(
    dishesList.map((dish: Dish) => [dish.id, Number(dish.price) || 0])
  );

  // Pre-resolve vị trí hiện tại của từng đơn (phòng trường hợp đơn sheet đã được archive sang archived_debts sau khi tạo bill gộp)
  const uniqueSheetDates = Array.from(
    new Set(mergedBill.orders.filter((o) => o.source === 'sheet').map((o) => o.date))
  );
  const sheetSnapsPre = await Promise.all(
    uniqueSheetDates.map((d) => getDoc(doc(db, 'daily_sheets', d)))
  );
  const preSheetsMap = new Map<string, DailySheet>();
  uniqueSheetDates.forEach((d, idx) => {
    const s = sheetSnapsPre[idx];
    if (s.exists()) {
      preSheetsMap.set(d, normalizeSheet(s.data(), d));
    }
  });

  const txSheetDates = new Set<string>();
  const txArchivedIds = new Set<string>();
  const txArchivedDates = new Set<string>();

  for (const ref of mergedBill.orders) {
    const sheet = preSheetsMap.get(ref.date);
    const existsInSheet = Boolean(sheet?.orders.some((o) => o.id === ref.orderId));
    if (existsInSheet) {
      txSheetDates.add(ref.date);
    } else {
      txArchivedIds.add(ref.orderId);
      txArchivedDates.add(ref.date);
    }
  }

  const sheetDatesList = Array.from(txSheetDates);
  const archivedIdsList = Array.from(txArchivedIds);
  const archivedDatesList = Array.from(txArchivedDates);

  const txOutcome = await runTransaction(
    db,
    async (tx) => {
      // Phase 1: ALL reads first
      const freshBillSnap = await tx.get(mergedBillRef);
      if (!freshBillSnap.exists()) {
        return {
          result: { settled: false, reason: 'order_not_found' } as SettleOrderResult,
          updatedSheets: [] as DailySheet[],
          affectedMonths: [] as string[],
        };
      }
      const freshBill = { ...(freshBillSnap.data() as MergedBillRecord), id: freshBillSnap.id };

      const sheetRefs = sheetDatesList.map((d) => doc(db, 'daily_sheets', d));
      const archivedRefs = archivedIdsList.map((id) => doc(db, ARCHIVED_DEBTS_COLLECTION, id));
      const archivedLedgerRefs = archivedDatesList.map((d) =>
        doc(db, DAILY_LEDGERS_COLLECTION, d)
      );

      const [sheetSnaps, archivedSnaps, archivedLedgerSnaps] = await Promise.all([
        Promise.all(sheetRefs.map((r) => tx.get(r))),
        Promise.all(archivedRefs.map((r) => tx.get(r))),
        Promise.all(archivedLedgerRefs.map((r) => tx.get(r))),
      ]);

      const freshSheets = new Map<string, DailySheet>();
      sheetDatesList.forEach((d, i) => {
        if (sheetSnaps[i].exists()) {
          freshSheets.set(d, normalizeSheet(sheetSnaps[i].data(), d));
        }
      });

      const freshArchived = new Map<string, ArchivedDebt>();
      archivedIdsList.forEach((id, i) => {
        if (archivedSnaps[i].exists()) {
          freshArchived.set(id, { ...(archivedSnaps[i].data() as ArchivedDebt), id });
        }
      });

      const freshArchivedLedgers = new Map<string, DailyLedger>();
      archivedDatesList.forEach((d, i) => {
        if (archivedLedgerSnaps[i].exists()) {
          freshArchivedLedgers.set(
            d,
            normalizeDailyLedger(archivedLedgerSnaps[i].data() as Partial<DailyLedger>, d)
          );
        }
      });

      // Phase 2: Verify live unpaid amounts
      const unpaidSheetIdsByDate = new Map<string, Set<string>>();
      const unpaidArchivedDebts: ArchivedDebt[] = [];
      let liveUnpaidTotal = 0;
      let unpaidCount = 0;
      let alreadyPaidCount = 0;

      for (const orderRef of freshBill.orders) {
        const sheet = freshSheets.get(orderRef.date);
        const sheetOrder = sheet?.orders.find((o) => o.id === orderRef.orderId);
        if (sheetOrder) {
          if (sheetOrder.isPaid) {
            alreadyPaidCount += 1;
            continue;
          }
          const expected = computeOrderExpectedAmount(sheetOrder, dishPrices);
          liveUnpaidTotal += expected;
          unpaidCount += 1;
          const set = unpaidSheetIdsByDate.get(orderRef.date) || new Set<string>();
          set.add(sheetOrder.id);
          unpaidSheetIdsByDate.set(orderRef.date, set);
          continue;
        }

        const debt = freshArchived.get(orderRef.orderId);
        if (debt) {
          if (debt.isPaid) {
            alreadyPaidCount += 1;
            continue;
          }
          const expected = Math.max(0, Math.round(Number(debt.totalAmount) || 0));
          liveUnpaidTotal += expected;
          unpaidCount += 1;
          unpaidArchivedDebts.push(debt);
        }
      }

      const orderMeta = {
        id: freshBill.id,
        customerName: freshBill.customerName || '',
        roomOrAddress: freshBill.roomOrAddress || '',
        expectedAmount: liveUnpaidTotal > 0 ? liveUnpaidTotal : freshBill.totalAmount,
        date: freshBill.dateTo || freshBill.dateFrom || '',
        session: freshBill.orders[0]?.session || ('morning' as MenuSession),
      };

      if (unpaidCount === 0 && alreadyPaidCount > 0) {
        // Tất cả các đơn trong bill gộp đã được thanh toán trước đó -> dọn luôn bản ghi bill gộp
        tx.delete(mergedBillRef);
        return {
          result: {
            settled: false,
            reason: 'already_paid',
            mergedOrderCount: freshBill.orderCount,
            order: orderMeta,
          } as SettleOrderResult,
          updatedSheets: [] as DailySheet[],
          affectedMonths: [] as string[],
        };
      }

      if (unpaidCount === 0) {
        return {
          result: {
            settled: false,
            reason: 'order_not_found',
            order: orderMeta,
          } as SettleOrderResult,
          updatedSheets: [] as DailySheet[],
          affectedMonths: [] as string[],
        };
      }

      if (liveUnpaidTotal !== amount) {
        return {
          result: {
            settled: false,
            reason: 'amount_mismatch',
            mergedOrderCount: unpaidCount,
            order: { ...orderMeta, expectedAmount: liveUnpaidTotal },
          } as SettleOrderResult,
          updatedSheets: [] as DailySheet[],
          affectedMonths: [] as string[],
        };
      }

      // Phase 3: ALL writes atomically
      const now = new Date().toISOString();
      const updatedSheets: DailySheet[] = [];
      const affectedMonths = new Set<string>();

      for (const [dateStr, rowIds] of Array.from(unpaidSheetIdsByDate.entries())) {
        const sheet = freshSheets.get(dateStr);
        if (!sheet) continue;
        const nextRevision =
          (typeof sheet.revision === 'number' && Number.isFinite(sheet.revision)
            ? sheet.revision
            : 0) + 1;
        const updatedSheet: DailySheet = {
          ...sheet,
          orders: sheet.orders.map((candidate: OrderRow) =>
            rowIds.has(candidate.id)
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
          ),
          revision: nextRevision,
          updatedAt: now,
        };
        tx.set(doc(db, 'daily_sheets', dateStr), clean(updatedSheet));
        updatedSheets.push(updatedSheet);
        affectedMonths.add(getMonthFromDate(dateStr));
      }

      // Aggregate archived debt updates by date so daily_ledgers/{date} is written once per date
      const archivedStatsByDate = new Map<string, { count: number; amount: number }>();
      for (const debt of unpaidArchivedDebts) {
        const updatedDebt: ArchivedDebt = {
          ...debt,
          isPaid: true,
          paymentMethod: 'bank_transfer',
          paidAt: now,
          updatedAt: now,
        };
        tx.set(doc(db, ARCHIVED_DEBTS_COLLECTION, debt.id), clean(updatedDebt));
        const prev = archivedStatsByDate.get(debt.date) || { count: 0, amount: 0 };
        prev.count += 1;
        prev.amount += Math.max(0, Math.round(Number(debt.totalAmount) || 0));
        archivedStatsByDate.set(debt.date, prev);
        affectedMonths.add(debt.month || getMonthFromDate(debt.date));
      }

      for (const [dateStr, stats] of Array.from(archivedStatsByDate.entries())) {
        const ledger = freshArchivedLedgers.get(dateStr);
        if (!ledger) continue;
        const paidOrderCount = ledger.paidOrderCount + stats.count;
        const unpaidOrderCount = Math.max(0, ledger.unpaidOrderCount - stats.count);
        const paidBankAmount = ledger.paidBankAmount + stats.amount;
        const paidTotalAmount = ledger.paidCashAmount + paidBankAmount;
        const unpaidAmount = Math.max(0, ledger.totalRevenue - paidTotalAmount);
        tx.set(
          doc(db, DAILY_LEDGERS_COLLECTION, dateStr),
          clean({
            ...ledger,
            paidOrderCount,
            unpaidOrderCount,
            paidBankAmount,
            paidTotalAmount,
            unpaidAmount,
            updatedAt: now,
          })
        );
      }

      // Toàn bộ đơn trong bill gộp đã được gạch nợ xong -> tự động xóa bản ghi tạm trên merged_bills
      tx.delete(mergedBillRef);

      return {
        result: {
          settled: true,
          mergedOrderCount: unpaidCount,
          order: { ...orderMeta, expectedAmount: liveUnpaidTotal },
        } as SettleOrderResult,
        updatedSheets,
        affectedMonths: Array.from(affectedMonths),
      };
    },
    { maxAttempts: 8 }
  );

  // Phase 4: Sync daily_ledgers (for sheets) and monthly_ledgers
  if (txOutcome.result.settled) {
    try {
      await Promise.all(
        txOutcome.updatedSheets.map((sheet) => syncDailyLedgerFromSheet(sheet, dishesList))
      );
      await Promise.all(txOutcome.affectedMonths.map((month) => syncMonthlyLedger(month)));
    } catch (err) {
      console.warn('[Ledger] Đồng bộ sổ cái sau bank webhook bill gộp lỗi:', err);
    }
  }

  return txOutcome.result;
}

/** Đánh dấu chuyển khoản chỉ khi mã nội dung và số tiền của đơn khớp chính xác. */
export async function settleOrderFromBankEvent(
  paymentCode: string,
  amount: number,
  eventId: string
): Promise<SettleOrderResult> {
  if (isMergedBillPaymentCode(paymentCode)) {
    return settleMergedBillFromBankEvent(paymentCode, amount, eventId);
  }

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
        ...(order.isQuickOrder ? { isQuickOrder: true } : {}),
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
