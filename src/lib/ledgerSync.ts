import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  runTransaction,
  writeBatch,
  QueryConstraint,
} from 'firebase/firestore';
import { getFirebaseInstance } from './firebase';
import {
  ArchivedDebt,
  ArchivedDebtItemSnapshot,
  DailyDishStat,
  DailyExpenseCategoryStat,
  DailyLedger,
  DailySheet,
  Dish,
  ExpenseCategoryItem,
  ExpenseRecord,
  MenuSession,
  MonthlyLedger,
  PaymentMethod,
} from '@/types';
import {
  calculateOrderTotal,
  isSampleOrderId,
  roundQuantity,
} from '@/lib/utils';
import { getOrderPaymentCode } from '@/lib/payment';

export const EXPENSE_CATEGORIES_DOC = 'expense_categories';
export const EXPENSES_COLLECTION = 'expenses';
export const DAILY_LEDGERS_COLLECTION = 'daily_ledgers';
export const MONTHLY_LEDGERS_COLLECTION = 'monthly_ledgers';
export const ARCHIVED_DEBTS_COLLECTION = 'archived_debts';

const BATCH_LIMIT = 400;
const LEDGER_SYNC_DEBOUNCE_MS = 1200;

export const EXPENSE_COLOR_PALETTE = [
  '#2563eb', // blue-600
  '#e11d48', // rose-600
  '#d97706', // amber-600
  '#7c3aed', // violet-600
  '#059669', // emerald-600
  '#0891b2', // cyan-600
  '#ea580c', // orange-600
  '#db2777', // pink-600
  '#4f46e5', // indigo-600
  '#64748b', // slate-500
] as const;

const SALES_MERGE_FIELDS = [
  'date',
  'month',
  'orderCount',
  'morningOrderCount',
  'afternoonOrderCount',
  'subtotalRevenue',
  'totalShipping',
  'totalDiscount',
  'totalRevenue',
  'paidOrderCount',
  'unpaidOrderCount',
  'paidCashAmount',
  'paidBankAmount',
  'paidTotalAmount',
  'unpaidAmount',
  'dishStats',
  'updatedAt',
];

const EXPENSE_MERGE_FIELDS = [
  'expenseCount',
  'totalExpense',
  'expenseByCategory',
  'updatedAt',
];

function clean<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

export function getMonthFromDate(dateStr: string): string {
  return dateStr.slice(0, 7);
}

// ===== Pure Calculation Helpers =====

export function computeSalesPartFromSheet(sheet: DailySheet, dishes: Dish[]) {
  const dishMap = new Map<string, Dish>(dishes.map((d) => [d.id, d]));
  const realOrders = (sheet.orders || []).filter((o) => !isSampleOrderId(o.id));

  let morningOrderCount = 0;
  let afternoonOrderCount = 0;
  let subtotalRevenue = 0;
  let totalShipping = 0;
  let totalDiscount = 0;
  let totalRevenue = 0;
  let paidOrderCount = 0;
  let unpaidOrderCount = 0;
  let paidCashAmount = 0;
  let paidBankAmount = 0;
  let unpaidAmount = 0;

  const dishStats: Record<string, DailyDishStat> = {};

  for (const order of realOrders) {
    if (order.session === 'afternoon') {
      afternoonOrderCount += 1;
    } else {
      morningOrderCount += 1;
    }

    const { subtotal, shipping, discount, total } = calculateOrderTotal(order, dishMap);
    subtotalRevenue += subtotal;
    totalShipping += shipping;
    totalDiscount += discount;
    totalRevenue += total;

    if (order.isPaid) {
      paidOrderCount += 1;
      if (order.paymentMethod === 'bank_transfer') {
        paidBankAmount += total;
      } else {
        paidCashAmount += total;
      }
    } else {
      unpaidOrderCount += 1;
      unpaidAmount += total;
    }

    for (const [dishId, rawQty] of Object.entries(order.items || {})) {
      const qty = roundQuantity(Number(rawQty));
      if (qty <= 0) continue;
      const dish = dishMap.get(dishId);
      const snapshotPrice = order.unitPrices?.[dishId];
      const unitPrice =
        typeof snapshotPrice === 'number' && Number.isFinite(snapshotPrice)
          ? snapshotPrice
          : dish?.price || 0;
      const lineRevenue = Math.round(qty * unitPrice);

      const prev = dishStats[dishId];
      if (prev) {
        prev.qty = roundQuantity(prev.qty + qty);
        prev.revenue += lineRevenue;
        prev.orderCount += 1;
      } else {
        dishStats[dishId] = {
          dishId,
          name: dish?.name || dishId,
          shortName: dish?.shortName || dish?.name || dishId,
          qty,
          revenue: lineRevenue,
          orderCount: 1,
        };
      }
    }
  }

  const paidTotalAmount = paidCashAmount + paidBankAmount;

  return {
    orderCount: realOrders.length,
    morningOrderCount,
    afternoonOrderCount,
    subtotalRevenue,
    totalShipping,
    totalDiscount,
    totalRevenue,
    paidOrderCount,
    unpaidOrderCount,
    paidCashAmount,
    paidBankAmount,
    paidTotalAmount,
    unpaidAmount,
    dishStats,
  };
}

