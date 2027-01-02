'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Wallet,
  ReceiptText,
  BookOpenCheck,
  CalendarRange,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOrder } from '@/context/OrderContext';
import {
  ArchivedDebt,
  DailyDishStat,
  DailyExpenseCategoryStat,
  DailyLedger,
  ExpenseCategoryItem,
  ExpenseRecord,
  MonthlyLedger,
  PaymentMethod,
} from '@/types';
import {
  buildMonthlyLedgerFromDailyLedgers,
  computeExpensesPart,
  computeSalesPartFromSheet,
  deleteExpenseAndSyncLedger,
  EXPENSE_COLOR_PALETTE,
  fetchPaidArchivedDebtsInRange,
  getMonthFromDate,
  mergeDishStats,
  mergeExpenseCategoryStats,
  rebuildLedgersFromActiveData,
  saveExpenseCategoriesToFirestore,
  setArchivedDebtPaymentStatus,
  subscribeDailyLedgersInRange,
  subscribeExpenseCategories,
  subscribeExpensesInRange,
  subscribeMonthlyLedgers,
  subscribeUnpaidArchivedDebts,
  syncStaleMonthlyLedgers,
  updateMonthlyLedgerReconciliation,
  upsertExpenseAndSyncLedger,
} from '@/lib/ledgerSync';
import { financeCache, makeRangeCacheKey } from '@/lib/financeCache';
import {
  calculateOrderTotal,
  formatQuantity,
  getTodayString,
  isSampleOrderId,
  roundQuantity,
} from '@/lib/utils';
import PaymentBillModal from '@/components/PaymentBillModal';
import MergedPaymentBillModal from '@/components/MergedPaymentBillModal';
import { markMergedBillPaymentInFirestore } from '@/lib/firestoreSync';
import {
  archivedDebtToMergeableItem,
  buildMergedBillSummary,
  getAllDeliveredUnpaidOrders,
  MergeableOrderItem,
  sheetOrderToMergeableItem,
} from '@/lib/mergedBill';
import OverviewTab, { FinanceOrderEntry } from '@/components/finance/OverviewTab';
import ExpensesTab from '@/components/finance/ExpensesTab';
import DebtsTab from '@/components/finance/DebtsTab';
import LedgerTab, { LedgerSubSection } from '@/components/finance/LedgerTab';
import ExpenseModal from '@/components/finance/ExpenseModal';
import ExpenseCategoryManagerModal from '@/components/finance/ExpenseCategoryManagerModal';
import ArchivedDebtDetailModal from '@/components/finance/ArchivedDebtDetailModal';
import {
  buildChartBuckets,
  FinancePeriodPreset,
  formatVnd,
  isDateInRange,
  PeriodFilterState,
  removeVietnameseTones,
  resolvePeriodRange,
} from '@/components/finance/financeHelpers';

type FinanceTab = 'overview' | 'expenses' | 'debts' | 'ledger';

const DEFAULT_ALL_TIME_EXPENSE_LIMIT = 200;
const DEFAULT_ALL_TIME_DAILY_LIMIT = 90;
const SCOPED_EXPENSE_LIMIT = 500;

interface FinanceToastState {
  msg: string;
  undoLabel?: string;
  onUndo?: () => Promise<void>;
}

