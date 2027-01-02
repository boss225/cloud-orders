"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useId,
} from "react";
import Link from "next/link";
import { useOrder } from "@/context/OrderContext";
import { useAuth } from "@/context/AuthContext";
import { Dish, OrderRow, PaymentMethod } from "@/types";
import OrderGridView from "@/components/OrderGridView";
import PaymentBillModal from "@/components/PaymentBillModal";
import MergedPaymentBillModal from "@/components/MergedPaymentBillModal";
import SwapSessionsDialog, {
  MoveSessionSelection,
} from "@/components/SwapSessionsDialog";
import { markMergedBillPaymentInFirestore } from "@/lib/firestoreSync";
import {
  buildMergedBillSummary,
  getAllDeliveredUnpaidOrders,
  MergeableOrderItem,
  sheetOrderToMergeableItem,
} from "@/lib/mergedBill";
import {
  formatCurrency,
  roundQuantity,
  formatQuantity,
  isValidQuantityDraft,
  parseQuantityInput,
  calculateOrderTotal,
} from "@/lib/utils";
import {
  Check,
  Trash2,
  Edit,
  Search,
  X,
  Lock,
  Sun,
  Moon,
  ChefHat,
  LayoutGrid,
  Table2,
  RotateCcw,
  ChevronDown,
  Info,
  ArrowLeftRight,
} from "lucide-react";

type ViewMode = "table" | "grid";
type DeliveryFilter = "all" | "pending" | "delivered";

const VIEW_MODE_STORAGE_KEY = "cloud-order:viewMode";

interface Props {
  onEditRow: (row: OrderRow) => void;
  onAddNew: () => void;
  onOpenKitchenSummary: () => void;
  scrollToOrderId?: string | null;
  onScrolledToOrder?: () => void;
}

interface ExtraInfoTooltipProps {
  info: string;
  label: string;
}

function ExtraInfoTooltip({ info, label }: ExtraInfoTooltipProps) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const popoverId = `extra-info-${safeId}`;
  const anchorName = `--extra-info-${safeId}`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [supportsPopover, setSupportsPopover] = useState(true);

  const positionFallback = useCallback(() => {
    const triggerEl = triggerRef.current;
    const popoverEl = popoverRef.current;
    if (!triggerEl || !popoverEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const gap = 8;
    const margin = 12;

    let top = triggerRect.bottom + gap;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, triggerRect.top - popRect.height - gap);
    }

    const maxLeft = Math.max(margin, window.innerWidth - popRect.width - margin);
    const left = Math.min(Math.max(margin, triggerRect.left), maxLeft);

    popoverEl.style.position = "fixed";
    popoverEl.style.inset = "auto";
    popoverEl.style.margin = "0";
    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.style.left = `${Math.round(left)}px`;
  }, []);

  const clearInlinePosition = useCallback(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;
    popoverEl.style.removeProperty("position");
    popoverEl.style.removeProperty("inset");
    popoverEl.style.removeProperty("margin");
    popoverEl.style.removeProperty("top");
    popoverEl.style.removeProperty("left");
  }, []);

  useEffect(() => {
    const hasNativePopover =
      typeof HTMLElement !== "undefined" &&
      Object.hasOwn(HTMLElement.prototype, "popover");
    setSupportsPopover(hasNativePopover);

    const popoverEl = popoverRef.current;
    if (!hasNativePopover || !popoverEl) return;

    const handleToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      const nextOpen =
        toggleEvent.newState === "open" ||
        (toggleEvent.newState === undefined &&
          popoverEl.matches(":popover-open"));
      setIsOpen(nextOpen);

      const supportsAnchorPos =
        typeof CSS !== "undefined" &&
        typeof CSS.supports === "function" &&
        CSS.supports("position-area: block-end");

      if (!supportsAnchorPos) {
        if (nextOpen) {
          positionFallback();
        } else {
          clearInlinePosition();
        }
      }
    };

    popoverEl.addEventListener("toggle", handleToggle);
    return () => {
      popoverEl.removeEventListener("toggle", handleToggle);
    };
  }, [positionFallback, clearInlinePosition]);

  // Lightweight fallback listeners only when native Popover API is unsupported
  useEffect(() => {
    if (supportsPopover || !isOpen) return;

    positionFallback();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      clearInlinePosition();
    };
  }, [supportsPopover, isOpen, positionFallback, clearInlinePosition]);

  const nativeTriggerAttrs = supportsPopover
    ? ({ popovertarget: popoverId } as Record<string, string>)
    : {};
  const nativePopoverAttrs = supportsPopover
    ? ({ popover: "auto" } as Record<string, string>)
    : {};

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        {...nativeTriggerAttrs}
        aria-label={`Xem thông tin thêm của ${label}`}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        style={{ anchorName } as React.CSSProperties}
        onClick={(e) => {
          e.stopPropagation();
          if (!supportsPopover) {
            setIsOpen((prev) => !prev);
          }
        }}
        className={`order-touch-target shrink-0 inline-flex items-center justify-center w-4 h-4 sm:w-[1.125rem] sm:h-[1.125rem] rounded-full transition active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
          isOpen
            ? "bg-sky-600 text-white shadow-xs"
            : "text-sky-600 hover:bg-sky-100/90 hover:text-sky-700"
        }`}
      >
        <Info className="w-3 h-3 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
      </button>

      <div
        ref={popoverRef}
        id={popoverId}
        role="tooltip"
        {...nativePopoverAttrs}
        data-fallback-open={!supportsPopover && isOpen ? "true" : undefined}
        style={
          {
            positionAnchor: anchorName,
            ...(supportsPopover ? {} : { zIndex: 60 }),
          } as React.CSSProperties
        }
        onClick={(e) => e.stopPropagation()}
        className={`extra-info-popover select-text ${
          !supportsPopover && !isOpen ? "hidden" : ""
        }`}
      >
        <div className="extra-info-popover-content text-left">
          <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500 leading-none mb-1">
            Thông tin thêm
          </span>
          <p className="text-fluid-xs font-semibold text-white leading-snug whitespace-pre-wrap break-words">
            {info}
          </p>
        </div>
      </div>
    </>
  );
}

interface EditableQuantityCellProps {
  orderId: string;
  dish: Dish;
  qty: number;
  isAdmin: boolean;
  isLoggedIn: boolean;
  isDelivered: boolean;
  onChangeQty: (rowId: string, dishId: string, qty: number) => void;
  onRequireLogin: () => void;
}

