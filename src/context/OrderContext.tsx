'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { DailySheet, Dish, OrderRow, MenuSession, PaymentMethod } from '@/types';
import {
  MAX_ACTIVE_SALES_DAYS,
  DailySheetMutator,
  MoveSessionParams,
  mutateDailySheetInFirestore,
  moveSessionInFirestore,
  pushDishesToFirestore,
  subscribeDishes,
  subscribeDailySheet,
  subscribeAllSheets,
  fetchDailySheetFromServer,
  deleteDailySheetFromFirestore,
} from '@/lib/firestoreSync';
import { getFirebaseInstance } from '@/lib/firebase';
import { useAuth } from '@/context/AuthContext';
import { BANK_SYNC_EVENT, BankSyncEventDetail } from '@/context/PushNotificationContext';
import {
  getTodayString,
  getCurrentHourVN,
  isSampleOrderId,
  roundQuantity,
  normalizeOrderItems,
  buildOrderUnitPrices,
  calculateOrderTotal,
} from '@/lib/utils';
import { INITIAL_DISHES, INITIAL_ORDERS } from '@/lib/mockData';

export interface ActiveSalesDayInfo {
  date: string;
  orderCount: number;
  morningOrderCount?: number;
  afternoonOrderCount?: number;
  quickOrderCount?: number;
  totalRevenue: number;
  updatedAt: string;
}

interface PendingSheetOp {
  id: number;
  apply: DailySheetMutator;
}

interface OrderContextType {
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  selectedSession: MenuSession;
  setSelectedSession: (session: MenuSession) => void;
  dishes: Dish[];
  dailySheet: DailySheet | null;
  activeDishes: Dish[];
  morningDishes: Dish[];
  afternoonDishes: Dish[];
  sessionOrders: OrderRow[];
  morningOrders: OrderRow[];
  afternoonOrders: OrderRow[];
  isLoading: boolean;
  loadError: string | null;
  retryLoad: () => void;
  activeSalesDays: ActiveSalesDayInfo[];
  allDailySheets: DailySheet[];
  savedDaysCount: number;
  isFirebaseConfigured: boolean;
  focusedOrderId: string | null;
  focusOrder: (date: string, session: MenuSession, orderId: string) => void;
  clearFocusedOrder: () => void;
  // Order actions
  addOrderRow: (data: Partial<OrderRow>, targetDateOverride?: string) => OrderRow | null;
  updateOrderRow: (rowId: string, updates: Partial<OrderRow>) => void;
  deleteOrderRow: (rowId: string) => void;
  quickChangeCell: (rowId: string, dishId: string, qty: number) => void;
  toggleRowDelivered: (rowId: string) => void;
  confirmCashPayment: (rowId: string) => void;
  updateOrderInSheet: (dateStr: string, rowId: string, updates: Partial<OrderRow>) => Promise<void>;
  deleteOrderInSheet: (dateStr: string, rowId: string) => Promise<void>;
  setOrderPaymentStatus: (dateStr: string, rowId: string, paymentMethod: PaymentMethod | null) => Promise<void>;
  setMultipleOrdersPaymentStatus: (
    targets: Array<{ date: string; rowId: string }>,
    paymentMethod: PaymentMethod | null
  ) => Promise<void>;
  // Dish & Menu actions
  addOrUpdateDish: (dish: Dish) => Promise<void>;
  deleteDish: (dishId: string) => Promise<void>;
  toggleDishInDailyMenu: (dishId: string, session?: MenuSession) => Promise<void>;
  setDailyMenuColumns: (dishIds: string[], session?: MenuSession) => Promise<void>;
  copyMenuSession: (from: MenuSession, to: MenuSession) => Promise<void>;
  swapSessions: () => Promise<void>;
  moveSessionToTarget: (params: MoveSessionParams) => Promise<boolean>;
  deleteDailySheet: (dateStr: string) => Promise<void>;
  resetToPhotoData: () => void;
  refreshSalesDays: () => Promise<void>;
}

const RECENT_COMMIT_GRACE_MS = 4000;

function createEmptySheet(date: string): DailySheet {
  return {
    date,
    dishIds: [],
    morningDishIds: [],
    afternoonDishIds: [],
    orders: [],
    updatedAt: new Date().toISOString(),
  };
}

function stripSampleOrders(sheet: DailySheet): DailySheet {
  return {
    ...sheet,
    orders: (sheet.orders || []).filter((o) => !isSampleOrderId(o.id)),
  };
}

// Snapshot bị coi là "cũ" chỉ khi revision nhỏ hơn VÀ updatedAt không mới hơn.
// (Khi document bị xóa rồi tạo lại, hoặc thiết bị chạy bản cũ ghi đè làm mất field revision,
// revision sẽ reset về 1 -> nếu chỉ so revision thì UI sẽ bỏ qua mãi mãi dữ liệu mới.)
function isStaleSnapshot(existing: DailySheet | null | undefined, incoming: DailySheet): boolean {
  if (!existing) return false;
  if (typeof existing.revision !== 'number' || typeof incoming.revision !== 'number') return false;
  if (incoming.revision >= existing.revision) return false;
  const incomingAt = Date.parse(incoming.updatedAt || '') || 0;
  const existingAt = Date.parse(existing.updatedAt || '') || 0;
  return incomingAt <= existingAt;
}

function resolveOrderStatus(
  isPaid?: boolean,
  isDelivered?: boolean,
  fallback?: OrderRow['status']
): OrderRow['status'] {
  if (isPaid) return 'paid';
  if (isDelivered) return 'delivered';
  if (fallback === 'preparing' || fallback === 'ready') return fallback;
  return 'pending';
}

function buildUpdateOrderMutator(
  rowId: string,
  updates: Partial<OrderRow>,
  dishMap: Map<string, Dish>,
  now: string
): DailySheetMutator {
  return (sheet) => {
    let found = false;
    const newOrders = (sheet.orders || []).map((row) => {
      if (row.id !== rowId) return row;
      found = true;

      const effectiveIsPaid = updates.isPaid !== undefined ? updates.isPaid : row.isPaid;
      const effectiveIsDelivered =
        updates.isDelivered !== undefined ? updates.isDelivered : row.isDelivered;
      const nextStatus = resolveOrderStatus(
        effectiveIsPaid,
        effectiveIsDelivered,
        updates.status ?? row.status
      );
      const nextHasCheckmark =
        updates.hasCheckmark !== undefined
          ? updates.hasCheckmark
          : updates.isDelivered !== undefined
            ? updates.isDelivered
            : row.hasCheckmark;

      if (updates.items) {
        const cleanItems = normalizeOrderItems(updates.items);
        const unitPrices = buildOrderUnitPrices(
          cleanItems,
          dishMap,
          updates.unitPrices ?? row.unitPrices
        );
        return {
          ...row,
          ...updates,
          status: nextStatus,
          hasCheckmark: nextHasCheckmark,
          items: cleanItems,
          unitPrices,
          updatedAt: now,
        };
      }

      return {
        ...row,
        ...updates,
        status: nextStatus,
        hasCheckmark: nextHasCheckmark,
        updatedAt: now,
      };
    });

    if (!found) return null;
    return { ...sheet, orders: newOrders };
  };
}

