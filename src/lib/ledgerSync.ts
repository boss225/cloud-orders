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
  runTransaction,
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
  MonthlyLedger,
  PaymentMethod,
} from '@/types';
import {
  calculateOrderTotal,
  isSampleOrderId,
  roundQuantity,
} from '@/lib/utils';

export const EXPENSE_CATEGORIES_DOC = 'expense_categories';
export const EXPENSES_COLLECTION = 'expenses';
export const DAILY_LEDGERS_COLLECTION = 'daily_ledgers';
export const MONTHLY_LEDGERS_COLLECTION = 'monthly_ledgers';
export const ARCHIVED_DEBTS_COLLECTION = 'archived_debts';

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
    if (dl.orderCount > 0 || dl.expenseCount > 0) {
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
      const list = snap.exists() && Array.isArray(data?.categories)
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

// ===== 2. Expenses (expenses collection) =====
export function subscribeExpenses(
  onData: (expenses: ExpenseRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  const q = query(collection(db, EXPENSES_COLLECTION), orderBy('date', 'desc'));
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
  const existing = existingSnap.exists() ? (existingSnap.data() as DailyLedger) : null;

  if (!existing && expPart.expenseCount === 0) {
    return;
  }

  if (existing && existing.orderCount === 0 && expPart.expenseCount === 0 && !existing.isArchived) {
    await deleteDoc(ledgerRef);
    return;
  }

  const now = new Date().toISOString();
  const nextLedger: DailyLedger = existing
    ? {
        ...existing,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        updatedAt: now,
      }
    : {
        date: dateStr,
        month: getMonthFromDate(dateStr),
        orderCount: 0,
        morningOrderCount: 0,
        afternoonOrderCount: 0,
        subtotalRevenue: 0,
        totalShipping: 0,
        totalDiscount: 0,
        totalRevenue: 0,
        paidOrderCount: 0,
        unpaidOrderCount: 0,
        paidCashAmount: 0,
        paidBankAmount: 0,
        paidTotalAmount: 0,
        unpaidAmount: 0,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        dishStats: {},
        isArchived: false,
        updatedAt: now,
      };

  await setDoc(ledgerRef, clean(nextLedger));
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

// ===== 3. Daily & Monthly Ledgers =====
export async function syncDailyLedgerFromSheet(
  sheet: DailySheet,
  dishes?: Dish[],
  options?: { markArchived?: boolean; archivedAt?: string }
): Promise<void> {
  const { db } = getFirebaseInstance();
  if (!db) return;

  const dishesList = dishes && dishes.length > 0 ? dishes : await fetchDishesFromFirestore();
  const sales = computeSalesPartFromSheet(sheet, dishesList);

  const ledgerRef = doc(db, DAILY_LEDGERS_COLLECTION, sheet.date);
  const existingSnap = await getDoc(ledgerRef);
  const existing = existingSnap.exists() ? (existingSnap.data() as DailyLedger) : null;

  const expenseCount = existing?.expenseCount ?? 0;
  const totalExpense = existing?.totalExpense ?? 0;
  const expenseByCategory = existing?.expenseByCategory ?? {};
  const isArchived = options?.markArchived ? true : (existing?.isArchived ?? false);

  if (sales.orderCount === 0 && expenseCount === 0 && !isArchived) {
    if (existingSnap.exists()) {
      await deleteDoc(ledgerRef);
    }
    return;
  }

  const now = new Date().toISOString();
  const nextLedger: DailyLedger = {
    date: sheet.date,
    month: getMonthFromDate(sheet.date),
    ...sales,
    expenseCount,
    totalExpense,
    expenseByCategory,
    isArchived,
    archivedAt: options?.markArchived ? (options.archivedAt || now) : existing?.archivedAt,
    updatedAt: now,
  };

  await setDoc(ledgerRef, clean(nextLedger));
}

export async function syncMonthlyLedger(month: string): Promise<MonthlyLedger | null> {
  const { db } = getFirebaseInstance();
  if (!db) return null;

  const dailySnap = await getDocs(
    query(collection(db, DAILY_LEDGERS_COLLECTION), where('month', '==', month))
  );
  const dailyLedgers = dailySnap.docs.map((d) => ({ ...(d.data() as DailyLedger), date: d.id }));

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

export function subscribeDailyLedgers(
  onData: (ledgers: DailyLedger[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    collection(db, DAILY_LEDGERS_COLLECTION),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as DailyLedger), date: d.id }))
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

  const dishesList = dishes && dishes.length > 0 ? dishes : await fetchDishesFromFirestore();
  const now = new Date().toISOString();

  // 1. Lưu riêng các đơn chưa thanh toán sang archived_debts để không bao giờ mất công nợ
  const unpaidDebts = buildArchivedDebtsFromSheet(sheet, dishesList, now);
  for (const debt of unpaidDebts) {
    await setDoc(doc(db, ARCHIVED_DEBTS_COLLECTION, debt.id), clean(debt));
  }

  // 2. Chốt số liệu cuối cùng vào daily_ledgers (đánh dấu isArchived = true)
  await syncDailyLedgerFromSheet(sheet, dishesList, {
    markArchived: true,
    archivedAt: now,
  });

  // 3. Cập nhật monthly_ledgers của tháng tương ứng
  await syncMonthlyLedger(getMonthFromDate(sheet.date));
}

export function subscribeArchivedDebts(
  onData: (debts: ArchivedDebt[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db } = getFirebaseInstance();
  if (!db) {
    onError?.(new Error('Firebase chưa được cấu hình'));
    return () => {};
  }
  return onSnapshot(
    collection(db, ARCHIVED_DEBTS_COLLECTION),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as ArchivedDebt), id: d.id }))
        .sort((a, b) => b.date.localeCompare(a.date));
      onData(list);
    },
    (err) => {
      console.warn('[Ledger] Lỗi đọc công nợ lưu trữ:', err);
      onError?.(err);
    }
  );
}