function EditableQuantityCell({
  orderId,
  dish,
  qty,
  isAdmin,
  isLoggedIn,
  isDelivered,
  onChangeQty,
  onRequireLogin,
}: EditableQuantityCellProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayQty = formatQuantity(qty);

  const commitDraft = (rawValue: string) => {
    const parsed = parseQuantityInput(rawValue);
    setDraft(null);
    if (parsed !== null && parsed !== roundQuantity(qty)) {
      onChangeQty(orderId, dish.id, parsed);
    }
  };

  return (
    <td className="py-0.5 sm:py-1 px-0.5 text-center border-b border-r border-slate-200 relative group/cell select-none">
      {/* Trạng thái bình thường: hiển thị số to hoặc dấu chấm (chỉ ẩn khi hover/focus nếu đơn chưa giao) */}
      <div
        className={`relative py-0.5 sm:py-1 flex items-center justify-center min-h-[26px] sm:min-h-[34px] ${
          isDelivered
            ? ""
            : "group-hover/cell:hidden group-focus-within/cell:hidden"
        }`}
      >
        {qty > 0 ? (
          <span className="text-fluid-lg font-black text-red-700">
            {displayQty}
          </span>
        ) : (
          <span className="text-slate-300 text-fluid-2xs sm:text-xs">•</span>
        )}
      </div>

      {/* Trạng thái khi Rê chuột / Focus: ẨN KHI ĐÃ GIAO, CHỈ KÍCH HOẠT KHI LÀ ADMIN */}
      {!isDelivered &&
        (isAdmin ? (
          <div
            className="absolute inset-0 bg-white rounded hidden group-hover/cell:flex group-focus-within/cell:flex flex-col items-center justify-center p-0.5 shadow-xs border border-orange-200 z-10 animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Ô nhập trực tiếp số lượng (hỗ trợ số thập phân như 0.5) */}
            <input
              type="text"
              inputMode="decimal"
              aria-label={`Số lượng ${dish.name}`}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              value={draft !== null ? draft : displayQty}
              onFocus={(e) => {
                setDraft(qty > 0 ? displayQty : "");
                e.target.select();
              }}
              onChange={(e) => {
                if (!isValidQuantityDraft(e.target.value)) return;
                setDraft(e.target.value);
              }}
              onBlur={(e) => commitDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  setDraft(null);
                  e.currentTarget.blur();
                }
              }}
              className="w-10 sm:w-12 min-h-[1.25rem] sm:min-h-[1rem] text-center text-fluid-xs font-black text-red-700 leading-tight bg-orange-50/70 rounded border border-orange-200 focus:border-orange-500 focus:bg-white outline-none focus-visible:ring-1 focus-visible:ring-orange-500"
              title="Nhập số lượng (vd: 0.5)"
            />

            {/* Hai nút trừ và cộng */}
            <div className="flex items-center gap-1 mt-0.5">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setDraft(null);
                  onChangeQty(
                    orderId,
                    dish.id,
                    roundQuantity(Math.max(0, qty - 1)),
                  );
                }}
                disabled={qty === 0}
                className={`w-5 min-h-[1rem] rounded flex items-center justify-center font-black text-fluid-xs transition active:scale-90 ${
                  qty > 0
                    ? "bg-slate-100 hover:bg-slate-200 text-slate-800"
                    : "bg-slate-50 text-slate-300 cursor-not-allowed"
                }`}
                title="Giảm 1"
                aria-label={`Giảm 1 ${dish.name}`}
              >
                -
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setDraft(null);
                  onChangeQty(orderId, dish.id, roundQuantity(qty + 1));
                }}
                className="w-5 min-h-[1rem] rounded bg-orange-500 hover:bg-orange-600 active:scale-90 text-white font-black text-fluid-xs flex items-center justify-center transition shadow-xs"
                title="Tăng 1"
                aria-label={`Tăng 1 ${dish.name}`}
              >
                +
              </button>
            </div>
          </div>
        ) : (
          <div
            onClick={onRequireLogin}
            className="absolute inset-0 bg-slate-50/95 rounded hidden group-hover/cell:flex items-center justify-center p-0.5 shadow-xs border border-slate-200 z-10 cursor-pointer"
            title={
              !isLoggedIn
                ? "Bấm để đăng nhập Admin"
                : "Chỉ tài khoản Admin mới có quyền cộng/trừ món"
            }
          >
            <Lock className="w-3.5 h-3.5 text-slate-400" />
          </div>
        ))}
    </td>
  );
}

