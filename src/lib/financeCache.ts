import {
  ArchivedDebt,
  DailyLedger,
  ExpenseCategoryItem,
  ExpenseRecord,
  MonthlyLedger,
} from '@/types';

/**
 * Module-level Stale-While-Revalidate (SWR) cache cho trang Thu chi.
 * Giúp chuyển tab điều hướng (/admin <-> /admin/finance <-> /admin/menu)
 * hiển thị tức thì (0ms, không nháy skeleton) trong khi Firestore realtime đồng bộ nền.
 */
interface FinanceCacheStore {
  categories: ExpenseCategoryItem[] | null;
  monthlyLedgers: MonthlyLedger[] | null;
  unpaidArchivedDebts: ArchivedDebt[] | null;
  expensesByKey: Map<string, ExpenseRecord[]>;
  dailyLedgersByKey: Map<string, DailyLedger[]>;
  paidArchivedByKey: Map<string, { data: ArchivedDebt[]; fetchedAt: number }>;
}

const PAID_ARCHIVED_TTL_MS = 60_000;
const MAX_RANGE_CACHE_ENTRIES = 12;

const cache: FinanceCacheStore = {
  categories: null,
  monthlyLedgers: null,
  unpaidArchivedDebts: null,
  expensesByKey: new Map(),
  dailyLedgersByKey: new Map(),
  paidArchivedByKey: new Map(),
};

function trimMap<K, V>(map: Map<K, V>, max: number) {
  while (map.size > max) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function makeRangeCacheKey(
  fromDate: string | null,
  toDate: string | null,
  limitCount?: number
): string {
  return `${fromDate || 'all'}__${toDate || 'all'}__${limitCount || 0}`;
}

export const financeCache = {
  getCategories: () => cache.categories,
  setCategories: (data: ExpenseCategoryItem[]) => {
    cache.categories = data;
  },

  getMonthlyLedgers: () => cache.monthlyLedgers,
  setMonthlyLedgers: (data: MonthlyLedger[]) => {
    cache.monthlyLedgers = data;
  },

  getUnpaidArchivedDebts: () => cache.unpaidArchivedDebts,
  setUnpaidArchivedDebts: (data: ArchivedDebt[]) => {
    cache.unpaidArchivedDebts = data;
  },

  getExpenses: (key: string) => cache.expensesByKey.get(key) ?? null,
  setExpenses: (key: string, data: ExpenseRecord[]) => {
    cache.expensesByKey.set(key, data);
    trimMap(cache.expensesByKey, MAX_RANGE_CACHE_ENTRIES);
  },

  getDailyLedgers: (key: string) => cache.dailyLedgersByKey.get(key) ?? null,
  setDailyLedgers: (key: string, data: DailyLedger[]) => {
    cache.dailyLedgersByKey.set(key, data);
    trimMap(cache.dailyLedgersByKey, MAX_RANGE_CACHE_ENTRIES);
  },

  getPaidArchivedDebts: (key: string) => {
    const hit = cache.paidArchivedByKey.get(key);
    if (!hit) return null;
    if (Date.now() - hit.fetchedAt > PAID_ARCHIVED_TTL_MS) {
      cache.paidArchivedByKey.delete(key);
      return null;
    }
    return hit.data;
  },
  setPaidArchivedDebts: (key: string, data: ArchivedDebt[]) => {
    cache.paidArchivedByKey.set(key, { data, fetchedAt: Date.now() });
    trimMap(cache.paidArchivedByKey, MAX_RANGE_CACHE_ENTRIES);
  },
  invalidatePaidArchivedDebts: () => {
    cache.paidArchivedByKey.clear();
  },

  clearAll: () => {
    cache.categories = null;
    cache.monthlyLedgers = null;
    cache.unpaidArchivedDebts = null;
    cache.expensesByKey.clear();
    cache.dailyLedgersByKey.clear();
    cache.paidArchivedByKey.clear();
  },
};
