'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { DailySheet, Dish, OrderRow, MenuSession } from '@/types';
import {
  pushDailySheetToFirestore,
  pushDishesToFirestore,
  subscribeDishes,
  subscribeDailySheet,
  subscribeAllSheets,
  deleteDailySheetFromFirestore,
} from '@/lib/firestoreSync';
import { getFirebaseInstance } from '@/lib/firebase';
import { useAuth } from '@/context/AuthContext';
import {
  getTodayString,
  getCurrentHourVN,
  isSampleOrderId,
  roundQuantity,
  normalizeOrderItems,
} from '@/lib/utils';
import { INITIAL_DISHES, INITIAL_ORDERS } from '@/lib/mockData';

export interface ActiveSalesDayInfo {
  date: string;
  orderCount: number;
  morningOrderCount?: number;
  afternoonOrderCount?: number;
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
  // Dish & Menu actions
  addOrUpdateDish: (dish: Dish) => Promise<void>;
  deleteDish: (dishId: string) => Promise<void>;
  toggleDishInDailyMenu: (dishId: string, session?: MenuSession) => Promise<void>;
  setDailyMenuColumns: (dishIds: string[], session?: MenuSession) => Promise<void>;
  copyMenuSession: (from: MenuSession, to: MenuSession) => Promise<void>;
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
  useEffect(() => {
    const h = getCurrentHourVN();
    if (h >= 13) {
      setSelectedSession('afternoon');
    }
  }, []);

  const { isLoggedIn } = useAuth();

  const emptySheet = (date: string): DailySheet => ({
    date,
    dishIds: [],
    morningDishIds: [],
    afternoonDishIds: [],
    orders: [],
    updatedAt: new Date().toISOString(),
  });

  const [dishes, setDishes] = useState<Dish[]>([]);
  const [dailySheet, setDailySheet] = useState<DailySheet | null>(() => emptySheet(getTodayString()));
  const [isLoading, setIsLoading] = useState(true);
  const [activeSalesDays, setActiveSalesDays] = useState<ActiveSalesDayInfo[]>([]);
  const [allDailySheets, setAllDailySheets] = useState<DailySheet[]>([]);
  const [isFirebaseConfigured, setIsFirebaseConfigured] = useState<boolean>(false);

  useEffect(() => {
    setIsFirebaseConfigured(getFirebaseInstance().isConfigured);
  }, []);

  // Dữ liệu đã nằm hết trên Firebase (realtime) nên không cần làm mới thủ công
  const refreshSalesDays = useCallback(async () => {}, []);

  // 1. Món ăn + danh sách ngày có đơn: CHỈ tải từ Firebase khi đã đăng nhập
  useEffect(() => {
    if (!isLoggedIn) {
      setDishes([]);
      setActiveSalesDays([]);
      setAllDailySheets([]);
      return;
    }

    let seeded = false;
    const unsubDishes = subscribeDishes((remote) => {
      if (remote) {
        setDishes([...remote].sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0)));
      } else if (!seeded) {
        // Lần đầu chưa có món nào trên cloud: tạo danh mục mặc định
        seeded = true;
        setDishes(INITIAL_DISHES);
        pushDishesToFirestore(INITIAL_DISHES).catch((e) => console.warn(e));
      }
    });

    const unsubDays = subscribeAllSheets((sheets) => {
      setAllDailySheets(sheets);
      const days = sheets
        .filter((s) => s.orders && s.orders.length > 0)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 10)
        .map((s) => ({
          date: s.date,
          orderCount: s.orders.length,
          morningOrderCount: s.orders.filter((o) => (o.session || 'morning') === 'morning').length,
          afternoonOrderCount: s.orders.filter((o) => o.session === 'afternoon').length,
          updatedAt: s.updatedAt,
        }));
      setActiveSalesDays(days);
    });

    return () => {
      unsubDishes();
      unsubDays();
    };
  }, [isLoggedIn]);

  // 2. Sheet của ngày đang chọn: CHỈ tải từ Firebase khi đã đăng nhập
  useEffect(() => {
    if (!isLoggedIn) {
      setDailySheet(emptySheet(selectedDate));
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsubscribe = subscribeDailySheet(selectedDate, (remote) => {
      if (remote) {
        setDailySheet({
          ...remote,
          orders: remote.orders.filter((o) => !isSampleOrderId(o.id)),
        });
      } else {
        setDailySheet(emptySheet(selectedDate));
      }
      setIsLoading(false);
    });

    return () => unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, isLoggedIn]);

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
      await pushDailySheetToFirestore(normalizedSheet);
    } catch (err) {
      console.error('[Firebase] Lưu sheet thất bại:', err);
      alert('Không lưu được dữ liệu lên Firebase. Vui lòng kiểm tra kết nối mạng.');
    }
  }, [refreshSalesDays]);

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

    const newRow: OrderRow = {
      id: `row-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      stt: data.stt || newStt,
      session: rowSession,
      customerName: data.customerName || '',
      roomOrAddress: data.roomOrAddress || '',
      phone: data.phone || '',
      items: normalizeOrderItems(data.items),
      extraNote: data.extraNote || '',
      status: data.status || 'pending',
      hasCheckmark: false,
      isDelivered: !!data.isDelivered,
      createdAt: new Date().toISOString(),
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
    const newOrders = dailySheet.orders.map(row => {
      if (row.id === rowId) {
        const sanitizedUpdates = updates.items
          ? { ...updates, items: normalizeOrderItems(updates.items) }
          : updates;
        return { ...row, ...sanitizedUpdates, updatedAt: new Date().toISOString() };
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
    const newOrders = dailySheet.orders.map(row => {
      if (row.id === rowId) {
        const newItems = { ...row.items };
        if (normalizedQty <= 0) {
          delete newItems[dishId];
        } else {
          newItems[dishId] = normalizedQty;
        }
        return { ...row, items: newItems, updatedAt: new Date().toISOString() };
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
        const newStatus: OrderRow['status'] = isDelivered ? 'delivered' : 'pending';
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

  // Xác nhận tại quầy: bấm lần 1 đánh dấu đã thu tiền mặt, bấm lần nữa để hoàn tác.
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
        isLoading,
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
        addOrUpdateDish,
        deleteDish,
        toggleDishInDailyMenu,
        setDailyMenuColumns,
        copyMenuSession,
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