/**
 * Đánh dấu đã trả (hoặc hoàn tác) cho một đơn nợ đã lưu trữ (>60 ngày).
 * Dùng transaction để đảm bảo cập nhật chính xác daily_ledgers/{debt.date}, tránh cộng/trừ trùng.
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
      const ledger = ledgerSnap.data() as DailyLedger;
      const amount = Math.max(0, Math.round(Number(currentDebt.totalAmount) || 0));

      let paidOrderCount = ledger.paidOrderCount || 0;
      let unpaidOrderCount = ledger.unpaidOrderCount || 0;
      let paidCashAmount = ledger.paidCashAmount || 0;
      let paidBankAmount = ledger.paidBankAmount || 0;

      // Gỡ trạng thái cũ trước
      if (wasPaid) {
        paidOrderCount = Math.max(0, paidOrderCount - 1);
        unpaidOrderCount += 1;
        if (prevMethod === 'bank_transfer') {
          paidBankAmount = Math.max(0, paidBankAmount - amount);
        } else {
          paidCashAmount = Math.max(0, paidCashAmount - amount);
        }
      }

      // Áp dụng trạng thái mới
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
      const unpaidAmount = Math.max(0, (ledger.totalRevenue || 0) - paidTotalAmount);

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

// ===== 5. Backfill & Full Reconciliation =====
export interface RebuildLedgersResult {
  syncedDays: number;
  syncedMonths: number;
  totalOrders: number;
  totalExpenses: number;
}

/**
 * Quét toàn bộ daily_sheets (<=60 ngày) + expenses để đồng bộ lại daily_ledgers và monthly_ledgers.
 * Bảo toàn nguyên vẹn phần doanh thu của các daily_ledgers đã lưu trữ (isArchived = true).
 */