export default function FinancePage() {
  const router = useRouter();
  const { isLoggedIn, isAdmin, isAuthLoading } = useAuth();
  const {
    dishes,
    allDailySheets,
    setSelectedDate,
    updateOrderInSheet,
    setOrderPaymentStatus,
    setMultipleOrdersPaymentStatus,
  } = useOrder();

  const canAccessAdminData = isLoggedIn && isAdmin;

  // UI states
  const [activeTab, setActiveTab] = useState<FinanceTab>('overview');
  const [ledgerSection, setLedgerSection] = useState<LedgerSubSection>('dishes');
  const [period, setPeriod] = useState<PeriodFilterState>(() => {
    const today = getTodayString();
    return {
      preset: 'this_month',
      customMonth: today.slice(0, 7),
      customFrom: `${today.slice(0, 7)}-01`,
      customTo: today,
    };
  });
  const [isCustomPickerOpen, setIsCustomPickerOpen] = useState(false);
  const [allTimeExpenseLimit, setAllTimeExpenseLimit] = useState(DEFAULT_ALL_TIME_EXPENSE_LIMIT);
  const [allTimeDailyLimit, setAllTimeDailyLimit] = useState(DEFAULT_ALL_TIME_DAILY_LIMIT);

  const resolvedRange = useMemo(() => resolvePeriodRange(period), [period]);
  const isAllTime = !resolvedRange.fromDate && !resolvedRange.toDate;
  const effectiveExpenseLimit = isAllTime ? allTimeExpenseLimit : SCOPED_EXPENSE_LIMIT;
  const effectiveDailyLimit = isAllTime ? allTimeDailyLimit : undefined;
  const expenseCacheKey = makeRangeCacheKey(
    resolvedRange.fromDate,
    resolvedRange.toDate,
    effectiveExpenseLimit
  );
  const dailyCacheKey = makeRangeCacheKey(
    resolvedRange.fromDate,
    resolvedRange.toDate,
    effectiveDailyLimit
  );

  // Hydrate immediately from SWR cache (0ms render on navigation back!)
  const [categories, setCategories] = useState<ExpenseCategoryItem[]>(
    () => financeCache.getCategories() ?? []
  );
  const [expenses, setExpenses] = useState<ExpenseRecord[]>(
    () => financeCache.getExpenses(expenseCacheKey) ?? []
  );
  const [storedDailyLedgers, setStoredDailyLedgers] = useState<DailyLedger[]>(
    () => financeCache.getDailyLedgers(dailyCacheKey) ?? []
  );
  const [storedMonthlyLedgers, setStoredMonthlyLedgers] = useState<MonthlyLedger[]>(
    () => financeCache.getMonthlyLedgers() ?? []
  );
  const [unpaidArchivedDebts, setUnpaidArchivedDebts] = useState<ArchivedDebt[]>(
    () => financeCache.getUnpaidArchivedDebts() ?? []
  );
  const [paidArchivedDebts, setPaidArchivedDebts] = useState<ArchivedDebt[]>([]);
  const [isLoadingFinance, setIsLoadingFinance] = useState<boolean>(
    () => !financeCache.getMonthlyLedgers() && !financeCache.getDailyLedgers(dailyCacheKey)
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  // Modals & action busy states
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);
  const [isCatManagerOpen, setIsCatManagerOpen] = useState(false);
  const [billTarget, setBillTarget] = useState<{ date: string; orderId: string } | null>(null);
  const [mergedBillTargets, setMergedBillTargets] = useState<
    Array<{ source: 'sheet' | 'archived'; date: string; orderId: string }> | null
  >(null);
  const [selectedArchivedDebt, setSelectedArchivedDebt] = useState<ArchivedDebt | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [isBulkBusy, setIsBulkBusy] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [toast, setToast] = useState<FinanceToastState | null>(null);

  const syncedStaleOnceRef = useRef(false);

  const showToast = useCallback((msg: string, options?: Omit<FinanceToastState, 'msg'>) => {
    setToast({ msg, ...options });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const duration = toast.onUndo ? 6500 : 4000;
    const t = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(t);
  }, [toast]);

  // 1. Static / lightweight global subscriptions (categories, monthly_ledgers, unpaid archived_debts)
  useEffect(() => {
    if (isAuthLoading) return;
    if (!canAccessAdminData) {
      financeCache.clearAll();
      setCategories([]);
      setExpenses([]);
      setStoredDailyLedgers([]);
      setStoredMonthlyLedgers([]);
      setUnpaidArchivedDebts([]);
      setPaidArchivedDebts([]);
      setIsLoadingFinance(false);
      return;
    }

    const onErr = (err: Error) => {
      setLoadError(err.message || 'Không thể tải dữ liệu Thu chi từ Firebase');
      setIsLoadingFinance(false);
    };

    const unsubCats = subscribeExpenseCategories((data) => {
      financeCache.setCategories(data);
      setCategories(data);
    }, onErr);

    const unsubMonthly = subscribeMonthlyLedgers((data) => {
      financeCache.setMonthlyLedgers(data);
      setStoredMonthlyLedgers(data);
      setIsLoadingFinance(false);
    }, onErr);

    const unsubUnpaidDebts = subscribeUnpaidArchivedDebts((data) => {
      financeCache.setUnpaidArchivedDebts(data);
      setUnpaidArchivedDebts(data);
    }, onErr);

    return () => {
      unsubCats();
      unsubMonthly();
      unsubUnpaidDebts();
    };
  }, [isAuthLoading, canAccessAdminData]);

  // 2. Period-scoped subscriptions (expenses + daily_ledgers) — tiết kiệm >90% lượt đọc Firestore
  useEffect(() => {
    if (isAuthLoading || !canAccessAdminData) return;

    const cachedExp = financeCache.getExpenses(expenseCacheKey);
    const cachedDaily = financeCache.getDailyLedgers(dailyCacheKey);
    if (cachedExp) setExpenses(cachedExp);
    if (cachedDaily) setStoredDailyLedgers(cachedDaily);

    const hasWarmData = Boolean(cachedExp || cachedDaily || financeCache.getMonthlyLedgers());
    if (!hasWarmData) {
      setIsLoadingFinance(true);
    }
    setLoadError(null);

    const onErr = (err: Error) => {
      setLoadError(err.message || 'Không thể tải dữ liệu kỳ này từ Firebase');
      setIsLoadingFinance(false);
    };

    const unsubExp = subscribeExpensesInRange(
      {
        fromDate: resolvedRange.fromDate,
        toDate: resolvedRange.toDate,
        maxCount: effectiveExpenseLimit,
      },
      (data) => {
        financeCache.setExpenses(expenseCacheKey, data);
        setExpenses(data);
        setIsLoadingFinance(false);
      },
      onErr
    );

    const unsubDaily = subscribeDailyLedgersInRange(
      {
        fromDate: resolvedRange.fromDate,
        toDate: resolvedRange.toDate,
        maxCount: effectiveDailyLimit,
      },
      (data) => {
        financeCache.setDailyLedgers(dailyCacheKey, data);
        setStoredDailyLedgers(data);
        setIsLoadingFinance(false);
      },
      onErr
    );

    return () => {
      unsubExp();
      unsubDaily();
    };
  }, [
    isAuthLoading,
    canAccessAdminData,
    resolvedRange.fromDate,
    resolvedRange.toDate,
    effectiveExpenseLimit,
    effectiveDailyLimit,
    expenseCacheKey,
    dailyCacheKey,
  ]);

  // 3. On-demand load paid archived debts (>60d) ONLY when viewing Công nợ tab
  useEffect(() => {
    if (!canAccessAdminData || activeTab !== 'debts') return;
    const key = makeRangeCacheKey(resolvedRange.fromDate, resolvedRange.toDate);
    const cached = financeCache.getPaidArchivedDebts(key);
    if (cached) {
      setPaidArchivedDebts(cached);
      return;
    }

    let cancelled = false;
    fetchPaidArchivedDebtsInRange(resolvedRange.fromDate, resolvedRange.toDate)
      .then((data) => {
        if (cancelled) return;
        financeCache.setPaidArchivedDebts(key, data);
        setPaidArchivedDebts(data);
      })
      .catch((err) => console.warn('[Ledger] Lỗi tải đơn lưu trữ đã trả:', err));

    return () => {
      cancelled = true;
    };
  }, [canAccessAdminData, activeTab, resolvedRange.fromDate, resolvedRange.toDate]);

  // Auto-sync stale monthly_ledgers once per session when daily_ledgers are newer
  useEffect(() => {
    if (!canAccessAdminData || syncedStaleOnceRef.current) return;
    if (storedDailyLedgers.length === 0) return;
    syncedStaleOnceRef.current = true;
    syncStaleMonthlyLedgers(storedDailyLedgers, storedMonthlyLedgers).catch((err) =>
      console.warn('[Ledger] Auto sync monthly ledgers warning:', err)
    );
  }, [canAccessAdminData, storedDailyLedgers, storedMonthlyLedgers]);

  // Active sheet dates set (<= 60 days)
  const activeSheetDates = useMemo(() => {
    return new Set(
      allDailySheets
        .filter((s) => s.orders && s.orders.some((o) => !isSampleOrderId(o.id)))
        .map((s) => s.date)
    );
  }, [allDailySheets]);

  // Detect unsynced active sales dates within the currently loaded daily window
  const unsyncedActiveDatesCount = useMemo(() => {
    const storedSet = new Set(storedDailyLedgers.map((l) => l.date));
    let missing = 0;
    for (const d of Array.from(activeSheetDates)) {
      if (!isDateInRange(d, resolvedRange.fromDate, resolvedRange.toDate)) continue;
      if (!storedSet.has(d)) missing += 1;
    }
    return missing;
  }, [activeSheetDates, storedDailyLedgers, resolvedRange.fromDate, resolvedRange.toDate]);

  // Merge live 60-day sheets + scoped expenses + scoped daily_ledgers
  const effectiveDailyLedgers = useMemo<DailyLedger[]>(() => {
    const sheetsByDate = new Map(allDailySheets.map((s) => [s.date, s]));
    const storedByDate = new Map(storedDailyLedgers.map((l) => [l.date, l]));
    const expensesByDate = new Map<string, ExpenseRecord[]>();
    for (const exp of expenses) {
      const arr = expensesByDate.get(exp.date) || [];
      arr.push(exp);
      expensesByDate.set(exp.date, arr);
    }

    const allDates = new Set<string>([
      ...Array.from(storedByDate.keys()),
      ...Array.from(expensesByDate.keys()),
    ]);
    for (const s of allDailySheets) {
      if (isDateInRange(s.date, resolvedRange.fromDate, resolvedRange.toDate)) {
        allDates.add(s.date);
      }
    }

    const result: DailyLedger[] = [];
    for (const dateStr of Array.from(allDates)) {
      const sheet = sheetsByDate.get(dateStr);
      const stored = storedByDate.get(dateStr);
      const dayExpenses = expensesByDate.get(dateStr);
      const hasLiveExpenses = Boolean(dayExpenses && dayExpenses.length > 0);
      const expPart = hasLiveExpenses
        ? computeExpensesPart(dayExpenses!)
        : {
            expenseCount: stored?.expenseCount ?? 0,
            totalExpense: stored?.totalExpense ?? 0,
            expenseByCategory: stored?.expenseByCategory ?? {},
          };
      const month = getMonthFromDate(dateStr);

      if (sheet && sheet.orders.some((o) => !isSampleOrderId(o.id))) {
        const sales = computeSalesPartFromSheet(sheet, dishes);
        result.push({
          date: dateStr,
          month,
          ...sales,
          expenseCount: expPart.expenseCount,
          totalExpense: expPart.totalExpense,
          expenseByCategory: expPart.expenseByCategory,
          isArchived: false,
          updatedAt: sheet.updatedAt || stored?.updatedAt || '',
        });
      } else if (stored?.isArchived || (stored && stored.orderCount > 0)) {
        result.push({
          ...stored,
          expenseCount: expPart.expenseCount,
          totalExpense: expPart.totalExpense,
          expenseByCategory: expPart.expenseByCategory,
        });
      } else if (expPart.expenseCount > 0) {
        result.push({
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
          updatedAt: dayExpenses?.[0]?.updatedAt || stored?.updatedAt || '',
        });
      }
    }

    return result.sort((a, b) => b.date.localeCompare(a.date));
  }, [allDailySheets, storedDailyLedgers, expenses, dishes, resolvedRange.fromDate, resolvedRange.toDate]);

  // Effective monthly ledgers: sử dụng storedMonthlyLedgers cho các tháng lịch sử + dữ liệu live cho tháng hiện hành
  const effectiveMonthlyLedgers = useMemo<MonthlyLedger[]>(() => {
    const storedMonthMap = new Map(storedMonthlyLedgers.map((m) => [m.month, m]));
    const byMonth = new Map<string, DailyLedger[]>();
    for (const dl of effectiveDailyLedgers) {
      const m = dl.month || getMonthFromDate(dl.date);
      const arr = byMonth.get(m) || [];
      arr.push(dl);
      byMonth.set(m, arr);
    }

    const months = new Set<string>([
      ...Array.from(storedMonthMap.keys()),
      ...Array.from(byMonth.keys()),
    ]);

    // Nếu đang ở chế độ lọc 1 ngày / khoảng ngày ngắn, không ghi đè monthly_ledger của cả tháng bằng dữ liệu 1 ngày!
    const canRebuildMonthFromScopedDailies = (month: string) => {
      if (isAllTime) {
        // Chỉ tính lại từ daily cho các tháng nằm gọn trong cửa sổ daily đã tải (nhỏ hơn giới hạn)
        if (storedDailyLedgers.length < allTimeDailyLimit) return true;
        const oldestLoadedDate = storedDailyLedgers[storedDailyLedgers.length - 1]?.date;
        if (!oldestLoadedDate) return true;
        return month > getMonthFromDate(oldestLoadedDate);
      }
      if (resolvedRange.isMonth && resolvedRange.monthKey === month) {
        return true;
      }
      return false;
    };

    const list: MonthlyLedger[] = [];
    for (const month of Array.from(months)) {
      const existing = storedMonthMap.get(month);
      const dls = byMonth.get(month) || [];
      if (dls.length > 0 && (!existing || canRebuildMonthFromScopedDailies(month))) {
        list.push(buildMonthlyLedgerFromDailyLedgers(month, dls, existing));
      } else if (existing) {
        list.push(existing);
      }
    }

    return list.sort((a, b) => b.month.localeCompare(a.month));
  }, [
    effectiveDailyLedgers,
    storedMonthlyLedgers,
    storedDailyLedgers,
    isAllTime,
    allTimeDailyLimit,
    resolvedRange.isMonth,
    resolvedRange.monthKey,
  ]);

  // Filter daily ledgers for scoped periods
  const filteredDailyLedgers = useMemo(() => {
    return effectiveDailyLedgers.filter((dl) =>
      isDateInRange(dl.date, resolvedRange.fromDate, resolvedRange.toDate)
    );
  }, [effectiveDailyLedgers, resolvedRange]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((exp) =>
      isDateInRange(exp.date, resolvedRange.fromDate, resolvedRange.toDate)
    );
  }, [expenses, resolvedRange]);

  // Aggregate KPI totals, dishStats & all-time expense categories
  // FAST-PATH: Khi xem "Toàn thời gian", tổng hợp trực tiếp từ monthly_ledgers (chỉ ~12 docs/năm!)
  const { periodTotals, periodDishStats, allTimeExpenseCategories } = useMemo(() => {
    let orderCount = 0;
    let morningOrderCount = 0;
    let afternoonOrderCount = 0;
    let totalRevenue = 0;
    let paidCashAmount = 0;
    let paidBankAmount = 0;
    let paidTotalAmount = 0;
    let unpaidAmount = 0;
    let totalExpense = 0;
    let expenseCount = 0;
    const dishStatsMap: Record<string, DailyDishStat> = {};
    const expCatMap: Record<string, DailyExpenseCategoryStat> = {};

    if (isAllTime && effectiveMonthlyLedgers.length > 0) {
      for (const ml of effectiveMonthlyLedgers) {
        orderCount += ml.orderCount || 0;
        totalRevenue += ml.totalRevenue || 0;
        paidCashAmount += ml.paidCashAmount || 0;
        paidBankAmount += ml.paidBankAmount || 0;
        paidTotalAmount += ml.paidTotalAmount || 0;
        unpaidAmount += ml.unpaidAmount || 0;
        totalExpense += ml.totalExpense || 0;
        mergeDishStats(dishStatsMap, ml.dishStats);
        mergeExpenseCategoryStats(expCatMap, ml.expenseByCategory);
      }
      for (const stat of Object.values(expCatMap)) {
        expenseCount += stat.count || 0;
      }
    } else {
      for (const dl of filteredDailyLedgers) {
        orderCount += dl.orderCount || 0;
        morningOrderCount += dl.morningOrderCount || 0;
        afternoonOrderCount += dl.afternoonOrderCount || 0;
        totalRevenue += dl.totalRevenue || 0;
        paidCashAmount += dl.paidCashAmount || 0;
        paidBankAmount += dl.paidBankAmount || 0;
        paidTotalAmount += dl.paidTotalAmount || 0;
        unpaidAmount += dl.unpaidAmount || 0;
        totalExpense += dl.totalExpense || 0;
        expenseCount += dl.expenseCount || 0;
        mergeDishStats(dishStatsMap, dl.dishStats);
        mergeExpenseCategoryStats(expCatMap, dl.expenseByCategory);
      }
    }

    return {
      periodTotals: {
        orderCount,
        morningOrderCount,
        afternoonOrderCount,
        totalRevenue,
        paidCashAmount,
        paidBankAmount,
        paidTotalAmount,
        unpaidAmount,
        totalExpense,
        expenseCount,
        netProfit: totalRevenue - totalExpense,
        cashflowNet: paidTotalAmount - totalExpense,
      },
      periodDishStats: Object.values(dishStatsMap),
      allTimeExpenseCategories: isAllTime ? expCatMap : undefined,
    };
  }, [isAllTime, effectiveMonthlyLedgers, filteredDailyLedgers]);

  // Chart buckets
  const chartBuckets = useMemo(() => {
    return buildChartBuckets({
      range: resolvedRange,
      filteredDailyLedgers,
      monthlyLedgers: effectiveMonthlyLedgers,
      allDailySheets,
      dishes,
    });
  }, [resolvedRange, filteredDailyLedgers, effectiveMonthlyLedgers, allDailySheets, dishes]);

  // Unified Order Entries (60-day active sheets + unpaid archived_debts + on-demand paid archived_debts)
  const {
    allUnpaidOrders,
    periodUnpaidOrders,
    periodPaidOrders,
    totalAllTimeUnpaidAmount,
    hasArchivedPeriodNotice,
  } = useMemo(() => {
      const dishMap = new Map(dishes.map((d) => [d.id, d]));
      const entries: FinanceOrderEntry[] = [];
      const seenIds = new Set<string>();

      for (const sheet of allDailySheets) {
        for (const order of sheet.orders || []) {
          if (isSampleOrderId(order.id)) continue;
          seenIds.add(order.id);
          const total = calculateOrderTotal(order, dishMap).total;
          const summaryParts: string[] = [];
          for (const [dishId, rawQty] of Object.entries(order.items || {})) {
            const qty = roundQuantity(Number(rawQty));
            if (qty <= 0) continue;
            const dish = dishMap.get(dishId);
            summaryParts.push(`${dish?.shortName || dish?.name || dishId} x${formatQuantity(qty)}`);
          }
          entries.push({
            id: order.id,
            source: 'sheet',
            date: sheet.date,
            session: order.session || 'morning',
            stt: order.stt,
            customerName: order.customerName || '',
            roomOrAddress: order.roomOrAddress || '',
            phone: order.phone,
            itemsSummary: summaryParts.join(', '),
            totalAmount: total,
            isPaid: Boolean(order.isPaid),
            isDelivered: Boolean(order.isDelivered),
            paymentMethod: order.paymentMethod,
            paidAt: order.paidAt,
            createdAt: order.createdAt || '',
          });
        }
      }

      const appendArchived = (list: ArchivedDebt[]) => {
        for (const debt of list) {
          if (seenIds.has(debt.id)) continue;
          seenIds.add(debt.id);
          const summaryParts = (debt.itemsSnapshot || []).map(
            (it) => `${it.shortName || it.name} x${formatQuantity(it.qty)}`
          );
          entries.push({
            id: debt.id,
            source: 'archived',
            date: debt.date,
            session: debt.session || 'morning',
            stt: debt.stt,
            customerName: debt.customerName || '',
            roomOrAddress: debt.roomOrAddress || '',
            phone: debt.phone,
            itemsSummary: summaryParts.join(', '),
            totalAmount: debt.totalAmount || 0,
            isPaid: Boolean(debt.isPaid),
            isDelivered: true,
            paymentMethod: debt.paymentMethod,
            paidAt: debt.paidAt,
            createdAt: debt.createdAt || '',
          });
        }
      };

      appendArchived(unpaidArchivedDebts);
      appendArchived(paidArchivedDebts);

      const unpaid = entries.filter((e) => !e.isPaid);
      const unpaidInPeriod = unpaid.filter((e) =>
        isDateInRange(e.date, resolvedRange.fromDate, resolvedRange.toDate)
      );
      const paidInPeriod = entries.filter(
        (e) => e.isPaid && isDateInRange(e.date, resolvedRange.fromDate, resolvedRange.toDate)
      );
      const totalUnpaid = unpaid.reduce((s, e) => s + e.totalAmount, 0);

      // Kiểm tra xem kỳ đang chọn có ngày nào đã lưu trữ (>60 ngày) không
      const hasArchived =
        isAllTime
          ? storedMonthlyLedgers.some((m) => {
              const hasAnySheetInMonth = allDailySheets.some(
                (s) => s.date.startsWith(m.month) && s.orders.length > 0
              );
              return !hasAnySheetInMonth && m.orderCount > 0;
            })
          : filteredDailyLedgers.some((dl) => dl.isArchived);

      return {
        allUnpaidOrders: unpaid,
        periodUnpaidOrders: unpaidInPeriod,
        periodPaidOrders: paidInPeriod,
        totalAllTimeUnpaidAmount: totalUnpaid,
        hasArchivedPeriodNotice: hasArchived,
      };
    }, [
      allDailySheets,
      unpaidArchivedDebts,
      paidArchivedDebts,
      dishes,
      resolvedRange,
      isAllTime,
      storedMonthlyLedgers,
      filteredDailyLedgers,
    ]);

  // Recent unique suppliers
  const recentSuppliers = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const exp of expenses) {
      const s = exp.supplier?.trim();
      if (!s) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(s);
    }
    return list;
  }, [expenses]);

  const activeBillOrder = useMemo(() => {
    if (!billTarget) return null;
    const sheet = allDailySheets.find((s) => s.date === billTarget.date);
    return sheet?.orders.find((o) => o.id === billTarget.orderId) || null;
  }, [billTarget, allDailySheets]);

  // Live resolution of orders currently displayed in MergedPaymentBillModal (updates realtime on bank webhook)
  const activeMergedBillOrders = useMemo<MergeableOrderItem[]>(() => {
    if (!mergedBillTargets || mergedBillTargets.length === 0) return [];
    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    const sheetByDate = new Map(allDailySheets.map((s) => [s.date, s]));
    const archivedById = new Map<string, ArchivedDebt>();
    for (const d of unpaidArchivedDebts) archivedById.set(d.id, d);
    for (const d of paidArchivedDebts) archivedById.set(d.id, d);

    const list: MergeableOrderItem[] = [];
    for (const target of mergedBillTargets) {
      const sheet = sheetByDate.get(target.date);
      const sheetOrder = sheet?.orders.find((o) => o.id === target.orderId);
      if (sheetOrder) {
        list.push(sheetOrderToMergeableItem(target.date, sheetOrder, dishMap));
        continue;
      }
      const debt = archivedById.get(target.orderId);
      if (debt) {
        list.push(archivedDebtToMergeableItem(debt));
      }
    }
    return list;
  }, [mergedBillTargets, dishes, allDailySheets, unpaidArchivedDebts, paidArchivedDebts]);

  // Toàn bộ đơn đã giao chưa trả khác để tìm & gộp thêm ngay trong MergedPaymentBillModal
  const availableOrdersToAddToMerged = useMemo<MergeableOrderItem[]>(() => {
    if (activeMergedBillOrders.length === 0) return [];
    return getAllDeliveredUnpaidOrders({
      allDailySheets,
      dishes,
      unpaidArchivedDebts,
      excludeOrderIds: activeMergedBillOrders.map((o) => o.id),
    });
  }, [activeMergedBillOrders, allDailySheets, dishes, unpaidArchivedDebts]);

  // Toàn bộ đơn đã giao chưa trả khác để tìm & gộp khi đang xem 1 bill lẻ ở Finance
  const availableOrdersForSingleBill = useMemo<MergeableOrderItem[]>(() => {
    if (!billTarget || !activeBillOrder || activeBillOrder.isPaid || !activeBillOrder.isDelivered) {
      return [];
    }
    return getAllDeliveredUnpaidOrders({
      allDailySheets,
      dishes,
      unpaidArchivedDebts,
      excludeOrderIds: [activeBillOrder.id],
    });
  }, [billTarget, activeBillOrder, allDailySheets, dishes, unpaidArchivedDebts]);

  // Handlers
  const handleCreateCategory = useCallback(
    async (name: string, color: string): Promise<ExpenseCategoryItem> => {
      const trimmed = name.trim();
      const norm = removeVietnameseTones(trimmed);
      const existing = categories.find((c) => removeVietnameseTones(c.name) === norm);
      if (existing) {
        return existing;
      }

      const now = new Date().toISOString();
      const created: ExpenseCategoryItem = {
        id: `ecat-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        name: trimmed,
        color: color || EXPENSE_COLOR_PALETTE[categories.length % EXPENSE_COLOR_PALETTE.length],
        orderIndex: categories.length,
        createdAt: now,
        updatedAt: now,
      };
      const next = [...categories, created];
      await saveExpenseCategoriesToFirestore(next);
      return created;
    },
    [categories]
  );

  const handleSaveCategories = useCallback(
    async (next: ExpenseCategoryItem[]) => {
      await saveExpenseCategoriesToFirestore(next);
      showToast('Đã cập nhật danh mục chi phí');
    },
    [showToast]
  );

  const handleSaveExpense = useCallback(
    async (expense: ExpenseRecord, previousDate?: string) => {
      await upsertExpenseAndSyncLedger(expense, previousDate);
      showToast(editingExpense ? 'Đã cập nhật khoản chi' : 'Đã lưu khoản chi mới');
    },
    [editingExpense, showToast]
  );

  const handleDeleteExpense = useCallback(
    async (expense: ExpenseRecord) => {
      await deleteExpenseAndSyncLedger(expense);
      showToast('Đã xóa khoản chi và cập nhật sổ cái');
    },
    [showToast]
  );

  const handleSetOrderPaid = useCallback(
    async (entry: FinanceOrderEntry, method: PaymentMethod | null) => {
      setBusyOrderId(entry.id);
      try {
        if (entry.source === 'sheet') {
          await setOrderPaymentStatus(entry.date, entry.id, method);
        } else {
          await setArchivedDebtPaymentStatus(entry.id, method);
          financeCache.invalidatePaidArchivedDebts();
          const refreshed = await fetchPaidArchivedDebtsInRange(
            resolvedRange.fromDate,
            resolvedRange.toDate
          );
          setPaidArchivedDebts(refreshed);
        }
        showToast(
          method === null
            ? 'Đã hoàn tác đơn về trạng thái Chưa trả'
            : `Đã đánh dấu thu tiền (${method === 'bank_transfer' ? 'Chuyển khoản' : 'Tiền mặt'})`
        );
      } catch (err) {
        console.error(err);
        alert('Không thể cập nhật trạng thái thanh toán. Vui lòng thử lại.');
      } finally {
        setBusyOrderId(null);
      }
    },
    [setOrderPaymentStatus, showToast, resolvedRange.fromDate, resolvedRange.toDate]
  );

  const applyBulkOrderPayment = useCallback(
    async (entries: FinanceOrderEntry[], method: PaymentMethod | null) => {
      if (entries.length === 0) return;
      setIsBulkBusy(true);
      try {
        const sheetTargets = entries
          .filter((e) => e.source === 'sheet')
          .map((e) => ({ date: e.date, rowId: e.id }));
        const archivedTargets = entries.filter((e) => e.source === 'archived');

        if (sheetTargets.length > 0) {
          await setMultipleOrdersPaymentStatus(sheetTargets, method);
        }

        if (archivedTargets.length > 0) {
          for (const entry of archivedTargets) {
            await setArchivedDebtPaymentStatus(entry.id, method);
          }
          financeCache.invalidatePaidArchivedDebts();
          const refreshed = await fetchPaidArchivedDebtsInRange(
            resolvedRange.fromDate,
            resolvedRange.toDate
          );
          setPaidArchivedDebts(refreshed);
        }
      } finally {
        setIsBulkBusy(false);
      }
    },
    [setMultipleOrdersPaymentStatus, resolvedRange.fromDate, resolvedRange.toDate]
  );

  const handleBulkSetOrdersPaid = useCallback(
    async (entries: FinanceOrderEntry[], method: PaymentMethod) => {
      if (entries.length === 0) return;
      const totalAmount = entries.reduce((sum, e) => sum + e.totalAmount, 0);
      const label = method === 'bank_transfer' ? 'CK' : 'TM';
      try {
        await applyBulkOrderPayment(entries, method);
        showToast(
          `Đã thu ${label} ${entries.length} đơn (${formatVnd(totalAmount)})`,
          {
            undoLabel: 'Hoàn tác',
            onUndo: async () => {
              try {
                await applyBulkOrderPayment(entries, null);
                showToast(`Đã hoàn tác ${entries.length} đơn về Chưa trả`);
              } catch (err) {
                console.error(err);
                alert('Không thể hoàn tác hàng loạt. Vui lòng thử lại.');
              }
            },
          }
        );
      } catch (err) {
        console.error(err);
        alert('Không thể cập nhật thanh toán hàng loạt. Vui lòng thử lại.');
      }
    },
    [applyBulkOrderPayment, showToast]
  );

  const handleOpenBill = useCallback(
    (entry: FinanceOrderEntry) => {
      if (entry.source === 'sheet') {
        setBillTarget({ date: entry.date, orderId: entry.id });
      } else {
        const debt =
          unpaidArchivedDebts.find((d) => d.id === entry.id) ||
          paidArchivedDebts.find((d) => d.id === entry.id) ||
          null;
        setSelectedArchivedDebt(debt);
      }
    },
    [unpaidArchivedDebts, paidArchivedDebts]
  );

  const handleOpenMergedBill = useCallback((entries: FinanceOrderEntry[]) => {
    const eligible = entries.filter((e) => !e.isPaid && e.isDelivered);
    if (eligible.length === 0) return;
    setMergedBillTargets(
      eligible.map((e) => ({
        source: e.source,
        date: e.date,
        orderId: e.id,
      }))
    );
  }, []);

  const handleMarkMergedOrdersPaid = useCallback(
    async (
      targetOrders: MergeableOrderItem[],
      method: PaymentMethod | null,
      paymentCode: string
    ) => {
      if (targetOrders.length === 0) return;
      const entries: FinanceOrderEntry[] = targetOrders.map((o) => ({
        id: o.id,
        source: o.source,
        date: o.date,
        session: o.session,
        stt: o.stt,
        customerName: o.customerName,
        roomOrAddress: o.roomOrAddress,
        phone: o.phone,
        itemsSummary: '',
        totalAmount: o.totalAmount,
        isPaid: o.isPaid,
        isDelivered: o.isDelivered,
        paymentMethod: o.paymentMethod,
        paidAt: o.paidAt,
        createdAt: o.createdAt,
      }));
      const totalAmount = targetOrders.reduce((s, o) => s + o.totalAmount, 0);
      const restoreSummary = buildMergedBillSummary(targetOrders, dishes);
      const restoreRecord = {
        id: paymentCode,
        paymentCode,
        customerName: restoreSummary.customerName,
        roomOrAddress: restoreSummary.roomOrAddress,
        phone: restoreSummary.phone,
        orders: restoreSummary.orderRefs,
        orderCount: restoreSummary.orderCount,
        totalAmount: restoreSummary.payable,
        dateFrom: restoreSummary.dateFrom,
        dateTo: restoreSummary.dateTo,
        isPaid: false,
      };
      await applyBulkOrderPayment(entries, method);
      void markMergedBillPaymentInFirestore(
        paymentCode,
        method,
        method === null ? restoreRecord : undefined
      ).catch((err) =>
        console.warn('[MergedBill] Cập nhật trạng thái bill gộp lỗi:', err)
      );

      if (method === null) {
        showToast(`Đã hoàn tác ${entries.length} đơn trong bill gộp về Chưa trả`);
      } else {
        const label = method === 'bank_transfer' ? 'CK' : 'TM';
        showToast(`Đã thu ${label} bill gộp ${entries.length} đơn (${formatVnd(totalAmount)})`, {
          undoLabel: 'Hoàn tác',
          onUndo: async () => {
            try {
              await applyBulkOrderPayment(entries, null);
              void markMergedBillPaymentInFirestore(
                paymentCode,
                null,
                restoreRecord
              ).catch(() => undefined);
              showToast(`Đã hoàn tác ${entries.length} đơn về Chưa trả`);
            } catch (err) {
              console.error(err);
              alert('Không thể hoàn tác hàng loạt. Vui lòng thử lại.');
            }
          },
        });
      }
    },
    [applyBulkOrderPayment, showToast, dishes]
  );

  const handleRebuildLedgers = useCallback(async () => {
    setIsRebuilding(true);
    try {
      const res = await rebuildLedgersFromActiveData(dishes);
      showToast(
        `Đã đồng bộ ${res.syncedDays} ngày (${res.syncedMonths} tháng · ${res.totalOrders} đơn · ${res.totalExpenses} phiếu chi)`
      );
    } catch (err) {
      console.error(err);
      alert('Đồng bộ sổ cái thất bại: ' + (err as Error).message);
    } finally {
      setIsRebuilding(false);
    }
  }, [dishes, showToast]);

  const handleToggleCloseMonth = useCallback(
    async (monthLedger: MonthlyLedger) => {
      const nextClosed = !monthLedger.isClosed;
      await updateMonthlyLedgerReconciliation(monthLedger.month, {
        isClosed: nextClosed,
      });
      showToast(
        nextClosed
          ? `Đã đánh dấu chốt sổ tháng ${monthLedger.month}`
          : `Đã mở lại trạng thái chốt sổ tháng ${monthLedger.month}`
      );
    },
    [showToast]
  );

  const handleJumpToOrderDate = useCallback(
    (dateStr: string) => {
      setSelectedDate(dateStr);
      router.push(`/admin?date=${dateStr}`);
    },
    [router, setSelectedDate]
  );

  const selectPreset = (preset: FinancePeriodPreset) => {
    setPeriod((prev) => ({ ...prev, preset }));
    setIsCustomPickerOpen(false);
  };

  const periodPills: Array<{ id: FinancePeriodPreset; label: string }> = [
    { id: 'today', label: 'Hôm nay' },
    { id: 'yesterday', label: 'Hôm qua' },
    { id: 'this_month', label: 'Tháng này' },
    { id: 'last_month', label: 'Tháng trước' },
    { id: 'all_time', label: 'Toàn thời gian' },
  ];

  const isCustomActive = period.preset === 'custom_month' || period.preset === 'custom_range';

  const tabs: Array<{
    id: FinanceTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Tổng quan', shortLabel: 'Tổng quan', icon: LayoutDashboard },
    { id: 'expenses', label: 'Chi phí', shortLabel: 'Chi phí', icon: Wallet },
    {
      id: 'debts',
      label: 'Công nợ',
      shortLabel: 'Công nợ',
      icon: ReceiptText,
      badge: periodUnpaidOrders.length,
    },
    { id: 'ledger', label: 'Hàng hóa & Sổ cái', shortLabel: 'Sổ cái', icon: BookOpenCheck },
  ];

  const activeTabMeta = tabs.find((t) => t.id === activeTab) || tabs[0];
  const canLoadMoreExpenses = isAllTime && expenses.length >= allTimeExpenseLimit;
  const canLoadMoreDailyLedgers = isAllTime && storedDailyLedgers.length >= allTimeDailyLimit;

  return (
    <div className="w-full max-w-6xl mx-auto px-2.5 sm:px-6 pt-1.5 sm:pt-4 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] sm:pb-10 space-y-2 sm:space-y-3.5">
      {/* Header & Desktop Segmented Tabs */}
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <div className="min-w-0">
          <h1 className="text-base sm:text-2xl font-black text-slate-900 tracking-tight truncate leading-tight">
            <span className="sm:hidden">{activeTabMeta.label}</span>
            <span className="hidden sm:inline">Tổng hợp Thu Chi &amp; Sổ cái</span>
          </h1>
          <p className="hidden sm:block text-fluid-xs text-slate-500 mt-0.5">
            Theo dõi doanh số, chi phí, công nợ và đối chiếu số tổng lưu vĩnh viễn
          </p>
        </div>

        {/* Mobile active period hint right-aligned on title row */}
        <span className="sm:hidden text-[11px] font-bold text-slate-500 truncate max-w-[55%]">
          {resolvedRange.label}
        </span>

        {/* Desktop / iPad Tabs */}
        <div className="hidden sm:inline-flex items-center bg-white/95 border border-slate-200/90 p-1 rounded-2xl shadow-xs">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-fluid-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {typeof tab.badge === 'number' && tab.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                      active ? 'bg-white/25 text-white' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Period Filter Pill Bar — sticky frosted bar on mobile */}
      <div className="sticky top-[48px] sm:static z-30 -mx-2.5 px-2.5 py-1.5 sm:mx-0 sm:px-0 sm:py-0 bg-[#f4f6fb]/92 sm:bg-transparent backdrop-blur-md sm:backdrop-blur-none border-b border-slate-200/60 sm:border-none space-y-2">
        <div className="flex items-center gap-1.5 overflow-x-auto snap-x overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {periodPills.map((p) => {
            const active = period.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => selectPreset(p.id)}
                className={`snap-start min-h-[30px] sm:min-h-[34px] px-3 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-fluid-xs font-bold whitespace-nowrap border transition active:scale-95 touch-manipulation ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs shadow-blue-600/25'
                    : 'bg-white text-slate-700 border-slate-200/90 hover:border-slate-300 shadow-2xs'
                }`}
              >
                {p.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setIsCustomPickerOpen((v) => !v)}
            className={`snap-start min-h-[30px] sm:min-h-[34px] px-3 sm:px-3.5 py-1 rounded-full text-[11px] sm:text-fluid-xs font-bold whitespace-nowrap border transition active:scale-95 flex items-center gap-1 touch-manipulation ${
              isCustomActive || isCustomPickerOpen
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs shadow-blue-600/25'
                : 'bg-white text-slate-700 border-slate-200/90 hover:border-slate-300 shadow-2xs'
            }`}
          >
            <CalendarRange className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            <span>{isCustomActive ? resolvedRange.label : 'Khác'}</span>
          </button>
        </div>

        {/* Custom Month / Date Range Picker Drawer */}
        {isCustomPickerOpen && (
          <div className="p-2.5 sm:p-3 rounded-xl bg-white border border-blue-200/90 shadow-md space-y-2 overflow-hidden animate-fadeIn">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-800">
                Chọn kỳ tùy chỉnh
              </span>
              <button
                type="button"
                onClick={() => setIsCustomPickerOpen(false)}
                aria-label="Đóng chọn kỳ tùy chỉnh"
                className="w-6 h-6 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="p-2 rounded-lg bg-slate-50/90 border border-slate-200/80 space-y-1.5 min-w-0">
                <label className="block text-[11px] font-bold text-slate-500 leading-none">
                  Theo tháng cụ thể
                </label>
                <div className="flex items-center gap-1.5 min-w-0">
                  <input
                    type="month"
                    value={period.customMonth}
                    onChange={(e) =>
                      e.target.value &&
                      setPeriod((prev) => ({
                        ...prev,
                        preset: 'custom_month',
                        customMonth: e.target.value,
                      }))
                    }
                    className="finance-date-input h-8 min-w-0 w-full flex-1 px-2 rounded-lg bg-white border border-slate-200/90 text-xs font-bold text-slate-800 tabular-nums outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setPeriod((prev) => ({ ...prev, preset: 'custom_month' }));
                      setIsCustomPickerOpen(false);
                    }}
                    className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-bold shrink-0 touch-manipulation transition"
                  >
                    Xem
                  </button>
                </div>
              </div>

              <div className="p-2 rounded-lg bg-slate-50/90 border border-slate-200/80 space-y-1.5 min-w-0">
                <label className="block text-[11px] font-bold text-slate-500 leading-none">
                  Theo khoảng ngày
                </label>
                <div className="flex flex-col lg:flex-row lg:items-center gap-1.5 min-w-0">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 flex-1 min-w-0">
                    <input
                      type="date"
                      aria-label="Từ ngày"
                      value={period.customFrom}
                      onChange={(e) =>
                        e.target.value &&
                        setPeriod((prev) => ({
                          ...prev,
                          preset: 'custom_range',
                          customFrom: e.target.value,
                        }))
                      }
                      className="finance-date-input h-8 min-w-0 w-full px-1.5 sm:px-2 rounded-lg bg-white border border-slate-200/90 text-[11px] sm:text-xs font-bold text-slate-800 tabular-nums outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                    <span
                      className="text-slate-400 text-xs font-bold text-center select-none"
                      aria-hidden="true"
                    >
                      →
                    </span>
                    <input
                      type="date"
                      aria-label="Đến ngày"
                      value={period.customTo}
                      onChange={(e) =>
                        e.target.value &&
                        setPeriod((prev) => ({
                          ...prev,
                          preset: 'custom_range',
                          customTo: e.target.value,
                        }))
                      }
                      className="finance-date-input h-8 min-w-0 w-full px-1.5 sm:px-2 rounded-lg bg-white border border-slate-200/90 text-[11px] sm:text-xs font-bold text-slate-800 tabular-nums outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPeriod((prev) => ({ ...prev, preset: 'custom_range' }));
                      setIsCustomPickerOpen(false);
                    }}
                    className="h-8 w-full lg:w-auto px-3 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs font-bold shrink-0 touch-manipulation transition"
                  >
                    Áp dụng
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Backfill prompt */}
      {!isLoadingFinance && unsyncedActiveDatesCount > 0 && (
        <div className="px-4 py-3 rounded-2xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-fluid-xs text-blue-900">
            <AlertTriangle className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              Có <strong>{unsyncedActiveDatesCount} ngày bán</strong> chưa ghi vào{' '}
              <strong>Sổ cái vĩnh viễn</strong>. Đồng bộ 1 lần để lưu trữ an toàn trước mốc 60 ngày.
            </span>
          </div>
          <button
            type="button"
            disabled={isRebuilding}
            onClick={handleRebuildLedgers}
            className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-fluid-xs font-bold flex items-center gap-1.5 shrink-0 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRebuilding ? 'animate-spin' : ''}`} />
            {isRebuilding ? 'Đang đồng bộ...' : 'Đồng bộ sổ cái ngay'}
          </button>
        </div>
      )}

      {/* Error banner */}
      {loadError && (
        <div className="px-4 py-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-fluid-xs font-semibold">
          {loadError}
        </div>
      )}

      {/* Main Content */}
      {isLoadingFinance ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((k) => (
            <div
              key={k}
              className="h-44 rounded-[22px] bg-white/90 border border-slate-200/80 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <>
          {activeTab === 'overview' && (
            <OverviewTab
              periodLabel={resolvedRange.label}
              totals={periodTotals}
              chartBuckets={chartBuckets}
              topDishes={periodDishStats}
              allUnpaidOrders={allUnpaidOrders}
              totalAllTimeUnpaidAmount={totalAllTimeUnpaidAmount}
              onGoToTab={setActiveTab}
              onViewAllDebts={() => {
                selectPreset('all_time');
                setActiveTab('debts');
              }}
              onViewAllDishes={() => {
                setLedgerSection('dishes');
                setActiveTab('ledger');
              }}
              onQuickOpenOrder={handleOpenBill}
            />
          )}

          {activeTab === 'expenses' && (
            <ExpensesTab
              periodLabel={resolvedRange.label}
              expenses={filteredExpenses}
              categories={categories}
              aggregatedCategoryStats={allTimeExpenseCategories}
              canLoadMore={canLoadMoreExpenses}
              onLoadMore={() => setAllTimeExpenseLimit((prev) => prev + 200)}
              onAddExpense={() => {
                setEditingExpense(null);
                setIsExpenseModalOpen(true);
              }}
              onEditExpense={(exp) => {
                setEditingExpense(exp);
                setIsExpenseModalOpen(true);
              }}
              onDeleteExpense={handleDeleteExpense}
              onOpenCategoryManager={() => setIsCatManagerOpen(true)}
            />
          )}

          {activeTab === 'debts' && (
            <DebtsTab
              periodLabel={resolvedRange.label}
              isAllTime={isAllTime}
              periodRevenue={periodTotals.totalRevenue}
              periodPaidCash={periodTotals.paidCashAmount}
              periodPaidBank={periodTotals.paidBankAmount}
              periodUnpaidOrders={periodUnpaidOrders}
              allTimeUnpaidCount={allUnpaidOrders.length}
              allTimeUnpaidAmount={totalAllTimeUnpaidAmount}
              periodPaidOrders={periodPaidOrders}
              hasArchivedPeriodNotice={hasArchivedPeriodNotice}
              busyOrderId={busyOrderId}
              isBulkBusy={isBulkBusy}
              onSetOrderPaid={handleSetOrderPaid}
              onBulkSetOrdersPaid={handleBulkSetOrdersPaid}
              onSelectAllTimePeriod={() => selectPreset('all_time')}
              onOpenBill={handleOpenBill}
              onOpenMergedBill={handleOpenMergedBill}
            />
          )}

          {activeTab === 'ledger' && (
            <LedgerTab
              periodLabel={resolvedRange.label}
              activeSection={ledgerSection}
              onChangeSection={setLedgerSection}
              dishStats={periodDishStats}
              dailyLedgers={effectiveDailyLedgers}
              monthlyLedgers={effectiveMonthlyLedgers}
              activeSheetDates={activeSheetDates}
              canLoadMoreDaily={canLoadMoreDailyLedgers}
              onLoadMoreDaily={() => setAllTimeDailyLimit((prev) => prev + 90)}
              isRebuilding={isRebuilding}
              onRebuildLedgers={handleRebuildLedgers}
              onToggleCloseMonth={handleToggleCloseMonth}
              onJumpToOrderDate={handleJumpToOrderDate}
            />
          )}
        </>
      )}

      {/* Mobile Floating '+' Button on Expenses tab (sleek size so it doesn't cover row actions) */}
      {activeTab === 'expenses' && (
        <button
          type="button"
          onClick={() => {
            setEditingExpense(null);
            setIsExpenseModalOpen(true);
          }}
          className="sm:hidden fixed right-3.5 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-30 w-11 h-11 rounded-full bg-gradient-to-br from-blue-600 via-indigo-600 to-violet-600 text-white shadow-lg shadow-blue-600/35 active:scale-95 transition flex items-center justify-center touch-manipulation"
          aria-label="Thêm khoản chi mới"
        >
          <Plus className="w-5 h-5 stroke-[2.5]" />
        </button>
      )}

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Điều hướng Thu chi"
        className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-xl border-t border-slate-200/90 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] shadow-[0_-6px_24px_-6px_rgba(15,23,42,0.08)]"
      >
        <div className="grid grid-cols-4 gap-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (typeof window !== 'undefined') {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className={`relative flex flex-col items-center justify-center py-1 rounded-2xl transition active:scale-95 touch-manipulation ${
                  active ? 'text-blue-600' : 'text-slate-500'
                }`}
              >
                <div
                  className={`relative px-3.5 py-1 rounded-full transition-colors ${
                    active ? 'bg-blue-50' : 'bg-transparent'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span className="absolute -top-1 right-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-black flex items-center justify-center tabular-nums ring-2 ring-white">
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </div>
                <span className={`text-[11px] mt-0.5 leading-tight ${active ? 'font-black' : 'font-semibold'}`}>
                  {tab.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-2xl bg-slate-900/95 backdrop-blur-md text-white text-fluid-xs font-bold shadow-xl flex items-center gap-2.5 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="truncate">{toast.msg}</span>
          {toast.onUndo && (
            <button
              type="button"
              disabled={isBulkBusy}
              onClick={() => {
                const fn = toast.onUndo;
                setToast(null);
                if (fn) void fn();
              }}
              className="ml-1 px-2.5 py-1 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 text-amber-300 text-fluid-2xs font-extrabold inline-flex items-center gap-1 shrink-0 transition touch-manipulation"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{toast.undoLabel || 'Hoàn tác'}</span>
            </button>
          )}
        </div>
      )}

      {/* Modals */}
      <ExpenseModal
        isOpen={isExpenseModalOpen}
        onClose={() => {
          setIsExpenseModalOpen(false);
          setEditingExpense(null);
        }}
        editingExpense={editingExpense}
        categories={categories}
        recentSuppliers={recentSuppliers}
        onSaveExpense={handleSaveExpense}
        onCreateCategory={handleCreateCategory}
      />

      <ExpenseCategoryManagerModal
        isOpen={isCatManagerOpen}
        onClose={() => setIsCatManagerOpen(false)}
        categories={categories}
        onSaveCategories={handleSaveCategories}
      />

      <PaymentBillModal
        order={activeBillOrder}
        dishes={dishes}
        isAdmin={isAdmin}
        availableOrdersToMerge={availableOrdersForSingleBill}
        onMergeWithOrders={
          billTarget && activeBillOrder
            ? (selectedOrders) => {
                const targets = [
                  { source: 'sheet' as const, date: billTarget.date, orderId: activeBillOrder.id },
                  ...selectedOrders.map((o) => ({
                    source: o.source,
                    date: o.date,
                    orderId: o.id,
                  })),
                ];
                setBillTarget(null);
                setMergedBillTargets(targets);
              }
            : undefined
        }
        onClose={() => setBillTarget(null)}
        onConfirmCash={(orderId) => {
          if (!billTarget || !activeBillOrder) return;
          setOrderPaymentStatus(
            billTarget.date,
            orderId,
            activeBillOrder.isPaid ? null : 'cash'
          ).catch(() => alert('Không thể cập nhật trạng thái thanh toán. Vui lòng thử lại.'));
        }}
        onUpdateDiscount={(orderId, discountAmount) => {
          if (!billTarget) return;
          updateOrderInSheet(billTarget.date, orderId, { discountAmount }).catch(() =>
            alert('Không lưu được giảm giá. Vui lòng kiểm tra mạng và thử lại.')
          );
        }}
        onUpdateShipping={(orderId, shippingAmount) => {
          if (!billTarget) return;
          updateOrderInSheet(billTarget.date, orderId, { shippingAmount }).catch(() =>
            alert('Không lưu được phí ship. Vui lòng kiểm tra mạng và thử lại.')
          );
        }}
      />

      <MergedPaymentBillModal
        orders={activeMergedBillOrders}
        availableOrdersToAdd={availableOrdersToAddToMerged}
        dishes={dishes}
        isAdmin={isAdmin}
        onClose={() => setMergedBillTargets(null)}
        onMarkOrdersPaid={handleMarkMergedOrdersPaid}
        onAddOrders={(addedOrders) => {
          setMergedBillTargets((prev) => {
            const base = prev || [];
            const seen = new Set(base.map((t) => t.orderId));
            const appended = addedOrders
              .filter((e) => !seen.has(e.id))
              .map((e) => ({ source: e.source, date: e.date, orderId: e.id }));
            return [...base, ...appended];
          });
        }}
        onRemoveOrder={(orderId) => {
          setMergedBillTargets((prev) => {
            if (!prev || prev.length <= 1) return prev;
            return prev.filter((t) => t.orderId !== orderId);
          });
        }}
      />

      <ArchivedDebtDetailModal
        debt={selectedArchivedDebt}
        onClose={() => setSelectedArchivedDebt(null)}
        isBusy={selectedArchivedDebt ? busyOrderId === selectedArchivedDebt.id : false}
        onSetPayment={async (debtId, method) => {
          setBusyOrderId(debtId);
          try {
            await setArchivedDebtPaymentStatus(debtId, method);
            financeCache.invalidatePaidArchivedDebts();
            const refreshed = await fetchPaidArchivedDebtsInRange(
              resolvedRange.fromDate,
              resolvedRange.toDate
            );
            setPaidArchivedDebts(refreshed);
            showToast(
              method === null
                ? 'Đã hoàn tác đơn lưu trữ về Chưa trả'
                : 'Đã cập nhật thanh toán cho đơn lưu trữ'
            );
          } finally {
            setBusyOrderId(null);
          }
        }}
      />
    </div>
  );
}
