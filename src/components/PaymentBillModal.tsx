"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { domToBlob } from "modern-screenshot";
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ReceiptText,
  Share2,
  X,
} from "lucide-react";
import { Dish, OrderRow } from "@/types";
import { formatQuantity, roundQuantity } from "@/lib/utils";
import { getVietQrUrl, rasterizeQrToPngDataUrl } from "@/lib/payment";
import { MergeableOrderItem } from "@/lib/mergedBill";
import MergeOrderSearchPicker from "./MergeOrderSearchPicker";

interface Props {
  order: OrderRow | null;
  dishes: Dish[];
  isAdmin: boolean;
  availableOrdersToMerge?: MergeableOrderItem[];
  onMergeWithOrders?: (selectedOrders: MergeableOrderItem[]) => void;
  onClose: () => void;
  onConfirmCash: (orderId: string) => void;
  onUpdateDiscount: (orderId: string, discountAmount: number) => void;
  onUpdateShipping: (orderId: string, shippingAmount: number) => void;
}

const plainVnd = (amount: number) => Math.round(amount).toLocaleString("vi-VN");

export default function PaymentBillModal({
  order,
  dishes,
  isAdmin,
  availableOrdersToMerge,
  onMergeWithOrders,
  onClose,
  onConfirmCash,
  onUpdateDiscount,
  onUpdateShipping,
}: Props) {
  const billRef = useRef<HTMLDivElement>(null);
  const qrPromiseRef = useRef<Promise<string> | null>(null);
  const [discountDraft, setDiscountDraft] = useState("");
  const [debouncedDiscount, setDebouncedDiscount] = useState(0);
  const [shippingDraft, setShippingDraft] = useState("");
  const [debouncedShipping, setDebouncedShipping] = useState(0);
  const [qrPngUrl, setQrPngUrl] = useState("");
  const [qrLoadError, setQrLoadError] = useState(false);
  const [qrRetryKey, setQrRetryKey] = useState(0);
  const [copiedImage, setCopiedImage] = useState(false);
  const [sharedImage, setSharedImage] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const dishMap = useMemo(
    () => new Map(dishes.map((dish) => [dish.id, dish])),
    [dishes],
  );

  const lines = useMemo(() => {
    if (!order) return [];
    return Object.entries(order.items || {})
      .map(([dishId, rawQty]) => {
        const qty = roundQuantity(Number(rawQty));
        const dish = dishMap.get(dishId);
        const unitPrice =
          typeof order.unitPrices?.[dishId] === "number"
            ? order.unitPrices[dishId]
            : dish?.price || 0;
        return qty > 0
          ? { dishId, qty, name: dish?.name || dishId, price: unitPrice }
          : null;
      })
      .filter((line): line is NonNullable<typeof line> => Boolean(line));
  }, [order, dishMap]);

  const subtotal = Math.round(
    lines.reduce((sum, line) => sum + line.qty * line.price, 0),
  );
  const discount = Math.min(
    subtotal,
    Math.max(0, Math.round(Number(discountDraft.replace(/[^0-9]/g, "")) || 0)),
  );
  const initialDiscount = Math.min(
    subtotal,
    Math.max(0, Math.round(order?.discountAmount || 0)),
  );
  const shipping = Math.max(
    0,
    Math.round(Number(shippingDraft.replace(/[^0-9]/g, "")) || 0),
  );
  const initialShipping = Math.max(
    0,
    Math.round(order?.shippingAmount || 0),
  );

  useEffect(() => {
    setDiscountDraft(String(initialDiscount));
    setDebouncedDiscount(initialDiscount);
    setShippingDraft(String(initialShipping));
    setDebouncedShipping(initialShipping);
    setQrLoadError(false);
  }, [order?.id, initialDiscount, initialShipping]);

  useEffect(() => {
    if (!order) return;
    const timers: number[] = [];
    if (discount !== debouncedDiscount) {
      timers.push(
        window.setTimeout(() => {
          setDebouncedDiscount(discount);
          if (isAdmin && discount !== (order.discountAmount || 0)) {
            onUpdateDiscount(order.id, discount);
          }
        }, 450)
      );
    }
    if (shipping !== debouncedShipping) {
      timers.push(
        window.setTimeout(() => {
          setDebouncedShipping(shipping);
          if (isAdmin && shipping !== (order.shippingAmount || 0)) {
            onUpdateShipping(order.id, shipping);
          }
        }, 450)
      );
    }
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [
    order,
    isAdmin,
    discount,
    debouncedDiscount,
    shipping,
    debouncedShipping,
    onUpdateDiscount,
    onUpdateShipping,
  ]);

  const qrDiscount = Math.min(subtotal, debouncedDiscount);
  const qrShipping = debouncedShipping;
  const qrPayable = subtotal - qrDiscount + qrShipping;
  const qrUrl = order
    ? `${getVietQrUrl(qrPayable, order.id)}${qrRetryKey > 0 ? `&r=${qrRetryKey}` : ""}`
    : "";

  useEffect(() => {
    if (!qrUrl || order?.isPaid) {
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
        if (
          !controller.signal.aborted &&
          (err as Error)?.name !== "AbortError"
        ) {
          setQrPngUrl("");
          setQrLoadError(true);
        }
        return "";
      });

    qrPromiseRef.current = task;
    return () => {
      controller.abort();
    };
  }, [qrUrl, order?.isPaid]);

  const handleCloseRef = useRef<() => void>(onClose);

  useEffect(() => {
    if (!order) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        handleCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [order]);

  if (!order) return null;

  const payable = subtotal - discount + shipping;
  const invoiceNo = order.id
    .replace(/^row-/i, "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(-12)
    .toUpperCase();
  const issueDate = new Date(order.updatedAt || order.createdAt).toLocaleString(
    "vi-VN",
  );
  const paymentLabel =
    order.paymentMethod === "bank_transfer" ? "Chuyển Khoản" : "tiền";

  const commitDiscount = () => {
    if (!isAdmin) return;
    const normalized = Math.min(
      subtotal,
      Math.max(
        0,
        Math.round(Number(discountDraft.replace(/[^0-9]/g, "")) || 0),
      ),
    );
    setDiscountDraft(String(normalized));
    setDebouncedDiscount(normalized);
    if (normalized !== (order.discountAmount || 0))
      onUpdateDiscount(order.id, normalized);
  };
  const commitShipping = () => {
    if (!isAdmin) return;
    const normalized = Math.max(
      0,
      Math.round(Number(shippingDraft.replace(/[^0-9]/g, "")) || 0),
    );
    setShippingDraft(String(normalized));
    setDebouncedShipping(normalized);
    if (normalized !== (order.shippingAmount || 0))
      onUpdateShipping(order.id, normalized);
  };
  const flushDraftAdjustments = () => {
    if (!isAdmin || order.isPaid) return;
    commitDiscount();
    commitShipping();
  };
  const handleClose = () => {
    flushDraftAdjustments();
    onClose();
  };
  handleCloseRef.current = handleClose;
  const createBillBlob = async (): Promise<Blob | null> => {
    if (!billRef.current) return null;
    flushDraftAdjustments();
    setIsExporting(true);
    try {
      if (!order.isPaid && !qrLoadError && qrPromiseRef.current) {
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
    anchor.download = `hoa-don-${invoiceNo}.png`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const shareBill = async () => {
    const blob = await createBillBlob();
    if (!blob) return;

    const fileName = `hoa-don-${invoiceNo}.png`;
    const file = new File([blob], fileName, { type: "image/png" });

    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function"
    ) {
      const shareDataWithTitle: ShareData = {
        files: [file],
        title: `Hóa đơn ${invoiceNo}`,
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
          // Fall back to saving the PNG if Web Share fails
        }
      }
    }

    saveBlobAsFile(blob);
  };
  const copyBillImage = async () => {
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

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hóa đơn thanh toán"
    >
      <div className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-slate-100 shadow-2xl sm:max-w-xl sm:rounded-3xl">
        <header className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center gap-2 text-slate-900">
            <ReceiptText className="h-5 w-5 text-orange-600" />
            <div>
              <h2 className="font-black">Hóa đơn thanh toán</h2>
              <p className="text-xs font-medium text-slate-500">
                Xem trước khi gửi khách
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Đóng hóa đơn"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {!order.isPaid &&
            order.isDelivered &&
            isAdmin &&
            availableOrdersToMerge &&
            availableOrdersToMerge.length > 0 &&
            onMergeWithOrders && (
              <div className="mb-3">
                <MergeOrderSearchPicker
                  mode="start-merge"
                  availableOrders={availableOrdersToMerge}
                  referenceOrder={order}
                  onConfirmMerge={(selectedOrders) => {
                    flushDraftAdjustments();
                    onMergeWithOrders(selectedOrders);
                  }}
                />
              </div>
            )}
          <div
            ref={billRef}
            data-bill-root=""
            className="mx-auto w-full max-w-[430px] overflow-hidden rounded-2xl border border-orange-500 bg-white text-slate-900 shadow-sm"
          >
            <div className="h-1.5 w-full bg-orange-500" />
            <div className="p-3 pt-1">
              <div className="flex items-center justify-between gap-4 border-b border-dashed border-slate-200">
                <img
                  src="/nha-may-invoice-logo.png"
                  alt="Nhà Mây Handmade"
                  className="h-16 w-[4.5rem] shrink-0"
                />
                <div className="text-right">
                  <p className="mt-1.5 text-xs leading-5 text-slate-500">
                    <span className="font-semibold text-slate-600">Số:</span>{" "}
                    <span className="font-mono font-bold text-slate-900">
                      {invoiceNo}
                    </span>
                    <br />
                    <span className="font-semibold text-slate-700">
                      Ngày:
                    </span>{" "}
                    <span className="tabular-nums text-slate-700">
                      {issueDate}
                    </span>
                  </p>
                </div>
              </div>

              <div className="relative mt-3 rounded-xl border border-orange-200/80 bg-orange-50 px-3 pt-2 pb-2 text-xs">
                <span className="absolute -top-2 left-2.5 rounded-md border border-orange-200/80 bg-white px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none tracking-wide text-orange-700">
                  Nơi nhận
                </span>
                <p className="font-bold leading-snug text-slate-900 break-words text-right">
                  {order.roomOrAddress || "—"}
                </p>
                {order.customerName?.trim() && (
                  <p className="text-[9px] font-medium leading-snug text-slate-500 break-words text-right">
                    {order.customerName.trim()}
                  </p>
                )}
              </div>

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
                  {lines.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="border-b border-slate-100 px-2.5 py-4 text-center italic text-slate-400"
                      >
                        Chưa chọn món nào
                      </td>
                    </tr>
                  ) : (
                    lines.map((line) => (
                      <tr key={line.dishId}>
                        <td className="border-b border-slate-100 px-2.5 py-2.5 font-semibold text-slate-900">
                          {line.name}
                        </td>
                        <td className="border-b border-slate-100 px-2.5 py-2.5 text-left tabular-nums text-slate-600 whitespace-nowrap">
                          {formatQuantity(line.qty)} × {plainVnd(line.price)}
                        </td>
                        <td className="border-b border-slate-100 px-2.5 py-2.5 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {plainVnd(line.qty * line.price)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>

              <div
                className={`mt-4 ${order.isPaid ? "" : "flex items-center gap-3"}`}
              >
                {!order.isPaid && (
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
                          alt={`thanh toán ${plainVnd(qrPayable)} đồng`}
                          className={`h-20 w-20 bg-white transition-opacity ${
                            discount !== debouncedDiscount || shipping !== debouncedShipping
                              ? "opacity-55"
                              : "opacity-100"
                          }`}
                        />
                      ) : (
                        <div
                          aria-label="Đang tạo mã QR"
                          className="h-22 w-22 animate-pulse rounded bg-slate-100"
                        />
                      )}
                    </div>
                  </div>
                )}

                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex justify-between gap-2 text-slate-600">
                    <span>Tổng tiền:</span>
                    <span className="tabular-nums whitespace-nowrap">
                      {plainVnd(subtotal)} ₫
                    </span>
                  </div>
                  {discount > 0 && (
                    <div className="mt-1.5 flex justify-between gap-2 text-emerald-700">
                      <span>Giảm giá:</span>
                      <span className="tabular-nums whitespace-nowrap">
                        −{plainVnd(discount)} ₫
                      </span>
                    </div>
                  )}
                  {shipping > 0 && (
                    <div className="mt-1.5 flex justify-between gap-2 text-emerald-700">
                      <span>Phí Ship:</span>
                      <span className="tabular-nums whitespace-nowrap">
                        {plainVnd(shipping)} ₫
                      </span>
                    </div>
                  )}
                  <div className="mt-2.5 flex items-baseline justify-between gap-2 border-t border-dashed border-slate-300 pt-2.5">
                    <span className="text-sm font-bold text-slate-900">
                      Tổng thanh toán:
                    </span>
                    <span className="text-base font-extrabold tabular-nums text-orange-600 whitespace-nowrap">
                      {plainVnd(payable)} ₫
                    </span>
                  </div>
                </div>
              </div>

              {order.isPaid && (
                <div className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">
                  <CheckCircle2 className="h-5 w-5" />
                  Đã nhận {paymentLabel}
                </div>
              )}
            </div>
            <div className="border-t border-slate-100 bg-slate-50 px-5 py-2.5 text-center text-[11px] font-medium text-slate-500">
              Cảm ơn quý khách đã ủng hộ Nhà Mây !
            </div>
          </div>
          {!order.isPaid && (
            <div className="mx-auto mt-3 flex max-w-[430px] items-center gap-2 rounded-xl bg-white p-3 text-sm shadow-sm">
              <div className="relative flex-1 min-w-0">
                <label
                  htmlFor="discount"
                  className="shrink-0 text-xs absolute top-[-0.5rem] left-[0.5rem] bg-white px-0.5 z-10"
                >
                  Giảm giá
                </label>
                <input
                  id="discount"
                  inputMode="numeric"
                  disabled={!isAdmin}
                  value={discountDraft}
                  onChange={(event) =>
                    setDiscountDraft(event.target.value.replace(/[^0-9]/g, ""))
                  }
                  onBlur={commitDiscount}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="min-w-0 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-right font-bold outline-none focus:border-orange-500 disabled:bg-slate-100"
                />
              </div>
              <div className="relative flex-1 min-w-0">
                <label
                  htmlFor="shipping"
                  className="shrink-0 text-xs absolute top-[-0.5rem] left-[0.5rem] bg-white px-0.5 z-10"
                >
                  Phí Ship
                </label>
                <input
                  id="shipping"
                  inputMode="numeric"
                  disabled={!isAdmin}
                  value={shippingDraft}
                  onChange={(event) =>
                    setShippingDraft(event.target.value.replace(/[^0-9]/g, ""))
                  }
                  onBlur={commitShipping}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                  className="min-w-0 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-right font-bold outline-none focus:border-orange-500 disabled:bg-slate-100"
                />
              </div>
            </div>
          )}
        </div>
        <footer className="shrink-0 border-t border-slate-200 bg-white p-3">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={copyBillImage}
              disabled={isExporting}
              className="flex items-center justify-center gap-1 rounded-xl bg-orange-600 px-2 py-2.5 text-xs font-black text-white hover:bg-orange-700 disabled:opacity-60"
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
              disabled={isExporting}
              className="flex items-center justify-center gap-1 rounded-xl border border-slate-300 px-2 py-2.5 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {sharedImage ? (
                <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              ) : (
                <Share2 className="h-4 w-4" aria-hidden="true" />
              )}
              {sharedImage ? "Đã chia sẻ" : "Chia sẻ"}
            </button>
            <button
              type="button"
              disabled={!isAdmin}
              aria-pressed={!!order.isPaid}
              title={
                order.isPaid
                  ? "Bấm lại để hoàn tác chưa thu tiền"
                  : "Xác nhận đã thu tiền"
              }
              onClick={() => {
                onConfirmCash(order.id);
                onClose();
              }}
              className={`flex items-center justify-center gap-1 rounded-xl border-2 px-2 py-2.5 text-xs font-black transition disabled:opacity-45 ${
                order.isPaid
                  ? "border-orange-600 bg-orange-50 text-orange-800 hover:bg-orange-100"
                  : "border-emerald-500 text-emerald-700 hover:bg-emerald-50"
              }`}
            >
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              {order.isPaid ? "Hoàn tác" : "Nhận Tiền"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