export async function rebuildLedgersFromActiveData(
  dishesOverride?: Dish[]
): Promise<RebuildLedgersResult> {
  const { db } = getFirebaseInstance();
  if (!db) throw new Error('Firebase chưa được cấu hình');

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
    existingByDate.set(d.id, { ...(d.data() as DailyLedger), date: d.id });
  });

  const allDates = new Set<string>([
    ...Array.from(sheetsByDate.keys()),
    ...Array.from(expensesByDate.keys()),
    ...Array.from(existingByDate.keys()),
  ]);

  const affectedMonths = new Set<string>();
  let syncedDays = 0;
  let totalOrders = 0;
  const now = new Date().toISOString();

  for (const dateStr of Array.from(allDates)) {
    const sheet = sheetsByDate.get(dateStr);
    const dayExpenses = expensesByDate.get(dateStr) || [];
    const existing = existingByDate.get(dateStr);
    const expPart = computeExpensesPart(dayExpenses);
    const month = getMonthFromDate(dateStr);

    if (sheet) {
      const sales = computeSalesPartFromSheet(sheet, dishes);
      if (sales.orderCount === 0 && expPart.expenseCount === 0) {
        if (existing && !existing.isArchived) {
          await deleteDoc(doc(db, DAILY_LEDGERS_COLLECTION, dateStr));
          affectedMonths.add(month);
        }
        continue;
      }
      totalOrders += sales.orderCount;
      const nextLedger: DailyLedger = {
        date: dateStr,
        month,
        ...sales,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        isArchived: false,
        updatedAt: now,
      };
      await setDoc(doc(db, DAILY_LEDGERS_COLLECTION, dateStr), clean(nextLedger));
      syncedDays += 1;
      affectedMonths.add(month);
    } else if (existing?.isArchived) {
      // Bảo toàn doanh thu lịch sử đã lưu trữ, chỉ cập nhật lại phần chi phí của ngày đó
      const nextLedger: DailyLedger = {
        ...existing,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        updatedAt: now,
      };
      await setDoc(doc(db, DAILY_LEDGERS_COLLECTION, dateStr), clean(nextLedger));
      syncedDays += 1;
      affectedMonths.add(month);
    } else if (expPart.expenseCount > 0) {
      // Ngày chỉ có chi phí, không có đơn bán
      const nextLedger: DailyLedger = {
        date: dateStr,
        month,
        orderCount: 0,
        morningOrderCount: 0,
        afternoonOrderCount: 0,
        subtotalRevenue: 0,
        totalShipping: 0,
        totalDiscount: 0,
        totalRevenue: 0,
        paidOrderCount: 0,
        unpaidOrderCount: 0,
        paidCashAmount: 0,
        paidBankAmount: 0,
        paidTotalAmount: 0,
        unpaidAmount: 0,
        expenseCount: expPart.expenseCount,
        totalExpense: expPart.totalExpense,
        expenseByCategory: expPart.expenseByCategory,
        dishStats: {},
        isArchived: false,
        updatedAt: now,
      };
      await setDoc(doc(db, DAILY_LEDGERS_COLLECTION, dateStr), clean(nextLedger));
      syncedDays += 1;
      affectedMonths.add(month);
    } else if (existing) {
      await deleteDoc(doc(db, DAILY_LEDGERS_COLLECTION, dateStr));
      affectedMonths.add(month);
    }
  }

  let syncedMonths = 0;
  for (const month of Array.from(affectedMonths)) {
    await syncMonthlyLedger(month);
    syncedMonths += 1;
  }

  return {
    syncedDays,
    syncedMonths,
    totalOrders,
    totalExpenses,
  };
}

/**
 * Tìm các tháng có daily_ledgers mới hơn monthly_ledgers tương ứng và tự động cập nhật lại.
 */
export async function syncStaleMonthlyLedgers(
  dailyLedgers: DailyLedger[],
  monthlyLedgers: MonthlyLedger[]
): Promise<string[]> {
  const monthlyMap = new Map(monthlyLedgers.map((m) => [m.month, m]));
  const latestDailyByMonth = new Map<string, { latestUpdatedAt: string; count: number }>();

  for (const dl of dailyLedgers) {
    const m = dl.month || getMonthFromDate(dl.date);
    const prev = latestDailyByMonth.get(m);
    if (!prev) {
      latestDailyByMonth.set(m, { latestUpdatedAt: dl.updatedAt || '', count: 1 });
    } else {
      prev.count += 1;
      if ((dl.updatedAt || '') > prev.latestUpdatedAt) {
        prev.latestUpdatedAt = dl.updatedAt || '';
      }
    }
  }

  const staleMonths: string[] = [];
  for (const [month, info] of Array.from(latestDailyByMonth.entries())) {
    const existing = monthlyMap.get(month);
    if (!existing || info.latestUpdatedAt > (existing.updatedAt || '')) {
      staleMonths.push(month);
    }
  }

  for (const month of staleMonths) {
    await syncMonthlyLedger(month);
  }
  return staleMonths;
}