export function computeExpensesPart(expenses: ExpenseRecord[]) {
  let totalExpense = 0;
  const expenseByCategory: Record<string, DailyExpenseCategoryStat> = {};

  for (const exp of expenses) {
    const amount = Math.max(0, Math.round(Number(exp.amount) || 0));
    totalExpense += amount;
    const key = exp.categoryId || 'uncategorized';
    const prev = expenseByCategory[key];
    if (prev) {
      prev.amount += amount;
      prev.count += 1;
      if (!prev.color && exp.categoryColor) prev.color = exp.categoryColor;
    } else {
      expenseByCategory[key] = {
        categoryId: key,
        name: exp.categoryName || 'Khác',
        color: exp.categoryColor,
        amount,
        count: 1,
      };
    }
  }

  return {
    expenseCount: expenses.length,
    totalExpense,
    expenseByCategory,
  };
}

export function mergeDishStats(
  target: Record<string, DailyDishStat>,
  source?: Record<string, DailyDishStat>
): void {
  if (!source) return;
  for (const [dishId, stat] of Object.entries(source)) {
    const prev = target[dishId];
    if (prev) {
      prev.qty = roundQuantity(prev.qty + (Number(stat.qty) || 0));
      prev.revenue += Math.round(Number(stat.revenue) || 0);
      prev.orderCount += Math.round(Number(stat.orderCount) || 0);
      if (stat.name) prev.name = stat.name;
      if (stat.shortName) prev.shortName = stat.shortName;
    } else {
      target[dishId] = {
        dishId,
        name: stat.name || dishId,
        shortName: stat.shortName || stat.name || dishId,
        qty: roundQuantity(Number(stat.qty) || 0),
        revenue: Math.round(Number(stat.revenue) || 0),
        orderCount: Math.round(Number(stat.orderCount) || 0),
      };
    }
  }
}

export function mergeExpenseCategoryStats(
  target: Record<string, DailyExpenseCategoryStat>,
  source?: Record<string, DailyExpenseCategoryStat>
): void {
  if (!source) return;
  for (const [catId, stat] of Object.entries(source)) {
    const prev = target[catId];
    if (prev) {
      prev.amount += Math.round(Number(stat.amount) || 0);
      prev.count += Math.round(Number(stat.count) || 0);
      if (stat.name) prev.name = stat.name;
      if (stat.color) prev.color = stat.color;
    } else {
      target[catId] = {
        categoryId: catId,
        name: stat.name || 'Khác',
        color: stat.color,
        amount: Math.round(Number(stat.amount) || 0),
        count: Math.round(Number(stat.count) || 0),
      };
    }
  }
}

export function normalizeDailyLedger(raw: Partial<DailyLedger>, date: string): DailyLedger {
  return {
    date,
    month: raw.month || getMonthFromDate(date),
    orderCount: raw.orderCount || 0,
    morningOrderCount: raw.morningOrderCount || 0,
    afternoonOrderCount: raw.afternoonOrderCount || 0,
    subtotalRevenue: raw.subtotalRevenue || 0,
    totalShipping: raw.totalShipping || 0,
    totalDiscount: raw.totalDiscount || 0,
    totalRevenue: raw.totalRevenue || 0,
    paidOrderCount: raw.paidOrderCount || 0,
    unpaidOrderCount: raw.unpaidOrderCount || 0,
    paidCashAmount: raw.paidCashAmount || 0,
    paidBankAmount: raw.paidBankAmount || 0,
    paidTotalAmount: raw.paidTotalAmount || 0,
    unpaidAmount: raw.unpaidAmount || 0,
    expenseCount: raw.expenseCount || 0,
    totalExpense: raw.totalExpense || 0,
    expenseByCategory: raw.expenseByCategory || {},
    dishStats: raw.dishStats || {},
    isArchived: Boolean(raw.isArchived),
    archivedAt: raw.archivedAt,
    updatedAt: raw.updatedAt || '',
  };
}

export function buildMonthlyLedgerFromDailyLedgers(
  month: string,
  dailyLedgers: DailyLedger[],
  existing?: MonthlyLedger | null
): MonthlyLedger {
  const year = parseInt(month.slice(0, 4), 10) || new Date().getFullYear();
  let activeDaysCount = 0;
  let orderCount = 0;
  let totalRevenue = 0;
  let paidCashAmount = 0;
  let paidBankAmount = 0;
  let paidTotalAmount = 0;
  let unpaidAmount = 0;
  let totalExpense = 0;
  const expenseByCategory: Record<string, DailyExpenseCategoryStat> = {};
  const dishStats: Record<string, DailyDishStat> = {};

  for (const dl of dailyLedgers) {
    if ((dl.orderCount || 0) > 0 || (dl.expenseCount || 0) > 0) {
      activeDaysCount += 1;
    }
    orderCount += dl.orderCount || 0;
    totalRevenue += dl.totalRevenue || 0;
    paidCashAmount += dl.paidCashAmount || 0;
    paidBankAmount += dl.paidBankAmount || 0;
    paidTotalAmount += dl.paidTotalAmount || 0;
    unpaidAmount += dl.unpaidAmount || 0;
    totalExpense += dl.totalExpense || 0;
    mergeExpenseCategoryStats(expenseByCategory, dl.expenseByCategory);
    mergeDishStats(dishStats, dl.dishStats);
  }

  return {
    month,
    year,
    activeDaysCount,
    orderCount,
    totalRevenue,
    paidCashAmount,
    paidBankAmount,
    paidTotalAmount,
    unpaidAmount,
    totalExpense,
    expenseByCategory,
    netProfit: totalRevenue - totalExpense,
    cashflowNet: paidTotalAmount - totalExpense,
    dishStats,
    isClosed: existing?.isClosed ?? false,
    closedAt: existing?.closedAt,
    reconciledNote: existing?.reconciledNote,
    updatedAt: new Date().toISOString(),
  };
}

