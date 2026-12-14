"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import html2canvas from "html2canvas";
import {
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  ReceiptText,
  X,
} from "lucide-react";
import { Dish, OrderRow } from "@/types";
import { formatQuantity, roundQuantity } from "@/lib/utils";
import { getVietQrUrl } from "@/lib/payment";

interface Props {
  order: OrderRow | null;
  dishes: Dish[];
  isAdmin: boolean;
  onClose: () => void;
  onConfirmCash: (orderId: string) => void;
  onUpdateDiscount: (orderId: string, discountAmount: number) => void;
}

const plainVnd = (amount: number) => Math.round(amount).toLocaleString("vi-VN");

export default function PaymentBillModal({
  order,
  dishes,
  isAdmin,
  onClose,
  onConfirmCash,
  onUpdateDiscount,
}: Props) {
  const billRef = useRef<HTMLDivElement>(null);
  const [discountDraft, setDiscountDraft] = useState("");
  const [debouncedDiscount, setDebouncedDiscount] = useState(0);
  const [qrLoadError, setQrLoadError] = useState(false);
  const [qrRetryKey, setQrRetryKey] = useState(0);
  const [copiedImage, setCopiedImage] = useState(false);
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
        return qty > 0
          ? { dishId, qty, name: dish?.name || dishId, price: dish?.price || 0 }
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

  useEffect(() => {
    setDiscountDraft(String(initialDiscount));
    setDebouncedDiscount(initialDiscount);
    setQrLoadError(false);
  }, [order?.id, initialDiscount]);

  useEffect(() => {
    if (!order) return;
    if (discount === debouncedDiscount) return;
    const timer = window.setTimeout(() => {
      setDebouncedDiscount(discount);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [order, discount, debouncedDiscount]);

  const qrDiscount = Math.min(subtotal, debouncedDiscount);
  const qrPayable = subtotal - qrDiscount;
  const qrUrl = order
    ? `${getVietQrUrl(qrPayable, order.id)}${qrRetryKey > 0 ? `&r=${qrRetryKey}` : ""}`
    : "";

  useEffect(() => {
    setQrLoadError(false);
  }, [qrUrl]);

  if (!order) return null;

  const payable = subtotal - discount;
  const invoiceNo = order.id
    .replace(/^row-/i, "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(-12)
    .toUpperCase();
  const issueDate = new Date(order.updatedAt || order.createdAt).toLocaleString(
    "vi-VN",
  );
  const paymentLabel =
    order.paymentMethod === "bank_transfer" ? "Chuyển Khoản" : "Tiền Mặt";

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
  const createBillFile = async (): Promise<File | null> => {
    if (!billRef.current) return null;
    setIsExporting(true);
    try {
      const canvas = await html2canvas(billRef.current, {
        backgroundColor: "#ffffff",
        scale: 2,
        useCORS: true,
        logging: false,
      });
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      return blob
        ? new File([blob], `hoa-don-${invoiceNo}.png`, { type: "image/png" })
        : null;
    } finally {
      setIsExporting(false);
    }
  };
  const downloadBill = async () => {
    const file = await createBillFile();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const copyBillImage = async () => {
    const file = await createBillFile();
    if (!file) return;
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": file }),
      ]);
      setCopiedImage(true);
      window.setTimeout(() => setCopiedImage(false), 1500);
    } catch {
      await downloadBill();
    }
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
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Đóng hóa đơn"
          >
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          <div
            ref={billRef}
            className="mx-auto w-full max-w-[430px] bg-white p-2 text-slate-950"
          >
            <div className="mb-2 flex items-center justify-between gap-4 border-b-2 pl-2">
              <img
                src="/nha-may-invoice-logo.png"
                alt="Nhà Mây Handmade"
                className="h-16 w-16 object-contain object-left sm:h-18 sm:w-18"
              />
              <p className="text-right text-xs leading-5">
                <span className="font-bold">Số:</span> {invoiceNo}
                <br />
                <span className="font-bold">Ngày:</span> {issueDate}
              </p>
            </div>
            <div className="mb-4 flex justify-between gap-4 text-sm">
              <span className="font-bold">Nơi nhận:</span>
              <span className="text-right font-bold">
                {order.roomOrAddress || "—"}
                {order.customerName ? ` · ${order.customerName}` : ""}
              </span>
            </div>
            <table className="w-full border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="bg-slate-50">
                  <th className="w-8 border border-slate-300 p-2">#</th>
                  <th className="border border-slate-300 p-2 text-left">Tên</th>
                  <th className="border border-slate-300 p-2">SL</th>
                  <th className="border border-slate-300 p-2 text-right">ĐG</th>
                  <th className="border border-slate-300 p-2 text-right">TT</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={line.dishId}>
                    <td className="border border-slate-300 p-2 text-center">
                      {index + 1}
                    </td>
                    <td className="border border-slate-300 p-2 font-medium">
                      {line.name}
                    </td>
                    <td className="border border-slate-300 p-2 text-center">
                      {formatQuantity(line.qty)}
                    </td>
                    <td className="border border-slate-300 p-2 text-right whitespace-nowrap">
                      {plainVnd(line.price)}
                    </td>
                    <td className="border border-slate-300 p-2 text-right font-medium whitespace-nowrap">
                      {plainVnd(line.qty * line.price)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div
              className={`mt-5 ${order.isPaid ? "" : "grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-3"}`}
            >
              {!order.isPaid && (
                <div className="flex flex-col items-center">
                  {qrLoadError ? (
                    <button
                      type="button"
                      onClick={() => {
                        setQrLoadError(false);
                        setQrRetryKey((prev) => prev + 1);
                      }}
                      className="flex h-24 w-24 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-2 text-center text-[11px] font-semibold text-slate-600 hover:bg-slate-100 sm:h-28 sm:w-28"
                    >
                      <span>Không tải được QR</span>
                      <span className="mt-1 text-orange-600 underline">
                        Thử lại
                      </span>
                    </button>
                  ) : (
                    <img
                      src={qrUrl}
                      crossOrigin="anonymous"
                      alt={`thanh toán ${plainVnd(qrPayable)} đồng`}
                      onError={() => setQrLoadError(true)}
                      className={`h-18 w-18 bg-white object-contain transition-opacity ${
                        discount !== debouncedDiscount
                          ? "opacity-55"
                          : "opacity-100"
                      }`}
                    />
                  )}
                </div>
              )}
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span>Tổng tiền:</span>
                  <span>{plainVnd(subtotal)} ₫</span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between">
                    <span>Giảm giá:</span>
                    <span>{plainVnd(discount)} ₫</span>
                  </div>
                )}
                <div className="mt-3 flex justify-between border-t-2 pt-3 text-md">
                  <span className="font-bold">Tổng thanh toán:</span>
                  <span className="font-bold">{plainVnd(payable)} ₫</span>
                </div>
              </div>
            </div>
            {order.isPaid && (
              <div className="mt-5 flex items-center justify-center gap-2 border border-emerald-500 bg-emerald-50 p-3 text-sm font-black text-emerald-800">
                <CheckCircle2 className="h-5 w-5" />
                Đã nhận {paymentLabel}
              </div>
            )}
          </div>
          {!order.isPaid && (
            <div className="mx-auto mt-3 flex max-w-[430px] items-center gap-2 rounded-xl bg-white p-3 text-sm shadow-sm">
              <label
                htmlFor="discount"
                className="shrink-0 font-bold text-slate-700"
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
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-right font-bold outline-none focus:border-orange-500 disabled:bg-slate-100"
              />
              <span className="text-slate-500">₫</span>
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
              <Copy className="h-4 w-4" />
              {copiedImage ? "Đã copy" : "Copy ảnh"}
            </button>
            <button
              type="button"
              onClick={downloadBill}
              disabled={isExporting}
              className="flex items-center justify-center gap-1 rounded-xl border border-slate-300 px-2 py-2.5 text-xs font-black text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              Tải ảnh
            </button>
            <button
              type="button"
              disabled={!isAdmin}
              aria-pressed={!!order.isPaid}
              title={
                order.isPaid
                  ? "Bấm lại để hoàn tác chưa thu tiền"
                  : "Xác nhận đã thu tiền mặt"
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
              {order.isPaid ? "Hoàn tác" : "Tiền Mặt"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