const OrderContext = createContext<OrderContextType | undefined>(undefined);

export function OrderProvider({ children }: { children: React.ReactNode }) {
  const [selectedDate, setSelectedDate] = useState<string>(getTodayString());
  // Khởi tạo mặc định 'morning' đồng nhất trên cả SSR và initial client render để tránh Hydration error
  const [selectedSession, setSelectedSession] = useState<MenuSession>('morning');

  // Sau khi client mount, tự động cập nhật ca theo thời gian thực (từ 13:00 trở đi là ca chiều)
  // và đọc query ?date=YYYY-MM-DD nếu mở từ push notification (hoặc đồng bộ lại ngày hôm nay nếu HTML bị cache)
  useEffect(() => {
    const h = getCurrentHourVN();
    if (h >= 13) {
      setSelectedSession('afternoon');
    }
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const dateParam = params.get('date');
      if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        setSelectedDate(dateParam);
      } else {
        setSelectedDate(getTodayString());
      }
      const quickOrderParam = params.get('quickOrder');
      if (quickOrderParam) {
        setFocusedOrderId(quickOrderParam);
      }
    }
  }, []);

  const { isLoggedIn, isAdmin, isAuthLoading } = useAuth();
  const canAccessAdminData = isLoggedIn && isAdmin;

  const [dishes, setDishes] = useState<Dish[]>([]);
  const [dailySheet, setDailySheet] = useState<DailySheet | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncVersion, setSyncVersion] = useState(0);
  const [allDailySheets, setAllDailySheets] = useState<DailySheet[]>([]);
  const [isFirebaseConfigured, setIsFirebaseConfigured] = useState<boolean>(false);
  const [focusedOrderId, setFocusedOrderId] = useState<string | null>(null);

  const focusOrder = useCallback((date: string, session: MenuSession, orderId: string) => {
    setSelectedDate(date);
    setSelectedSession(session);
    setFocusedOrderId(orderId);
  }, []);

  const clearFocusedOrder = useCallback(() => {
    setFocusedOrderId(null);
  }, []);

  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const hasLoadedSheetRef = useRef(false);
  const hasLoadedDishesRef = useRef(false);
  const loadErrorRef = useRef<string | null>(null);
  const selectedDateRef = useRef<string>(selectedDate);
  const hiddenAtRef = useRef<number | null>(null);
  const lastServerSheetFetchRef = useRef<number>(0);

  // Nguồn sự thật tách biệt: bản server + danh sách thay đổi optimistic đang chờ transaction commit
  const serverSheetsByDateRef = useRef<Map<string, DailySheet>>(new Map());
  const pendingOpsByDateRef = useRef<Map<string, PendingSheetOp[]>>(new Map());
  const latestSheetsByDateRef = useRef<Map<string, DailySheet>>(new Map());
  const recentlyCommittedAtRef = useRef<Map<string, number>>(new Map());
  const sheetWriteQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const nextOpIdRef = useRef<number>(1);

  const dishesRef = useRef<Dish[]>(dishes);
  dishesRef.current = dishes;
  const dailySheetRef = useRef<DailySheet | null>(dailySheet);
  dailySheetRef.current = dailySheet;
  selectedDateRef.current = selectedDate;

  useEffect(() => {
    loadErrorRef.current = loadError;
  }, [loadError]);

  const clearScheduledRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const retryLoad = useCallback(() => {
    clearScheduledRetry();
    retryCountRef.current = 0;
    setLoadError(null);
    setSyncVersion((v) => v + 1);
  }, [clearScheduledRetry]);

  const scheduleAutoRetry = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (retryTimerRef.current !== null) return;
    if (retryCountRef.current >= 3) return;
    const delayMs = 2000 * Math.pow(2, retryCountRef.current);
    retryCountRef.current += 1;
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      setSyncVersion((v) => v + 1);
    }, delayMs);
  }, []);

  useEffect(() => {
    return () => clearScheduledRetry();
  }, [clearScheduledRetry]);

  useEffect(() => {
    setIsFirebaseConfigured(getFirebaseInstance().isConfigured);
  }, []);

  // Chiếu trạng thái hiển thị của 1 ngày = bản server mới nhất + các pending optimistic ops đang chạy
  const projectSheetForDate = useCallback(
    (dateStr: string): { exists: boolean; sheet: DailySheet } => {
      const serverSheet = serverSheetsByDateRef.current.get(dateStr) || null;
      const ops = pendingOpsByDateRef.current.get(dateStr);

      if (!ops || ops.length === 0) {
        if (!serverSheet) {
          return { exists: false, sheet: createEmptySheet(dateStr) };
        }
        return { exists: true, sheet: serverSheet };
      }

      let current: DailySheet = serverSheet ?? createEmptySheet(dateStr);
      let mutated = Boolean(serverSheet);
      for (const op of ops) {
        const next = op.apply(current);
        if (next) {
          current = {
            ...next,
            date: dateStr,
            dishIds: next.dishIds || next.morningDishIds || [],
            morningDishIds: next.morningDishIds ?? next.dishIds ?? [],
            afternoonDishIds: next.afternoonDishIds ?? next.dishIds ?? [],
            orders: next.orders || [],
          };
          mutated = true;
        }
      }

      const hasMenu =
        (current.morningDishIds?.length ?? 0) > 0 ||
        (current.afternoonDishIds?.length ?? 0) > 0;
      const hasOrders = current.orders.length > 0;

      return {
        exists: mutated && (hasMenu || hasOrders),
        sheet: current,
      };
    },
    []
  );

  const syncProjectedDateToState = useCallback(
    (dateStr: string, opts?: { updateSelectedEvenIfMissing?: boolean }) => {
      const { exists, sheet } = projectSheetForDate(dateStr);

      if (exists) {
        latestSheetsByDateRef.current.set(dateStr, sheet);
      } else {
        latestSheetsByDateRef.current.delete(dateStr);
      }

      setAllDailySheets((prev) => {
        const idx = prev.findIndex((s) => s.date === dateStr);
        if (exists) {
          if (idx === -1) return [...prev, sheet];
          if (prev[idx] === sheet) return prev;
          return prev.map((s) => (s.date === dateStr ? sheet : s));
        }
        if (idx === -1) return prev;
        return prev.filter((s) => s.date !== dateStr);
      });

      if (dateStr === selectedDateRef.current && (exists || opts?.updateSelectedEvenIfMissing)) {
        setDailySheet(sheet);
      }
    },
    [projectSheetForDate]
  );

  const applyIncomingServerSheet = useCallback(
    (
      dateStr: string,
      remote: DailySheet | null,
      meta?: { fromCache?: boolean; authoritative?: boolean }
    ) => {
      const fromCache = Boolean(meta?.fromCache);
      const existingServer = serverSheetsByDateRef.current.get(dateStr) || null;

      if (remote) {
        const cleaned = stripSampleOrders(remote);
        // Không để snapshot cache cũ ghi đè lên dữ liệu đã xác nhận từ server
        if (fromCache && existingServer) {
          return;
        }
        // Không để snapshot đến trễ kéo lùi UI sau khi transaction đã commit
        // (bỏ qua kiểm tra khi đọc trực tiếp từ server - đó luôn là bản mới nhất)
        if (!meta?.authoritative && isStaleSnapshot(existingServer, cleaned)) {
          return;
        }
        serverSheetsByDateRef.current.set(dateStr, cleaned);
        syncProjectedDateToState(dateStr, { updateSelectedEvenIfMissing: true });
      } else if (!fromCache) {
        const recentCommitAt = recentlyCommittedAtRef.current.get(dateStr);
        if (recentCommitAt && Date.now() - recentCommitAt < RECENT_COMMIT_GRACE_MS) {
          return;
        }
        serverSheetsByDateRef.current.delete(dateStr);
        syncProjectedDateToState(dateStr, { updateSelectedEvenIfMissing: true });
      }
    },
    [syncProjectedDateToState]
  );

  const applyIncomingAllServerSheets = useCallback(
    (sheets: DailySheet[], meta?: { fromCache?: boolean }) => {
      const fromCache = Boolean(meta?.fromCache);
      const incomingDates = new Set<string>();
      const nowMs = Date.now();

      for (const raw of sheets) {
        const cleaned = stripSampleOrders(raw);
        incomingDates.add(cleaned.date);
        const existing = serverSheetsByDateRef.current.get(cleaned.date);
        if (fromCache && existing) continue;
        if (isStaleSnapshot(existing, cleaned)) continue;
        serverSheetsByDateRef.current.set(cleaned.date, cleaned);
      }

      if (!fromCache) {
        for (const existingDate of Array.from(serverSheetsByDateRef.current.keys())) {
          if (incomingDates.has(existingDate)) continue;
          const recentCommitAt = recentlyCommittedAtRef.current.get(existingDate);
          if (recentCommitAt && nowMs - recentCommitAt < RECENT_COMMIT_GRACE_MS) {
            continue;
          }
          serverSheetsByDateRef.current.delete(existingDate);
        }
      }

      const allDates = new Set<string>([
        ...Array.from(serverSheetsByDateRef.current.keys()),
        ...Array.from(pendingOpsByDateRef.current.keys()),
      ]);

      const nextAll: DailySheet[] = [];
      const nextLatest = new Map<string, DailySheet>();
      for (const dateStr of Array.from(allDates)) {
        const { exists, sheet } = projectSheetForDate(dateStr);
        if (exists) {
          nextAll.push(sheet);
          nextLatest.set(dateStr, sheet);
        }
      }

      latestSheetsByDateRef.current = nextLatest;
      setAllDailySheets(nextAll);

      const currentSelected = selectedDateRef.current;
      if (hasLoadedSheetRef.current || incomingDates.has(currentSelected)) {
        const { sheet } = projectSheetForDate(currentSelected);
        setDailySheet(sheet);
      }
    },
    [projectSheetForDate]
  );

  const refreshSheetFromServer = useCallback(
    async (dateStr?: string, opts?: { force?: boolean }) => {
      if (!canAccessAdminData) return;
      const targetDate = dateStr || selectedDateRef.current;
      const nowMs = Date.now();
      if (!opts?.force && nowMs - lastServerSheetFetchRef.current < 1500) {
        return;
      }
      lastServerSheetFetchRef.current = nowMs;
      try {
        const remote = await fetchDailySheetFromServer(targetDate);
        if (remote) {
          applyIncomingServerSheet(targetDate, remote, { fromCache: false, authoritative: true });
        } else {
          recentlyCommittedAtRef.current.delete(targetDate);
          applyIncomingServerSheet(targetDate, null, { fromCache: false });
        }
        if (targetDate === selectedDateRef.current) {
          hasLoadedSheetRef.current = true;
          setLoadError(null);
          setIsLoading(false);
        }
      } catch (err) {
        console.warn(`[OrderContext] Đồng bộ lại sheet ${targetDate} từ server thất bại:`, err);
      }
    },
    [canAccessAdminData, applyIncomingServerSheet],
  );

  // Ghi nguyên tử theo từng ngày: tuần tự trên cùng thiết bị + Firestore Transaction chống ghi đè chéo giữa nhiều thiết bị & bank webhook
  const enqueueSheetMutation = useCallback(
    async (
      dateStr: string,
      mutator: DailySheetMutator,
      options?: {
        optimistic?: boolean;
        alertOnError?: boolean;
        rethrow?: boolean;
      }
    ): Promise<DailySheet | null> => {
      const useOptimistic = options?.optimistic !== false;
      const alertOnError = options?.alertOnError !== false;
      const rethrow = Boolean(options?.rethrow);

      const opId = nextOpIdRef.current++;
      if (useOptimistic) {
        const existingOps = pendingOpsByDateRef.current.get(dateStr) || [];
        pendingOpsByDateRef.current.set(dateStr, [...existingOps, { id: opId, apply: mutator }]);
        syncProjectedDateToState(dateStr, { updateSelectedEvenIfMissing: true });
      }

      const removePendingOp = () => {
        if (!useOptimistic) return;
        const currentOps = pendingOpsByDateRef.current.get(dateStr) || [];
        const remaining = currentOps.filter((op) => op.id !== opId);
        if (remaining.length > 0) {
          pendingOpsByDateRef.current.set(dateStr, remaining);
        } else {
          pendingOpsByDateRef.current.delete(dateStr);
        }
      };

      const prevTask = sheetWriteQueueRef.current.get(dateStr) || Promise.resolve();
      let committedSheet: DailySheet | null = null;

      const runTask = prevTask
        .catch(() => {})
        .then(async () => {
          try {
            const outcome = await mutateDailySheetInFirestore(dateStr, mutator, dishesRef.current);
            committedSheet = stripSampleOrders(outcome.sheet);

            removePendingOp();

            if (outcome.deleted) {
              recentlyCommittedAtRef.current.delete(dateStr);
              serverSheetsByDateRef.current.delete(dateStr);
            } else {
              if (outcome.changed) {
                recentlyCommittedAtRef.current.set(dateStr, Date.now());
              }
              serverSheetsByDateRef.current.set(dateStr, committedSheet);
            }
            syncProjectedDateToState(dateStr, { updateSelectedEvenIfMissing: true });
          } catch (err) {
            console.error(`[Firebase] Lưu sheet ${dateStr} thất bại:`, err);
            removePendingOp();
            syncProjectedDateToState(dateStr, { updateSelectedEvenIfMissing: true });
            void refreshSheetFromServer(dateStr, { force: true });
            if (alertOnError) {
              alert(
                'Không lưu được dữ liệu lên Firebase (mạng yếu hoặc mất kết nối). Dữ liệu đã được đồng bộ lại từ máy chủ, vui lòng kiểm tra và thử lại.'
              );
            }
            if (rethrow) {
              throw err;
            }
          }
        });

      sheetWriteQueueRef.current.set(dateStr, runTask);
      await runTask;
      return committedSheet;
    },
    [syncProjectedDateToState, refreshSheetFromServer]
  );

  // Tự động đồng bộ ngay khi có Push Notification, khi mở lại app từ nền (PWA/Safari), hoặc khi mạng khôi phục
  useEffect(() => {
    if (typeof window === 'undefined' || isAuthLoading || !canAccessAdminData) return;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenDuration = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = null;
      refreshSheetFromServer(selectedDateRef.current);
      if (
        hiddenDuration >= 15000 ||
        loadErrorRef.current ||
        !hasLoadedSheetRef.current ||
        !hasLoadedDishesRef.current
      ) {
        retryLoad();
      }
    };

    const handleOnline = () => {
      refreshSheetFromServer(selectedDateRef.current, { force: true });
      retryLoad();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        refreshSheetFromServer(selectedDateRef.current, { force: true });
        retryLoad();
      }
    };

    const handleBankSync = (event: Event) => {
      const detail = (event as CustomEvent<BankSyncEventDetail>).detail;
      let targetDate: string | undefined;
      let targetQuickOrderId: string | undefined;
      const rawUrl = detail?.payload?.url;
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl, window.location.origin);
          const dateParam = parsed.searchParams.get('date');
          if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
            targetDate = dateParam;
          }
          const quickParam = parsed.searchParams.get('quickOrder');
          if (quickParam) {
            targetQuickOrderId = quickParam;
          }
        } catch {
          // Ignore malformed URL
        }
      }
      if (detail?.source === 'focus') {
        if (targetDate && targetDate !== selectedDateRef.current) {
          setSelectedDate(targetDate);
        }
        if (targetQuickOrderId) {
          setFocusedOrderId(targetQuickOrderId);
        }
      }
      refreshSheetFromServer(targetDate || selectedDateRef.current, { force: true });
      if (targetDate && targetDate !== selectedDateRef.current) {
        refreshSheetFromServer(selectedDateRef.current, { force: true });
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener(BANK_SYNC_EVENT, handleBankSync);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener(BANK_SYNC_EVENT, handleBankSync);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isAuthLoading, canAccessAdminData, retryLoad, refreshSheetFromServer]);

  // Dữ liệu đã nằm hết trên Firebase (realtime) nên không cần làm mới thủ công
  const refreshSalesDays = useCallback(async () => {}, []);

  // 1. Món ăn + danh sách ngày có đơn: CHỜ kiểm tra tài khoản xong và CHỈ tải từ Firebase khi đã đăng nhập Admin
  useEffect(() => {
    if (isAuthLoading) return;

    if (!canAccessAdminData) {
      clearScheduledRetry();
      retryCountRef.current = 0;
      hasLoadedDishesRef.current = false;
      serverSheetsByDateRef.current.clear();
      pendingOpsByDateRef.current.clear();
      latestSheetsByDateRef.current.clear();
      recentlyCommittedAtRef.current.clear();
      sheetWriteQueueRef.current.clear();
      setDishes([]);
      setAllDailySheets([]);
      setLoadError(null);
      return;
    }

    let seeded = false;
    const unsubDishes = subscribeDishes(
      (remote, meta) => {
        hasLoadedDishesRef.current = true;
        if (hasLoadedSheetRef.current) {
          setLoadError(null);
        }
        if (remote) {
          setDishes([...remote].sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0)));
        } else if (!seeded && !meta?.fromCache) {
          // Lần đầu chưa có món nào trên cloud: tạo danh mục mặc định
          seeded = true;
          setDishes(INITIAL_DISHES);
          pushDishesToFirestore(INITIAL_DISHES).catch((e) => console.warn(e));
        }
      },
      (err) => {
        setLoadError(err.message || 'Không thể tải danh sách món từ Firebase');
        scheduleAutoRetry();
      }
    );

    const unsubDays = subscribeAllSheets(
      (sheets, meta) => {
        applyIncomingAllServerSheets(sheets, meta);
      },
      (err) => {
        console.warn('[OrderContext] Lỗi lắng nghe danh sách ngày:', err);
        scheduleAutoRetry();
      }
    );

    return () => {
      unsubDishes();
      unsubDays();
    };
  }, [
    isAuthLoading,
    canAccessAdminData,
    syncVersion,
    clearScheduledRetry,
    scheduleAutoRetry,
    applyIncomingAllServerSheets,
  ]);

  // 2. Sheet của ngày đang chọn: CHỜ kiểm tra tài khoản xong và CHỈ tải từ Firebase khi đã đăng nhập Admin
  useEffect(() => {
    if (isAuthLoading) {
      setIsLoading(true);
      return;
    }

    if (!canAccessAdminData) {
      hasLoadedSheetRef.current = false;
      setDailySheet(null);
      setIsLoading(false);
      setLoadError(null);
      return;
    }

    let active = true;
    let receivedServerSnapshot = false;
    const alreadyShowingSelected = dailySheetRef.current?.date === selectedDate;
    const hasPrefetchedSelected = serverSheetsByDateRef.current.has(selectedDate);

    if (hasPrefetchedSelected && !alreadyShowingSelected) {
      syncProjectedDateToState(selectedDate, { updateSelectedEvenIfMissing: true });
      hasLoadedSheetRef.current = true;
      setIsLoading(false);
    } else if (!alreadyShowingSelected) {
      hasLoadedSheetRef.current = false;
      setIsLoading(true);
    }
    setLoadError(null);

    const unsubscribe = subscribeDailySheet(
      selectedDate,
      (remote, meta) => {
        if (!active) return;
        const fromCache = Boolean(meta?.fromCache);
        if (!fromCache) {
          receivedServerSnapshot = true;
          hasLoadedSheetRef.current = true;
          retryCountRef.current = 0;
          clearScheduledRetry();
          setLoadError(null);
        }
        applyIncomingServerSheet(selectedDate, remote, { fromCache });
        if (!fromCache || remote) {
          setIsLoading(false);
        }
      },
      (err) => {
        if (!active) return;
        setLoadError(err.message || 'Không thể tải dữ liệu đơn hàng từ Firebase');
        setIsLoading(false);
        scheduleAutoRetry();
      }
    );

    // Chống treo kết nối ngầm khi mở app (đặc biệt trên Safari/PWA): nếu quá 10s chưa có phản hồi từ server, tự thử lại hoặc báo lỗi
    const stallTimer = window.setTimeout(() => {
      if (!active || receivedServerSnapshot) return;
      if (retryCountRef.current < 3) {
        retryCountRef.current += 1;
        setSyncVersion((v) => v + 1);
      } else {
        setLoadError('Kết nối Firebase quá lâu. Vui lòng bấm Tải lại.');
        setIsLoading(false);
      }
    }, 10000);

    return () => {
      active = false;
      window.clearTimeout(stallTimer);
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, isAuthLoading, canAccessAdminData, syncVersion]);

  // Danh sách ngày có đơn (kèm tổng tiền đã tính ship & giảm giá) tự cập nhật khi sheet hoặc menu đổi
  const activeSalesDays = React.useMemo<ActiveSalesDayInfo[]>(() => {
    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    return allDailySheets
      .filter((s) => s.orders && s.orders.length > 0)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, MAX_ACTIVE_SALES_DAYS)
      .map((s) => ({
        date: s.date,
        orderCount: s.orders.length,
        morningOrderCount: s.orders.filter(
          (o) => !o.isQuickOrder && (o.session || 'morning') === 'morning'
        ).length,
        afternoonOrderCount: s.orders.filter(
          (o) => !o.isQuickOrder && o.session === 'afternoon'
        ).length,
        quickOrderCount: s.orders.filter((o) => Boolean(o.isQuickOrder)).length,
        totalRevenue: s.orders.reduce(
          (sum, order) => sum + calculateOrderTotal(order, dishMap).total,
          0
        ),
        updatedAt: s.updatedAt,
      }));
  }, [allDailySheets, dishes]);

  // Dishes cho ca sáng
  const morningDishes = React.useMemo(() => {
    if (!dailySheet || !dishes || dishes.length === 0) return dishes || [];
    const dishMap = new Map(dishes.map(d => [d.id, d]));
    const ids = dailySheet.morningDishIds ?? dailySheet.dishIds ?? [];
    return ids
      .map(id => dishMap.get(id))
      .filter((d): d is Dish => Boolean(d));
  }, [dailySheet, dishes]);

  // Dishes cho ca chiều
  const afternoonDishes = React.useMemo(() => {
    if (!dailySheet || !dishes || dishes.length === 0) return dishes || [];
    const dishMap = new Map(dishes.map(d => [d.id, d]));
    const ids = dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [];
    return ids
      .map(id => dishMap.get(id))
      .filter((d): d is Dish => Boolean(d));
  }, [dailySheet, dishes]);

  // Active dishes hiện đang làm cột trên sheet theo ca được chọn
  const activeDishes = React.useMemo(() => {
    return selectedSession === 'afternoon' ? afternoonDishes : morningDishes;
  }, [selectedSession, morningDishes, afternoonDishes]);

  // Orders được phân loại theo ca (chỉ tính đơn chính trong ngày; đơn ngoài hiển thị ở mục Đơn Ngoài)
  const morningOrders = React.useMemo(() => {
    if (!dailySheet?.orders) return [];
    return dailySheet.orders.filter(o => !o.isQuickOrder && (o.session || 'morning') === 'morning');
  }, [dailySheet?.orders]);

  const afternoonOrders = React.useMemo(() => {
    if (!dailySheet?.orders) return [];
    return dailySheet.orders.filter(o => !o.isQuickOrder && o.session === 'afternoon');
  }, [dailySheet?.orders]);

  const sessionOrders = React.useMemo(() => {
    return selectedSession === 'afternoon' ? afternoonOrders : morningOrders;
  }, [selectedSession, morningOrders, afternoonOrders]);

  // Thêm dòng đơn hàng mới (chỉ append đúng đơn mới trong Firestore Transaction -> không bao giờ ghi đè tích giao/CK của thiết bị khác)
  const addOrderRow = useCallback(
    (data: Partial<OrderRow>, targetDateOverride?: string): OrderRow | null => {
      const targetDate = targetDateOverride || selectedDateRef.current;
      const currentSheet =
        latestSheetsByDateRef.current.get(targetDate) ||
        (targetDate === selectedDateRef.current ? dailySheetRef.current : createEmptySheet(targetDate));
      if (!currentSheet) return null;

      const rowSession: MenuSession = data.session || selectedSession;
      const sameSessionOrders = (currentSheet.orders || []).filter(
        (o) => (o.session || 'morning') === rowSession
      );

      const hasExplicitStt = typeof data.stt === 'number' && data.stt > 0;
      const optimisticStt = hasExplicitStt
        ? data.stt!
        : sameSessionOrders.length > 0
          ? Math.max(...sameSessionOrders.map((o) => o.stt || 0)) + 1
          : 1;

      const cleanItems = normalizeOrderItems(data.items);
      const dishMap = new Map(dishesRef.current.map((d) => [d.id, d]));
      const now = new Date().toISOString();
      const isPaid = !!data.isPaid;
      const isDelivered = !!data.isDelivered;
      const discountAmount = Math.max(0, Math.round(data.discountAmount || 0));
      const shippingAmount = Math.max(0, Math.round(data.shippingAmount || 0));

      const newRow: OrderRow = {
        id: data.id || `row-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        stt: optimisticStt,
        session: rowSession,
        customerName: data.customerName || '',
        roomOrAddress: data.roomOrAddress || '',
        phone: data.phone || '',
        items: cleanItems,
        unitPrices: buildOrderUnitPrices(cleanItems, dishMap, data.unitPrices),
        extraNote: data.extraNote || '',
        status: resolveOrderStatus(isPaid, isDelivered, data.status),
        hasCheckmark: isDelivered,
        isDelivered,
        ...(data.isQuickOrder ? { isQuickOrder: true } : {}),
        ...(discountAmount > 0 ? { discountAmount } : {}),
        ...(shippingAmount > 0 ? { shippingAmount } : {}),
        ...(isPaid
          ? {
              isPaid: true,
              paymentMethod: data.paymentMethod || 'cash',
              paidAt: data.paidAt || now,
            }
          : {}),
        createdAt: data.createdAt || now,
      };

      void enqueueSheetMutation(targetDate, (sheet) => {
        if ((sheet.orders || []).some((o) => o.id === newRow.id)) {
          return null;
        }
        const serverSameSession = (sheet.orders || []).filter(
          (o) => (o.session || 'morning') === rowSession
        );
        const serverStt = hasExplicitStt
          ? newRow.stt
          : serverSameSession.length > 0
            ? Math.max(...serverSameSession.map((o) => o.stt || 0)) + 1
            : 1;
        const rowToInsert: OrderRow = {
          ...newRow,
          stt: serverStt,
        };
        return {
          ...sheet,
          orders: [...(sheet.orders || []), rowToInsert],
        };
      });

      return newRow;
    },
    [selectedSession, enqueueSheetMutation]
  );

  // Cập nhật dòng (chỉ patch đúng dòng & trường thay đổi trên bản server mới nhất)
  const updateOrderRow = useCallback(
    (rowId: string, updates: Partial<OrderRow>) => {
      const targetDate = selectedDateRef.current;
      if (!dailySheetRef.current) return;
      const dishMap = new Map(dishesRef.current.map((d) => [d.id, d]));
      const now = new Date().toISOString();
      void enqueueSheetMutation(targetDate, buildUpdateOrderMutator(rowId, updates, dishMap, now));
    },
    [enqueueSheetMutation]
  );

  // Xoá dòng (chỉ lọc bỏ đúng rowId trên bản server mới nhất)
  const deleteOrderRow = useCallback(
    (rowId: string) => {
      const targetDate = selectedDateRef.current;
      if (!dailySheetRef.current) return;
      void enqueueSheetMutation(targetDate, (sheet) => {
        const orders = sheet.orders || [];
        const newOrders = orders.filter((r) => r.id !== rowId);
        if (newOrders.length === orders.length) return null;
        return { ...sheet, orders: newOrders };
      });
    },
    [enqueueSheetMutation]
  );

  // Thay đổi số lượng ô món ăn nhanh (+ / - hoặc nhập số thập phân)
  const quickChangeCell = useCallback(
    (rowId: string, dishId: string, qty: number) => {
      const targetDate = selectedDateRef.current;
      if (!dailySheetRef.current) return;
      const normalizedQty = roundQuantity(qty);
      const dishMap = new Map(dishesRef.current.map((d) => [d.id, d]));
      const now = new Date().toISOString();

      void enqueueSheetMutation(targetDate, (sheet) => {
        let found = false;
        const newOrders = (sheet.orders || []).map((row) => {
          if (row.id !== rowId) return row;
          found = true;
          const newItems = { ...row.items };
          if (normalizedQty <= 0) {
            delete newItems[dishId];
          } else {
            newItems[dishId] = normalizedQty;
          }
          const unitPrices = buildOrderUnitPrices(newItems, dishMap, row.unitPrices);
          return { ...row, items: newItems, unitPrices, updatedAt: now };
        });
        if (!found) return null;
        return { ...sheet, orders: newOrders };
      });
    },
    [enqueueSheetMutation]
  );

  // Bật/tắt trạng thái đã giao cả dòng (ghi rõ ý định true/false trong Transaction -> không bị mất tích khi máy khác thêm đơn)
  const toggleRowDelivered = useCallback(
    (rowId: string) => {
      const targetDate = selectedDateRef.current;
      const currentSheet = latestSheetsByDateRef.current.get(targetDate) || dailySheetRef.current;
      if (!currentSheet) return;
      const currentRow = (currentSheet.orders || []).find((r) => r.id === rowId);
      if (!currentRow) return;

      const nextDelivered = !currentRow.isDelivered;
      const now = new Date().toISOString();

      void enqueueSheetMutation(targetDate, (sheet) => {
        let found = false;
        const newOrders = (sheet.orders || []).map((row) => {
          if (row.id !== rowId) return row;
          found = true;
          return {
            ...row,
            isDelivered: nextDelivered,
            hasCheckmark: nextDelivered,
            status: resolveOrderStatus(row.isPaid, nextDelivered, row.status),
            updatedAt: now,
          };
        });
        if (!found) return null;
        return { ...sheet, orders: newOrders };
      });
    },
    [enqueueSheetMutation]
  );

  // Xác nhận tại quầy: bấm lần 1 đánh dấu đã thu tiền, bấm lần nữa để hoàn tác.
  const confirmCashPayment = useCallback(
    (rowId: string) => {
      const targetDate = selectedDateRef.current;
      const currentSheet = latestSheetsByDateRef.current.get(targetDate) || dailySheetRef.current;
      if (!currentSheet) return;
      const currentRow = (currentSheet.orders || []).find((r) => r.id === rowId);
      if (!currentRow) return;

      const nextIsPaid = !currentRow.isPaid;
      const now = new Date().toISOString();

      void enqueueSheetMutation(targetDate, (sheet) => {
        let found = false;
        let changed = false;
        const newOrders = (sheet.orders || []).map((row) => {
          if (row.id !== rowId) return row;
          found = true;
          if (!nextIsPaid) {
            changed = true;
            return {
              ...row,
              isPaid: false,
              status: resolveOrderStatus(false, row.isDelivered),
              paymentMethod: undefined,
              paidAt: undefined,
              paymentEventId: undefined,
              updatedAt: now,
            };
          }
          // Không ghi đè thành tiền mặt nếu webhook ngân hàng vừa xác nhận Đã CK trước đó
          if (row.isPaid && row.paymentMethod === 'bank_transfer') {
            return row;
          }
          changed = true;
          return {
            ...row,
            isPaid: true,
            status: 'paid' as const,
            paymentMethod: 'cash' as const,
            paidAt: now,
            paymentEventId: undefined,
            updatedAt: now,
          };
        });
        if (!found || !changed) return null;
        return { ...sheet, orders: newOrders };
      });
    },
    [enqueueSheetMutation]
  );

  // Cập nhật một đơn hàng ở bất kỳ ngày nào trong 60 ngày (atomic Transaction theo ngày + optimistic update)
  const updateOrderInSheet = useCallback(
    async (dateStr: string, rowId: string, updates: Partial<OrderRow>) => {
      const dishMap = new Map(dishesRef.current.map((d) => [d.id, d]));
      const now = new Date().toISOString();
      await enqueueSheetMutation(
        dateStr,
        buildUpdateOrderMutator(rowId, updates, dishMap, now),
        { alertOnError: false, rethrow: true }
      );
    },
    [enqueueSheetMutation]
  );

  // Xóa một đơn hàng ở bất kỳ ngày nào trong 60 ngày
  const deleteOrderInSheet = useCallback(
    async (dateStr: string, rowId: string) => {
      await enqueueSheetMutation(
        dateStr,
        (sheet) => {
          const orders = sheet.orders || [];
          const newOrders = orders.filter((r) => r.id !== rowId);
          if (newOrders.length === orders.length) return null;
          return { ...sheet, orders: newOrders };
        },
        { alertOnError: false, rethrow: true }
      );
    },
    [enqueueSheetMutation]
  );

  // Đánh dấu đã trả (tiền mặt / chuyển khoản) hoặc hoàn tác cho bất kỳ đơn hàng nào trong 60 ngày
  const setOrderPaymentStatus = useCallback(
    async (dateStr: string, rowId: string, paymentMethod: PaymentMethod | null) => {
      const currentSheet = latestSheetsByDateRef.current.get(dateStr);
      const wasAlreadyPaid = Boolean(currentSheet?.orders.find((o) => o.id === rowId)?.isPaid);
      const now = new Date().toISOString();

      await enqueueSheetMutation(
        dateStr,
        (sheet) => {
          let found = false;
          let changed = false;
          const newOrders = (sheet.orders || []).map((row) => {
            if (row.id !== rowId) return row;
            found = true;
            if (paymentMethod === null) {
              changed = true;
              return {
                ...row,
                isPaid: false,
                status: resolveOrderStatus(false, row.isDelivered),
                paymentMethod: undefined,
                paidAt: undefined,
                paymentEventId: undefined,
                updatedAt: now,
              };
            }
            if (
              paymentMethod === 'cash' &&
              !wasAlreadyPaid &&
              row.isPaid &&
              row.paymentMethod === 'bank_transfer'
            ) {
              return row;
            }
            changed = true;
            return {
              ...row,
              isPaid: true,
              status: 'paid' as const,
              paymentMethod,
              paidAt: now,
              paymentEventId: undefined,
              updatedAt: now,
            };
          });
          if (!found || !changed) return null;
          return { ...sheet, orders: newOrders };
        },
        { alertOnError: false, rethrow: true }
      );
    },
    [enqueueSheetMutation]
  );

  // Đánh dấu đã trả (tiền mặt / chuyển khoản) hoặc hoàn tác hàng loạt theo từng ngày (gom 1 Transaction/ngày)
  const setMultipleOrdersPaymentStatus = useCallback(
    async (
      targets: Array<{ date: string; rowId: string }>,
      paymentMethod: PaymentMethod | null
    ) => {
      if (targets.length === 0) return;

      const byDate = new Map<string, Set<string>>();
      for (const item of targets) {
        const set = byDate.get(item.date) || new Set<string>();
        set.add(item.rowId);
        byDate.set(item.date, set);
      }

      const now = new Date().toISOString();
      const tasks: Promise<DailySheet | null>[] = [];

      for (const [dateStr, rowIds] of Array.from(byDate.entries())) {
        const currentSheet = latestSheetsByDateRef.current.get(dateStr);
        const alreadyPaidIds = new Set(
          (currentSheet?.orders || [])
            .filter((o) => rowIds.has(o.id) && o.isPaid)
            .map((o) => o.id)
        );

        tasks.push(
          enqueueSheetMutation(
            dateStr,
            (sheet) => {
              let changed = false;
              const newOrders = (sheet.orders || []).map((row) => {
                if (!rowIds.has(row.id)) return row;
                if (paymentMethod === null) {
                  changed = true;
                  return {
                    ...row,
                    isPaid: false,
                    status: resolveOrderStatus(false, row.isDelivered),
                    paymentMethod: undefined,
                    paidAt: undefined,
                    paymentEventId: undefined,
                    updatedAt: now,
                  };
                }
                if (
                  paymentMethod === 'cash' &&
                  !alreadyPaidIds.has(row.id) &&
                  row.isPaid &&
                  row.paymentMethod === 'bank_transfer'
                ) {
                  return row;
                }
                changed = true;
                return {
                  ...row,
                  isPaid: true,
                  status: 'paid' as const,
                  paymentMethod,
                  paidAt: now,
                  paymentEventId: undefined,
                  updatedAt: now,
                };
              });
              if (!changed) return null;
              return { ...sheet, orders: newOrders };
            },
            { alertOnError: false, rethrow: true }
          )
        );
      }

      await Promise.all(tasks);
    },
    [enqueueSheetMutation]
  );

  // MÓN ĂN & MENU: Ghi lên Firebase (chỉ cập nhật cột menu trên sheet, không bao giờ đụng tới mảng orders)
  const addOrUpdateDish = useCallback(
    async (dish: Dish) => {
      const currentDishes = dishesRef.current;
      let updated: Dish[];
      const exists = currentDishes.some((d) => d.id === dish.id);
      if (exists) {
        updated = currentDishes.map((d) => (d.id === dish.id ? dish : d));
      } else {
        updated = [...currentDishes, dish];
      }
      setDishes(updated);
      dishesRef.current = updated;
      await pushDishesToFirestore(updated).catch((e) =>
        console.error('[Firebase] Lưu món thất bại:', e)
      );

      if (dailySheetRef.current && !exists) {
        const targetDate = selectedDateRef.current;
        const targetSession = selectedSession;
        void enqueueSheetMutation(targetDate, (sheet) => {
          const currentMorning = sheet.morningDishIds ?? sheet.dishIds ?? [];
          const currentAfternoon = sheet.afternoonDishIds ?? sheet.dishIds ?? [];
          const newMorning =
            targetSession === 'morning' && !currentMorning.includes(dish.id)
              ? [...currentMorning, dish.id]
              : currentMorning;
          const newAfternoon =
            targetSession === 'afternoon' && !currentAfternoon.includes(dish.id)
              ? [...currentAfternoon, dish.id]
              : currentAfternoon;
          return {
            ...sheet,
            morningDishIds: newMorning,
            afternoonDishIds: newAfternoon,
            dishIds: newMorning,
          };
        });
      }
    },
    [selectedSession, enqueueSheetMutation]
  );

  const deleteDish = useCallback(
    async (dishId: string) => {
      const updated = dishesRef.current.filter((d) => d.id !== dishId);
      setDishes(updated);
      dishesRef.current = updated;
      await pushDishesToFirestore(updated).catch((e) =>
        console.error('[Firebase] Lưu món thất bại:', e)
      );

      if (dailySheetRef.current) {
        const targetDate = selectedDateRef.current;
        void enqueueSheetMutation(targetDate, (sheet) => {
          const currentMorning = sheet.morningDishIds ?? sheet.dishIds ?? [];
          const currentAfternoon = sheet.afternoonDishIds ?? sheet.dishIds ?? [];
          return {
            ...sheet,
            dishIds: (sheet.dishIds || []).filter((id) => id !== dishId),
            morningDishIds: currentMorning.filter((id) => id !== dishId),
            afternoonDishIds: currentAfternoon.filter((id) => id !== dishId),
          };
        });
      }
    },
    [enqueueSheetMutation]
  );

  const toggleDishInDailyMenu = useCallback(
    async (dishId: string, session?: MenuSession) => {
      const targetDate = selectedDateRef.current;
      const currentSheet = latestSheetsByDateRef.current.get(targetDate) || dailySheetRef.current;
      if (!currentSheet) return;
      const targetSession = session || selectedSession;

      const currentIds =
        targetSession === 'morning'
          ? (currentSheet.morningDishIds ?? currentSheet.dishIds ?? [])
          : (currentSheet.afternoonDishIds ?? currentSheet.dishIds ?? []);
      const shouldInclude = !currentIds.includes(dishId);

      await enqueueSheetMutation(targetDate, (sheet) => {
        const currentMorning = sheet.morningDishIds ?? sheet.dishIds ?? [];
        const currentAfternoon = sheet.afternoonDishIds ?? sheet.dishIds ?? [];

        let newMorning = [...currentMorning];
        let newAfternoon = [...currentAfternoon];

        if (targetSession === 'morning') {
          newMorning = shouldInclude
            ? newMorning.includes(dishId)
              ? newMorning
              : [...newMorning, dishId]
            : newMorning.filter((id) => id !== dishId);
        } else {
          newAfternoon = shouldInclude
            ? newAfternoon.includes(dishId)
              ? newAfternoon
              : [...newAfternoon, dishId]
            : newAfternoon.filter((id) => id !== dishId);
        }

        return {
          ...sheet,
          morningDishIds: newMorning,
          afternoonDishIds: newAfternoon,
          dishIds: newMorning,
        };
      });
    },
    [selectedSession, enqueueSheetMutation]
  );

  const setDailyMenuColumns = useCallback(
    async (dishIds: string[], session?: MenuSession) => {
      const targetDate = selectedDateRef.current;
      if (!dailySheetRef.current) return;
      const targetSession = session || selectedSession;

      await enqueueSheetMutation(targetDate, (sheet) => {
        const currentMorning = sheet.morningDishIds ?? sheet.dishIds ?? [];
        const currentAfternoon = sheet.afternoonDishIds ?? sheet.dishIds ?? [];
        const newMorning = targetSession === 'morning' ? dishIds : currentMorning;
        const newAfternoon = targetSession === 'afternoon' ? dishIds : currentAfternoon;
        return {
          ...sheet,
          morningDishIds: newMorning,
          afternoonDishIds: newAfternoon,
          dishIds: newMorning,
        };
      });
    },
    [selectedSession, enqueueSheetMutation]
  );

  const copyMenuSession = useCallback(
    async (from: MenuSession, to: MenuSession) => {
      const targetDate = selectedDateRef.current;
      if (!dailySheetRef.current) return;

      await enqueueSheetMutation(targetDate, (sheet) => {
        const sourceIds =
          from === 'morning'
            ? (sheet.morningDishIds ?? sheet.dishIds ?? [])
            : (sheet.afternoonDishIds ?? sheet.dishIds ?? []);

        const newMorning =
          to === 'morning' ? [...sourceIds] : (sheet.morningDishIds ?? sheet.dishIds ?? []);
        const newAfternoon =
          to === 'afternoon' ? [...sourceIds] : (sheet.afternoonDishIds ?? sheet.dishIds ?? []);

        return {
          ...sheet,
          morningDishIds: newMorning,
          afternoonDishIds: newAfternoon,
          dishIds: newMorning,
        };
      });
    },
    [enqueueSheetMutation]
  );

  // Đảo toàn bộ đơn hàng và menu giữa Ca Sáng <-> Ca Chiều của ngày đang chọn (atomic trên bản server mới nhất)
  const swapSessions = useCallback(async () => {
    const targetDate = selectedDateRef.current;
    if (!dailySheetRef.current) return;

    const now = new Date().toISOString();
    setSelectedSession((prev) => (prev === 'morning' ? 'afternoon' : 'morning'));

    await enqueueSheetMutation(
      targetDate,
      (sheet) => {
        const currentMorningIds = sheet.morningDishIds ?? sheet.dishIds ?? [];
        const currentAfternoonIds = sheet.afternoonDishIds ?? sheet.dishIds ?? [];
        const swappedOrders: OrderRow[] = (sheet.orders || []).map((row) =>
          row.isQuickOrder
            ? row
            : {
                ...row,
                session: (row.session || 'morning') === 'morning' ? 'afternoon' : 'morning',
                updatedAt: now,
              }
        );
        return {
          ...sheet,
          morningDishIds: [...currentAfternoonIds],
          afternoonDishIds: [...currentMorningIds],
          dishIds: [...currentAfternoonIds],
          orders: swappedOrders,
          updatedAt: now,
        };
      },
      { optimistic: false }
    );
  }, [enqueueSheetMutation]);

  // Chuyển toàn bộ đơn chính và menu của 1 ca sang ngày/ca đích (ghi đè lên đơn & menu hiện có ở ca đích)
  const moveSessionToTarget = useCallback(
    async (params: MoveSessionParams): Promise<boolean> => {
      const { sourceDate, sourceSession, targetDate, targetSession } = params;
      if (sourceDate === targetDate && sourceSession === targetSession) {
        return false;
      }

      const isSameDate = sourceDate === targetDate;
      const prevSourceTask = sheetWriteQueueRef.current.get(sourceDate) || Promise.resolve();
      const prevTargetTask = isSameDate
        ? Promise.resolve()
        : sheetWriteQueueRef.current.get(targetDate) || Promise.resolve();

      let moved = false;
      const runTask = Promise.all([
        prevSourceTask.catch(() => {}),
        prevTargetTask.catch(() => {}),
      ]).then(async () => {
        try {
          const outcome = await moveSessionInFirestore(params, dishesRef.current);
          const applyOutcome = (res: { date: string; deleted: boolean; sheet: DailySheet }) => {
            const cleaned = stripSampleOrders(res.sheet);
            if (res.deleted) {
              recentlyCommittedAtRef.current.delete(res.date);
              serverSheetsByDateRef.current.delete(res.date);
            } else {
              if (outcome.changed) {
                recentlyCommittedAtRef.current.set(res.date, Date.now());
              }
              serverSheetsByDateRef.current.set(res.date, cleaned);
            }
            syncProjectedDateToState(res.date, { updateSelectedEvenIfMissing: true });
          };

          if (isSameDate) {
            applyOutcome(outcome.target);
          } else {
            applyOutcome(outcome.source);
            applyOutcome(outcome.target);
          }

          if (outcome.changed) {
            moved = true;
            setSelectedDate(targetDate);
            setSelectedSession(targetSession);
          }
        } catch (err) {
          console.error(
            `[Firebase] Chuyển ca (${sourceDate}/${sourceSession} -> ${targetDate}/${targetSession}) thất bại:`,
            err
          );
          void refreshSheetFromServer(sourceDate, { force: true });
          if (!isSameDate) {
            void refreshSheetFromServer(targetDate, { force: true });
          }
          alert(
            'Không chuyển được đơn và menu lên Firebase (mạng yếu hoặc mất kết nối). Dữ liệu đã được đồng bộ lại từ máy chủ, vui lòng kiểm tra và thử lại.'
          );
        }
      });

      sheetWriteQueueRef.current.set(sourceDate, runTask);
      if (!isSameDate) {
        sheetWriteQueueRef.current.set(targetDate, runTask);
      }

      await runTask;
      return moved;
    },
    [syncProjectedDateToState, refreshSheetFromServer]
  );

  const deleteDailySheet = useCallback(
    async (dateStr: string) => {
      const prevTask = sheetWriteQueueRef.current.get(dateStr) || Promise.resolve();
      const deleteTask = prevTask
        .catch(() => {})
        .then(async () => {
          pendingOpsByDateRef.current.delete(dateStr);
          recentlyCommittedAtRef.current.delete(dateStr);
          await deleteDailySheetFromFirestore(dateStr);
          serverSheetsByDateRef.current.delete(dateStr);
          syncProjectedDateToState(dateStr, { updateSelectedEvenIfMissing: true });
          await refreshSalesDays();
        });

      sheetWriteQueueRef.current.set(dateStr, deleteTask);
      await deleteTask;
    },
    [syncProjectedDateToState, refreshSalesDays]
  );

  const resetToPhotoData = useCallback(() => {
    const targetDate = selectedDateRef.current;
    if (!dailySheetRef.current) return;
    const defaultIds = INITIAL_DISHES.map((d) => d.id);
    setDishes(INITIAL_DISHES);
    dishesRef.current = INITIAL_DISHES;
    void pushDishesToFirestore(INITIAL_DISHES);
    void enqueueSheetMutation(targetDate, () => ({
      date: targetDate,
      dishIds: defaultIds,
      morningDishIds: defaultIds,
      afternoonDishIds: defaultIds,
      orders: INITIAL_ORDERS,
      updatedAt: new Date().toISOString(),
    }));
  }, [enqueueSheetMutation]);

  const effectiveIsLoading =
    isAuthLoading ||
    isLoading ||
    (canAccessAdminData && !loadError && dailySheet?.date !== selectedDate);

  return (
    <OrderContext.Provider
      value={{
        selectedDate,
        setSelectedDate,
        selectedSession,
        setSelectedSession,
        dishes,
        dailySheet,
        activeDishes,
        morningDishes,
        afternoonDishes,
        sessionOrders,
        morningOrders,
        afternoonOrders,
        isLoading: effectiveIsLoading,
        loadError,
        retryLoad,
        activeSalesDays,
        allDailySheets,
        savedDaysCount: activeSalesDays.length,
        isFirebaseConfigured,
        focusedOrderId,
        focusOrder,
        clearFocusedOrder,
        addOrderRow,
        updateOrderRow,
        deleteOrderRow,
        quickChangeCell,
        toggleRowDelivered,
        confirmCashPayment,
        updateOrderInSheet,
        deleteOrderInSheet,
        setOrderPaymentStatus,
        setMultipleOrdersPaymentStatus,
        addOrUpdateDish,
        deleteDish,
        toggleDishInDailyMenu,
        setDailyMenuColumns,
        copyMenuSession,
        swapSessions,
        moveSessionToTarget,
        deleteDailySheet,
        resetToPhotoData,
        refreshSalesDays,
      }}
    >
      {children}
    </OrderContext.Provider>
  );
}

export function useOrder() {
  const context = useContext(OrderContext);
  if (!context) {
    throw new Error('useOrder must be used within an OrderProvider');
  }
  return context;
}