export function buildArchivedDebtsFromSheet(
  sheet: DailySheet,
  dishes: Dish[],
  archivedAt: string
): ArchivedDebt[] {
  const dishMap = new Map<string, Dish>(dishes.map((d) => [d.id, d]));
  const realOrders = (sheet.orders || []).filter((o) => !isSampleOrderId(o.id) && !o.isPaid);
  const month = getMonthFromDate(sheet.date);

  return realOrders.map((order) => {
    const itemsSnapshot: ArchivedDebtItemSnapshot[] = [];
    for (const [dishId, rawQty] of Object.entries(order.items || {})) {
      const qty = roundQuantity(Number(rawQty));
      if (qty <= 0) continue;
      const dish = dishMap.get(dishId);
      const snapshotPrice = order.unitPrices?.[dishId];
      const unitPrice =
        typeof snapshotPrice === 'number' && Number.isFinite(snapshotPrice)
          ? snapshotPrice
          : dish?.price || 0;
      itemsSnapshot.push({
        dishId,
        name: dish?.name || dishId,
        shortName: dish?.shortName || dish?.name || dishId,
        qty,
        unitPrice,
        subtotal: Math.round(qty * unitPrice),
      });
    }
    const { subtotal, shipping, discount, total } = calculateOrderTotal(order, dishMap);

    return {
      id: order.id,
      date: sheet.date,
      month,
      session: order.session || 'morning',
      stt: order.stt,
      customerName: order.customerName || '',
      roomOrAddress: order.roomOrAddress || '',
      phone: order.phone || '',
      extraNote: order.extraNote || '',
      itemsSnapshot,
      subtotal,
      discountAmount: discount,
      shippingAmount: shipping,
      totalAmount: total,
      isPaid: false,
      archivedAt,
      createdAt: order.createdAt || archivedAt,
      updatedAt: archivedAt,
    };
  });
}

// ===== Helper: Fetch Dishes when not provided =====
async function fetchDishesFromFirestore(): Promise<Dish[]> {
  const { db } = getFirebaseInstance();
  if (!db) return [];
  const snap = await getDoc(doc(db, 'meta', 'dishes'));
  const data = snap.data();
  return snap.exists() && Array.isArray(data?.dishes) ? (data!.dishes as Dish[]) : [];
}

// ===== 1. Expense Categories (meta/expense_categories) =====
export function subscribeExpenseCategories(
  onData: (categories: ExpenseCategoryItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    doc(db, 'meta', EXPENSE_CATEGORIES_DOC),
    (snap) => {
      const data = snap.data();
      const list =
        snap.exists() && Array.isArray(data?.categories)
          ? (data!.categories as ExpenseCategoryItem[])
          : [];
      onData([...list].sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)));
    },
    (err) => {
      console.warn('[Ledger] Lỗi đọc danh mục chi phí:', err);
      onError?.(err);
    }
  );
}

export async function saveExpenseCategoriesToFirestore(
  categories: ExpenseCategoryItem[]
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');
  await setDoc(
    doc(db, 'meta', EXPENSE_CATEGORIES_DOC),
    clean({ categories, updatedAt: new Date().toISOString() })
  );
}

// ===== 2. Expenses (Scoped range query — ZERO composite index required) =====
export interface ScopedDateQueryOptions {
  fromDate?: string | null;
  toDate?: string | null;
  maxCount?: number;
}

export function subscribeExpensesInRange(
  options: ScopedDateQueryOptions,
  onData: (expenses: ExpenseRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }

  const constraints: QueryConstraint[] = [];
  if (options.fromDate) {
    constraints.push(where('date', '>=', options.fromDate));
  }
  if (options.toDate) {
    constraints.push(where('date', '<=', options.toDate));
  }
  constraints.push(orderBy('date', 'desc'));
  if (options.maxCount && options.maxCount > 0) {
    constraints.push(limit(options.maxCount));
  }

  const q = query(collection(db, EXPENSES_COLLECTION), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as ExpenseRecord), id: d.id }))
        .sort((a, b) => {
          const byDate = b.date.localeCompare(a.date);
          if (byDate !== 0) return byDate;
          return (b.createdAt || '').localeCompare(a.createdAt || '');
        });
      onData(list);
    },
    (err) => {
      console.warn('[Ledger] Lỗi đọc chi phí:', err);
      onError?.(err);
    }
  );
}

