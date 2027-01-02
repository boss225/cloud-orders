"use client";

import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Check,
  Edit,
  Layers,
  Plus,
  QrCode,
  Search,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  ArchivedDebt,
  MergedBillRecord,
  OrderRow,
  PaymentMethod,
} from "@/types";
import { useOrder } from "@/context/OrderContext";
import { useAuth } from "@/context/AuthContext";
import {
  deleteMergedBillFromFirestore,
  fetchArchivedDebtsByIds,
  markMergedBillPaymentInFirestore,
} from "@/lib/firestoreSync";
import { setArchivedDebtPaymentStatus } from "@/lib/ledgerSync";
import {
  archivedDebtToMergeableItem,
  buildMergedBillSummary,
  getAllDeliveredUnpaidOrders,
  MergeableOrderItem,
  sheetOrderToMergeableItem,
} from "@/lib/mergedBill";
import {
  calculateOrderTotal,
  formatQuantity,
  getTodayString,
  isSampleOrderId,
  roundQuantity,
} from "@/lib/utils";
import MergedPaymentBillModal from "@/components/MergedPaymentBillModal";
import OrderRowModal from "@/components/OrderRowModal";
import PaymentBillModal from "@/components/PaymentBillModal";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  mergedBills: MergedBillRecord[];
  focusQuickOrderId?: string | null;
  onFocusedQuickOrderHandled?: () => void;
}

type HubTab = "quick" | "merged";

function normalizeSearch(str?: string | null): string {
  if (!str) return "";
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .trim();
}

const formatVnd = (amount: number) =>
  `${Math.round(amount || 0).toLocaleString("vi-VN")} ₫`;

function formatShortDM(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr || "";
  const [, m, d] = dateStr.split("-");
  return `${d}/${m}`;
}

function formatDateRange(from: string, to: string): string {
  if (!from && !to) return "";
  if (!to || from === to) return formatShortDM(from);
  return `${formatShortDM(from)} – ${formatShortDM(to)}`;
}

function formatUpdatedTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MergedBillsHistoryModal({
  isOpen,
  onClose,
  mergedBills,
  focusQuickOrderId,
  onFocusedQuickOrderHandled,
}: Props) {
  const { isAdmin } = useAuth();
  const {
    dishes,
    allDailySheets,
    updateOrderInSheet,
    deleteOrderInSheet,
    setOrderPaymentStatus,
    setMultipleOrdersPaymentStatus,
  } = useOrder();

  const [activeTab, setActiveTab] = useState<HubTab>("quick");

  // Quick orders tab state
  const [quickFilter, setQuickFilter] = useState<"unpaid" | "today" | "all">(
    "unpaid",
  );
  const [quickSearch, setQuickSearch] = useState("");
  const deferredQuickSearch = useDeferredValue(quickSearch);
  const [isQuickFormOpen, setIsQuickFormOpen] = useState(false);
  const [editingQuickOrder, setEditingQuickOrder] = useState<{
    date: string;
    order: OrderRow;
  } | null>(null);
  const [billTarget, setBillTarget] = useState<{
    date: string;
    orderId: string;
  } | null>(null);
  const [confirmDeleteQuickKey, setConfirmDeleteQuickKey] = useState<
    string | null
  >(null);
  const [highlightedQuickOrderId, setHighlightedQuickOrderId] = useState<
    string | null
  >(null);

  // Merged bills tab state (các bill gộp đã thanh toán sẽ tự động bị xóa khỏi Firestore)
  const [mergedSearch, setMergedSearch] = useState("");
  const deferredMergedSearch = useDeferredValue(mergedSearch);
  const [confirmDeleteMergedId, setConfirmDeleteMergedId] = useState<
    string | null
  >(null);
  const [deletingMergedId, setDeletingMergedId] = useState<string | null>(null);

  // Active merged bill modal targets (can be triggered from either tab)
  const [activeMergedTargets, setActiveMergedTargets] = useState<Array<{
    source: "sheet" | "archived";
    date: string;
    orderId: string;
  }> | null>(null);
  const [loadedArchivedDebts, setLoadedArchivedDebts] = useState<
    Map<string, ArchivedDebt>
  >(() => new Map());

  // Reset confirmation timers
  useEffect(() => {
    if (!confirmDeleteMergedId) return;
    const t = window.setTimeout(() => setConfirmDeleteMergedId(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmDeleteMergedId]);

  useEffect(() => {
    if (!confirmDeleteQuickKey) return;
    const t = window.setTimeout(() => setConfirmDeleteQuickKey(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmDeleteQuickKey]);

  const hasChildModalOpen = Boolean(
    isQuickFormOpen ||
    billTarget ||
    (activeMergedTargets && activeMergedTargets.length > 0),
  );

  // Escape to close hub modal only when no child modal is open
  useEffect(() => {
    if (!isOpen || hasChildModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, hasChildModalOpen, onClose]);

  const todayStr = getTodayString();
  const dishMap = useMemo(
    () => new Map(dishes.map((d) => [d.id, d])),
    [dishes],
  );
  const sheetByDate = useMemo(
    () => new Map(allDailySheets.map((s) => [s.date, s])),
    [allDailySheets],
  );

  // ===== 1. QUICK ORDERS (isQuickOrder === true across all active sheets) =====
  const allQuickOrders = useMemo(() => {
    const list: Array<{
      date: string;
      order: OrderRow;
      totalAmount: number;
      itemsSummary: string;
    }> = [];
    for (const sheet of allDailySheets) {
      for (const order of sheet.orders || []) {
        if (isSampleOrderId(order.id) || !order.isQuickOrder) continue;
        const totalAmount = calculateOrderTotal(order, dishMap).total;
        const parts: string[] = [];
        for (const [dishId, rawQty] of Object.entries(order.items || {})) {
          const qty = roundQuantity(Number(rawQty));
          if (qty <= 0) continue;
          const dish = dishMap.get(dishId);
          parts.push(
            `${dish?.shortName || dish?.name || dishId} x${formatQuantity(qty)}`,
          );
        }
        list.push({
          date: sheet.date,
          order,
          totalAmount,
          itemsSummary: parts.join(", "),
        });
      }
    }
    return list.sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (b.order.createdAt || "").localeCompare(a.order.createdAt || "") ||
        b.order.stt - a.order.stt,
    );
  }, [allDailySheets, dishMap]);

  const unpaidQuickCount = useMemo(
    () => allQuickOrders.filter((e) => !e.order.isPaid).length,
    [allQuickOrders],
  );

  // Bước 1: Khi nhận focusQuickOrderId từ thông báo, chuyển ngay sang tab Đơn ngoài + bộ lọc Tất cả
  useEffect(() => {
    if (!isOpen || !focusQuickOrderId) return;
    setActiveTab("quick");
    setQuickFilter("all");
    setQuickSearch("");
  }, [isOpen, focusQuickOrderId]);

  // Bước 2: Sau khi tab & bộ lọc đã render dòng vào DOM, cuộn mượt tới đúng dòng và bật highlight
  useEffect(() => {
    if (
      !isOpen ||
      !focusQuickOrderId ||
      activeTab !== "quick" ||
      quickFilter !== "all" ||
      quickSearch !== ""
    ) {
      return;
    }

    const escapedId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(focusQuickOrderId)
        : focusQuickOrderId.replace(/["\\]/g, "\\$&");

    const rafId = window.requestAnimationFrame(() => {
      const targetEl = document.querySelector<HTMLElement>(
        `[data-quick-order-id="${escapedId}"]`,
      );
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedQuickOrderId(focusQuickOrderId);
        onFocusedQuickOrderHandled?.();
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [
    isOpen,
    focusQuickOrderId,
    activeTab,
    quickFilter,
    quickSearch,
    allQuickOrders.length,
    onFocusedQuickOrderHandled,
  ]);

  // Bước 3: Tự tắt viền highlight độc lập (không bị cleanup hủy sớm khi focusQuickOrderId về null)
  useEffect(() => {
    if (!highlightedQuickOrderId) return;
    const timer = window.setTimeout(() => {
      setHighlightedQuickOrderId(null);
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [highlightedQuickOrderId]);
  const todayQuickCount = useMemo(
    () => allQuickOrders.filter((e) => e.date === todayStr).length,
    [allQuickOrders, todayStr],
  );

  const filteredQuickOrders = useMemo(() => {
    const q = normalizeSearch(deferredQuickSearch);
    return allQuickOrders.filter((entry) => {
      if (quickFilter === "unpaid" && entry.order.isPaid) return false;
      if (quickFilter === "today" && entry.date !== todayStr) return false;
      if (!q) return true;
      const hay = normalizeSearch(
        `${entry.order.roomOrAddress} ${entry.order.customerName} ${entry.itemsSummary} ${entry.order.extraNote || ""} ${entry.date} ${formatShortDM(entry.date)} ${entry.totalAmount}`,
      );
      return hay.includes(q);
    });
  }, [allQuickOrders, quickFilter, deferredQuickSearch, todayStr]);

  const activeSingleBillOrder = useMemo(() => {
    if (!billTarget) return null;
    return (
      sheetByDate
        .get(billTarget.date)
        ?.orders.find((o) => o.id === billTarget.orderId) || null
    );
  }, [billTarget, sheetByDate]);

  const availableOrdersToMergeFromSingle = useMemo<MergeableOrderItem[]>(() => {
    if (
      !activeSingleBillOrder ||
      activeSingleBillOrder.isPaid ||
      !activeSingleBillOrder.isDelivered
    ) {
      return [];
    }
    return getAllDeliveredUnpaidOrders({
      allDailySheets,
      dishes,
      excludeOrderIds: [activeSingleBillOrder.id],
    });
  }, [activeSingleBillOrder, allDailySheets, dishes]);

  // ===== 2. MERGED BILLS HISTORY =====
  const enrichedMergedBills = useMemo(() => {
    return mergedBills.map((bill) => {
      let resolvedCount = 0;
      let paidCount = 0;
      let liveTotal = 0;
      const methods = new Set<PaymentMethod>();

      for (const ref of bill.orders || []) {
        const sheet = sheetByDate.get(ref.date);
        const order = sheet?.orders.find((o) => o.id === ref.orderId);
        if (order) {
          resolvedCount += 1;
          const item = sheetOrderToMergeableItem(ref.date, order, dishMap);
          liveTotal += item.totalAmount;
          if (order.isPaid) {
            paidCount += 1;
            methods.add(order.paymentMethod || "cash");
          }
          continue;
        }
        const archived = loadedArchivedDebts.get(ref.orderId);
        if (archived) {
          resolvedCount += 1;
          liveTotal += archived.totalAmount;
          if (archived.isPaid) {
            paidCount += 1;
            methods.add(archived.paymentMethod || "cash");
          }
        }
      }

      const totalOrders = bill.orders?.length || bill.orderCount || 0;
      const hasArchivedRefs = (bill.orders || []).some(
        (r) => r.source === "archived",
      );
      const allResolvedPaid =
        resolvedCount > 0 &&
        resolvedCount === totalOrders &&
        paidCount === totalOrders;
      const isPaid = Boolean(bill.isPaid) || allResolvedPaid;
      const isPartiallyPaid =
        !isPaid && paidCount > 0 && paidCount < totalOrders;
      const displayAmount =
        resolvedCount === totalOrders && liveTotal > 0
          ? liveTotal
          : bill.totalAmount;
      const canOpen = resolvedCount > 0 || hasArchivedRefs;

      const resolvedMethod: PaymentMethod | undefined =
        bill.paymentMethod ||
        (methods.size === 1 ? Array.from(methods)[0] : undefined);

      return {
        bill,
        totalOrders,
        paidCount,
        isPaid,
        isPartiallyPaid,
        displayAmount,
        canOpen,
        resolvedMethod,
      };
    });
  }, [mergedBills, sheetByDate, dishMap, loadedArchivedDebts]);

  const activeUnpaidMergedBills = useMemo(
    () => enrichedMergedBills.filter((b) => !b.isPaid),
    [enrichedMergedBills],
  );
  const unpaidMergedCount = activeUnpaidMergedBills.length;

  const filteredMergedBills = useMemo(() => {
    const q = normalizeSearch(deferredMergedSearch);
    return activeUnpaidMergedBills.filter((entry) => {
      if (!q) return true;
      const hay = normalizeSearch(
        `${entry.bill.roomOrAddress} ${entry.bill.customerName} ${entry.bill.paymentCode} ${entry.bill.dateFrom} ${entry.bill.dateTo} ${entry.displayAmount}`,
      );
      return hay.includes(q);
    });
  }, [activeUnpaidMergedBills, deferredMergedSearch]);

  const handleOpenSavedMergedBill = useCallback(
    async (bill: MergedBillRecord) => {
      const refs = bill.orders || [];
      if (refs.length === 0) return;

      const missingIds = refs
        .filter((ref) => {
          const sheet = sheetByDate.get(ref.date);
          return !sheet?.orders.some((o) => o.id === ref.orderId);
        })
        .map((r) => r.orderId);

      if (missingIds.length > 0) {
        try {
          const debts = await fetchArchivedDebtsByIds(missingIds);
          if (debts.length > 0) {
            setLoadedArchivedDebts((prev) => {
              const next = new Map(prev);
              for (const d of debts) next.set(d.id, d);
              return next;
            });
          }
        } catch (err) {
          console.warn("[MergedBill] Không tải được đơn lưu trữ:", err);
        }
      }

      setActiveMergedTargets(
        refs.map((r) => ({
          source: r.source,
          date: r.date,
          orderId: r.orderId,
        })),
      );
    },
    [sheetByDate],
  );

  const activeMergedOrders = useMemo<MergeableOrderItem[]>(() => {
    if (!activeMergedTargets || activeMergedTargets.length === 0) return [];
    const list: MergeableOrderItem[] = [];
    for (const target of activeMergedTargets) {
      const sheet = sheetByDate.get(target.date);
      const order = sheet?.orders.find((o) => o.id === target.orderId);
      if (order) {
        list.push(sheetOrderToMergeableItem(target.date, order, dishMap));
        continue;
      }
      const debt = loadedArchivedDebts.get(target.orderId);
      if (debt) {
        list.push(archivedDebtToMergeableItem(debt));
      }
    }
    return list;
  }, [activeMergedTargets, sheetByDate, dishMap, loadedArchivedDebts]);

  const availableOrdersToAddToMerged = useMemo<MergeableOrderItem[]>(() => {
    if (activeMergedOrders.length === 0) return [];
    return getAllDeliveredUnpaidOrders({
      allDailySheets,
      dishes,
      excludeOrderIds: activeMergedOrders.map((o) => o.id),
    });
  }, [activeMergedOrders, allDailySheets, dishes]);

  const handleMarkMergedOrdersPaid = useCallback(
    async (
      targetOrders: MergeableOrderItem[],
      method: PaymentMethod | null,
      paymentCode: string,
    ) => {
      if (targetOrders.length === 0) return;
      const sheetTargets = targetOrders
        .filter((o) => o.source === "sheet")
        .map((o) => ({ date: o.date, rowId: o.id }));
      const archivedTargets = targetOrders.filter(
        (o) => o.source === "archived",
      );

      if (sheetTargets.length > 0) {
        await setMultipleOrdersPaymentStatus(sheetTargets, method);
      }
      if (archivedTargets.length > 0) {
        const nowIso = new Date().toISOString();
        for (const ord of archivedTargets) {
          await setArchivedDebtPaymentStatus(ord.id, method);
        }
        // Cập nhật cache cục bộ để không hiển thị trạng thái cũ nếu mở lại ngay trong cùng phiên
        setLoadedArchivedDebts((prev) => {
          const next = new Map(prev);
          for (const ord of archivedTargets) {
            const existing = next.get(ord.id);
            if (!existing) continue;
            next.set(
              ord.id,
              method
                ? {
                    ...existing,
                    isPaid: true,
                    paymentMethod: method,
                    paidAt: nowIso,
                    updatedAt: nowIso,
                  }
                : {
                    ...existing,
                    isPaid: false,
                    paymentMethod: undefined,
                    paidAt: undefined,
                    updatedAt: nowIso,
                  },
            );
          }
          return next;
        });
      }
      const restoreSummary =
        method === null ? buildMergedBillSummary(targetOrders, dishes) : null;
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

  const handleToggleQuickDelivered = async (date: string, order: OrderRow) => {
    if (!isAdmin) return;
    const nextDelivered = !order.isDelivered;
    try {
      await updateOrderInSheet(date, order.id, {
        isDelivered: nextDelivered,
        hasCheckmark: nextDelivered,
      });
    } catch {
      alert("Không cập nhật được trạng thái giao hàng. Vui lòng thử lại.");
    }
  };

  const handleDeleteQuickOrder = async (date: string, orderId: string) => {
    const key = `${date}:${orderId}`;
    if (confirmDeleteQuickKey !== key) {
      setConfirmDeleteQuickKey(key);
      return;
    }
    setConfirmDeleteQuickKey(null);
    try {
      await deleteOrderInSheet(date, orderId);
    } catch {
      alert("Không xóa được đơn ngoài. Vui lòng thử lại.");
    }
  };

  const handleDeleteMergedBill = async (paymentCode: string) => {
    if (confirmDeleteMergedId !== paymentCode) {
      setConfirmDeleteMergedId(paymentCode);
      return;
    }
    setConfirmDeleteMergedId(null);
    setDeletingMergedId(paymentCode);
    try {
      await deleteMergedBillFromFirestore(paymentCode);
    } catch {
      alert("Không thể xóa bill gộp. Vui lòng thử lại.");
    } finally {
      setDeletingMergedId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-[65] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4 overscroll-contain"
        role="dialog"
        aria-modal="true"
        aria-label="Đơn ngoài và Bill gộp"
        onClick={onClose}
      >
        <div
          className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-xl sm:rounded-3xl animate-sheetUp"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header + 2-Tab Switcher */}
          <header className="shrink-0 bg-gradient-to-r from-emerald-600 to-teal-600 px-4 pt-3 pb-2.5 text-white space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/20">
                  {activeTab === "quick" ? (
                    <Zap className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Layers className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="font-black leading-tight truncate">
                    Tạo nhanh đơn
                  </h2>
                  <p className="text-[11px] font-medium text-emerald-100 truncate">
                    {activeTab === "quick"
                      ? "Tạo nhanh đơn ngoài không cần bật menu trong ngày"
                      : "Mở lại mã QR gộp, gửi lại khách hoặc thu tiền"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl p-1.5 text-white/90 hover:bg-white/20 shrink-0 transition"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Primary 2-Tab Switcher */}
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-black/15 p-1 text-xs font-extrabold">
              <button
                type="button"
                onClick={() => setActiveTab("quick")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                  activeTab === "quick"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-white/90 hover:bg-white/10"
                }`}
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Đơn ngoài</span>
                {unpaidQuickCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-[1px] text-[10px] font-black tabular-nums ${
                      activeTab === "quick"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-white/20 text-white"
                    }`}
                  >
                    {unpaidQuickCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("merged")}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 transition ${
                  activeTab === "merged"
                    ? "bg-white text-emerald-700 shadow-xs"
                    : "text-white/90 hover:bg-white/10"
                }`}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Bill gộp</span>
                {unpaidMergedCount > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-[1px] text-[10px] font-black tabular-nums ${
                      activeTab === "merged"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-amber-400 text-slate-950"
                    }`}
                  >
                    {unpaidMergedCount}
                  </span>
                )}
              </button>
            </div>
          </header>

          {/* ===== TAB 1: ĐƠN NGOÀI ===== */}
          {activeTab === "quick" ? (
            <>
              <div className="shrink-0 space-y-2 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <div className="grid flex-1 grid-cols-3 rounded-xl bg-slate-200/70 p-0.5 text-[11px] sm:text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setQuickFilter("unpaid")}
                      className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                        quickFilter === "unpaid"
                          ? "bg-white text-amber-700 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <span>Chưa trả</span>
                      <span className="rounded-full bg-amber-100 px-1.5 py-[1px] text-[10px] font-black text-amber-800 tabular-nums">
                        {unpaidQuickCount}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickFilter("today")}
                      className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                        quickFilter === "today"
                          ? "bg-white text-emerald-700 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <span>Hôm nay</span>
                      <span className="rounded-full bg-emerald-100 px-1.5 py-[1px] text-[10px] font-black text-emerald-800 tabular-nums">
                        {todayQuickCount}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickFilter("all")}
                      className={`flex items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                        quickFilter === "all"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <span>Tất cả</span>
                      <span className="rounded-full bg-slate-200 px-1.5 py-[1px] text-[10px] font-black text-slate-700 tabular-nums">
                        {allQuickOrders.length}
                      </span>
                    </button>
                  </div>

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQuickOrder(null);
                        setIsQuickFormOpen(true);
                      }}
                      className="h-8 shrink-0 inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white shadow-xs hover:bg-emerald-700 active:scale-95 transition touch-manipulation"
                    >
                      <Plus className="h-3.5 w-3.5 stroke-[3]" />
                      <span>Tạo đơn</span>
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={quickSearch}
                    onChange={(e) => setQuickSearch(e.target.value)}
                    placeholder="Tìm đơn ngoài theo nơi nhận, tên, món, ngày..."
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-7 text-xs font-medium text-slate-800 outline-none focus:border-emerald-500 transition"
                  />
                  {quickSearch && (
                    <button
                      type="button"
                      onClick={() => setQuickSearch("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
                      aria-label="Xóa tìm kiếm"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
                {filteredQuickOrders.length === 0 ? (
                  <div className="px-6 py-10 text-center space-y-3">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                      <Zap className="h-6 w-6" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-slate-700">
                        {quickSearch.trim()
                          ? "Không tìm thấy đơn ngoài nào phù hợp"
                          : quickFilter === "unpaid"
                            ? "Không có đơn ngoài nào đang chưa trả"
                            : quickFilter === "today"
                              ? "Hôm nay chưa có đơn ngoài nào"
                              : "Chưa có đơn ngoài nào"}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Tạo đơn nhanh để tìm món trong toàn bộ menu và gửi bill
                        QR ngay.
                      </p>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQuickOrder(null);
                          setIsQuickFormOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white shadow-sm hover:bg-emerald-700 active:scale-95 transition"
                      >
                        <Plus className="h-4 w-4 stroke-[3]" />
                        <span>Tạo đơn</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredQuickOrders.map(
                      ({ date, order, totalAmount, itemsSummary }) => {
                        const title =
                          [order.roomOrAddress, order.customerName]
                            .filter(Boolean)
                            .join(" · ") || `Đơn #${order.stt}`;
                        const key = `${date}:${order.id}`;
                        const isConfirmingDel = confirmDeleteQuickKey === key;
                        const isPaid = Boolean(order.isPaid);
                        const isDelivered = Boolean(order.isDelivered);
                        const isHighlighted =
                          highlightedQuickOrderId === order.id;

                        return (
                          <div
                            key={key}
                            data-quick-order-id={order.id}
                            className={`px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                              isHighlighted
                                ? "bg-emerald-100/95 ring-2 ring-inset ring-emerald-500"
                                : isPaid
                                  ? "bg-emerald-50/35 hover:bg-emerald-50/60"
                                  : "hover:bg-slate-50/80"
                            }`}
                          >
                            {/* Delivered toggle */}
                            <button
                              type="button"
                              disabled={!isAdmin}
                              onClick={() =>
                                handleToggleQuickDelivered(date, order)
                              }
                              aria-pressed={isDelivered}
                              title={
                                isDelivered
                                  ? "Đã giao hàng (bấm để bỏ tích)"
                                  : "Đánh dấu đã giao hàng"
                              }
                              className={`h-6 w-6 shrink-0 rounded-lg flex items-center justify-center transition touch-manipulation ${
                                isDelivered
                                  ? "bg-emerald-500 text-white shadow-2xs"
                                  : "border-2 border-slate-300 bg-white text-slate-300 hover:border-emerald-500 hover:text-emerald-500"
                              }`}
                            >
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            </button>

                            {/* Order Info */}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="truncate max-w-[155px] sm:max-w-[220px] text-sm font-extrabold text-slate-900">
                                  {title}
                                </span>
                                <span className="rounded bg-slate-100 px-1.5 py-[1px] text-[10px] font-bold text-slate-600 tabular-nums whitespace-nowrap">
                                  {formatShortDM(date)}
                                </span>
                                {isPaid && (
                                  <span
                                    className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[10px] font-bold ${
                                      order.paymentMethod === "bank_transfer"
                                        ? "bg-blue-50 text-blue-700 border border-blue-200"
                                        : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    }`}
                                  >
                                    {order.paymentMethod === "bank_transfer"
                                      ? "Đã CK"
                                      : "Đã trả"}
                                  </span>
                                )}
                              </div>

                              <p
                                className="mt-0.5 truncate text-[11px] text-slate-500"
                                title={itemsSummary || "Chưa chọn món"}
                              >
                                {itemsSummary || "Chưa chọn món"}
                                {order.extraNote ? ` · ${order.extraNote}` : ""}
                              </p>
                            </div>

                            {/* Amount + Actions */}
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`mr-0.5 text-xs sm:text-sm font-black tabular-nums whitespace-nowrap ${
                                  isPaid
                                    ? "text-emerald-600"
                                    : "text-orange-600"
                                }`}
                              >
                                {formatVnd(totalAmount)}
                              </span>

                              <button
                                type="button"
                                onClick={() =>
                                  setBillTarget({ date, orderId: order.id })
                                }
                                className={`h-7 px-2 rounded-lg text-[11px] font-black inline-flex items-center gap-1 transition active:scale-95 ${
                                  isPaid
                                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                    : "bg-orange-100 text-orange-800 hover:bg-orange-200"
                                }`}
                                title="Mở hóa đơn & mã QR"
                              >
                                <QrCode className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">Bill</span>
                              </button>

                              {isAdmin && !isPaid && !isDelivered && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingQuickOrder({ date, order });
                                    setIsQuickFormOpen(true);
                                  }}
                                  className="h-7 w-7 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 inline-flex items-center justify-center transition"
                                  title="Sửa đơn ngoài"
                                  aria-label="Sửa đơn ngoài"
                                >
                                  <Edit className="h-3.5 w-3.5" />
                                </button>
                              )}

                              {isAdmin && !isDelivered && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteQuickOrder(date, order.id)
                                  }
                                  className={`h-7 inline-flex items-center justify-center rounded-lg transition active:scale-95 ${
                                    isConfirmingDel
                                      ? "bg-rose-600 px-2 text-[11px] font-bold text-white"
                                      : "w-7 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  }`}
                                  title={
                                    isConfirmingDel
                                      ? "Bấm lần nữa để xóa đơn ngoài"
                                      : "Xóa đơn ngoài"
                                  }
                                  aria-label="Xóa đơn ngoài"
                                >
                                  {isConfirmingDel ? (
                                    <span>Xóa?</span>
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* ===== TAB 2: BILL GỘP (chỉ giữ các bill đang chờ thanh toán; tự xóa khi đã trả đủ) ===== */
            <>
              <div className="shrink-0 space-y-1.5 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={mergedSearch}
                    onChange={(e) => setMergedSearch(e.target.value)}
                    placeholder="Tìm bill gộp theo nơi nhận, tên khách, mã bill..."
                    className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-7 text-xs font-medium text-slate-800 outline-none focus:border-emerald-500 transition"
                  />
                  {mergedSearch && (
                    <button
                      type="button"
                      onClick={() => setMergedSearch("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
                      aria-label="Xóa tìm kiếm"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-400">
                  Bill gộp sẽ tự động xóa khi toàn bộ đơn gộp được thanh toán.
                </p>
              </div>

              <div className="flex-1 overflow-y-auto overscroll-contain pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
                {filteredMergedBills.length === 0 ? (
                  <div className="px-6 py-12 text-center">
                    <div className="mx-auto mb-2.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                      <Layers className="h-6 w-6" />
                    </div>
                    <p className="text-sm font-bold text-slate-700">
                      {mergedSearch.trim()
                        ? "Không tìm thấy bill gộp nào phù hợp"
                        : "Không có bill gộp nào đang chờ thanh toán"}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Mở Bill / QR của 1 đơn đã giao và tìm chọn các đơn khác để
                      tạo bill gộp.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredMergedBills.map(
                      ({
                        bill,
                        totalOrders,
                        paidCount: billPaidCount,
                        isPartiallyPaid,
                        displayAmount,
                        canOpen,
                      }) => {
                        const recipient =
                          [bill.roomOrAddress, bill.customerName]
                            .filter(Boolean)
                            .join(" · ") ||
                          `Bill ${bill.paymentCode.replace(/^KOVQRCO/i, "")}`;
                        const dateRange = formatDateRange(
                          bill.dateFrom,
                          bill.dateTo,
                        );
                        const isConfirmingDel =
                          confirmDeleteMergedId === bill.id;
                        const isDeleting = deletingMergedId === bill.id;

                        return (
                          <div
                            key={bill.id}
                            className="flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50/80 transition-colors"
                          >
                            <button
                              type="button"
                              disabled={!canOpen}
                              onClick={() => handleOpenSavedMergedBill(bill)}
                              className="min-w-0 flex-1 text-left disabled:opacity-50 touch-manipulation"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="truncate max-w-[180px] sm:max-w-[240px] text-sm font-extrabold text-slate-900">
                                  {recipient}
                                </span>
                                <span className="rounded-full bg-orange-100 px-1.5 py-[1px] text-[10px] font-black text-orange-800 tabular-nums whitespace-nowrap">
                                  {totalOrders} đơn
                                </span>
                                {isPartiallyPaid ? (
                                  <span className="rounded-full bg-amber-100 px-1.5 py-[1px] text-[10px] font-bold text-amber-800 tabular-nums">
                                    Đã trả {billPaidCount}/{totalOrders}
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-amber-50 border border-amber-200 px-1.5 py-[1px] text-[10px] font-bold text-amber-700">
                                    Chờ TT
                                  </span>
                                )}
                              </div>

                              <div className="text-[9px] text-slate-500 flex-wrap tabular-nums">
                                {bill.updatedAt && (
                                  <span className="text-slate-400">
                                    {formatUpdatedTime(bill.updatedAt)}
                                  </span>
                                )}
                                {!canOpen && (
                                  <span className="text-rose-500 font-semibold">
                                    (Đơn gốc không còn)
                                  </span>
                                )}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-sm font-black tabular-nums text-orange-600">
                                {formatVnd(displayAmount)}
                              </span>

                              {canOpen && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleOpenSavedMergedBill(bill)
                                  }
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200/80 hover:bg-emerald-100 active:scale-95 transition"
                                  title="Mở lại Bill QR gộp"
                                  aria-label={`Mở lại Bill QR gộp của ${recipient}`}
                                >
                                  <QrCode className="h-4 w-4" />
                                </button>
                              )}

                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() =>
                                    handleDeleteMergedBill(bill.id)
                                  }
                                  className={`inline-flex h-8 items-center justify-center rounded-xl transition active:scale-95 disabled:opacity-50 ${
                                    isConfirmingDel
                                      ? "bg-rose-600 px-2 text-[11px] font-bold text-white"
                                      : "w-8 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  }`}
                                  title={
                                    isConfirmingDel
                                      ? "Bấm lần nữa để xóa bản ghi bill gộp (không xóa đơn hàng)"
                                      : "Xóa khỏi danh sách bill gộp"
                                  }
                                  aria-label="Xóa bill gộp"
                                >
                                  {isConfirmingDel ? (
                                    <span>Xóa?</span>
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Quick Order Form Modal (search entire master menu) */}
      <OrderRowModal
        isOpen={isQuickFormOpen}
        onClose={() => {
          setIsQuickFormOpen(false);
          setEditingQuickOrder(null);
        }}
        mode="quick"
        editingRow={editingQuickOrder?.order || null}
        editingDate={editingQuickOrder?.date}
      />

      {/* Single Bill Modal for a Quick Order (with search-to-merge support!) */}
      <PaymentBillModal
        order={activeSingleBillOrder}
        dishes={dishes}
        isAdmin={isAdmin}
        availableOrdersToMerge={availableOrdersToMergeFromSingle}
        onMergeWithOrders={
          billTarget && activeSingleBillOrder
            ? (selectedOrders) => {
                const targets = [
                  {
                    source: "sheet" as const,
                    date: billTarget.date,
                    orderId: activeSingleBillOrder.id,
                  },
                  ...selectedOrders.map((o) => ({
                    source: o.source,
                    date: o.date,
                    orderId: o.id,
                  })),
                ];
                setBillTarget(null);
                setActiveMergedTargets(targets);
              }
            : undefined
        }
        onClose={() => setBillTarget(null)}
        onConfirmCash={(orderId) => {
          if (!billTarget || !activeSingleBillOrder) return;
          void setOrderPaymentStatus(
            billTarget.date,
            orderId,
            activeSingleBillOrder.isPaid ? null : "cash",
          ).catch(() =>
            alert(
              "Không thể cập nhật trạng thái thanh toán. Vui lòng thử lại.",
            ),
          );
        }}
        onUpdateDiscount={(orderId, discountAmount) => {
          if (!billTarget) return;
          void updateOrderInSheet(billTarget.date, orderId, {
            discountAmount,
          }).catch(() =>
            alert(
              "Không lưu được giảm giá. Vui lòng kiểm tra mạng và thử lại.",
            ),
          );
        }}
        onUpdateShipping={(orderId, shippingAmount) => {
          if (!billTarget) return;
          void updateOrderInSheet(billTarget.date, orderId, {
            shippingAmount,
          }).catch(() =>
            alert(
              "Không lưu được phí ship. Vui lòng kiểm tra mạng và thử lại.",
            ),
          );
        }}
      />

      {/* Merged Bill Modal */}
      <MergedPaymentBillModal
        orders={activeMergedOrders}
        availableOrdersToAdd={availableOrdersToAddToMerged}
        dishes={dishes}
        isAdmin={isAdmin}
        onClose={() => setActiveMergedTargets(null)}
        onMarkOrdersPaid={handleMarkMergedOrdersPaid}
        onAddOrders={(addedOrders) => {
          setActiveMergedTargets((prev) => {
            const base = prev || [];
            const seen = new Set(base.map((t) => t.orderId));
            const appended = addedOrders
              .filter((o) => !seen.has(o.id))
              .map((o) => ({ source: o.source, date: o.date, orderId: o.id }));
            return [...base, ...appended];
          });
        }}
        onRemoveOrder={(orderId) => {
          setActiveMergedTargets((prev) => {
            if (!prev || prev.length <= 1) return prev;
            return prev.filter((t) => t.orderId !== orderId);
          });
        }}
      />
    </>
  );
}
