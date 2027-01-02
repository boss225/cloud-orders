"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { domToBlob } from "modern-screenshot";
import {
  AlertCircle,
  Banknote,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  CreditCard,
  Layers,
  Loader2,
  RotateCcw,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { Dish, PaymentMethod } from "@/types";
import { formatQuantity } from "@/lib/utils";
import { getVietQrUrlForCode, rasterizeQrToPngDataUrl } from "@/lib/payment";
import { buildMergedBillSummary, MergeableOrderItem } from "@/lib/mergedBill";
import {
  deleteMergedBillFromFirestore,
  upsertMergedBillToFirestore,
} from "@/lib/firestoreSync";
import MergeOrderSearchPicker from "./MergeOrderSearchPicker";

interface Props {
  orders: MergeableOrderItem[];
  availableOrdersToAdd?: MergeableOrderItem[];
  dishes: Dish[];
  isAdmin: boolean;
  onClose: () => void;
  onMarkOrdersPaid: (
    orders: MergeableOrderItem[],
    method: PaymentMethod | null,
    paymentCode: string,
  ) => Promise<void>;
  onAddOrders?: (addedOrders: MergeableOrderItem[]) => void;
  onRemoveOrder?: (orderId: string) => void;
}

const plainVnd = (amount: number) => Math.round(amount).toLocaleString("vi-VN");

function formatShortDM(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr;
  const [, m, d] = dateStr.split("-");
  return `${d}/${m}`;
}

export default function MergedPaymentBillModal({
  orders,
  availableOrdersToAdd = [],
  dishes,
  isAdmin,
  onClose,
  onMarkOrdersPaid,
  onAddOrders,
  onRemoveOrder,
}: Props) {
  const isOpen = orders.length > 0;
  const billRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const orderListButtonRef = useRef<HTMLButtonElement>(null);
  const orderListPanelRef = useRef<HTMLDivElement>(null);
  const qrPromiseRef = useRef<Promise<string> | null>(null);
  const syncPromiseRef = useRef<Promise<boolean> | null>(null);
  const lastSyncedCodeRef = useRef<string | null>(null);
  const exportedCodesRef = useRef<Set<string>>(new Set());

  const [showOrderList, setShowOrderList] = useState(false);
  const [orderListStyle, setOrderListStyle] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);
  const [qrPngUrl, setQrPngUrl] = useState("");
  const [qrLoadError, setQrLoadError] = useState(false);
  const [qrRetryKey, setQrRetryKey] = useState(0);
  const [syncState, setSyncState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [syncRetryKey, setSyncRetryKey] = useState(0);
  const [copiedImage, setCopiedImage] = useState(false);
  const [sharedImage, setSharedImage] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isChoosingMethod, setIsChoosingMethod] = useState(false);
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [issueDate, setIssueDate] = useState(() => new Date().toLocaleString("vi-VN"));

  // Reset transient UI state chỉ khi modal mở mới (để không bị tự thu gọn danh sách khi thêm/xoá đơn)
  useEffect(() => {
    if (!isOpen) {
      lastSyncedCodeRef.current = null;
      exportedCodesRef.current.clear();
      return;
    }
    lastSyncedCodeRef.current = null;
    exportedCodesRef.current.clear();
    setShowOrderList(false);
    setQrLoadError(false);
    setIsChoosingMethod(false);
    setIssueDate(new Date().toLocaleString("vi-VN"));
  }, [isOpen]);

  const allOrdersPaid = useMemo(
    () => orders.length > 0 && orders.every((o) => o.isPaid),
    [orders],
  );

  // Nếu có 1 vài đơn trong nhóm vừa được thanh toán riêng lẻ, chỉ tính QR cho các đơn còn nợ
  const billOrders = useMemo(() => {
    if (allOrdersPaid) return orders;
    const unpaid = orders.filter((o) => !o.isPaid);
    return unpaid.length > 0 ? unpaid : orders;
  }, [orders, allOrdersPaid]);

  const skippedPaidCount = allOrdersPaid ? 0 : orders.length - billOrders.length;

  const summary = useMemo(
    () => buildMergedBillSummary(billOrders, dishes),
    [billOrders, dishes],
  );

  // Yêu cầu tối thiểu 2 đơn chưa trả mới lưu thành bill gộp & tạo mã QR gộp
  const needsMoreOrders = !summary.allPaid && summary.orderCount < 2;

  const billSyncSignature = useMemo(() => {
    if (!isOpen || !isAdmin || summary.orderCount < 2 || summary.allPaid) return "";
    return JSON.stringify({
      paymentCode: summary.paymentCode,
      customerName: summary.customerName,
      roomOrAddress: summary.roomOrAddress,
      phone: summary.phone || "",
      orders: summary.orderRefs,
      orderCount: summary.orderCount,
      totalAmount: summary.payable,
      dateFrom: summary.dateFrom,
      dateTo: summary.dateTo,
    });
  }, [
    isOpen,
    isAdmin,
    summary.orderCount,
    summary.allPaid,
    summary.paymentCode,
    summary.customerName,
    summary.roomOrAddress,
    summary.phone,
    summary.orderRefs,
    summary.payable,
    summary.dateFrom,
    summary.dateTo,
  ]);

  const latestSummaryRef = useRef(summary);
  latestSummaryRef.current = summary;

  // Tự động lưu cấu hình bill gộp lên Firestore ngay khi hiển thị để Bank Webhook đối soát tự động
  // Đồng thời tự dọn bản ghi nháp cũ trong cùng phiên mở modal nếu thêm/xóa đơn làm đổi mã QR (và bản cũ chưa copy/chia sẻ)
  useEffect(() => {
    if (!billSyncSignature) {
      const prevCode = lastSyncedCodeRef.current;
      if (isOpen && needsMoreOrders && prevCode && !exportedCodesRef.current.has(prevCode)) {
        lastSyncedCodeRef.current = null;
        void deleteMergedBillFromFirestore(prevCode).catch(() => undefined);
      }
      setSyncState("idle");
      syncPromiseRef.current = null;
      return;
    }

    const current = latestSummaryRef.current;
    const prevCode = lastSyncedCodeRef.current;
    if (prevCode && prevCode !== current.paymentCode && !exportedCodesRef.current.has(prevCode)) {
      void deleteMergedBillFromFirestore(prevCode).catch(() => undefined);
    }
    lastSyncedCodeRef.current = current.paymentCode;

    let cancelled = false;
    setSyncState("saving");

    const task = upsertMergedBillToFirestore({
      id: current.paymentCode,
      paymentCode: current.paymentCode,
      customerName: current.customerName,
      roomOrAddress: current.roomOrAddress,
      phone: current.phone,
      orders: current.orderRefs,
      orderCount: current.orderCount,
      totalAmount: current.payable,
      dateFrom: current.dateFrom,
      dateTo: current.dateTo,
      isPaid: false,
    })
      .then(() => {
        if (!cancelled) setSyncState("saved");
        return true;
      })
      .catch((err) => {
        console.warn("[MergedBill] Lưu bill gộp lên Firebase thất bại:", err);
        if (!cancelled) setSyncState("error");
        return false;
      });

    syncPromiseRef.current = task;
    return () => {
      cancelled = true;
    };
  }, [billSyncSignature, syncRetryKey, isOpen, needsMoreOrders]);

  const qrUrl =
    isOpen && !summary.allPaid && summary.orderCount >= 2
      ? `${getVietQrUrlForCode(summary.payable, summary.paymentCode)}${
          qrRetryKey > 0 ? `&r=${qrRetryKey}` : ""
        }`
      : "";

  useEffect(() => {
    if (!qrUrl) {
      setQrPngUrl("");
      qrPromiseRef.current = null;
      return;
    }

    const controller = new AbortController();
    setQrLoadError(false);

    const task = rasterizeQrToPngDataUrl(qrUrl, controller.signal)
      .then((dataUrl) => {
        if (!controller.signal.aborted) {
          setQrPngUrl(dataUrl);
        }
        return dataUrl;
      })
      .catch((err) => {
        if (!controller.signal.aborted && (err as Error)?.name !== "AbortError") {
          setQrPngUrl("");
          setQrLoadError(true);
        }
        return "";
      });

    qrPromiseRef.current = task;
    return () => {
      controller.abort();
    };
  }, [qrUrl]);

  const handleCloseRef = useRef<() => void>(onClose);
  handleCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        handleCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const updateOrderListPosition = useCallback(() => {
    const anchorEl = toolbarRef.current || orderListButtonRef.current;
    if (!anchorEl) return;

    const rect = anchorEl.getBoundingClientRect();
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const gap = 6;
    const margin = 12;

    if (rect.bottom < 0 || rect.top > viewportHeight) {
      setShowOrderList(false);
      return;
    }

    const width = Math.min(rect.width, viewportWidth - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, viewportWidth - width - margin));
    const spaceBelow = viewportHeight - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;

    if (spaceBelow >= 210 || spaceBelow >= spaceAbove) {
      setOrderListStyle({
        left,
        width,
        top: rect.bottom + gap,
        maxHeight: Math.max(150, Math.min(300, spaceBelow)),
      });
    } else {
      setOrderListStyle({
        left,
        width,
        bottom: window.innerHeight - rect.top + gap,
        maxHeight: Math.max(150, Math.min(300, spaceAbove)),
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!showOrderList) {
      setOrderListStyle(null);
      return;
    }
    updateOrderListPosition();
  }, [showOrderList, updateOrderListPosition]);

  useEffect(() => {
    if (!showOrderList) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        orderListButtonRef.current?.contains(target) ||
        orderListPanelRef.current?.contains(target)
      ) {
        return;
      }
      setShowOrderList(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setShowOrderList(false);
      }
    };

    const handleViewportUpdate = (event?: Event) => {
      if (event?.type === "scroll" && orderListPanelRef.current?.contains(event.target as Node)) {
        return;
      }
      updateOrderListPosition();
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleViewportUpdate);
    window.addEventListener("scroll", handleViewportUpdate, true);
    window.visualViewport?.addEventListener("resize", handleViewportUpdate);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleViewportUpdate);
      window.removeEventListener("scroll", handleViewportUpdate, true);
      window.visualViewport?.removeEventListener("resize", handleViewportUpdate);
    };
  }, [showOrderList, updateOrderListPosition]);

  if (!isOpen) return null;

  const paymentLabel =
    summary.paymentMethods.length === 1 && summary.paymentMethods[0] === "bank_transfer"
      ? "Chuyển Khoản"
      : summary.paymentMethods.length === 1 && summary.paymentMethods[0] === "cash"
        ? "Tiền mặt"
        : "Thanh toán";

  const createBillBlob = async (): Promise<Blob | null> => {
    if (!billRef.current) return null;
    setIsExporting(true);
    try {
      if (!summary.allPaid && syncPromiseRef.current) {
        await syncPromiseRef.current.catch(() => false);
      }
      if (!summary.allPaid && !qrLoadError && qrPromiseRef.current) {
        await qrPromiseRef.current.catch(() => undefined);
        await new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => resolve()),
        );
      }

      const images = Array.from(billRef.current.querySelectorAll("img"));
      await Promise.all(
        images.map(async (img) => {
          if (!img.complete) {
            await new Promise<void>((resolve) => {
              img.addEventListener("load", () => resolve(), { once: true });
              img.addEventListener("error", () => resolve(), { once: true });
            });
          }
          if (typeof img.decode === "function") {
            await img.decode().catch(() => undefined);
          }
        }),
      );

      const host = document.createElement("div");
      host.style.cssText =
        "position:fixed;left:-10000px;top:0;width:430px;pointer-events:none;z-index:-1;";
      const clone = billRef.current.cloneNode(true) as HTMLDivElement;
      clone.style.width = "430px";
      clone.style.maxWidth = "430px";
      clone.style.margin = "0";
      clone.style.boxShadow = "none";
      host.appendChild(clone);
      document.body.appendChild(host);

      try {
        await new Promise<void>((resolve) =>
          window.requestAnimationFrame(() => resolve()),
        );
        return await domToBlob(clone, {
          scale: 2,
          type: "image/png",
          backgroundColor: "#ffffff",
          timeout: 10000,
        });
      } finally {
        host.remove();
      }
    } finally {
      setIsExporting(false);
    }
  };

  const saveBlobAsFile = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `hoa-don-gop-${summary.invoiceNo}.png`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const shareBill = async () => {
    if (needsMoreOrders) return;
    const blob = await createBillBlob();
    if (!blob) return;
    exportedCodesRef.current.add(summary.paymentCode);

    const fileName = `hoa-don-gop-${summary.invoiceNo}.png`;
    const file = new File([blob], fileName, { type: "image/png" });

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      const shareDataWithTitle: ShareData = {
        files: [file],
        title: `Hóa đơn gộp ${summary.orderCount} đơn`,
      };
      const shareDataFileOnly: ShareData = { files: [file] };

      const canShareWithTitle =
        typeof navigator.canShare === "function"
          ? navigator.canShare(shareDataWithTitle)
          : true;
      const canShareFileOnly =
        typeof navigator.canShare === "function"
          ? navigator.canShare(shareDataFileOnly)
          : true;

      if (canShareWithTitle || canShareFileOnly) {
        try {
          await navigator.share(
            canShareWithTitle ? shareDataWithTitle : shareDataFileOnly,
          );
          setSharedImage(true);
          window.setTimeout(() => setSharedImage(false), 1500);
          return;
        } catch (err) {
          if ((err as DOMException)?.name === "AbortError") {
            return;
          }
        }
      }
    }

    saveBlobAsFile(blob);
  };

  const copyBillImage = async () => {
    if (needsMoreOrders) return;
    exportedCodesRef.current.add(summary.paymentCode);
    const blobPromise = createBillBlob();
    if (
      typeof ClipboardItem !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === "function"
    ) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            "image/png": blobPromise.then((blob) => {
              if (!blob) throw new Error("Export failed");
              return blob;
            }),
          }),
        ]);
        setCopiedImage(true);
        window.setTimeout(() => setCopiedImage(false), 1500);
        return;
      } catch {
        const blob = await blobPromise;
        if (!blob) return;
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
          setCopiedImage(true);
          window.setTimeout(() => setCopiedImage(false), 1500);
          return;
        } catch {
          saveBlobAsFile(blob);
          return;
        }
      }
    }
    const blob = await blobPromise;
    if (blob) saveBlobAsFile(blob);
  };

  const handleConfirmPayment = async (method: PaymentMethod) => {
    if (!isAdmin || isSubmittingPayment) return;
    setIsSubmittingPayment(true);
    try {
      await onMarkOrdersPaid(billOrders, method, summary.paymentCode);
      setIsChoosingMethod(false);
      onClose();
    } catch {
      alert("Không thể cập nhật thanh toán cho các đơn gộp. Vui lòng thử lại.");
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  const handleUndoPayment = async () => {
    if (!isAdmin || isSubmittingPayment) return;
    if (
      !confirm(
        `Hoàn tác trạng thái thanh toán của ${billOrders.length} đơn trong bill gộp về Chưa trả?`,
      )
    ) {
      return;
    }
    setIsSubmittingPayment(true);
    try {
      await onMarkOrdersPaid(billOrders, null, summary.paymentCode);
      onClose();
    } catch {
      alert("Không thể hoàn tác thanh toán. Vui lòng thử lại.");
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center bg-slate-950/50 p-0 sm:items-center sm:p-4 overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-label="Hóa đơn gộp thanh toán"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-slate-100 shadow-2xl sm:max-w-xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2 text-slate-900 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
              <Layers className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-black leading-tight truncate">
                Hóa đơn gộp ({summary.orderCount} đơn)
              </h2>
              <p className="text-xs font-medium text-slate-500 truncate">
                {summary.allPaid
                  ? "Tất cả đơn trong bill đã thanh toán"
                  : syncState === "saving"
                    ? "Đang đồng bộ mã QR tự gạch nợ..."
                    : syncState === "error"
                      ? "Chưa lưu được mã QR lên máy chủ"
                      : "1 mã QR — tự gạch nợ toàn bộ khi khách CK"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 shrink-0"
            aria-label="Đóng hóa đơn gộp"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 overscroll-contain">
          {/* Warning if Firestore sync failed */}
          {syncState === "error" && !summary.allPaid && (
            <div className="mx-auto max-w-[430px] flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>Không lưu được mã QR gộp lên Firebase (tự gạch nợ sẽ chưa hoạt động).</span>
              </div>
              <button
                type="button"
                onClick={() => setSyncRetryKey((k) => k + 1)}
                className="shrink-0 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
              >
                Thử lại
              </button>
            </div>
          )}

          {/* Notice when fewer than 2 unpaid orders remain */}
          {needsMoreOrders && (
            <div className="mx-auto max-w-[430px] rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Cần tối thiểu <strong>2 đơn chưa trả</strong> để tạo Bill gộp QR — hãy dùng ô{" "}
              <strong>Tìm thêm đơn</strong> bên dưới để thêm đơn.
            </div>
          )}

          {/* Notice if some selected orders were just paid individually */}
          {skippedPaidCount > 0 && (
            <div className="mx-auto max-w-[430px] rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              Đã loại trừ <strong>{skippedPaidCount} đơn</strong> vừa được thanh toán khỏi mã QR này.
            </div>
          )}

          {/* ===== EXPORTABLE BILL CARD (billRef) ===== */}
          <div
            ref={billRef}
            data-bill-root=""
            className="mx-auto w-full max-w-[430px] overflow-hidden rounded-2xl border border-orange-500 bg-white text-slate-900 shadow-sm"
          >
            <div className="h-1.5 w-full bg-orange-500" />
            <div className="p-3 pt-1">
              <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200 pb-1.5">
                <img
                  src="/nha-may-invoice-logo.png"
                  alt="Nhà Mây Handmade"
                  className="h-16 w-[4.5rem] shrink-0"
                />
                <div className="text-right">
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    <span className="font-semibold text-slate-600">Số:</span>{" "}
                    <span className="font-mono font-bold text-slate-900">
                      {summary.invoiceNo}
                    </span>
                    <br />
                    <span className="font-semibold text-slate-700">Ngày:</span>{" "}
                    <span className="tabular-nums text-slate-700">{issueDate}</span>
                  </p>
                </div>
              </div>

              <div className="relative mt-3 rounded-xl border border-orange-200/80 bg-orange-50 px-3 pt-2 pb-2 text-xs">
                <span className="absolute -top-2 left-2.5 rounded-md border border-orange-200/80 bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide text-orange-700">
                  Nơi nhận
                </span>
                <p className="font-bold leading-snug text-slate-900 break-words text-right">
                  {summary.roomOrAddress || summary.customerName || "—"}
                </p>
                {summary.roomOrAddress && summary.customerName && (
                  <p className="text-[10px] font-medium leading-snug text-slate-500 break-words text-right">
                    {summary.customerName}
                  </p>
                )}
                {summary.dateRangeLabel && (
                  <p className="mt-1 border-t border-orange-200/60 pt-1 text-[10px] font-semibold text-orange-800/90 text-right tabular-nums">
                    {summary.orderCount} đơn · {summary.dateRangeLabel}
                  </p>
                )}
              </div>

              {/* Aggregated Items Table (concise, grouped by dish) */}
              <table className="mt-4 w-full border-separate border-spacing-0 text-xs">
                <thead>
                  <tr>
                    <th className="rounded-tl-lg border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
                      Món
                    </th>
                    <th className="border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs font-bold uppercase tracking-wider text-slate-500">
                      SL × Giá
                    </th>
                    <th className="rounded-tr-lg border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-right text-xs font-bold uppercase tracking-wider text-slate-500">
                      Tổng
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {summary.lines.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="border-b border-slate-100 px-2.5 py-4 text-center italic text-slate-400"
                      >
                        Chưa có món nào
                      </td>
                    </tr>
                  ) : (
                    summary.lines.map((line) => (
                      <tr key={line.key}>
                        <td className="border-b border-slate-100 px-2.5 py-2 font-semibold text-slate-900">
                          {line.name}
                        </td>
                        <td className="border-b border-slate-100 px-2.5 py-2 text-left tabular-nums text-slate-600 whitespace-nowrap">
                          {formatQuantity(line.qty)} × {plainVnd(line.price)}
                        </td>
                        <td className="border-b border-slate-100 px-2.5 py-2 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {plainVnd(line.subtotal)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>

              <div
                className={`mt-4 ${summary.allPaid || needsMoreOrders ? "" : "flex items-center gap-3"}`}
              >
                {!summary.allPaid && !needsMoreOrders && (
                  <div className="shrink-0 text-center">
                    <div className="flex h-[90px] w-[95px] items-center justify-center rounded-xl border border-slate-200 bg-white p-1">
                      {qrLoadError ? (
                        <button
                          type="button"
                          onClick={() => {
                            setQrLoadError(false);
                            setQrRetryKey((prev) => prev + 1);
                          }}
                          className="flex h-20 w-20 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-1 text-center text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                        >
                          <span>Không tải được QR</span>
                          <span className="mt-1 text-orange-600 underline">
                            Thử lại
                          </span>
                        </button>
                      ) : qrPngUrl ? (
                        <img
                          src={qrPngUrl}
                          alt={`thanh toán gộp ${plainVnd(summary.payable)} đồng`}
                          className="h-20 w-20 bg-white"
                        />
                      ) : (
                        <div
                          aria-label="Đang tạo mã QR"
                          className="h-20 w-20 animate-pulse rounded bg-slate-100"
                        />
                      )}
                    </div>
                  </div>
                )}

                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex justify-between gap-2 text-slate-600">
                    <span>Tổng tiền:</span>
                    <span className="tabular-nums whitespace-nowrap">
                      {plainVnd(summary.subtotal)} ₫
                    </span>
                  </div>
                  {summary.discount > 0 && (
                    <div className="mt-1.5 flex justify-between gap-2 text-emerald-700">
                      <span>Giảm giá:</span>
                      <span className="tabular-nums whitespace-nowrap">
                        −{plainVnd(summary.discount)} ₫
                      </span>
                    </div>
                  )}
                  {summary.shipping > 0 && (
                    <div className="mt-1.5 flex justify-between gap-2 text-emerald-700">
                      <span>Phí Ship:</span>
                      <span className="tabular-nums whitespace-nowrap">
                        {plainVnd(summary.shipping)} ₫
                      </span>
                    </div>
                  )}
                  <div className="mt-2.5 flex items-baseline justify-between gap-2 border-t border-dashed border-slate-300 pt-2.5">
                    <span className="text-sm font-bold text-slate-900">
                      Tổng thanh toán:
                    </span>
                    <span className="text-base font-extrabold tabular-nums text-orange-600 whitespace-nowrap">
                      {plainVnd(summary.payable)} ₫
                    </span>
                  </div>
                </div>
              </div>

              {summary.allPaid && (
                <div className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">
                  <CheckCircle2 className="h-5 w-5" />
                  Đã nhận {paymentLabel} ({summary.orderCount} đơn)
                </div>
              )}
            </div>
            <div className="border-t border-slate-100 bg-slate-50 px-5 py-2.5 text-center text-[11px] font-medium text-slate-500">
              Cảm ơn quý khách đã ủng hộ Nhà Mây !
            </div>
          </div>

          {/* ===== ADMIN-ONLY COMPACT TOOLBAR: SEARCH + MERGED ORDERS DROPDOWN (NOT IN EXPORTED IMAGE) ===== */}
          <div
            ref={toolbarRef}
            className="mx-auto flex w-full max-w-[430px] items-center gap-2"
          >
            {!summary.allPaid && isAdmin && availableOrdersToAdd.length > 0 && onAddOrders && (
              <MergeOrderSearchPicker
                mode="add-more"
                availableOrders={availableOrdersToAdd}
                anchorContainerRef={toolbarRef}
                className="min-w-0 flex-1"
                referenceOrder={
                  orders[0]
                    ? {
                        id: orders[0].id,
                        customerName: summary.customerName,
                        roomOrAddress: summary.roomOrAddress,
                      }
                    : null
                }
                onAddOrders={onAddOrders}
              />
            )}

            <button
              ref={orderListButtonRef}
              type="button"
              onClick={() => setShowOrderList((v) => !v)}
              aria-expanded={showOrderList}
              aria-haspopup="listbox"
              className={`h-9 shrink-0 inline-flex items-center justify-between gap-1.5 rounded-xl border px-2.5 text-xs font-bold shadow-2xs transition touch-manipulation ${
                !summary.allPaid && isAdmin && availableOrdersToAdd.length > 0 && onAddOrders
                  ? ""
                  : "w-full"
              } ${
                showOrderList
                  ? "border-slate-400 bg-white text-slate-900 ring-2 ring-slate-200/80"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
              title="Xem hoặc xóa các đơn đang gộp"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
                <Layers className="h-3.5 w-3.5 text-orange-600 shrink-0" aria-hidden="true" />
                <span>{orders.length} đơn</span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                  showOrderList ? "rotate-180 text-slate-700" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {showOrderList &&
              orderListStyle &&
              typeof document !== "undefined" &&
              createPortal(
                <div
                  ref={orderListPanelRef}
                  role="listbox"
                  aria-label="Danh sách đơn được gộp"
                  style={{
                    position: "fixed",
                    left: orderListStyle.left,
                    width: orderListStyle.width,
                    ...(orderListStyle.top !== undefined ? { top: orderListStyle.top } : {}),
                    ...(orderListStyle.bottom !== undefined
                      ? { bottom: orderListStyle.bottom }
                      : {}),
                    maxHeight: orderListStyle.maxHeight,
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="z-[85] flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/20 ring-1 ring-slate-900/5 animate-fadeIn"
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-slate-100 bg-slate-50/90 px-3 py-2 text-[11px] font-bold text-slate-600">
                    <span>Danh sách {orders.length} đơn được gộp</span>
                    <button
                      type="button"
                      onClick={() => setShowOrderList(false)}
                      className="rounded-md p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition"
                      aria-label="Đóng danh sách đơn được gộp"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain">
                    {orders
                      .slice()
                      .sort((a, b) => b.date.localeCompare(a.date) || b.stt - a.stt)
                      .map((ord) => {
                        const label = [ord.roomOrAddress, ord.customerName]
                          .filter(Boolean)
                          .join(" · ");
                        const canRemove = Boolean(
                          onRemoveOrder && orders.length > 1 && !summary.allPaid && isAdmin,
                        );
                        return (
                          <div
                            key={`${ord.source}-${ord.id}`}
                            className="flex items-center justify-between gap-2 bg-white px-3 py-2 text-xs hover:bg-slate-50/70 transition"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-800 tabular-nums">
                                  {formatShortDM(ord.date)} ·{" "}
                                  {ord.session === "afternoon" ? "🌙 Chiều" : "☀️ Sáng"}
                                </span>
                                {ord.isPaid && (
                                  <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                    Đã trả
                                  </span>
                                )}
                              </div>
                              {label && (
                                <p className="truncate text-[11px] text-slate-500">{label}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-extrabold tabular-nums text-slate-800">
                                {plainVnd(ord.totalAmount)} ₫
                              </span>
                              {canRemove && (
                                <button
                                  type="button"
                                  onClick={() => onRemoveOrder!(ord.id)}
                                  className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 active:scale-95 transition"
                                  title="Xoá đơn này khỏi bill gộp"
                                  aria-label={`Xoá đơn ${label || formatShortDM(ord.date)} khỏi bill gộp`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>,
                document.body,
              )}
          </div>
        </div>

        {/* Footer */}
        <footer className="shrink-0 border-t border-slate-200 bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
          {isChoosingMethod && !summary.allPaid ? (
            <div className="space-y-2">
              <p className="text-center text-xs font-bold text-slate-700">
                Xác nhận đã thu{" "}
                <span className="text-orange-600 tabular-nums">
                  {plainVnd(summary.payable)} ₫
                </span>{" "}
                cho {summary.orderCount} đơn bằng:
              </p>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={isSubmittingPayment}
                  onClick={() => handleConfirmPayment("cash")}
                  className="flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-2 py-2.5 text-xs font-black text-white hover:bg-emerald-700 disabled:opacity-60"
                >
                  {isSubmittingPayment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Banknote className="h-4 w-4" aria-hidden="true" />
                  )}
                  Tiền mặt
                </button>
                <button
                  type="button"
                  disabled={isSubmittingPayment}
                  onClick={() => handleConfirmPayment("bank_transfer")}
                  className="flex items-center justify-center gap-1 rounded-xl bg-blue-600 px-2 py-2.5 text-xs font-black text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {isSubmittingPayment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CreditCard className="h-4 w-4" aria-hidden="true" />
                  )}
                  Chuyển khoản
                </button>
                <button
                  type="button"
                  disabled={isSubmittingPayment}
                  onClick={() => setIsChoosingMethod(false)}
                  className="flex items-center justify-center gap-1 rounded-xl border border-slate-300 px-2 py-2.5 text-xs font-black text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                >
                  Huỷ
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={copyBillImage}
                disabled={isExporting || needsMoreOrders}
                className="flex items-center justify-center gap-1 rounded-xl bg-orange-600 px-2 py-2.5 text-xs font-black text-white hover:bg-orange-700 disabled:opacity-50"
              >
                {copiedImage ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                {copiedImage ? "Đã copy" : "Copy ảnh"}
              </button>
              <button
                type="button"
                onClick={shareBill}
                disabled={isExporting || needsMoreOrders}
                className="flex items-center justify-center gap-1 rounded-xl border border-slate-300 px-2 py-2.5 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {sharedImage ? (
                  <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                )}
                {sharedImage ? "Đã chia sẻ" : "Chia sẻ"}
              </button>
              {summary.allPaid ? (
                <button
                  type="button"
                  disabled={!isAdmin || isSubmittingPayment}
                  onClick={handleUndoPayment}
                  className="flex items-center justify-center gap-1 rounded-xl border-2 border-orange-600 bg-orange-50 px-2 py-2.5 text-xs font-black text-orange-800 hover:bg-orange-100 transition disabled:opacity-45"
                >
                  {isSubmittingPayment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  )}
                  Hoàn tác
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!isAdmin || isSubmittingPayment}
                  onClick={() => setIsChoosingMethod(true)}
                  className="flex items-center justify-center gap-1 rounded-xl border-2 border-emerald-500 px-2 py-2.5 text-xs font-black text-emerald-700 hover:bg-emerald-50 transition disabled:opacity-45"
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  Nhận Tiền
                </button>
              )}
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}