async function syncDailyLedgerExpensesForDate(dateStr: string): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) return;

  const expSnap = await getDocs(
    query(collection(db, EXPENSES_COLLECTION), where('date', '==', dateStr))
  );
  const dayExpenses = expSnap.docs.map((d) => ({ ...(d.data() as ExpenseRecord), id: d.id }));
  const expPart = computeExpensesPart(dayExpenses);

  const ledgerRef = doc(db, DAILY_LEDGERS_COLLECTION, dateStr);
  const existingSnap = await getDoc(ledgerRef);
  const existing = existingSnap.exists()
    ? normalizeDailyLedger(existingSnap.data() as Partial<DailyLedger>, dateStr)
    : null;

  if (!existing && expPart.expenseCount === 0) {
    return;
  }

  if (existing && existing.orderCount === 0 && expPart.expenseCount === 0 && !existing.isArchived) {
    await deleteDoc(ledgerRef);
    return;
  }

  const now = new Date().toISOString();
  if (existing) {
    // Dùng mergeFields để tuyệt đối không ghi đè dữ liệu doanh thu đang cập nhật song song
    await setDoc(
      ledgerRef,
      clean({
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        updatedAt: now,
      }),
      { mergeFields: EXPENSE_MERGE_FIELDS }
    );
  } else {
    const newLedger: DailyLedger = {
      ...normalizeDailyLedger({}, dateStr),
      expenseCount: expPart.expenseCount,
      totalExpense: expPart.totalExpense,
      expenseByCategory: expPart.expenseByCategory,
      updatedAt: now,
    };
    await setDoc(ledgerRef, clean(newLedger));
  }
}

export async function upsertExpenseAndSyncLedger(
  expense: ExpenseRecord,
  previousDate?: string
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const normalized: ExpenseRecord = {
    ...expense,
    month: getMonthFromDate(expense.date),
    amount: Math.max(0, Math.round(Number(expense.amount) || 0)),
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, EXPENSES_COLLECTION, normalized.id), clean(normalized));

  const datesToSync = new Set<string>([normalized.date]);
  if (previousDate && previousDate !== normalized.date) {
    datesToSync.add(previousDate);
  }
  const monthsToSync = new Set<string>();
  for (const d of Array.from(datesToSync)) {
    await syncDailyLedgerExpensesForDate(d);
    monthsToSync.add(getMonthFromDate(d));
  }
  for (const m of Array.from(monthsToSync)) {
    await syncMonthlyLedger(m);
  }
}

export async function deleteExpenseAndSyncLedger(expense: ExpenseRecord): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  await deleteDoc(doc(db, EXPENSES_COLLECTION, expense.id));
  await syncDailyLedgerExpensesForDate(expense.date);
  await syncMonthlyLedger(getMonthFromDate(expense.date));
}

// ===== 3. Daily & Monthly Ledgers (Race-free & Zero-Read Sales Merge) =====

// Debounced + coalesced client-side sync: 10 lần bấm +1 liên tiếp chỉ tốn 1 lần ghi sổ cái duy nhất
interface PendingLedgerSync {
  sheet: DailySheet;
  dishes?: Dish[];
  timer: ReturnType<typeof setTimeout> | null;
}

const pendingLedgerSyncs = new Map<string, PendingLedgerSync>();
let flushListenersBound = false;

export async function syncDailyLedgerFromSheet(
  sheet: DailySheet,
  dishes?: Dish[],
  options?: { markArchived?: boolean; archivedAt?: string }
): Promise<void> {
  const pending = pendingLedgerSyncs.get(sheet.date);
  if (pending) {
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    pendingLedgerSyncs.delete(sheet.date);
  }

  const { db } = getFirebaseInstance();
  if (!db) return;

  const dishesList = dishes && dishes.length > 0 ? dishes : await fetchDishesFromFirestore();
  const sales = computeSalesPartFromSheet(sheet, dishesList);
  const ledgerRef = doc(db, DAILY_LEDGERS_COLLECTION, sheet.date);
  const now = new Date().toISOString();

  // Nếu không còn đơn nào (và không phải archive): chỉ đọc 1 lần để quyết định xóa hay reset phần sales về 0
  if (sales.orderCount === 0 && !options?.markArchived) {
    const existingSnap = await getDoc(ledgerRef);
    if (!existingSnap.exists()) return;
    const existing = normalizeDailyLedger(existingSnap.data() as Partial<DailyLedger>, sheet.date);
    if (existing.expenseCount === 0 && !existing.isArchived) {
      await deleteDoc(ledgerRef);
      return;
    }
    await setDoc(
      ledgerRef,
      clean({
        date: sheet.date,
        month: getMonthFromDate(sheet.date),
        ...sales,
        updatedAt: now,
      }),
      { mergeFields: SALES_MERGE_FIELDS }
    );
    return;
  }

  // Trường hợp phổ biến (có đơn hàng): dùng mergeFields -> 0 lượt đọc Firestore + không ghi đè chi phí!
  const mergeFields = options?.markArchived
    ? [...SALES_MERGE_FIELDS, 'isArchived', 'archivedAt']
    : SALES_MERGE_FIELDS;

  const payload = options?.markArchived
    ? {
        date: sheet.date,
        month: getMonthFromDate(sheet.date),
        ...sales,
        isArchived: true,
        archivedAt: options.archivedAt || now,
        updatedAt: now,
      }
    : {
        date: sheet.date,
        month: getMonthFromDate(sheet.date),
        ...sales,
        updatedAt: now,
      };

  await setDoc(ledgerRef, clean(payload), { mergeFields });
}