export default function OrderSheetTable({
  onEditRow,
  onOpenKitchenSummary,
  scrollToOrderId,
  onScrolledToOrder,
}: Props) {
  const {
    selectedDate,
    dailySheet,
    allDailySheets,
    dishes,
    activeDishes,
    morningDishes,
    afternoonDishes,
    sessionOrders,
    morningOrders,
    afternoonOrders,
    selectedSession,
    setSelectedSession,
    isLoading,
    loadError,
    retryLoad,
    quickChangeCell,
    toggleRowDelivered,
    confirmCashPayment,
    updateOrderRow,
    deleteOrderRow,
    setMultipleOrdersPaymentStatus,
    swapSessions,
    moveSessionToTarget,
  } = useOrder();

  const { isLoggedIn, isAdmin, openLoginModal } = useAuth();
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("table");
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>("all");
  const [selectedDishId, setSelectedDishId] = useState<string | null>(null);
  const [paymentOrderId, setPaymentOrderId] = useState<string | null>(null);
  const [mergedBillTargets, setMergedBillTargets] = useState<
    Array<{ date: string; orderId: string }> | null
  >(null);
  const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
  const [isSwappingSessions, setIsSwappingSessions] = useState(false);
  const [swapDialogOpenNonce, setSwapDialogOpenNonce] = useState(0);
  const swapDialogRef = useRef<HTMLDialogElement>(null);
  const paymentOrder = paymentOrderId
    ? dailySheet?.orders.find((order) => order.id === paymentOrderId) || null
    : null;

  const availableOrdersToMerge = useMemo<MergeableOrderItem[]>(() => {
    if (!paymentOrder || paymentOrder.isPaid || !paymentOrder.isDelivered) return [];
    return getAllDeliveredUnpaidOrders({
      allDailySheets,
      dishes,
      excludeOrderIds: [paymentOrder.id],
    });
  }, [paymentOrder, allDailySheets, dishes]);

  const activeMergedBillOrders = useMemo<MergeableOrderItem[]>(() => {
    if (!mergedBillTargets || mergedBillTargets.length === 0) return [];
    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    const sheetByDate = new Map(allDailySheets.map((s) => [s.date, s]));
    const list: MergeableOrderItem[] = [];
    for (const target of mergedBillTargets) {
      const sheet = sheetByDate.get(target.date);
      const order = sheet?.orders.find((o) => o.id === target.orderId);
      if (order) {
        list.push(sheetOrderToMergeableItem(target.date, order, dishMap));
      }
    }
    return list;
  }, [mergedBillTargets, dishes, allDailySheets]);

  const availableOrdersToAddToMerged = useMemo<MergeableOrderItem[]>(() => {
    if (activeMergedBillOrders.length === 0) return [];
    return getAllDeliveredUnpaidOrders({
      allDailySheets,
      dishes,
      excludeOrderIds: activeMergedBillOrders.map((o) => o.id),
    });
  }, [activeMergedBillOrders, allDailySheets, dishes]);

  const handleMarkMergedOrdersPaid = useCallback(
    async (
      targetOrders: MergeableOrderItem[],
      method: PaymentMethod | null,
      paymentCode: string,
    ) => {
      if (targetOrders.length === 0) return;
      await setMultipleOrdersPaymentStatus(
        targetOrders.map((o) => ({ date: o.date, rowId: o.id })),
        method,
      );
      const restoreSummary = method === null ? buildMergedBillSummary(targetOrders, dishes) : null;
      void markMergedBillPaymentInFirestore(
        paymentCode,
        method,
        restoreSummary
          ? {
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
            }
          : undefined,
      ).catch((err) =>
        console.warn("[MergedBill] Cập nhật trạng thái bill gộp lỗi:", err),
      );
    },
    [setMultipleOrdersPaymentStatus, dishes],
  );
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Khôi phục chế độ hiển thị đã lưu (mặc định luôn là 'table' trên mọi thiết bị)
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (saved === "grid" || saved === "table") {
        setViewMode(saved);
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn localStorage
    }
  }, []);

  const handleChangeViewMode = useCallback((nextMode: ViewMode) => {
    setViewMode(nextMode);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, nextMode);
    } catch {
      // Bỏ qua nếu trình duyệt chặn localStorage
    }
  }, []);

  // Tự bỏ lọc theo món nếu món đó không còn trong menu ca hiện tại
  useEffect(() => {
    if (selectedDishId && !activeDishes.some((d) => d.id === selectedDishId)) {
      setSelectedDishId(null);
    }
  }, [activeDishes, selectedDishId]);

  const handleToggleDishFilter = useCallback((dishId: string) => {
    setSelectedDishId((prev) => (prev === dishId ? null : dishId));
  }, []);

  const handleClearFilters = useCallback(() => {
    setSearchTerm("");
    setDeliveryFilter("all");
    setSelectedDishId(null);
  }, []);

  const canSwapSameDay = useMemo(() => {
    if (!dailySheet) return false;
    if (morningOrders.length > 0 || afternoonOrders.length > 0) return true;
    if (morningDishes.length !== afternoonDishes.length) return true;
    return morningDishes.some(
      (dish, index) => dish.id !== afternoonDishes[index]?.id,
    );
  }, [
    dailySheet,
    morningOrders.length,
    afternoonOrders.length,
    morningDishes,
    afternoonDishes,
  ]);

  const canTransferSessions = useMemo(() => {
    if (!dailySheet) return false;
    return (
      morningOrders.length > 0 ||
      afternoonOrders.length > 0 ||
      morningDishes.length > 0 ||
      afternoonDishes.length > 0
    );
  }, [
    dailySheet,
    morningOrders.length,
    afternoonOrders.length,
    morningDishes.length,
    afternoonDishes.length,
  ]);

  const handleOpenSwapDialog = useCallback(() => {
    if (!isAdmin) {
      openLoginModal();
      return;
    }
    if (!canTransferSessions || isSwappingSessions) return;
    setSwapDialogOpenNonce((n) => n + 1);
    const dialog = swapDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }, [isAdmin, openLoginModal, canTransferSessions, isSwappingSessions]);

  const handleConfirmSwapSessions = useCallback(async () => {
    if (!isAdmin || isSwappingSessions) return;
    setIsSwappingSessions(true);
    try {
      await swapSessions();
    } finally {
      setIsSwappingSessions(false);
    }
  }, [isAdmin, isSwappingSessions, swapSessions]);

  const handleConfirmMoveSession = useCallback(
    async (selection: MoveSessionSelection) => {
      if (!isAdmin || isSwappingSessions) return;
      setIsSwappingSessions(true);
      try {
        await moveSessionToTarget(selection);
      } finally {
        setIsSwappingSessions(false);
      }
    },
    [isAdmin, isSwappingSessions, moveSessionToTarget],
  );

  const allDishesMap = useMemo(() => {
    const map = new Map<string, Dish>();
    dishes.forEach((d) => map.set(d.id, d));
    activeDishes.forEach((d) => map.set(d.id, d));
    return map;
  }, [dishes, activeDishes]);

  const { deliveredCount, pendingCount } = useMemo(() => {
    let delivered = 0;
    for (const order of sessionOrders) {
      if (order.isDelivered) delivered += 1;
    }
    return {
      deliveredCount: delivered,
      pendingCount: sessionOrders.length - delivered,
    };
  }, [sessionOrders]);

  const hasActiveFilters = Boolean(
    searchTerm.trim() || deliveryFilter !== "all" || selectedDishId,
  );

  // Lọc danh sách đơn thuộc ca hiện tại theo trạng thái, món & từ khóa
  const filteredOrders = sessionOrders.filter((order) => {
    if (deliveryFilter === "pending" && order.isDelivered) return false;
    if (deliveryFilter === "delivered" && !order.isDelivered) return false;
    if (selectedDishId) {
      const dishQty = roundQuantity(Number(order.items[selectedDishId] || 0));
      if (dishQty <= 0) return false;
    }
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      (order.roomOrAddress || "").toLowerCase().includes(term) ||
      (order.customerName || "").toLowerCase().includes(term) ||
      (order.extraNote || "").toLowerCase().includes(term) ||
      String(order.stt).includes(term)
    );
  });

  const hasTargetInSession = Boolean(
    scrollToOrderId &&
    sessionOrders.some((order) => order.id === scrollToOrderId),
  );
  const hasTargetInFiltered = Boolean(
    scrollToOrderId &&
    filteredOrders.some((order) => order.id === scrollToOrderId),
  );

  // Tự động cuộn tới đơn mục tiêu (sau khi tạo mới hoặc bấm từ danh sách thông báo nhận tiền)
  useEffect(() => {
    if (!scrollToOrderId || !hasTargetInSession) return;

    if (!hasTargetInFiltered) {
      if (searchTerm) setSearchTerm("");
      if (deliveryFilter !== "all") setDeliveryFilter("all");
      if (selectedDishId) setSelectedDishId(null);
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      const prefersReducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const behavior: ScrollBehavior = prefersReducedMotion ? "auto" : "smooth";

      let scrolledSpecific = false;
      if (container) {
        const escapedId =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(scrollToOrderId)
            : scrollToOrderId.replace(/["\\]/g, "\\$&");
        const targetEl = container.querySelector<HTMLElement>(
          `[data-order-id="${escapedId}"]`,
        );
        if (targetEl) {
          targetEl.scrollIntoView({ behavior, block: "center", inline: "nearest" });
          scrolledSpecific = true;
        } else {
          container.scrollTo({
            top: container.scrollHeight,
            behavior,
          });
        }
      }

      if (scrolledSpecific) {
        setHighlightedOrderId(scrollToOrderId);
      }
      onScrolledToOrder?.();
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [
    scrollToOrderId,
    hasTargetInSession,
    hasTargetInFiltered,
    searchTerm,
    deliveryFilter,
    selectedDishId,
    viewMode,
    onScrolledToOrder,
  ]);

  useEffect(() => {
    if (!highlightedOrderId) return;
    const timer = window.setTimeout(() => setHighlightedOrderId(null), 2600);
    return () => window.clearTimeout(timer);
  }, [highlightedOrderId]);

  if (isLoading || (!dailySheet && !loadError)) {
    return (
      <div className="py-12 sm:py-16 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
        <div className="inline-block w-7 h-7 sm:w-8 sm:h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mb-2"></div>
        <p className="text-fluid-xs font-bold text-slate-600">
          Đang tải dữ liệu Sheet Order...
        </p>
      </div>
    );
  }

  if (!dailySheet && loadError) {
    return (
      <div className="py-12 sm:py-16 px-4 text-center bg-white rounded-2xl border border-red-200 space-y-3">
        <p className="text-fluid-sm font-bold text-red-700">
          Không tải được dữ liệu từ Firebase
        </p>
        <p className="text-fluid-xs text-slate-500">{loadError}</p>
        <button
          type="button"
          onClick={retryLoad}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-fluid-xs font-bold shadow-sm transition"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Thử tải lại</span>
        </button>
      </div>
    );
  }

  if (!dailySheet) return null;

  // Tính tổng số lượng từng cột cho ca hiện tại
  const columnTotals: Record<string, number> = {};
  activeDishes.forEach((d) => {
    columnTotals[d.id] = 0;
  });

  sessionOrders.forEach((order) => {
    Object.entries(order.items).forEach(([dishId, qty]) => {
      const cleanQty = roundQuantity(Number(qty));
      if (cleanQty > 0 && columnTotals[dishId] !== undefined) {
        columnTotals[dishId] = roundQuantity(columnTotals[dishId] + cleanQty);
      }
    });
  });

  const isMorning = selectedSession === "morning";
  const selectedDish = selectedDishId ? allDishesMap.get(selectedDishId) : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-1.5 sm:gap-2">
      {loadError && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700 text-fluid-xs shrink-0">
          <span className="font-semibold truncate">
            Lỗi đồng bộ Firebase: {loadError}
          </span>
          <button
            type="button"
            onClick={retryLoad}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold shrink-0 transition"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Tải lại</span>
          </button>
        </div>
      )}
      {/* Top Bar: Session Switcher, View Toggle, Search & Bếp */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-1.5 sm:gap-2 shrink-0">
        {/* Hàng 1 trên mobile: Ca Sáng/Chiều + Nút chuyển Bảng/Lưới */}
        <div className="flex items-center justify-between sm:justify-start gap-1 min-w-0">
          {/* Session Switcher Tabs (Ca Sáng / Ca Chiều) */}
          <div className="flex-1 sm:flex-initial flex items-center bg-slate-200/80 rounded-xl sm:rounded-2xl border border-slate-300/80 shadow-xs">
            <button
              type="button"
              onClick={() => setSelectedSession("morning")}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 sm:gap-2 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-xl text-fluid-xs sm:text-sm font-black transition-all ${
                isMorning
                  ? "bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-orange-500/30"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
              }`}
            >
              <Sun
                className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isMorning ? "text-amber-100 animate-spin-slow" : "text-amber-500"}`}
                aria-hidden="true"
              />
              <span>Sáng</span>
              <span
                className={`px-1.5 sm:px-2 py-0.5 rounded-full text-fluid-2xs sm:text-xs font-black tabular-nums ${
                  isMorning
                    ? "bg-white/25 text-white"
                    : "bg-slate-300 text-slate-700"
                }`}
              >
                {morningOrders.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedSession("afternoon")}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 sm:gap-2 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-xl text-fluid-xs sm:text-sm font-black transition-all ${
                !isMorning
                  ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30"
                  : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
              }`}
            >
              <Moon
                className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${!isMorning ? "text-indigo-200" : "text-indigo-500"}`}
                aria-hidden="true"
              />
              <span>Chiều</span>
              <span
                className={`px-1.5 sm:px-2 py-0.5 rounded-full text-fluid-2xs sm:text-xs font-black tabular-nums ${
                  !isMorning
                    ? "bg-white/25 text-white"
                    : "bg-slate-300 text-slate-700"
                }`}
              >
                {afternoonOrders.length}
              </span>
            </button>
          </div>

          {/* Nút đảo ca hoặc chuyển đơn và menu sang ngày/ca khác */}
          <button
            type="button"
            onClick={handleOpenSwapDialog}
            disabled={!isAdmin || !canTransferSessions || isSwappingSessions}
            aria-label="Đảo ca hoặc chuyển đơn và menu sang ngày/ca khác"
            title={
              !isAdmin
                ? "Chỉ tài khoản Admin mới có quyền đảo hoặc chuyển đơn và menu"
                : !canTransferSessions
                  ? "Chưa có đơn hoặc menu để đảo/chuyển"
                  : "Đảo ca (Sáng ↔ Chiều) hoặc chuyển sang ngày/ca khác"
            }
            className={`self-stretch shrink-0 flex items-center justify-center px-1.5 rounded-xl border shadow-xs transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
              !isAdmin || !canTransferSessions || isSwappingSessions
                ? "bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed"
                : "bg-white border-slate-300/80 text-slate-700 hover:text-orange-600 hover:border-orange-300 hover:bg-orange-50/70"
            }`}
          >
            <ArrowLeftRight
              className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isSwappingSessions ? "animate-pulse" : ""}`}
              aria-hidden="true"
            />
          </button>

          {/* View Mode Switcher: Bảng / Lưới */}
          <div
            role="group"
            aria-label="Chế độ hiển thị đơn hàng"
            className="flex items-center p-0.5 bg-slate-200/80 rounded-xl sm:rounded-2xl border border-slate-300/80 shadow-xs shrink-0"
          >
            <button
              type="button"
              onClick={() => handleChangeViewMode("table")}
              aria-pressed={viewMode === "table"}
              aria-label="Hiển thị dạng bảng"
              title="Dạng bảng"
              className={`flex items-center justify-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg sm:rounded-xl text-fluid-xs font-bold transition ${
                viewMode === "table"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Table2
                className="w-3.5 h-3.5 sm:w-4 sm:h-4"
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Bảng</span>
            </button>

            <button
              type="button"
              onClick={() => handleChangeViewMode("grid")}
              aria-pressed={viewMode === "grid"}
              aria-label="Hiển thị dạng lưới"
              title="Dạng lưới (thẻ)"
              className={`flex items-center justify-center gap-1 px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-lg sm:rounded-xl text-fluid-xs font-bold transition ${
                viewMode === "grid"
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <LayoutGrid
                className="w-3.5 h-3.5 sm:w-4 sm:h-4"
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Lưới</span>
            </button>
          </div>
        </div>

        {/* Hàng 2 trên mobile: Search Bar, Dropdown lọc trạng thái & Bếp */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-1 sm:max-w-xl min-w-0">
          <div className="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2 bg-white px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-xl sm:rounded-2xl border border-slate-200 shadow-xs">
            <Search
              className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 flex-shrink-0"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={`Tìm trong ${isMorning ? "Ca Sáng" : "Ca Chiều"} (địa chỉ, tên)...`}
              className="w-full min-w-0 text-fluid-xs sm:text-sm font-medium bg-transparent outline-none placeholder:text-slate-400"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="p-0.5 sm:p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                title="Xóa tìm kiếm"
                aria-label="Xóa từ khóa tìm kiếm"
              >
                <X className="w-3 h-3 sm:w-3.5 sm:h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Dropdown lọc trạng thái giao hàng: Tất cả / Chưa giao / Đã giao */}
          <div className="relative shrink-0">
            <label htmlFor="delivery-status-filter" className="sr-only">
              Lọc theo trạng thái giao hàng
            </label>
            <select
              id="delivery-status-filter"
              name="deliveryStatus"
              value={deliveryFilter}
              onChange={(e) =>
                setDeliveryFilter(e.target.value as DeliveryFilter)
              }
              className={`status-filter-select whitespace-nowrap pl-2.5 pr-2 sm:pl-3 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl border text-fluid-xs sm:text-sm font-bold shadow-xs outline-none cursor-pointer transition tabular-nums min-w-[6.7rem] sm:min-w-[7rem] focus-visible:ring-2 focus-visible:ring-orange-500 ${
                deliveryFilter === "delivered"
                  ? "bg-emerald-50 border-emerald-300 text-emerald-800 hover:border-emerald-400"
                  : deliveryFilter === "pending"
                    ? isMorning
                      ? "bg-orange-50 border-orange-300 text-orange-800 hover:border-orange-400"
                      : "bg-indigo-50 border-indigo-300 text-indigo-800 hover:border-indigo-400"
                    : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"
              }`}
              title="Lọc theo trạng thái giao hàng"
            >
              <option value="all">Tất cả ({sessionOrders.length})</option>
              <option value="pending">Chưa giao ({pendingCount})</option>
              <option value="delivered">Đã giao ({deliveredCount})</option>
            </select>
            <ChevronDown
              className="status-filter-chevron pointer-events-none w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-500 absolute right-2 sm:right-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
          </div>

          <button
            type="button"
            onClick={onOpenKitchenSummary}
            className="px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-xl sm:rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-fluid-xs font-bold shadow-xs transition flex items-center justify-center gap-1.5 shrink-0"
            title="Tổng hợp bếp"
          >
            <ChefHat className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
            <span>Bếp</span>
          </button>
        </div>
      </div>

      {/* Thanh hiển thị món đang lọc (chỉ xuất hiện khi đang lọc theo món) */}
      {selectedDish && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedDishId(null)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-fluid-2xs sm:text-xs font-bold border transition ${
                isMorning
                  ? "bg-orange-50 text-orange-800 border-orange-300 hover:bg-orange-100"
                  : "bg-indigo-50 text-indigo-800 border-indigo-300 hover:bg-indigo-100"
              }`}
              title="Bấm để bỏ lọc theo món"
            >
              <span>Đang lọc món: {selectedDish.shortName}</span>
              <X className="w-3 h-3" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-fluid-2xs sm:text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-200/70 hover:bg-slate-200 transition"
              title="Đặt lại tất cả bộ lọc"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>
                {filteredOrders.length}/{sessionOrders.length} đơn
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content: Grid View hoặc Table View */}
      {viewMode === "grid" ? (
        <OrderGridView
          orders={filteredOrders}
          totalSessionOrders={sessionOrders.length}
          deliveredCount={deliveredCount}
          activeDishes={activeDishes}
          allDishesMap={allDishesMap}
          columnTotals={columnTotals}
          selectedDishId={selectedDishId}
          onToggleDishFilter={handleToggleDishFilter}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleClearFilters}
          isMorning={isMorning}
          isAdmin={isAdmin}
          onToggleDelivered={toggleRowDelivered}
          onEditRow={onEditRow}
          onDeleteRow={deleteOrderRow}
          onRequireLogin={openLoginModal}
          onOpenPayment={(order) => setPaymentOrderId(order.id)}
          highlightedOrderId={highlightedOrderId}
          scrollContainerRef={scrollContainerRef}
        />
      ) : (
        <div
          ref={scrollContainerRef}
          tabIndex={0}
          role="region"
          aria-label="Bảng đơn hàng trong ngày"
          className="relative flex-1 min-h-0 mb-[10px] overflow-auto overscroll-contain rounded-xl sm:rounded-2xl border border-slate-300 bg-white shadow-sm"
        >
          <table className="w-full text-left border-separate border-spacing-0 select-none text-fluid-xs">
            {/* Sticky Header: Cố định head khi cuộn */}
            <thead className="sticky top-0 z-30">
              <tr className="bg-slate-100 text-slate-800 shadow-xs">
                <th className="sticky left-0 z-40 py-1.5 sm:py-2.5 px-1 sm:px-2 text-center w-7 min-w-[1.75rem] max-w-[1.75rem] sm:w-10 sm:min-w-[2.5rem] sm:max-w-[2.5rem] border-b-2 border-r border-slate-300 font-black text-fluid-2xs sm:text-xs bg-slate-100">
                  STT
                </th>

                {/* Address First, Order Total Below */}
                <th className="sticky left-7 sm:left-10 z-40 py-1.5 sm:py-2.5 px-1 sm:px-2.5 min-w-[82px] sm:min-w-[160px] border-b-2 border-r border-slate-300 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                  <span className="block text-fluid-note font-black uppercase tracking-wider text-slate-800 leading-tight">
                    NƠI NHẬN
                  </span>
                  <span className="text-fluid-2xs text-slate-500 font-normal">
                    Tổng tiền
                  </span>
                </th>

                {/* Dynamic Food Columns matching current session menu */}
                {activeDishes.map((dish) => {
                  const isFilteredDish = selectedDishId === dish.id;
                  return (
                    <th
                      key={dish.id}
                      className={`py-1.5 sm:py-2 px-0.5 sm:px-1 text-center min-w-[40px] sm:min-w-[62px] border-b-2 border-r border-slate-300 transition-colors ${
                        isFilteredDish
                          ? isMorning
                            ? "bg-orange-100/90"
                            : "bg-indigo-100/90"
                          : "bg-slate-100"
                      }`}
                      title={`${dish.name} - ${formatCurrency(dish.price || 0)}`}
                    >
                      <div className="flex flex-col items-center justify-center">
                        <span className="text-fluid-lg font-black text-red-700 leading-none">
                          {dish.shortName}
                        </span>
                        <span className="text-fluid-2xs text-slate-600 font-bold whitespace-nowrap mt-0.5">
                          {formatCurrency(dish.price || 0)}
                        </span>
                      </div>
                    </th>
                  );
                })}

                {/* NOTE column header */}
                <th className="py-1.5 sm:py-2.5 px-1 sm:px-2.5 min-w-[74px] sm:min-w-[120px] border-b-2 border-r border-slate-300 text-fluid-note font-black uppercase text-slate-800 bg-slate-100">
                  NOTE
                </th>

                <th className="py-1.5 sm:py-2.5 px-0.5 sm:px-1 text-center w-10 sm:w-14 border-b-2 border-r border-slate-300 text-fluid-xs font-black uppercase text-slate-800 bg-slate-100">
                  Giao
                </th>

                <th
                  scope="col"
                  className="py-1.5 sm:py-2.5 px-1 sm:px-2 text-center w-[4.5rem] min-w-[4.5rem] sm:w-20 sm:min-w-[5rem] whitespace-nowrap border-b-2 border-slate-300 text-fluid-xs font-black uppercase text-slate-800 bg-slate-100"
                >
                  Sửa/Xóa
                </th>
              </tr>
            </thead>

            {/* Table Body - Row Odd Xám Nhạt (Zebra striping) */}
            <tbody>
              {filteredOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeDishes.length + 5}
                    style={{ height: "calc(100dvh - 290px)" }}
                    className="py-10 sm:py-12 text-center text-slate-400 font-medium text-fluid-xs"
                  >
                    <div className="flex flex-col items-center justify-center gap-1.5 sm:gap-2">
                      <span className="text-xl sm:text-2xl" aria-hidden="true">
                        {hasActiveFilters ? "🔎" : isMorning ? "☀️" : "🌙"}
                      </span>
                      <p className="font-semibold text-slate-600">
                        {hasActiveFilters
                          ? "Không tìm thấy đơn hàng nào khớp với bộ lọc hiện tại."
                          : `Chưa có đơn hàng nào trong ${isMorning ? "Ca Sáng" : "Ca Chiều"} ngày này.`}
                      </p>
                      {hasActiveFilters ? (
                        <button
                          type="button"
                          onClick={handleClearFilters}
                          className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold text-fluid-xs hover:bg-slate-800 transition"
                        >
                          <RotateCcw
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          />
                          <span>Xóa tất cả bộ lọc</span>
                        </button>
                      ) : (
                        <>
                          <p className="text-fluid-2xs sm:text-[0.6875rem] text-slate-400">
                            Bấm nút (+) ở góc dưới bên phải để tạo đơn cho{" "}
                            {isMorning ? "Ca Sáng" : "Ca Chiều"}!
                          </p>
                          {activeDishes.length === 0 && (
                            <Link
                              href="/admin/menu"
                              className="mt-2 px-3 py-1.5 rounded-xl bg-orange-100 text-orange-800 font-bold text-fluid-xs hover:bg-orange-200 transition"
                            >
                              Chọn món cho Menu {isMorning ? "Sáng" : "Chiều"}{" "}
                              ngay &rarr;
                            </Link>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredOrders.map((order, idx) => {
                  const isDelivered = !!order.isDelivered;
                  const isPaid = !!order.isPaid;
                  const primaryAddress =
                    order.roomOrAddress || order.customerName || "—";
                  const secondaryCustomer = order.roomOrAddress
                    ? (order.customerName || "").trim()
                    : "";
                  const orderPricing = calculateOrderTotal(order, allDishesMap);
                  const pricingBreakdown =
                    orderPricing.shipping > 0 || orderPricing.discount > 0
                      ? [
                          `Tiền món: ${formatCurrency(orderPricing.subtotal)}`,
                          orderPricing.shipping > 0
                            ? `Ship: +${formatCurrency(orderPricing.shipping)}`
                            : null,
                          orderPricing.discount > 0
                            ? `Giảm giá: -${formatCurrency(orderPricing.discount)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" • ")
                      : undefined;
                  const isOddRow = idx % 2 === 1;
                  const stickyCellBg = isPaid
                    ? "bg-orange-100"
                    : isDelivered
                      ? "bg-emerald-50"
                      : isOddRow
                        ? "bg-slate-50 group-hover/row:bg-amber-50"
                        : "bg-white group-hover/row:bg-amber-50";

                  const isHighlighted = highlightedOrderId === order.id;

                  return (
                    <tr
                      key={order.id}
                      data-order-id={order.id}
                      className={`group/row transition-colors ${
                        isHighlighted
                          ? "bg-emerald-100/90 ring-2 ring-inset ring-emerald-500"
                          : isPaid
                            ? "bg-orange-100/70"
                            : isDelivered
                              ? "bg-emerald-50/60"
                              : isOddRow
                                ? "bg-slate-50/90 hover:bg-amber-50/40"
                                : "bg-white hover:bg-amber-50/40"
                      }`}
                    >
                      {/* STT */}
                      <td
                        className={`sticky left-0 z-20 py-1 sm:py-1.5 px-1 sm:px-1.5 w-7 min-w-[1.75rem] max-w-[1.75rem] sm:w-10 sm:min-w-[2.5rem] sm:max-w-[2.5rem] text-center font-bold text-slate-600 border-b border-r border-slate-200 text-fluid-xs transition-colors ${stickyCellBg}`}
                      >
                        {idx + 1}
                      </td>

                      {/* Address + Extra Info Tooltip Icon, Order Total Below */}
                      <td
                        className={`sticky left-7 sm:left-10 z-20 py-1 sm:py-1.5 px-1 sm:px-2.5 border-b border-r border-slate-300 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)] transition-colors ${stickyCellBg}`}
                      >
                        <div className="flex flex-col justify-center">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="font-black text-fluid-address text-slate-900 leading-tight break-words min-w-0">
                              {primaryAddress}
                            </span>
                            {secondaryCustomer && (
                              <ExtraInfoTooltip
                                info={secondaryCustomer}
                                label={primaryAddress}
                              />
                            )}
                          </div>
                          <span
                            title={pricingBreakdown}
                            className="text-[10px] font-bold text-slate-400 tabular-nums mt-0.5 leading-tight whitespace-nowrap"
                          >
                            {formatCurrency(orderPricing.total)}
                          </span>
                        </div>
                      </td>

                      {/* Food Quantity Cells: Hover/Focus hiển thị ô nhập số thập phân + hai nút - và + */}
                      {activeDishes.map((dish) => (
                        <EditableQuantityCell
                          key={dish.id}
                          orderId={order.id}
                          dish={dish}
                          qty={order.items[dish.id] || 0}
                          isAdmin={isAdmin}
                          isLoggedIn={isLoggedIn}
                          isDelivered={isDelivered}
                          onChangeQty={quickChangeCell}
                          onRequireLogin={openLoginModal}
                        />
                      ))}

                      {/* NOTE Column */}
                      <td className="py-1 sm:py-1.5 px-1 sm:px-2.5 border-b border-r border-slate-200">
                        {order.extraNote ? (
                          <span className="inline-block px-1 sm:px-2 py-0.5 rounded-md text-fluid-note font-semibold bg-amber-50 text-amber-900 border border-amber-200/80 leading-tight sm:leading-snug">
                            {order.extraNote}
                          </span>
                        ) : (
                          <span className="text-slate-300 italic text-fluid-2xs sm:text-[0.6875rem]">
                            —
                          </span>
                        )}
                      </td>

                      {/* Delivered Checkmark (Chỉ Admin mới có quyền tích) */}
                      <td className="py-1 sm:py-1.5 px-0.5 sm:px-1 text-center border-b border-r border-slate-200">
                        <button
                          type="button"
                          onClick={
                            isAdmin
                              ? () => toggleRowDelivered(order.id)
                              : openLoginModal
                          }
                          disabled={!isAdmin || isDelivered}
                          aria-pressed={isDelivered}
                          aria-label={
                            isDelivered
                              ? `Đã giao đơn ${primaryAddress}`
                              : `Đánh dấu đã giao đơn ${primaryAddress}`
                          }
                          className={`w-6 h-6 sm:w-7 sm:h-7 mx-auto rounded-lg flex items-center justify-center transition ${
                            !isAdmin
                              ? "opacity-30 cursor-not-allowed bg-slate-100 border border-slate-200 text-slate-300"
                              : isDelivered
                                ? "bg-emerald-500 text-white shadow-xs active:scale-90"
                                : "border-2 border-slate-300 hover:border-emerald-500 text-slate-300 hover:text-emerald-500 bg-white active:scale-90"
                          }`}
                          title={
                            !isAdmin
                              ? "Chỉ tài khoản Admin mới có quyền đánh dấu đã giao"
                              : isDelivered
                                ? "Đã giao"
                                : "Chưa giao (bấm để tích)"
                          }
                        >
                          <Check
                            className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]"
                            aria-hidden="true"
                          />
                        </button>
                      </td>

                      {/* Đơn đã giao: mở bill; chưa giao: sửa / xóa */}
                      <td className="py-1 sm:py-1.5 px-0.5 sm:px-1 text-center border-b border-slate-200">
                        {isDelivered ? (
                          <button
                            type="button"
                            onClick={() => setPaymentOrderId(order.id)}
                            className={`whitespace-nowrap rounded-lg px-1 py-1 text-[10px] font-black transition ${order.isPaid ? "bg-emerald-600 text-white" : "bg-orange-100 text-orange-800 hover:bg-orange-200"}`}
                          >
                            {order.isPaid
                              ? order.paymentMethod === "bank_transfer"
                                ? "Đã CK"
                                : "Nhận Tiền"
                              : "Bill / QR"}
                          </button>
                        ) : (
                          <div className="flex items-center justify-center gap-0.5">
                            <button
                              type="button"
                              onClick={
                                isAdmin
                                  ? () => onEditRow(order)
                                  : openLoginModal
                              }
                              disabled={!isAdmin}
                              aria-label={`Sửa đơn ${primaryAddress}`}
                              className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                                !isAdmin
                                  ? "opacity-25 cursor-not-allowed text-slate-300"
                                  : "text-slate-500 hover:text-orange-600 hover:bg-orange-100/70 active:scale-90"
                              }`}
                              title={
                                !isAdmin
                                  ? "Chỉ tài khoản Admin mới có quyền sửa đơn"
                                  : "Sửa đơn"
                              }
                            >
                              <Edit
                                className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]"
                                aria-hidden="true"
                              />
                            </button>
                            <button
                              type="button"
                              onClick={
                                isAdmin
                                  ? () => {
                                      if (
                                        confirm(`Xóa đơn "${primaryAddress}"?`)
                                      ) {
                                        deleteOrderRow(order.id);
                                      }
                                    }
                                  : openLoginModal
                              }
                              disabled={!isAdmin}
                              aria-label={`Xóa đơn ${primaryAddress}`}
                              className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                                !isAdmin
                                  ? "opacity-25 cursor-not-allowed text-slate-300"
                                  : "text-slate-400 hover:text-red-600 hover:bg-red-50 active:scale-90"
                              }`}
                              title={
                                !isAdmin
                                  ? "Chỉ tài khoản Admin mới có quyền xóa đơn"
                                  : "Xóa đơn"
                              }
                            >
                              <Trash2
                                className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]"
                                aria-hidden="true"
                              />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Sticky Bottom: Cố định Footer Tổng Bếp Làm khi cuộn (bấm số để lọc theo món) */}
            <tbody className="sticky bottom-0 z-30">
              <tr className="bg-slate-100 text-slate-900 shadow-xs">
                <td
                  colSpan={2}
                  className="sticky left-0 z-40 py-1.5 sm:py-2.5 px-1.5 sm:px-2.5 font-black text-fluid-xs uppercase tracking-wider border-t-2 border-r border-slate-300 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1 sm:gap-1.5">
                      {isMorning ? (
                        <Sun
                          className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-500"
                          aria-hidden="true"
                        />
                      ) : (
                        <Moon
                          className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-600"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span
                      className={`text-fluid-xs font-black tabular-nums ${isMorning ? "text-orange-700" : "text-indigo-700"}`}
                    >
                      {sessionOrders.length} đơn
                    </span>
                  </div>
                </td>

                {/* Column Totals for each dish (bấm để lọc nhanh đơn có món đó) */}
                {activeDishes.map((dish) => {
                  const total = columnTotals[dish.id] || 0;
                  const isFilteredDish = selectedDishId === dish.id;
                  return (
                    <td
                      key={dish.id}
                      className={`py-1.5 sm:py-2.5 px-0.5 text-center border-t-2 border-r border-slate-300 transition-colors ${
                        isFilteredDish
                          ? isMorning
                            ? "bg-orange-100/90"
                            : "bg-indigo-100/90"
                          : "bg-slate-100"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleDishFilter(dish.id)}
                        aria-pressed={isFilteredDish}
                        title={`${isFilteredDish ? "Bỏ lọc" : "Lọc đơn có"} ${dish.name} (${formatQuantity(total)} phần)`}
                        className={`inline-block px-1 sm:px-1.5 py-0.5 rounded-md text-fluid-sm font-black tabular-nums transition active:scale-90 ${
                          isFilteredDish
                            ? isMorning
                              ? "bg-orange-600 text-white ring-2 ring-orange-400 ring-offset-1 shadow-xs"
                              : "bg-indigo-600 text-white ring-2 ring-indigo-400 ring-offset-1 shadow-xs"
                            : total > 0
                              ? isMorning
                                ? "bg-orange-600 hover:bg-orange-700 text-white shadow-xs"
                                : "bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs"
                              : "text-slate-400 hover:text-slate-600"
                        }`}
                      >
                        {formatQuantity(total)}
                      </button>
                    </td>
                  );
                })}

                <td
                  colSpan={3}
                  className="py-1.5 sm:py-2.5 px-1.5 sm:px-2 text-right border-t-2 border-slate-300 bg-slate-100"
                >
                  <span className="text-fluid-2xs sm:text-[0.6875rem] text-slate-500 font-semibold">
                    {isMorning ? "☀️ Ca Sáng" : "🌙 Ca Chiều"}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <SwapSessionsDialog
        dialogRef={swapDialogRef}
        openNonce={swapDialogOpenNonce}
        dateStr={selectedDate}
        currentSession={selectedSession}
        morningOrderCount={morningOrders.length}
        afternoonOrderCount={afternoonOrders.length}
        morningDishCount={morningDishes.length}
        afternoonDishCount={afternoonDishes.length}
        canSwapSameDay={canSwapSameDay}
        allDailySheets={allDailySheets}
        dishes={dishes}
        onConfirmSwap={handleConfirmSwapSessions}
        onConfirmMove={handleConfirmMoveSession}
      />
      <PaymentBillModal
        order={paymentOrder}
        dishes={dishes}
        isAdmin={isAdmin}
        availableOrdersToMerge={availableOrdersToMerge}
        onMergeWithOrders={
          paymentOrder
            ? (selectedOrders) => {
                const targets = [
                  { date: selectedDate, orderId: paymentOrder.id },
                  ...selectedOrders.map((o) => ({
                    date: o.date,
                    orderId: o.id,
                  })),
                ];
                setPaymentOrderId(null);
                setMergedBillTargets(targets);
              }
            : undefined
        }
        onClose={() => setPaymentOrderId(null)}
        onConfirmCash={confirmCashPayment}
        onUpdateDiscount={(orderId, discountAmount) =>
          updateOrderRow(orderId, { discountAmount })
        }
        onUpdateShipping={(orderId, shippingAmount) =>
          updateOrderRow(orderId, { shippingAmount })
        }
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
              .filter((o) => !seen.has(o.id))
              .map((o) => ({ date: o.date, orderId: o.id }));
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
    </div>
  );
}
