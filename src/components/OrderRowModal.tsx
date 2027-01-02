"use client";

import React, { useState, useEffect } from "react";
import { useOrder } from "@/context/OrderContext";
import { useAuth } from "@/context/AuthContext";
import { Dish, OrderRow, MenuSession, PaymentMethod } from "@/types";
import {
  formatCurrency,
  roundQuantity,
  formatQuantity,
  isValidQuantityDraft,
  parseQuantityInput,
  normalizeOrderItems,
  calculateOrderTotal,
  getTodayString,
} from "@/lib/utils";
import {
  X,
  Plus,
  Minus,
  User,
  MapPin,
  StickyNote,
  Sun,
  Moon,
  ReceiptText,
  Search,
  Zap,
} from "lucide-react";
import ApartmentPickerModal from "./ApartmentPickerModal";
import PaymentBillModal from "./PaymentBillModal";

function createDraftOrderId(): string {
  return `row-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
}

function normalizeSearchText(str?: string | null): string {
  if (!str) return "";
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  editingRow?: OrderRow | null;
  editingDate?: string;
  mode?: "regular" | "quick";
  onOrderCreated?: (order: OrderRow) => void;
}

export default function OrderRowModal({
  isOpen,
  onClose,
  editingRow,
  editingDate,
  mode = "regular",
  onOrderCreated,
}: Props) {
  const {
    selectedDate,
    dailySheet,
    dishes,
    activeDishes,
    selectedSession,
    setSelectedSession,
    addOrderRow,
    updateOrderRow,
    updateOrderInSheet,
  } = useOrder();
  const { isAdmin } = useAuth();
  const isQuickMode = mode === "quick" || Boolean(editingRow?.isQuickOrder);

  const [session, setSession] = useState<MenuSession>(
    editingRow?.session || selectedSession,
  );
  const [roomOrAddress, setRoomOrAddress] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [extraNote, setExtraNote] = useState("");
  const [items, setItems] = useState<Record<string, number>>({});
  const [rawQtyInputs, setRawQtyInputs] = useState<Record<string, string>>({});
  const [isDelivered, setIsDelivered] = useState(false);
  const [discountAmount, setDiscountAmount] = useState(0);
  const [shippingAmount, setShippingAmount] = useState(0);
  const [isPaid, setIsPaid] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | undefined>(
    undefined,
  );
  const [paidAt, setPaidAt] = useState<string | undefined>(undefined);
  const [didTogglePayment, setDidTogglePayment] = useState(false);
  const [didToggleDelivered, setDidToggleDelivered] = useState(false);
  const [draftOrderId, setDraftOrderId] = useState<string>("");
  const [draftCreatedAt, setDraftCreatedAt] = useState<string>("");
  const [dishSearch, setDishSearch] = useState("");
  const [isApartmentPickerOpen, setIsApartmentPickerOpen] = useState(false);
  const [isInvoiceOpen, setIsInvoiceOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setIsInvoiceOpen(false);
      setIsApartmentPickerOpen(false);
      setDishSearch("");
      return;
    }

    setDishSearch("");

    if (editingRow) {
      setSession(editingRow.session || "morning");
      setRoomOrAddress(editingRow.roomOrAddress || "");
      setCustomerName(editingRow.customerName || "");
      setExtraNote(editingRow.extraNote || "");
      setItems(normalizeOrderItems(editingRow.items));
      setRawQtyInputs({});
      setIsDelivered(!!editingRow.isDelivered);
      setDiscountAmount(
        Math.max(0, Math.round(editingRow.discountAmount || 0)),
      );
      setShippingAmount(
        Math.max(0, Math.round(editingRow.shippingAmount || 0)),
      );
      setIsPaid(!!editingRow.isPaid);
      setPaymentMethod(editingRow.paymentMethod);
      setPaidAt(editingRow.paidAt);
      setDidTogglePayment(false);
      setDidToggleDelivered(false);
    } else {
      setSession(selectedSession);
      setRoomOrAddress("");
      setCustomerName("");
      setExtraNote("");
      setItems({});
      setRawQtyInputs({});
      setIsDelivered(false);
      setDiscountAmount(0);
      setShippingAmount(0);
      setIsPaid(false);
      setPaymentMethod(undefined);
      setPaidAt(undefined);
      setDidTogglePayment(false);
      setDidToggleDelivered(false);
      setDraftOrderId(createDraftOrderId());
      setDraftCreatedAt(new Date().toISOString());
    }
    setIsInvoiceOpen(false);
  }, [editingRow, isOpen, selectedSession]);

  const dishesMap = React.useMemo(
    () => new Map((dishes || []).map((d) => [d.id, d])),
    [dishes],
  );

  // Danh sách món ăn: ở chế độ đơn ngoài (quick) cho phép tìm & chọn toàn bộ danh mục món
  const modalDishes = React.useMemo(() => {
    if (isQuickMode) {
      const q = normalizeSearchText(dishSearch);
      const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const allSorted = [...(dishes || [])].sort((a, b) => {
        const aSelected = (items[a.id] || 0) > 0 ? 1 : 0;
        const bSelected = (items[b.id] || 0) > 0 ? 1 : 0;
        if (aSelected !== bSelected) return bSelected - aSelected;
        return (a.orderIndex ?? 9999) - (b.orderIndex ?? 9999);
      });
      if (tokens.length === 0) return allSorted;
      return allSorted.filter((dish) => {
        if ((items[dish.id] || 0) > 0) return true;
        const hay = normalizeSearchText(
          `${dish.shortName} ${dish.name} ${dish.category || ""} ${dish.description || ""} ${dish.price}`,
        );
        return tokens.every((tok) => hay.includes(tok));
      });
    }

    if (!dailySheet || !dishes || dishes.length === 0) return activeDishes;
    const ids =
      session === "afternoon"
        ? (dailySheet.afternoonDishIds ?? dailySheet.dishIds ?? [])
        : (dailySheet.morningDishIds ?? dailySheet.dishIds ?? []);
    return ids
      .map((id) => dishesMap.get(id))
      .filter((d): d is Dish => Boolean(d));
  }, [isQuickMode, dishSearch, items, dailySheet, dishes, dishesMap, session, activeDishes]);

  const normalizedItems = React.useMemo(
    () => normalizeOrderItems(items),
    [items],
  );

  const orderTotals = React.useMemo(() => {
    const base = calculateOrderTotal(
      {
        items: normalizedItems,
        unitPrices: editingRow?.unitPrices,
        discountAmount,
        shippingAmount,
      },
      dishesMap,
    );
    const effectiveDiscount = Math.min(base.subtotal, base.discount);
    const effectiveShipping = base.shipping;
    return {
      subtotal: base.subtotal,
      discount: effectiveDiscount,
      shipping: effectiveShipping,
      total: Math.max(0, base.subtotal - effectiveDiscount + effectiveShipping),
    };
  }, [
    normalizedItems,
    editingRow?.unitPrices,
    discountAmount,
    shippingAmount,
    dishesMap,
  ]);

  const previewOrder = React.useMemo<OrderRow | null>(() => {
    if (!isOpen || !isInvoiceOpen) return null;
    const id = editingRow?.id || draftOrderId || createDraftOrderId();
    return {
      id,
      stt: editingRow?.stt || 0,
      session,
      customerName: customerName.trim(),
      roomOrAddress: roomOrAddress.trim(),
      phone: editingRow?.phone || "",
      items: normalizedItems,
      unitPrices: editingRow?.unitPrices,
      extraNote: extraNote.trim(),
      status: isPaid ? "paid" : isDelivered ? "delivered" : "pending",
      isDelivered,
      isPaid,
      paymentMethod,
      paidAt,
      discountAmount: orderTotals.discount,
      shippingAmount: orderTotals.shipping,
      createdAt: editingRow?.createdAt || draftCreatedAt || new Date().toISOString(),
      updatedAt: editingRow?.updatedAt,
    };
  }, [
    isOpen,
    isInvoiceOpen,
    editingRow,
    draftOrderId,
    draftCreatedAt,
    session,
    customerName,
    roomOrAddress,
    normalizedItems,
    extraNote,
    isPaid,
    paymentMethod,
    paidAt,
    isDelivered,
    orderTotals.discount,
    orderTotals.shipping,
  ]);

  if (!isOpen) return null;

  const handleQtyChange = (dishId: string, delta: number) => {
    const current = items[dishId] || 0;
    const next = roundQuantity(Math.max(0, current + delta));
    setItems((prev) => {
      const copy = { ...prev };
      if (next <= 0) {
        delete copy[dishId];
      } else {
        copy[dishId] = next;
      }
      return copy;
    });
    setRawQtyInputs((prev) => {
      if (!(dishId in prev)) return prev;
      const copy = { ...prev };
      delete copy[dishId];
      return copy;
    });
  };

  const handleQtyInputChange = (dishId: string, rawValue: string) => {
    if (!isValidQuantityDraft(rawValue)) return;
    setRawQtyInputs((prev) => ({ ...prev, [dishId]: rawValue }));
    const parsed = parseQuantityInput(rawValue);
    if (parsed !== null) {
      setItems((prev) => {
        const copy = { ...prev };
        if (parsed <= 0) {
          delete copy[dishId];
        } else {
          copy[dishId] = parsed;
        }
        return copy;
      });
    }
  };

  const handleQtyInputBlur = (dishId: string) => {
    setRawQtyInputs((prev) => {
      if (!(dishId in prev)) return prev;
      const copy = { ...prev };
      delete copy[dishId];
      return copy;
    });
  };

  const handleQuickAdd = (dishId: string) => {
    handleQtyChange(dishId, 1);
  };

  const totalItemsSelected = roundQuantity(
    Object.values(items).reduce((sum, val) => sum + (val || 0), 0),
  );
  const totalPriceSelected = orderTotals.total;

  const handleToggleDraftCashPayment = () => {
    if (!isAdmin) return;
    setDidTogglePayment(true);
    if (isPaid) {
      setIsPaid(false);
      setPaymentMethod(undefined);
      setPaidAt(undefined);
    } else {
      setIsPaid(true);
      setPaymentMethod("cash");
      setPaidAt(new Date().toISOString());
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!isAdmin) {
      alert("Chỉ tài khoản Admin mới có quyền tạo hoặc chỉnh sửa đơn hàng!");
      return;
    }

    if (!roomOrAddress.trim()) {
      alert("Vui lòng nhập số phòng / địa chỉ giao hàng!");
      return;
    }

    const initialEditingDiscount = editingRow
      ? Math.max(0, Math.round(editingRow.discountAmount || 0))
      : 0;
    const initialEditingShipping = editingRow
      ? Math.max(0, Math.round(editingRow.shippingAmount || 0))
      : 0;

    const payload: Partial<OrderRow> = {
      session,
      roomOrAddress: roomOrAddress.trim(),
      customerName: customerName.trim(),
      extraNote: extraNote.trim(),
      items: normalizedItems,
      ...(isQuickMode ? { isQuickOrder: true } : {}),
      // Chỉ gửi isDelivered/hasCheckmark khi tạo mới hoặc người dùng chủ động đổi trong modal
      // để tránh ghi đè tích "Đã giao" từ thiết bị giao hàng trong lúc đang mở form sửa
      ...(!editingRow || didToggleDelivered
        ? {
            isDelivered,
            hasCheckmark: isDelivered,
          }
        : {}),
      ...(!editingRow
        ? {
            status: isPaid ? "paid" : isDelivered ? "delivered" : "pending",
          }
        : {}),
      ...(!editingRow || orderTotals.discount !== initialEditingDiscount
        ? { discountAmount: orderTotals.discount }
        : {}),
      ...(!editingRow || orderTotals.shipping !== initialEditingShipping
        ? { shippingAmount: orderTotals.shipping }
        : {}),
      ...(!editingRow || didTogglePayment
        ? {
            isPaid,
            paymentMethod: isPaid ? paymentMethod || "cash" : undefined,
            paidAt: isPaid ? paidAt || new Date().toISOString() : undefined,
            ...(isPaid ? {} : { paymentEventId: undefined }),
          }
        : {}),
    };

    if (editingRow) {
      if (editingDate && editingDate !== selectedDate) {
        void updateOrderInSheet(editingDate, editingRow.id, payload).catch(() =>
          alert("Không lưu được thay đổi đơn hàng. Vui lòng thử lại."),
        );
      } else {
        updateOrderRow(editingRow.id, payload);
      }
    } else {
      const createdOrder = addOrderRow(
        {
          ...payload,
          id: draftOrderId || createDraftOrderId(),
          createdAt: draftCreatedAt || new Date().toISOString(),
        },
        isQuickMode ? getTodayString() : undefined,
      );
      if (createdOrder) {
        if (!isQuickMode && createdOrder.session && createdOrder.session !== selectedSession) {
          setSelectedSession(createdOrder.session);
        }
        onOrderCreated?.(createdOrder);
      }
    }

    onClose();
  };

  const isMorning = session === "morning";

  return (
    <>
      <div
        className={`fixed inset-0 ${isQuickMode ? "z-[68]" : "z-50"} flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm animate-fadeIn`}
      >
        <div
          className="relative w-full max-w-4xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[90dvh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header Cố Định */}
          <div
            className={`px-3.5 py-2.5 sm:px-5 sm:py-4 text-white flex items-center justify-between shadow-sm shrink-0 transition-colors ${
              isQuickMode
                ? "bg-gradient-to-r from-emerald-600 to-teal-600"
                : isMorning
                  ? "bg-gradient-to-r from-orange-500 to-amber-500"
                  : "bg-gradient-to-r from-indigo-600 to-violet-600"
            }`}
          >
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center font-black text-fluid-lg sm:text-xl shrink-0">
                {isQuickMode ? (
                  <Zap className="w-5 h-5" aria-hidden="true" />
                ) : isMorning ? (
                  "☀️"
                ) : (
                  "🌙"
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-fluid-lg font-black tracking-tight">
                  {isQuickMode
                    ? editingRow
                      ? `Sửa Đơn Nhanh #${editingRow.stt}`
                      : "Tạo Đơn Nhanh"
                    : editingRow
                      ? `Sửa Đơn #${editingRow.stt} (${isMorning ? "Sáng" : "Chiều"})`
                      : `Tạo Đơn ${isMorning ? "Sáng" : "Chiều"}`}
                </h3>
                <p className="text-fluid-xs text-white/85 font-medium flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    Chọn:{" "}
                    <span className="font-bold underline text-white tabular-nums">
                      {formatQuantity(totalItemsSelected)} phần
                    </span>
                  </span>
                  <span aria-hidden="true">&bull;</span>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-white/20 text-white font-black tabular-nums whitespace-nowrap">
                    Tổng: {formatCurrency(totalPriceSelected)}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-white/20 hover:bg-white/30 text-white flex items-center justify-center transition shrink-0"
            >
              <X className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.5]" />
            </button>
          </div>

          {/* Form bao bọc gồm: Phần thân cuộn + Nút Tạo Đơn cố định */}
          <form
            onSubmit={handleSubmit}
            className="flex-1 flex flex-col min-h-0 overflow-hidden"
          >
            {/* Scrollable Body */}
            <div className="p-2.5 sm:p-3 overflow-y-auto space-y-2.5 sm:space-y-4 text-fluid-sm flex-1">
              {/* Shift Session Selector: chỉ hiện ở chế độ tạo đơn chính trong ngày */}
              {!isQuickMode && (
                <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => setSession("morning")}
                    className={`p-1.5 sm:p-2 rounded-xl font-black text-fluid-xs sm:text-sm transition flex items-center justify-center gap-1.5 sm:gap-2 ${
                      isMorning
                        ? "bg-amber-500 text-white shadow-sm ring-2 ring-amber-400/40"
                        : "bg-white text-slate-700 hover:bg-slate-50 border border-slate-200"
                    }`}
                  >
                    <Sun
                      className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isMorning ? "text-amber-100" : "text-amber-500"}`}
                    />
                    <span>Ca Sáng</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSession("afternoon")}
                    className={`p-1.5 sm:p-2 rounded-xl font-black text-fluid-xs sm:text-sm transition flex items-center justify-center gap-1.5 sm:gap-2 ${
                      !isMorning
                        ? "bg-indigo-600 text-white shadow-sm ring-2 ring-indigo-400/40"
                        : "bg-white text-slate-700 hover:bg-slate-50 border border-slate-200"
                    }`}
                  >
                    <Moon
                      className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${!isMorning ? "text-indigo-200" : "text-indigo-500"}`}
                    />
                    <span>Ca Chiều</span>
                  </button>
                </div>
              )}

              {/* Address (REQUIRED) & Customer Name (OPTIONAL) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                {/* Address / Room Number (PRIORITIZED & REQUIRED) */}
                <div>
                  <div className="flex items-center justify-between mb-1 sm:mb-1.5">
                    <label className="text-fluid-xs font-black text-slate-800 uppercase tracking-wider">
                      Ship đến <span className="text-red-500">*</span>
                    </label>

                    {/* Button nhỏ chọn nhanh căn hộ */}
                    <button
                      type="button"
                      onClick={() => setIsApartmentPickerOpen(true)}
                      className="px-2 sm:px-2.5 py-0.5 rounded-xl bg-orange-100 hover:bg-orange-200 active:scale-95 text-orange-800 text-fluid-xs font-bold transition flex items-center gap-1 shadow-xs"
                      title="Mở bảng chọn nhanh 10 tòa, 22 tầng, 20 căn"
                    >
                      <span>Chọn căn</span>
                    </button>
                  </div>

                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <MapPin className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </div>
                    <input
                      type="text"
                      value={roomOrAddress}
                      onChange={(e) => setRoomOrAddress(e.target.value)}
                      placeholder="vd: 9.10.15, 1.19.2, Oanh, chị Nga..."
                      required
                      className="w-full pl-9 sm:pl-10 pr-3 sm:pr-4 py-2 sm:py-3 rounded-xl sm:rounded-2xl border-2 border-orange-400/80 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-bold outline-none bg-orange-50/20"
                    />
                  </div>
                </div>

                {/* Customer Name (OPTIONAL) */}
                <div>
                  <label className="block text-fluid-xs font-bold text-slate-500 uppercase tracking-wider mb-1 sm:mb-1.5">
                    Thông tin thêm
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 sm:pl-3.5 flex items-center pointer-events-none text-slate-400">
                      <User className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    </div>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="vd: số điện thoại, dchi cụ thể..."
                      className="w-full pl-9 sm:pl-10 pr-3 py-2 sm:py-3 rounded-xl sm:rounded-2xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-base font-medium outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Dish Grid Selector (Only Plus & Minus, Tap to +1) */}
              <div className="pt-0.5 sm:pt-1">
                <div className="flex items-center justify-between gap-2 mb-1.5 sm:mb-2">
                  <label className="text-fluid-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                    <span>
                      {isQuickMode
                        ? "CHỌN MÓN:"
                        : `CHỌN MÓN ĂN ${isMorning ? "CA SÁNG" : "CA CHIỀU"}:`}
                    </span>
                  </label>

                  {isQuickMode && (
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={dishSearch}
                        onChange={(e) => setDishSearch(e.target.value)}
                        placeholder="Tìm tên món, viết tắt hoặc giá..."
                        className="w-full pl-8 sm:pl-9 pr-7 sm:pr-8 py-1.5 rounded-xl border border-emerald-300 bg-emerald-50/30 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 text-fluid-xs sm:text-fluid-sm font-medium outline-none transition"
                      />
                      {dishSearch && (
                        <button
                          type="button"
                          onClick={() => setDishSearch("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700"
                          aria-label="Xóa tìm kiếm món"
                        >
                          <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {modalDishes.length === 0 ? (
                  <div className="p-4 sm:p-6 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl text-slate-500 text-fluid-xs">
                    {isQuickMode
                      ? dishSearch.trim()
                        ? `Không tìm thấy món nào khớp "${dishSearch.trim()}"`
                        : "Chưa có món nào trong danh mục Menu."
                      : `Chưa có món nào được bật cho Menu ${isMorning ? "Sáng" : "Chiều"} ngày này. Bạn có thể vào trang Menu để bật món.`}
                  </div>
                ) : (
                  <div
                    className={
                      isQuickMode || modalDishes.length > 8
                        ? "max-h-[245px] sm:max-h-[290px] overflow-y-auto"
                        : ""
                    }
                  >
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-2.5">
                      {modalDishes.map((dish) => {
                        const qty = items[dish.id] || 0;
                        const isSelected = qty > 0;
                        const inputValue =
                          rawQtyInputs[dish.id] !== undefined
                            ? rawQtyInputs[dish.id]
                            : qty > 0
                              ? formatQuantity(qty)
                              : "";

                        return (
                          <div
                            key={dish.id}
                            onClick={() => handleQuickAdd(dish.id)}
                            className={`relative p-2 sm:p-2.5 rounded-xl sm:rounded-2xl border-2 transition-all cursor-pointer select-none active:scale-[0.98] ${
                              isSelected
                                ? isQuickMode
                                  ? "bg-emerald-50/90 border-emerald-500 shadow-sm ring-1 ring-emerald-400"
                                  : isMorning
                                    ? "bg-amber-50/90 border-orange-500 shadow-sm ring-1 ring-orange-400"
                                    : "bg-indigo-50/90 border-indigo-500 shadow-sm ring-1 ring-indigo-400"
                                : isQuickMode
                                  ? "bg-white border-slate-200 hover:border-emerald-300"
                                  : "bg-white border-slate-200 hover:border-orange-300"
                            }`}
                          >
                            {/* Top: Short Name & Editable Quantity Input */}
                            <div className="flex items-start justify-between gap-1 sm:gap-1.5 mb-1 sm:mb-1.5">
                              <div className="min-w-0">
                                <span
                                  className={`text-fluid-xl font-black block tracking-tight ${
                                    isSelected
                                      ? isQuickMode
                                        ? "text-emerald-900"
                                        : isMorning
                                          ? "text-red-700"
                                          : "text-indigo-900"
                                      : "text-slate-800"
                                  }`}
                                >
                                  {dish.shortName}
                                </span>
                                <span className="text-fluid-2xs sm:text-xs text-slate-500 font-medium line-clamp-1">
                                  {dish.name}
                                </span>
                              </div>

                              {/* Editable Float Quantity Input */}
                              <input
                                type="text"
                                inputMode="decimal"
                                name={`qty-${dish.id}`}
                                aria-label={`Số lượng ${dish.name}`}
                                autoComplete="off"
                                autoCorrect="off"
                                autoCapitalize="none"
                                spellCheck={false}
                                enterKeyHint="done"
                                value={inputValue}
                                placeholder="0"
                                onClick={(e) => e.stopPropagation()}
                                onFocus={(e) => e.target.select()}
                                onChange={(e) =>
                                  handleQtyInputChange(dish.id, e.target.value)
                                }
                                onBlur={() => handleQtyInputBlur(dish.id)}
                                className={`shrink-0 w-11 sm:w-14 min-h-[1.75rem] sm:min-h-[2rem] px-1 sm:px-1.5 py-0.5 rounded-lg sm:rounded-xl text-center font-black text-fluid-base transition outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${
                                  isSelected
                                    ? isQuickMode
                                      ? "bg-emerald-600 text-white placeholder:text-emerald-200 shadow-md focus-visible:ring-emerald-500"
                                      : isMorning
                                        ? "bg-orange-600 text-white placeholder:text-orange-200 shadow-md focus-visible:ring-orange-500"
                                        : "bg-indigo-600 text-white placeholder:text-indigo-200 shadow-md focus-visible:ring-indigo-500"
                                    : "bg-slate-50 border border-slate-300 text-slate-800 placeholder:text-slate-400 hover:border-orange-400 focus:bg-white focus:border-orange-500 focus-visible:ring-orange-400"
                                }`}
                                title="Nhập số lượng (hỗ trợ số thập phân, ví dụ 0.5)"
                              />
                            </div>

                            {/* Bottom: Price & +/- buttons */}
                            <div
                              className="flex items-center justify-between pt-1 border-t border-slate-200/60 mt-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span className="text-fluid-2xs sm:text-xs font-bold text-orange-700">
                                {formatCurrency(dish.price || 0)}
                              </span>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Giảm 1 ${dish.name}`}
                                  onClick={() => handleQtyChange(dish.id, -1)}
                                  disabled={qty === 0}
                                  className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl flex items-center justify-center font-black transition ${
                                    qty > 0
                                      ? "bg-slate-200 hover:bg-slate-300 text-slate-800 active:scale-95"
                                      : "bg-slate-100 text-slate-300 cursor-not-allowed"
                                  }`}
                                >
                                  <Minus className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[3]" />
                                </button>

                                <button
                                  type="button"
                                  aria-label={`Tăng 1 ${dish.name}`}
                                  onClick={() => handleQtyChange(dish.id, 1)}
                                  className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl text-white flex items-center justify-center font-black shadow-xs transition active:scale-95 ${
                                    isQuickMode
                                      ? "bg-emerald-600 hover:bg-emerald-700"
                                      : isMorning
                                        ? "bg-orange-500 hover:bg-orange-600"
                                        : "bg-indigo-600 hover:bg-indigo-700"
                                  }`}
                                >
                                  <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[3]" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Note / Món thêm - Textarea */}
              <div>
                <label className="text-fluid-xs font-bold text-slate-700 uppercase tracking-wider mb-1 sm:mb-1.5 flex items-center gap-1.5">
                  <StickyNote className="w-3.5 h-3.5 text-slate-500" />
                  <span>NOTE</span>
                  <select
                    value=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      setExtraNote((prev) => {
                        const trimmed = prev.trim();
                        if (!trimmed) return val;
                        if (trimmed.endsWith(",") || trimmed.endsWith(";")) {
                          return `${trimmed} ${val}`;
                        }
                        return `${trimmed}, ${val}`;
                      });
                    }}
                    className="ml-3 sm:ml-5 px-2 py-0.5 bg-white rounded-2xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-xs sm:text-sm font-medium outline-none cursor-pointer"
                  >
                    <option value="">--nhanh--</option>
                    <option value="ko chun">ko chun</option>
                    <option value="ko cà">ko cà</option>
                    <option value="ko rau">ko rau</option>
                    <option value="thêm trứng">thêm trứng</option>
                    <option value="bắp cay">bắp cay</option>
                    <option value="bắp mắm">bắp mắm</option>
                    <option value="giao 8h">giao 8h</option>
                    <option value="giao 10h">giao 10h</option>
                    <option value="giao 4h">giao 4h</option>
                    <option value="giao 5h">giao 5h</option>
                    <option value="giao 6h">giao 6h</option>
                  </select>
                </label>
                <textarea
                  rows={2}
                  value={extraNote}
                  onChange={(e) => setExtraNote(e.target.value)}
                  placeholder="Nhập ghi chú hoặc món thêm (Ví dụ: + Pizza, 6 cái dẻo, mang lên phòng...)"
                  className="w-full px-3 sm:px-3.5 py-2 sm:py-2.5 rounded-xl sm:rounded-2xl border border-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-200 text-fluid-sm font-medium outline-none resize-none"
                />
              </div>

              {/* Delivered status toggle & Preview Invoice button */}
              <div className="pt-0.5 sm:pt-1 flex items-stretch gap-2">
                <label className="flex-1 min-w-0 flex items-center gap-2.5 sm:gap-3 p-2.5 sm:p-3 rounded-xl sm:rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isDelivered}
                    onChange={(e) => {
                      setDidToggleDelivered(true);
                      setIsDelivered(e.target.checked);
                    }}
                    className="w-4 h-4 sm:w-5 sm:h-5 text-orange-600 rounded-lg border-slate-300 focus:ring-orange-500 shrink-0"
                  />
                  <span className="text-fluid-sm font-bold text-slate-800 truncate">
                    Giao hàng
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => setIsInvoiceOpen(true)}
                  className={`shrink-0 flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2.5 sm:py-3 rounded-xl sm:rounded-2xl border font-bold text-fluid-sm transition active:scale-95 ${
                    isMorning
                      ? "bg-orange-50 hover:bg-orange-100 border-orange-300 text-orange-700 shadow-xs"
                      : "bg-indigo-50 hover:bg-indigo-100 border-indigo-300 text-indigo-700 shadow-xs"
                  }`}
                  title="Xem hóa đơn ngay mà không tắt khung tạo đơn"
                >
                  <ReceiptText className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Xem hóa đơn</span>
                  {isPaid && (
                    <span
                      className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"
                      title="Đã đánh dấu nhận tiền"
                    />
                  )}
                </button>
              </div>
            </div>

            {/* BUTTON TẠO ĐƠN CỐ ĐỊNH Ở ĐÁY MODAL */}
            <div className="p-2.5 sm:p-4 bg-white border-t border-slate-200/90 shrink-0 shadow-lg">
              <button
                type="submit"
                disabled={!isAdmin}
                className={`w-full py-3 sm:py-4 px-4 sm:px-6 rounded-xl sm:rounded-2xl text-white font-black text-fluid-sm shadow-lg transition-all flex items-center justify-center gap-2 ${
                  !isAdmin
                    ? "bg-slate-300 text-slate-500 cursor-not-allowed opacity-60 shadow-none"
                    : isQuickMode
                      ? "bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 active:scale-[0.99] shadow-emerald-500/30"
                      : isMorning
                        ? "bg-gradient-to-r from-orange-600 to-amber-500 hover:from-orange-700 hover:to-amber-600 active:scale-[0.99] shadow-orange-500/30"
                        : "bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 active:scale-[0.99] shadow-indigo-600/30"
                }`}
              >
                <span>
                  {isQuickMode
                    ? editingRow
                      ? "LƯU ĐƠN NHANH"
                      : "TẠO ĐƠN NHANH"
                    : editingRow
                      ? `LƯU (${isMorning ? "SÁNG" : "CHIỀU"})`
                      : `TẠO ĐƠN ${isMorning ? "SÁNG" : "CHIỀU"}`}
                  {totalItemsSelected > 0
                    ? ` (${formatQuantity(totalItemsSelected)} món • ${formatCurrency(totalPriceSelected)})`
                    : ""}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Popup chọn nhanh căn hộ */}
      <ApartmentPickerModal
        isOpen={isApartmentPickerOpen}
        onClose={() => setIsApartmentPickerOpen(false)}
        onSelect={(code) => setRoomOrAddress(code)}
        currentValue={roomOrAddress}
      />

      {/* Popup xem trước hóa đơn chồng lên trên mà không tắt modal tạo đơn */}
      <PaymentBillModal
        order={previewOrder}
        dishes={dishes}
        isAdmin={isAdmin}
        onClose={() => setIsInvoiceOpen(false)}
        onConfirmCash={() => handleToggleDraftCashPayment()}
        onUpdateDiscount={(_, nextDiscount) => setDiscountAmount(nextDiscount)}
        onUpdateShipping={(_, nextShipping) => setShippingAmount(nextShipping)}
      />
    </>
  );
}