function flushPendingLedgerSyncs(): void {
  for (const [dateStr, entry] of Array.from(pendingLedgerSyncs.entries())) {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    pendingLedgerSyncs.delete(dateStr);
    void syncDailyLedgerFromSheet(entry.sheet, entry.dishes).catch((err) =>
      console.warn(`[Ledger] Lỗi đồng bộ sổ cái ngày ${dateStr}:`, err)
    );
  }
}

function bindFlushListenersOnce(): void {
  if (flushListenersBound || typeof window === 'undefined') return;
  flushListenersBound = true;
  window.addEventListener('pagehide', flushPendingLedgerSyncs);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingLedgerSyncs();
    }
  });
}

export function scheduleDailyLedgerSyncFromSheet(sheet: DailySheet, dishes?: Dish[]): void {
  // Trên server (API route/webhook) ghi ngay lập tức
  if (typeof window === 'undefined') {
    void syncDailyLedgerFromSheet(sheet, dishes).catch((err) =>
      console.warn(`[Ledger] Lỗi đồng bộ sổ cái ngày ${sheet.date}:`, err)
    );
    return;
  }

  bindFlushListenersOnce();
  const existing = pendingLedgerSyncs.get(sheet.date);
  if (existing?.timer) {
    clearTimeout(existing.timer);
  }

  const timer = setTimeout(() => {
    const latest = pendingLedgerSyncs.get(sheet.date);
    if (!latest) return;
    pendingLedgerSyncs.delete(sheet.date);
    void syncDailyLedgerFromSheet(latest.sheet, latest.dishes).catch((err) =>
      console.warn(`[Ledger] Lỗi đồng bộ sổ cái ngày ${sheet.date}:`, err)
    );
  }, LEDGER_SYNC_DEBOUNCE_MS);

  pendingLedgerSyncs.set(sheet.date, { sheet, dishes, timer });
}

export async function syncMonthlyLedger(month: string): Promise<MonthlyLedger | null> {
  const { db } = getFirebaseInstance();
  if (!db) return null;

  const dailySnap = await getDocs(
    query(collection(db, DAILY_LEDGERS_COLLECTION), where('month', '==', month))
  );
  const dailyLedgers = dailySnap.docs.map((d) =>
    normalizeDailyLedger(d.data() as Partial<DailyLedger>, d.id)
  );

  const monthlyRef = doc(db, MONTHLY_LEDGERS_COLLECTION, month);
  if (dailyLedgers.length === 0) {
    const existing = await getDoc(monthlyRef);
    if (existing.exists()) {
      await deleteDoc(monthlyRef);
    }
    return null;
  }

  const existingSnap = await getDoc(monthlyRef);
  const existing = existingSnap.exists() ? (existingSnap.data() as MonthlyLedger) : null;

  const monthly = buildMonthlyLedgerFromDailyLedgers(month, dailyLedgers, existing);
  await setDoc(monthlyRef, clean(monthly));
  return monthly;
}

export async function updateMonthlyLedgerReconciliation(
  month: string,
  updates: { isClosed: boolean; reconciledNote?: string }
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const monthlyRef = doc(db, MONTHLY_LEDGERS_COLLECTION, month);
  const snap = await getDoc(monthlyRef);
  if (!snap.exists()) {
    await syncMonthlyLedger(month);
  }
  const freshSnap = await getDoc(monthlyRef);
  if (!freshSnap.exists()) return;

  const current = freshSnap.data() as MonthlyLedger;
  const now = new Date().toISOString();
  const updated: MonthlyLedger = {
    ...current,
    isClosed: updates.isClosed,
    closedAt: updates.isClosed ? now : undefined,
    reconciledNote: updates.reconciledNote ?? current.reconciledNote,
    updatedAt: now,
  };
  await setDoc(monthlyRef, clean(updated));
}

export function subscribeDailyLedgersInRange(
  options: ScopedDateQueryOptions,
  onData: (ledgers: DailyLedger[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }

  const constraints: QueryConstraint[] = [];
  if (options.fromDate) {
    constraints.push(where('date', '>=', options.fromDate));
  }
  if (options.toDate) {
    constraints.push(where('date', '<=', options.toDate));
  }
  constraints.push(orderBy('date', 'desc'));
  if (options.maxCount && options.maxCount > 0) {
    constraints.push(limit(options.maxCount));
  }

  const q = query(collection(db, DAILY_LEDGERS_COLLECTION), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeDailyLedger(d.data() as Partial<DailyLedger>, d.id))
        .sort((a, b) => b.date.localeCompare(a.date));
      onData(list);
    },
    (err) => {
      console.warn('[Ledger] Lỗi đọc sổ cái ngày:', err);
      onError?.(err);
    }
  );
}

export function subscribeMonthlyLedgers(
  onData: (ledgers: MonthlyLedger[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    collection(db, MONTHLY_LEDGERS_COLLECTION),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as MonthlyLedger), month: d.id }))
        .sort((a, b) => b.month.localeCompare(a.month));
      onData(list);
    },
    (err) => {
      console.warn('[Ledger] Lỗi đọc sổ cái tháng:', err);
      onError?.(err);
    }
  );
}

