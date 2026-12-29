'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { DailySheet, Dish, OrderRow, MenuSession, PaymentMethod } from '@/types';
import {
  MAX_ACTIVE_SALES_DAYS,
  pushDailySheetToFirestore,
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
  totalRevenue: number;
  updatedAt: string;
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
  // Order actions
  addOrderRow: (data: Partial<OrderRow>) => OrderRow | null;
  updateOrderRow: (rowId: string, updates: Partial<OrderRow>) => void;
  deleteOrderRow: (rowId: string) => void;
  quickChangeCell: (rowId: string, dishId: string, qty: number) => void;
  toggleRowDelivered: (rowId: string) => void;
  confirmCashPayment: (rowId: string) => void;
  updateOrderInSheet: (dateStr: string, rowId: string, updates: Partial<OrderRow>) => Promise<void>;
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
  deleteDailySheet: (dateStr: string) => Promise<void>;
  resetToPhotoData: () => void;
  refreshSalesDays: () => Promise<void>;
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
      const dateParam = new URLSearchParams(window.location.search).get('date');
      if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        setSelectedDate(dateParam);
      } else {
        setSelectedDate(getTodayString());
      }
    }
  }, []);

  const { isLoggedIn, isAdmin, isAuthLoading } = useAuth();
  const canAccessAdminData = isLoggedIn && isAdmin;

  const emptySheet = (date: string): DailySheet => ({
    date,
    dishIds: [],
    morningDishIds: [],
    afternoonDishIds: [],
    orders: [],
    updatedAt: new Date().toISOString(),
  });

  const [dishes, setDishes] = useState<Dish[]>([]);
  const [dailySheet, setDailySheet] = useState<DailySheet | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncVersion, setSyncVersion] = useState(0);
  const [allDailySheets, setAllDailySheets] = useState<DailySheet[]>([]);
  const [isFirebaseConfigured, setIsFirebaseConfigured] = useState<boolean>(false);

  const retryCountRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const hasLoadedSheetRef = useRef(false);
  const hasLoadedDishesRef = useRef(false);
  const loadErrorRef = useRef<string | null>(null);
  const selectedDateRef = useRef<string>(selectedDate);
  const hiddenAtRef = useRef<number | null>(null);
  const lastServerSheetFetchRef = useRef<number>(0);
  const latestSheetsByDateRef = useRef<Map<string, DailySheet>>(new Map());
  const sheetWriteQueueRef = useRef<Map<string, Promise<void>>>(new Map());

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    const map = new Map<string, DailySheet>();
    for (const s of allDailySheets) {
      map.set(s.date, s);
    }
    if (dailySheet) {
      map.set(dailySheet.date, dailySheet);
    }
    latestSheetsByDateRef.current = map;
  }, [allDailySheets, dailySheet]);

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
        const cleanedSheet: DailySheet = remote
          ? {
              ...remote,
              orders: remote.orders.filter((o) => !isSampleOrderId(o.id)),
            }
          : emptySheet(targetDate);

        if (remote) {
          latestSheetsByDateRef.current.set(targetDate, cleanedSheet);
          setAllDailySheets((prev) => {
            const exists = prev.some((s) => s.date === targetDate);
            return exists
              ? prev.map((s) => (s.date === targetDate ? cleanedSheet : s))
              : [...prev, cleanedSheet];
          });
        }
        if (targetDate === selectedDateRef.current) {
          hasLoadedSheetRef.current = true;
          setDailySheet(cleanedSheet);
          setLoadError(null);
          setIsLoading(false);
        }
      } catch (err) {
        console.warn(`[OrderContext] Đồng bộ lại sheet ${targetDate} từ server thất bại:`, err);
      }
    },
    [canAccessAdminData],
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
      const rawUrl = detail?.payload?.url;
      if (rawUrl) {
        try {
          const parsed = new URL(rawUrl, window.location.origin);
          const dateParam = parsed.searchParams.get('date');
          if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
            targetDate = dateParam;
          }
        } catch {
          // Ignore malformed URL
        }
      }
      if (detail?.source === 'focus' && targetDate && targetDate !== selectedDateRef.current) {
        setSelectedDate(targetDate);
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
      (sheets) => {
        setAllDailySheets(sheets);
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
  }, [isAuthLoading, canAccessAdminData, syncVersion, clearScheduledRetry, scheduleAutoRetry]);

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
    hasLoadedSheetRef.current = false;
    setIsLoading(true);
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
        if (remote) {
          setDailySheet({
            ...remote,
            orders: remote.orders.filter((o) => !isSampleOrderId(o.id)),
          });
        } else if (!fromCache) {
          setDailySheet(emptySheet(selectedDate));
        }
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
        morningOrderCount: s.orders.filter((o) => (o.session || 'morning') === 'morning').length,
        afternoonOrderCount: s.orders.filter((o) => o.session === 'afternoon').length,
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

  // Orders được phân loại theo ca
  const morningOrders = React.useMemo(() => {
    if (!dailySheet?.orders) return [];
    return dailySheet.orders.filter(o => (o.session || 'morning') === 'morning');
  }, [dailySheet?.orders]);

  const afternoonOrders = React.useMemo(() => {
    if (!dailySheet?.orders) return [];
    return dailySheet.orders.filter(o => o.session === 'afternoon');
  }, [dailySheet?.orders]);

  const sessionOrders = React.useMemo(() => {
    return selectedSession === 'afternoon' ? afternoonOrders : morningOrders;
  }, [selectedSession, morningOrders, afternoonOrders]);

  // Lưu sheet: Ghi thẳng lên Firebase (hiển thị ngay, realtime đồng bộ lại)
  const persistSheet = useCallback(async (newSheet: DailySheet) => {
    const normalizedSheet: DailySheet = {
      ...newSheet,
      dishIds: newSheet.dishIds || newSheet.morningDishIds || [],
      morningDishIds: newSheet.morningDishIds ?? newSheet.dishIds ?? [],
      afternoonDishIds: newSheet.afternoonDishIds ?? newSheet.dishIds ?? [],
      orders: newSheet.orders || [],
      updatedAt: new Date().toISOString(),
    };

    setDailySheet(normalizedSheet);
    try {
      await pushDailySheetToFirestore(normalizedSheet, dishes);
    } catch (err) {
      console.error('[Firebase] Lưu sheet thất bại:', err);
      alert('Không lưu được dữ liệu lên Firebase. Vui lòng kiểm tra kết nối mạng.');
    }
  }, [dishes]);

  // Thêm dòng đơn hàng mới
  const addOrderRow = (data: Partial<OrderRow>): OrderRow | null => {
    if (!dailySheet) return null;

    const rowSession: MenuSession = data.session || selectedSession;
    const sameSessionOrders = (dailySheet.orders || []).filter(
      o => (o.session || 'morning') === rowSession
    );

    const newStt = sameSessionOrders.length > 0
      ? Math.max(...sameSessionOrders.map(o => o.stt || 0)) + 1
      : 1;

    const cleanItems = normalizeOrderItems(data.items);
    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    const now = new Date().toISOString();
    const isPaid = !!data.isPaid;
    const discountAmount = Math.max(0, Math.round(data.discountAmount || 0));
    const shippingAmount = Math.max(0, Math.round(data.shippingAmount || 0));
    const newRow: OrderRow = {
      id: data.id || `row-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      stt: data.stt || newStt,
      session: rowSession,
      customerName: data.customerName || '',
      roomOrAddress: data.roomOrAddress || '',
      phone: data.phone || '',
      items: cleanItems,
      unitPrices: buildOrderUnitPrices(cleanItems, dishMap, data.unitPrices),
      extraNote: data.extraNote || '',
      status: isPaid ? 'paid' : (data.status || 'pending'),
      hasCheckmark: false,
      isDelivered: !!data.isDelivered,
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

    const newOrders = [...dailySheet.orders, newRow];
    persistSheet({
      ...dailySheet,
      orders: newOrders,
    });

    return newRow;
  };

  // Cập nhật dòng
  const updateOrderRow = (rowId: string, updates: Partial<OrderRow>) => {
    if (!dailySheet) return;
    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    const newOrders = dailySheet.orders.map(row => {
      if (row.id === rowId) {
        const effectiveIsPaid = updates.isPaid !== undefined ? updates.isPaid : row.isPaid;
        const nextStatus: OrderRow['status'] = effectiveIsPaid
          ? 'paid'
          : (updates.status ?? row.status);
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
            items: cleanItems,
            unitPrices,
            updatedAt: new Date().toISOString(),
          };
        }
        return { ...row, ...updates, status: nextStatus, updatedAt: new Date().toISOString() };
      }
      return row;
    });
    persistSheet({ ...dailySheet, orders: newOrders });
  };

  // Xoá dòng
  const deleteOrderRow = (rowId: string) => {
    if (!dailySheet) return;
    const newOrders = dailySheet.orders.filter(r => r.id !== rowId);
    persistSheet({ ...dailySheet, orders: newOrders });
  };

  // Thay đổi số lượng ô món ăn nhanh (+ / - hoặc nhập số thập phân)
  const quickChangeCell = (rowId: string, dishId: string, qty: number) => {
    if (!dailySheet) return;
    const normalizedQty = roundQuantity(qty);
    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    const newOrders = dailySheet.orders.map(row => {
      if (row.id === rowId) {
        const newItems = { ...row.items };
        if (normalizedQty <= 0) {
          delete newItems[dishId];
        } else {
          newItems[dishId] = normalizedQty;
        }
        const unitPrices = buildOrderUnitPrices(newItems, dishMap, row.unitPrices);
        return { ...row, items: newItems, unitPrices, updatedAt: new Date().toISOString() };
      }
      return row;
    });
    persistSheet({ ...dailySheet, orders: newOrders });
  };

  // Bật/tắt trạng thái đã giao cả dòng
  const toggleRowDelivered = (rowId: string) => {
    if (!dailySheet) return;
    const newOrders = dailySheet.orders.map(row => {
      if (row.id === rowId) {
        const isDelivered = !row.isDelivered;
        const newStatus: OrderRow['status'] = row.isPaid
          ? 'paid'
          : isDelivered
            ? 'delivered'
            : 'pending';
        return {
          ...row,
          isDelivered,
          status: newStatus,
          hasCheckmark: isDelivered,
        };
      }
      return row;
    });
    persistSheet({ ...dailySheet, orders: newOrders });
  };

  // Xác nhận tại quầy: bấm lần 1 đánh dấu đã thu tiền, bấm lần nữa để hoàn tác.
  const confirmCashPayment = (rowId: string) => {
    if (!dailySheet) return;
    const now = new Date().toISOString();
    const newOrders = dailySheet.orders.map((row) =>
      row.id === rowId
        ? row.isPaid
          ? {
              ...row,
              isPaid: false,
              status: row.isDelivered ? ('delivered' as const) : ('pending' as const),
              paymentMethod: undefined,
              paidAt: undefined,
              paymentEventId: undefined,
              updatedAt: now,
            }
          : {
              ...row,
              isPaid: true,
              status: 'paid' as const,
              paymentMethod: 'cash' as const,
              paidAt: now,
              paymentEventId: undefined,
              updatedAt: now,
            }
        : row
    );
    persistSheet({ ...dailySheet, orders: newOrders });
  };

  // Cập nhật một đơn hàng ở bất kỳ ngày nào trong 60 ngày (tuần tự theo từng ngày + optimistic update chống mất click nhanh)
  const updateOrderInSheet = useCallback(
    async (dateStr: string, rowId: string, updates: Partial<OrderRow>) => {
      const prevTask = sheetWriteQueueRef.current.get(dateStr) || Promise.resolve();
      const nextTask = prevTask
        .catch(() => {})
        .then(async () => {
          const targetSheet = latestSheetsByDateRef.current.get(dateStr);
          if (!targetSheet) return;

          const now = new Date().toISOString();
          const dishMap = new Map(dishes.map((d) => [d.id, d]));
          const newOrders = targetSheet.orders.map((row) => {
            if (row.id !== rowId) return row;
            if (updates.items) {
              const cleanItems = normalizeOrderItems(updates.items);
              return {
                ...row,
                ...updates,
                items: cleanItems,
                unitPrices: buildOrderUnitPrices(
                  cleanItems,
                  dishMap,
                  updates.unitPrices ?? row.unitPrices
                ),
                updatedAt: now,
              };
            }
            return { ...row, ...updates, updatedAt: now };
          });

          const updatedSheet: DailySheet = {
            ...targetSheet,
            dishIds: targetSheet.dishIds || targetSheet.morningDishIds || [],
            morningDishIds: targetSheet.morningDishIds ?? targetSheet.dishIds ?? [],
            afternoonDishIds: targetSheet.afternoonDishIds ?? targetSheet.dishIds ?? [],
            orders: newOrders,
            updatedAt: now,
          };

          // Cập nhật ref & state lạc quan (optimistic) ngay lập tức để bấm liên tiếp nhiều đơn không bị ghi đè nhau
          latestSheetsByDateRef.current.set(dateStr, updatedSheet);
          setAllDailySheets((prev) =>
            prev.map((s) => (s.date === dateStr ? updatedSheet : s))
          );
          if (dailySheet && dailySheet.date === dateStr) {
            setDailySheet(updatedSheet);
          }

          await pushDailySheetToFirestore(updatedSheet, dishes);
        });

      sheetWriteQueueRef.current.set(dateStr, nextTask);
      await nextTask;
    },
    [dailySheet, dishes]
  );

  // Đánh dấu đã trả (tiền mặt / chuyển khoản) hoặc hoàn tác cho bất kỳ đơn hàng nào trong 60 ngày
  const setOrderPaymentStatus = useCallback(
    async (dateStr: string, rowId: string, paymentMethod: PaymentMethod | null) => {
      const targetSheet = latestSheetsByDateRef.current.get(dateStr);
      const targetRow = targetSheet?.orders.find((o) => o.id === rowId);
      if (!targetRow) return;

      const now = new Date().toISOString();
      if (paymentMethod === null) {
        await updateOrderInSheet(dateStr, rowId, {
          isPaid: false,
          status: targetRow.isDelivered ? 'delivered' : 'pending',
          paymentMethod: undefined,
          paidAt: undefined,
          paymentEventId: undefined,
        });
      } else {
        await updateOrderInSheet(dateStr, rowId, {
          isPaid: true,
          status: 'paid',
          paymentMethod,
          paidAt: now,
          paymentEventId: undefined,
        });
      }
    },
    [updateOrderInSheet]
  );

  // Đánh dấu đã trả (tiền mặt / chuyển khoản) hoặc hoàn tác hàng loạt theo từng ngày (gom 1 lượt ghi Firestore/ngày)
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

      const tasks: Promise<void>[] = [];
      for (const [dateStr, rowIds] of Array.from(byDate.entries())) {
        const prevTask = sheetWriteQueueRef.current.get(dateStr) || Promise.resolve();
        const nextTask = prevTask
          .catch(() => {})
          .then(async () => {
            const targetSheet = latestSheetsByDateRef.current.get(dateStr);
            if (!targetSheet) return;

            const now = new Date().toISOString();
            let changed = false;
            const newOrders = targetSheet.orders.map((row) => {
              if (!rowIds.has(row.id)) return row;
              changed = true;
              if (paymentMethod === null) {
                return {
                  ...row,
                  isPaid: false,
                  status: row.isDelivered ? ('delivered' as const) : ('pending' as const),
                  paymentMethod: undefined,
                  paidAt: undefined,
                  paymentEventId: undefined,
                  updatedAt: now,
                };
              }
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

            if (!changed) return;

            const updatedSheet: DailySheet = {
              ...targetSheet,
              dishIds: targetSheet.dishIds || targetSheet.morningDishIds || [],
              morningDishIds: targetSheet.morningDishIds ?? targetSheet.dishIds ?? [],
              afternoonDishIds: targetSheet.afternoonDishIds ?? targetSheet.dishIds ?? [],
              orders: newOrders,
              updatedAt: now,
            };

            latestSheetsByDateRef.current.set(dateStr, updatedSheet);
            setAllDailySheets((prev) =>
              prev.map((s) => (s.date === dateStr ? updatedSheet : s))
            );
            setDailySheet((prev) =>
              prev && prev.date === dateStr ? updatedSheet : prev
            );

            await pushDailySheetToFirestore(updatedSheet, dishes);
          });

        sheetWriteQueueRef.current.set(dateStr, nextTask);
        tasks.push(nextTask);
      }

      await Promise.all(tasks);
    },
    [dishes]
  );

  // MÓN ĂN & MENU: Ghi lên Firebase
  const addOrUpdateDish = async (dish: Dish) => {
    let updated: Dish[];
    const exists = dishes.some(d => d.id === dish.id);
    if (exists) {
      updated = dishes.map(d => (d.id === dish.id ? dish : d));
    } else {
      updated = [...dishes, dish];
    }
    setDishes(updated);
    // Ghi lên Firebase
    await pushDishesToFirestore(updated).catch((e) => console.error('[Firebase] Lưu món thất bại:', e));

    if (dailySheet && !exists) {
      const currentMorning = dailySheet.morningDishIds ?? dailySheet.dishIds ?? [];
      const currentAfternoon = dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [];

      const newMorning = selectedSession === 'morning' ? [...currentMorning, dish.id] : currentMorning;
      const newAfternoon = selectedSession === 'afternoon' ? [...currentAfternoon, dish.id] : currentAfternoon;

      persistSheet({
        ...dailySheet,
        morningDishIds: newMorning,
        afternoonDishIds: newAfternoon,
        dishIds: newMorning,
      });
    }
  };

  const deleteDish = async (dishId: string) => {
    const updated = dishes.filter(d => d.id !== dishId);
    setDishes(updated);
    // Ghi lên Firebase
    await pushDishesToFirestore(updated).catch((e) => console.error('[Firebase] Lưu món thất bại:', e));

    if (dailySheet) {
      const currentMorning = dailySheet.morningDishIds ?? dailySheet.dishIds ?? [];
      const currentAfternoon = dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [];
      persistSheet({
        ...dailySheet,
        dishIds: (dailySheet.dishIds || []).filter(id => id !== dishId),
        morningDishIds: currentMorning.filter(id => id !== dishId),
        afternoonDishIds: currentAfternoon.filter(id => id !== dishId),
      });
    }
  };

  const toggleDishInDailyMenu = async (dishId: string, session?: MenuSession) => {
    if (!dailySheet) return;
    const targetSession = session || selectedSession;

    const currentMorning = dailySheet.morningDishIds ?? dailySheet.dishIds ?? [];
    const currentAfternoon = dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [];

    let newMorning = [...currentMorning];
    let newAfternoon = [...currentAfternoon];

    if (targetSession === 'morning') {
      if (newMorning.includes(dishId)) {
        newMorning = newMorning.filter(id => id !== dishId);
      } else {
        newMorning = [...newMorning, dishId];
      }
    } else {
      if (newAfternoon.includes(dishId)) {
        newAfternoon = newAfternoon.filter(id => id !== dishId);
      } else {
        newAfternoon = [...newAfternoon, dishId];
      }
    }

    persistSheet({
      ...dailySheet,
      morningDishIds: newMorning,
      afternoonDishIds: newAfternoon,
      dishIds: newMorning,
    });
  };

  const setDailyMenuColumns = async (dishIds: string[], session?: MenuSession) => {
    if (!dailySheet) return;
    const targetSession = session || selectedSession;

    const currentMorning = dailySheet.morningDishIds ?? dailySheet.dishIds ?? [];
    const currentAfternoon = dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [];

    const newMorning = targetSession === 'morning' ? dishIds : currentMorning;
    const newAfternoon = targetSession === 'afternoon' ? dishIds : currentAfternoon;

    persistSheet({
      ...dailySheet,
      morningDishIds: newMorning,
      afternoonDishIds: newAfternoon,
      dishIds: newMorning,
    });
  };

  const copyMenuSession = async (from: MenuSession, to: MenuSession) => {
    if (!dailySheet) return;
    const sourceIds = from === 'morning'
      ? (dailySheet.morningDishIds ?? dailySheet.dishIds ?? [])
      : (dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? []);

    const newMorning = to === 'morning' ? [...sourceIds] : (dailySheet.morningDishIds ?? dailySheet.dishIds ?? []);
    const newAfternoon = to === 'afternoon' ? [...sourceIds] : (dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? []);

    persistSheet({
      ...dailySheet,
      morningDishIds: newMorning,
      afternoonDishIds: newAfternoon,
      dishIds: newMorning,
    });
  };

  // Đảo toàn bộ đơn hàng và menu giữa Ca Sáng <-> Ca Chiều của ngày đang chọn
  const swapSessions = useCallback(async () => {
    if (!dailySheet) return;

    const currentMorningIds = dailySheet.morningDishIds ?? dailySheet.dishIds ?? [];
    const currentAfternoonIds = dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [];
    const now = new Date().toISOString();

    const swappedOrders: OrderRow[] = (dailySheet.orders || []).map((row) => ({
      ...row,
      session: (row.session || 'morning') === 'morning' ? 'afternoon' : 'morning',
      updatedAt: now,
    }));

    const newMorningIds = [...currentAfternoonIds];
    const newAfternoonIds = [...currentMorningIds];

    setSelectedSession((prev) => (prev === 'morning' ? 'afternoon' : 'morning'));

    await persistSheet({
      ...dailySheet,
      morningDishIds: newMorningIds,
      afternoonDishIds: newAfternoonIds,
      dishIds: newMorningIds,
      orders: swappedOrders,
      updatedAt: now,
    });
  }, [dailySheet, persistSheet]);

  const deleteDailySheet = useCallback(async (dateStr: string) => {
    // 1. Xóa trên Firebase
    await deleteDailySheetFromFirestore(dateStr);

    // 3. Nếu đang xem đúng ngày này, làm sạch orders về mảng rỗng
    if (selectedDate === dateStr) {
      setDailySheet((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          orders: [],
          updatedAt: new Date().toISOString(),
        };
      });
    }

    // 4. Cập nhật lại danh sách các ngày có đơn
    await refreshSalesDays();
  }, [selectedDate, refreshSalesDays]);

  const resetToPhotoData = () => {
    if (!dailySheet) return;
    const defaultIds = INITIAL_DISHES.map(d => d.id);
    setDishes(INITIAL_DISHES);
    pushDishesToFirestore(INITIAL_DISHES);
    persistSheet({
      date: selectedDate,
      dishIds: defaultIds,
      morningDishIds: defaultIds,
      afternoonDishIds: defaultIds,
      orders: INITIAL_ORDERS,
      updatedAt: new Date().toISOString(),
    });
  };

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
        addOrderRow,
        updateOrderRow,
        deleteOrderRow,
        quickChangeCell,
        toggleRowDelivered,
        confirmCashPayment,
        updateOrderInSheet,
        setOrderPaymentStatus,
        setMultipleOrdersPaymentStatus,
        addOrUpdateDish,
        deleteDish,
        toggleDishInDailyMenu,
        setDailyMenuColumns,
        copyMenuSession,
        swapSessions,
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
