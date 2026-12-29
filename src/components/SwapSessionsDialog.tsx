"use client";

import React, { useEffect, useId, useRef } from "react";
import { ArrowLeftRight, ArrowRight, Moon, Sun, X } from "lucide-react";
import { formatDateVN } from "@/lib/utils";

interface SwapSessionsDialogProps {
  dialogRef: React.RefObject<HTMLDialogElement>;
  dateStr: string;
  morningOrderCount: number;
  afternoonOrderCount: number;
  morningDishCount: number;
  afternoonDishCount: number;
  onConfirm: () => void;
}

export default function SwapSessionsDialog({
  dialogRef,
  dateStr,
  morningOrderCount,
  afternoonOrderCount,
  morningDishCount,
  afternoonDishCount,
  onConfirm,
}: SwapSessionsDialogProps) {
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  // React 18 không render thuộc tính HTML `autofocus` lên DOM; gắn trực tiếp để
  // native `dialog.showModal()` luôn tự focus vào nút an toàn ("Hủy") mỗi lần mở.
  useEffect(() => {
    cancelBtnRef.current?.setAttribute("autofocus", "");
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      const result = dialog.returnValue;
      dialog.returnValue = "";
      if (result === "confirm") {
        onConfirmRef.current();
      }
    };

    dialog.addEventListener("close", handleClose);

    // Fallback light-dismiss cho trình duyệt chưa hỗ trợ `closedby="any"` (vd: Safari)
    let cleanupLightDismiss: (() => void) | undefined;
    if (
      typeof HTMLDialogElement !== "undefined" &&
      !("closedBy" in HTMLDialogElement.prototype)
    ) {
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        );
      };

      let pressedOutside = false;
      const handlePointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const handlePointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };

      dialog.addEventListener("pointerdown", handlePointerDown);
      dialog.addEventListener("pointerup", handlePointerUp);
      cleanupLightDismiss = () => {
        dialog.removeEventListener("pointerdown", handlePointerDown);
        dialog.removeEventListener("pointerup", handlePointerUp);
      };
    }

    return () => {
      dialog.removeEventListener("close", handleClose);
      cleanupLightDismiss?.();
    };
  }, [dialogRef]);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      aria-describedby={descId}
      className="swap-sessions-dialog"
    >
      <form
        method="dialog"
        className="swap-sessions-dialog-panel rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-left"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1
                id={titleId}
                className="text-fluid-base font-black text-slate-900 leading-tight"
              >
                Đảo đơn và menu?
              </h1>
              <p className="text-fluid-2xs sm:text-xs font-semibold text-slate-500 mt-0.5">
                Ngày {formatDateVN(dateStr)}
              </p>
            </div>
          </div>

          <button
            type="submit"
            value="cancel"
            aria-label="Đóng hộp thoại"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div id={descId} className="px-4 py-3.5 space-y-3">
          <p className="text-fluid-xs sm:text-sm text-slate-600 leading-relaxed">
            Toàn bộ <strong className="text-slate-900">đơn hàng</strong> và{" "}
            <strong className="text-slate-900">menu</strong> sẽ được hoán đổi
            giữa Ca Sáng và Ca Chiều:
          </p>

          <div className="space-y-2 rounded-xl bg-slate-50 border border-slate-200/80 p-2.5">
            <div className="flex items-center justify-between gap-2 text-fluid-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sun
                  className="w-3.5 h-3.5 text-amber-500 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-bold text-slate-800">Ca Sáng</span>
                <span className="text-slate-500 font-semibold tabular-nums truncate">
                  ({morningOrderCount} đơn · {morningDishCount} món)
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0 font-bold text-indigo-700">
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                <Moon className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                <span>Chiều</span>
              </div>
            </div>

            <div className="border-t border-slate-200/70" />

            <div className="flex items-center justify-between gap-2 text-fluid-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <Moon
                  className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-bold text-slate-800">Ca Chiều</span>
                <span className="text-slate-500 font-semibold tabular-nums truncate">
                  ({afternoonOrderCount} đơn · {afternoonDishCount} món)
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0 font-bold text-amber-700">
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                <Sun className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                <span>Sáng</span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 bg-slate-50/80 border-t border-slate-100">
          <button
            ref={cancelBtnRef}
            type="submit"
            value="cancel"
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-fluid-xs sm:text-sm font-bold transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            Hủy
          </button>
          <button
            type="submit"
            value="confirm"
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-indigo-600 hover:from-amber-600 hover:to-indigo-700 text-white text-fluid-xs sm:text-sm font-black shadow-sm transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            OK, Đảo ngay
          </button>
        </div>
      </form>
    </dialog>
  );
}