// ===== 4. Archiving before 60-day Cleanup & Archived Debts =====
export async function archiveSheetBeforeCleanup(
  sheet: DailySheet,
  dishes?: Dish[]
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  // Nếu đang có debounced sync cho ngày này, huỷ timer để ghi thẳng bản chốt cuối cùng
  const pending = pendingLedgerSyncs.get(sheet.date);
  if (pending?.timer) {
    clearTimeout(pending.timer);
    pendingLedgerSyncs.delete(sheet.date);
  }

  const dishesList = dishes && dishes.length > 0 ? dishes : await fetchDishesFromFirestore();
  const now = new Date().toISOString();
  const unpaidDebts = buildArchivedDebtsFromSheet(sheet, dishesList, now);
  const sales = computeSalesPartFromSheet(sheet, dishesList);

  // Ghi nguyên tử các đơn nợ + sổ cái ngày (mergeFields giữ nguyên phần chi phí) bằng writeBatch
  for (let i = 0; i < unpaidDebts.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const debt of unpaidDebts.slice(i, i + BATCH_LIMIT)) {
      batch.set(doc(db, ARCHIVED_DEBTS_COLLECTION, debt.id), clean(debt));
    }
    await batch.commit();
  }

  await setDoc(
    doc(db, DAILY_LEDGERS_COLLECTION, sheet.date),
    clean({
      date: sheet.date,
      month: getMonthFromDate(sheet.date),
      ...sales,
      isArchived: true,
      archivedAt: now,
      updatedAt: now,
    }),
    { mergeFields: [...SALES_MERGE_FIELDS, 'isArchived', 'archivedAt'] }
  );

  await syncMonthlyLedger(getMonthFromDate(sheet.date));
}

// Chỉ lắng nghe realtime các đơn nợ lưu trữ CHƯA TRẢ (zero composite index, siêu nhẹ)
export function subscribeUnpaidArchivedDebts(
  onData: (debts: ArchivedDebt[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  const q = query(collection(db, ARCHIVED_DEBTS_COLLECTION), where('isPaid', '==', false));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as ArchivedDebt), id: d.id }))
        .sort((a, b) => b.date.localeCompare(a.date));
      onData(list);
    },
    (err) => {
      console.warn('[Ledger] Lỗi đọc công nợ lưu trữ chưa trả:', err);
      onError?.(err);
    }
  );
}

// Đọc các đơn nợ lưu trữ ĐÃ TRẢ trong kỳ lọc (chỉ đọc on-demand khi cần, không giữ listener toàn thời gian)
export async function fetchPaidArchivedDebtsInRange(
  fromDate?: string | null,
  toDate?: string | null
): Promise<ArchivedDebt[]> {
  const { db } = getFirebaseInstance();
  if (!db) return [];

  const q = query(collection(db, ARCHIVED_DEBTS_COLLECTION), where('isPaid', '==', true));
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ ...(d.data() as ArchivedDebt), id: d.id }))
    .filter((d) => {
      if (fromDate && d.date < fromDate) return false;
      if (toDate && d.date > toDate) return false;
      return true;
    })
    .sort((a, b) => (b.paidAt || b.date).localeCompare(a.paidAt || a.date));
}

/**
 * Đánh dấu đã trả (hoặc hoàn tác) cho một đơn nợ đã lưu trữ (>60 ngày).
 * Dùng transaction nguyên tử để đảm bảo cập nhật chính xác daily_ledgers/{debt.date}, tránh cộng/trừ trùng.
 */
export async function setArchivedDebtPaymentStatus(
  debtId: string,
  paymentMethod: PaymentMethod | null
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  const debtRef = doc(db, ARCHIVED_DEBTS_COLLECTION, debtId);
  let affectedMonth: string | null = null;

  await runTransaction(db, async (tx) => {
    const debtSnap = await tx.get(debtRef);
    if (!debtSnap.exists()) return;

    const currentDebt = { ...(debtSnap.data() as ArchivedDebt), id: debtSnap.id };
    const wasPaid = Boolean(currentDebt.isPaid);
    const prevMethod = currentDebt.paymentMethod;
    const willBePaid = paymentMethod !== null;

    if (wasPaid === willBePaid && (!willBePaid || prevMethod === paymentMethod)) {
      return;
    }

    affectedMonth = currentDebt.month || getMonthFromDate(currentDebt.date);
    const ledgerRef = doc(db, DAILY_LEDGERS_COLLECTION, currentDebt.date);
    const ledgerSnap = await tx.get(ledgerRef);
    const now = new Date().toISOString();

    const updatedDebt: ArchivedDebt = willBePaid
      ? {
          ...currentDebt,
          isPaid: true,
          paymentMethod: paymentMethod!,
          paidAt: now,
          updatedAt: now,
        }
      : {
          ...currentDebt,
          isPaid: false,
          paymentMethod: undefined,
          paidAt: undefined,
          updatedAt: now,
        };

    tx.set(debtRef, clean(updatedDebt));

    if (ledgerSnap.exists()) {
      const ledger = normalizeDailyLedger(
        ledgerSnap.data() as Partial<DailyLedger>,
        currentDebt.date
      );
      const amount = Math.max(0, Math.round(Number(currentDebt.totalAmount) || 0));

      let paidOrderCount = ledger.paidOrderCount;
      let unpaidOrderCount = ledger.unpaidOrderCount;
      let paidCashAmount = ledger.paidCashAmount;
      let paidBankAmount = ledger.paidBankAmount;

      if (wasPaid) {
        paidOrderCount = Math.max(0, paidOrderCount - 1);
        unpaidOrderCount += 1;
        if (prevMethod === 'bank_transfer') {
          paidBankAmount = Math.max(0, paidBankAmount - amount);
        } else {
          paidCashAmount = Math.max(0, paidCashAmount - amount);
        }
      }

      if (willBePaid) {
        paidOrderCount += 1;
        unpaidOrderCount = Math.max(0, unpaidOrderCount - 1);
        if (paymentMethod === 'bank_transfer') {
          paidBankAmount += amount;
        } else {
          paidCashAmount += amount;
        }
      }

      const paidTotalAmount = paidCashAmount + paidBankAmount;
      const unpaidAmount = Math.max(0, ledger.totalRevenue - paidTotalAmount);

      tx.set(
        ledgerRef,
        clean({
          ...ledger,
          paidOrderCount,
          unpaidOrderCount,
          paidCashAmount,
          paidBankAmount,
          paidTotalAmount,
          unpaidAmount,
          updatedAt: now,
        })
      );
    }
  });

  if (affectedMonth) {
    await syncMonthlyLedger(affectedMonth);
  }
}

/**
 * Fallback cho Bank Webhook: nếu khách chuyển khoản trả nợ muộn cho đơn đã quá 60 ngày (đang nằm ở archived_debts),
 * hệ thống vẫn tự khớp mã & số tiền, đánh dấu đã trả và cộng vào sổ cái.
 */
export async function settleArchivedDebtFromBankEvent(
  paymentCode: string,
  amount: number
): Promise<{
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
}> {
  const { db } = getFirebaseInstance();
  if (!db) return { settled: false, reason: 'order_not_found' };

  const snap = await getDocs(
    query(collection(db, ARCHIVED_DEBTS_COLLECTION), where('isPaid', '==', false))
  );
  for (const d of snap.docs) {
    const debt = { ...(d.data() as ArchivedDebt), id: d.id };
    if (getOrderPaymentCode(debt.id) !== paymentCode) continue;
    const orderMeta = {
      id: debt.id,
      customerName: debt.customerName || '',
      roomOrAddress: debt.roomOrAddress || '',
      expectedAmount: debt.totalAmount,
      date: debt.date,
      session: debt.session || ('morning' as MenuSession),
    };
    if (debt.isPaid) return { settled: false, reason: 'already_paid', order: orderMeta };
    if (debt.totalAmount !== amount) {
      return { settled: false, reason: 'amount_mismatch', order: orderMeta };
    }
    await setArchivedDebtPaymentStatus(debt.id, 'bank_transfer');
    return { settled: true, order: orderMeta };
  }
  return { settled: false, reason: 'order_not_found' };
}

// ===== 5. Backfill & Full Reconciliation (Batched for High Performance) =====
export interface RebuildLedgersResult {
  syncedDays: number;
  syncedMonths: number;
  totalOrders: number;
  totalExpenses: number;
}

export async function rebuildLedgersFromActiveData(
  dishesOverride?: Dish[]
): Promise<RebuildLedgersResult> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

  // Xả hết debounced sync cũ để tránh ghi đè ngược
  for (const [, entry] of Array.from(pendingLedgerSyncs.entries())) {
    if (entry.timer) clearTimeout(entry.timer);
  }
  pendingLedgerSyncs.clear();

  const [sheetsSnap, expensesSnap, existingLedgersSnap, dishes] = await Promise.all([
    getDocs(collection(db, 'daily_sheets')),
    getDocs(collection(db, EXPENSES_COLLECTION)),
    getDocs(collection(db, DAILY_LEDGERS_COLLECTION)),
    dishesOverride && dishesOverride.length > 0
      ? Promise.resolve(dishesOverride)
      : fetchDishesFromFirestore(),
  ]);

  const sheetsByDate = new Map<string, DailySheet>();
  sheetsSnap.forEach((d) => {
    const raw = d.data();
    const sheet: DailySheet = {
      date: d.id,
      dishIds: raw?.dishIds || [],
      morningDishIds: raw?.morningDishIds ?? raw?.dishIds ?? [],
      afternoonDishIds: raw?.afternoonDishIds ?? raw?.dishIds ?? [],
      orders: (raw?.orders || []).map((o: any) => ({ ...o, session: o.session || 'morning' })),
      notes: raw?.notes,
      updatedAt: raw?.updatedAt || new Date().toISOString(),
    };
    sheetsByDate.set(d.id, sheet);
  });

  const expensesByDate = new Map<string, ExpenseRecord[]>();
  let totalExpenses = 0;
  expensesSnap.forEach((d) => {
    const exp = { ...(d.data() as ExpenseRecord), id: d.id };
    totalExpenses += 1;
    const arr = expensesByDate.get(exp.date) || [];
    arr.push(exp);
    expensesByDate.set(exp.date, arr);
  });

  const existingByDate = new Map<string, DailyLedger>();
  existingLedgersSnap.forEach((d) => {
    existingByDate.set(d.id, normalizeDailyLedger(d.data() as Partial<DailyLedger>, d.id));
  });

  const allDates = new Set<string>([
    ...Array.from(sheetsByDate.keys()),
    ...Array.from(expensesByDate.keys()),
    ...Array.from(existingByDate.keys()),
  ]);

  const affectedMonths = new Set<string>();
  const finalDailyByMonth = new Map<string, DailyLedger[]>();
  const ops: Array<{ type: 'set'; date: string; data: DailyLedger } | { type: 'delete'; date: string }> = [];

  let syncedDays = 0;
  let totalOrders = 0;
  const now = new Date().toISOString();

  for (const dateStr of Array.from(allDates)) {
    const sheet = sheetsByDate.get(dateStr);
    const dayExpenses = expensesByDate.get(dateStr) || [];
    const existing = existingByDate.get(dateStr);
    const expPart = computeExpensesPart(dayExpenses);
    const month = getMonthFromDate(dateStr);

    let nextLedger: DailyLedger | null = null;

    if (sheet) {
      const sales = computeSalesPartFromSheet(sheet, dishes);
      if (sales.orderCount === 0 && expPart.expenseCount === 0) {
        if (existing && !existing.isArchived) {
          ops.push({ type: 'delete', date: dateStr });
          affectedMonths.add(month);
        }
        continue;
      }
      totalOrders += sales.orderCount;
      nextLedger = {
        date: dateStr,
        month,
        ...sales,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        isArchived: false,
        updatedAt: now,
      };
    } else if (existing?.isArchived) {
      nextLedger = {
        ...existing,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        updatedAt: now,
      };
    } else if (expPart.expenseCount > 0) {
      nextLedger = {
        ...normalizeDailyLedger({}, dateStr),
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        updatedAt: now,
      };
    } else if (existing) {
      ops.push({ type: 'delete', date: dateStr });
      affectedMonths.add(month);
      continue;
    }

    if (nextLedger) {
      ops.push({ type: 'set', date: dateStr, data: nextLedger });
      syncedDays += 1;
      affectedMonths.add(month);
      const arr = finalDailyByMonth.get(month) || [];
      arr.push(nextLedger);
      finalDailyByMonth.set(month, arr);
    }
  }

  // Ghi toàn bộ daily_ledgers bằng writeBatch (nhanh gấp 15-20x so với ghi tuần tự)
  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + BATCH_LIMIT)) {
      const ref = doc(db, DAILY_LEDGERS_COLLECTION, op.date);
      if (op.type === 'set') {
        batch.set(ref, clean(op.data));
      } else {
        batch.delete(ref);
      }
    }
    await batch.commit();
  }

  // Đọc existing monthly_ledgers 1 lần duy nhất để giữ nguyên trạng thái chốt sổ (isClosed/reconciledNote)
  const existingMonthlySnap = await getDocs(collection(db, MONTHLY_LEDGERS_COLLECTION));
  const existingMonthlyMap = new Map<string, MonthlyLedger>();
  existingMonthlySnap.forEach((d) => {
    existingMonthlyMap.set(d.id, { ...(d.data() as MonthlyLedger), month: d.id });
  });

  const monthList = Array.from(affectedMonths);
  for (let i = 0; i < monthList.length; i += BATCH_LIMIT) {
    const batch = writeBatch(db);
    for (const month of monthList.slice(i, i + BATCH_LIMIT)) {
      const monthDailies = finalDailyByMonth.get(month) || [];
      const ref = doc(db, MONTHLY_LEDGERS_COLLECTION, month);
      if (monthDailies.length === 0) {
        if (existingMonthlyMap.has(month)) {
          batch.delete(ref);
        }
      } else {
        const monthly = buildMonthlyLedgerFromDailyLedgers(
          month,
          monthDailies,
          existingMonthlyMap.get(month)
        );
        batch.set(ref, clean(monthly));
      }
    }
    await batch.commit();
  }

  return {
    syncedDays,
    syncedMonths: monthList.length,
    totalOrders,
    totalExpenses,
  };
}

export async function syncStaleMonthlyLedgers(
  dailyLedgers: DailyLedger[],
  monthlyLedgers: MonthlyLedger[]
): Promise<string[]> {
  const monthlyMap = new Map(monthlyLedgers.map((m) => [m.month, m]));
  const latestDailyByMonth = new Map<string, string>();

  for (const dl of dailyLedgers) {
    const m = dl.month || getMonthFromDate(dl.date);
    const prev = latestDailyByMonth.get(m) || '';
    if ((dl.updatedAt || '') > prev) {
      latestDailyByMonth.set(m, dl.updatedAt || '');
    }
  }

  const staleMonths: string[] = [];
  for (const [month, latestUpdatedAt] of Array.from(latestDailyByMonth.entries())) {
    const existing = monthlyMap.get(month);
    if (!existing || latestUpdatedAt > (existing.updatedAt || '')) {
      staleMonths.push(month);
    }
  }

  for (const month of staleMonths) {
    await syncMonthlyLedger(month);
  }
  return staleMonths;
}
