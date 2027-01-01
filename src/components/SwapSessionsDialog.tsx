"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  X,
} from "lucide-react";
import type { DailySheet, Dish, MenuSession } from "@/types";
import { formatDateVN, getTodayString } from "@/lib/utils";

export interface MoveSessionSelection {
  sourceDate: string;
  sourceSession: MenuSession;
  targetDate: string;
  targetSession: MenuSession;
}

type DialogMode = "swap" | "move";

interface SwapSessionsDialogProps {
  dialogRef: React.RefObject<HTMLDialogElement>;
  openNonce: number;
  dateStr: string;
  currentSession: MenuSession;
  morningOrderCount: number;
  afternoonOrderCount: number;
  morningDishCount: number;
  afternoonDishCount: number;
  canSwapSameDay: boolean;
  allDailySheets: DailySheet[];
  dishes: Dish[];
  onConfirmSwap: () => void;
  onConfirmMove: (selection: MoveSessionSelection) => void;
}

function parseDateParts(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const parts = dateStr.split("-").map(Number);
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return { year: parts[0], month: parts[1] - 1, day: parts[2] };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
}

function shiftDateStr(dateStr: string, offsetDays: number): string {
  const { year, month, day } = parseDateParts(dateStr);
  const next = new Date(year, month, day + offsetDays);
  const y = next.getFullYear();
  const m = String(next.getMonth() + 1).padStart(2, "0");
  const d = String(next.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatShortDateVN(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}

function getSessionLabel(session: MenuSession): string {
  return session === "morning" ? "Ca Sáng" : "Ca Chiều";
}

function getSessionStatsFromSheet(
  sheet: DailySheet | undefined,
  session: MenuSession,
  dishIdSet: Set<string>,
): { orderCount: number; dishCount: number } {
  if (!sheet) return { orderCount: 0, dishCount: 0 };
  const orderCount = (sheet.orders || []).filter(
    (o) => !o.isQuickOrder && (o.session || "morning") === session,
  ).length;
  const rawDishIds =
    session === "morning"
      ? (sheet.morningDishIds ?? sheet.dishIds ?? [])
      : (sheet.afternoonDishIds ?? sheet.dishIds ?? []);
  const dishCount = rawDishIds.filter((id) => dishIdSet.has(id)).length;
  return { orderCount, dishCount };
}

export default function SwapSessionsDialog({
  dialogRef,
  openNonce,
  dateStr,
  currentSession,
  morningOrderCount,
  afternoonOrderCount,
  morningDishCount,
  afternoonDishCount,
  canSwapSameDay,
  allDailySheets,
  dishes,
  onConfirmSwap,
  onConfirmMove,
}: SwapSessionsDialogProps) {
  const titleId = useId();
  const descId = useId();
  const targetDateInputId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  const [mode, setMode] = useState<DialogMode>(canSwapSameDay ? "swap" : "move");
  const [sourceSession, setSourceSession] =
    useState<MenuSession>(currentSession);
  const [targetDate, setTargetDate] = useState<string>(() => {
    const today = getTodayString();
    return today !== dateStr ? today : shiftDateStr(dateStr, 1);
  });
  const [targetSession, setTargetSession] =
    useState<MenuSession>(currentSession);

  // Reset trạng thái mỗi khi mở dialog hoặc đổi ngày
  useEffect(() => {
    const morningHasContent = morningOrderCount > 0 || morningDishCount > 0;
    const afternoonHasContent =
      afternoonOrderCount > 0 || afternoonDishCount > 0;

    let initialSource: MenuSession = currentSession;
    if (
      currentSession === "morning" &&
      !morningHasContent &&
      afternoonHasContent
    ) {
      initialSource = "afternoon";
    } else if (
      currentSession === "afternoon" &&
      !afternoonHasContent &&
      morningHasContent
    ) {
      initialSource = "morning";
    }

    const today = getTodayString();
    const defaultTargetDate =
      today !== dateStr ? today : shiftDateStr(dateStr, 1);

    setMode(canSwapSameDay ? "swap" : "move");
    setSourceSession(initialSource);
    setTargetDate(defaultTargetDate);
    setTargetSession(initialSource);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openNonce, dateStr]);

  const dishIdSet = useMemo(() => new Set(dishes.map((d) => d.id)), [dishes]);
  const sheetsByDate = useMemo(
    () => new Map(allDailySheets.map((s) => [s.date, s])),
    [allDailySheets],
  );

  const sourceStats =
    sourceSession === "morning"
      ? { orderCount: morningOrderCount, dishCount: morningDishCount }
      : { orderCount: afternoonOrderCount, dishCount: afternoonDishCount };

  const isValidTargetDate = /^\d{4}-\d{2}-\d{2}$/.test(targetDate);

  const targetDayMorningStats = useMemo(() => {
    if (!isValidTargetDate) return { orderCount: 0, dishCount: 0 };
    if (targetDate === dateStr) {
      return { orderCount: morningOrderCount, dishCount: morningDishCount };
    }
    return getSessionStatsFromSheet(
      sheetsByDate.get(targetDate),
      "morning",
      dishIdSet,
    );
  }, [
    isValidTargetDate,
    targetDate,
    dateStr,
    morningOrderCount,
    morningDishCount,
    sheetsByDate,
    dishIdSet,
  ]);

  const targetDayAfternoonStats = useMemo(() => {
    if (!isValidTargetDate) return { orderCount: 0, dishCount: 0 };
    if (targetDate === dateStr) {
      return { orderCount: afternoonOrderCount, dishCount: afternoonDishCount };
    }
    return getSessionStatsFromSheet(
      sheetsByDate.get(targetDate),
      "afternoon",
      dishIdSet,
    );
  }, [
    isValidTargetDate,
    targetDate,
    dateStr,
    afternoonOrderCount,
    afternoonDishCount,
    sheetsByDate,
    dishIdSet,
  ]);

  const targetStats =
    targetSession === "morning"
      ? targetDayMorningStats
      : targetDayAfternoonStats;

  const sourceHasContent =
    sourceStats.orderCount > 0 || sourceStats.dishCount > 0;
  const targetHasExistingData =
    targetStats.orderCount > 0 || targetStats.dishCount > 0;
  const isSameSlot =
    isValidTargetDate &&
    targetDate === dateStr &&
    targetSession === sourceSession;

  const canConfirmMove = isValidTargetDate && !isSameSlot && sourceHasContent;
  const canConfirm = mode === "swap" ? canSwapSameDay : canConfirmMove;

  const todayStr = getTodayString();
  const yesterdayStr = shiftDateStr(todayStr, -1);
  const tomorrowStr = shiftDateStr(todayStr, 1);

  const actionStateRef = useRef({
    mode,
    dateStr,
    sourceSession,
    targetDate,
    targetSession,
    canSwapSameDay,
    canConfirmMove,
    onConfirmSwap,
    onConfirmMove,
  });
  actionStateRef.current = {
    mode,
    dateStr,
    sourceSession,
    targetDate,
    targetSession,
    canSwapSameDay,
    canConfirmMove,
    onConfirmSwap,
    onConfirmMove,
  };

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
      if (result !== "confirm") return;

      const latest = actionStateRef.current;
      if (latest.mode === "swap") {
        if (latest.canSwapSameDay) {
          latest.onConfirmSwap();
        }
      } else if (latest.canConfirmMove) {
        latest.onConfirmMove({
          sourceDate: latest.dateStr,
          sourceSession: latest.sourceSession,
          targetDate: latest.targetDate,
          targetSession: latest.targetSession,
        });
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
        if (e.target !== dialog) return false;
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

  const handleSelectTargetDate = (nextDate: string) => {
    setTargetDate(nextDate);
    if (nextDate === dateStr && targetSession === sourceSession) {
      setTargetSession(sourceSession === "morning" ? "afternoon" : "morning");
    }
  };

  const handleSelectSourceSession = (nextSource: MenuSession) => {
    setSourceSession(nextSource);
    if (targetDate === dateStr && targetSession === nextSource) {
      setTargetSession(nextSource === "morning" ? "afternoon" : "morning");
    }
  };

  const handleStepTargetDate = (delta: number) => {
    const base = isValidTargetDate ? targetDate : dateStr;
    handleSelectTargetDate(shiftDateStr(base, delta));
  };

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
        className="swap-sessions-dialog-panel rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-left flex flex-col max-h-[calc(100dvh-1.5rem)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl text-white flex items-center justify-center shadow-sm shrink-0 ${
                mode === "swap"
                  ? "bg-gradient-to-br from-amber-500 to-indigo-600"
                  : "bg-gradient-to-br from-orange-500 to-rose-600"
              }`}
            >
              {mode === "swap" ? (
                <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Calendar className="w-4 h-4" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h1
                id={titleId}
                className="text-fluid-base font-black text-slate-900 leading-tight"
              >
                {mode === "swap"
                  ? "Đảo đơn và menu?"
                  : "Chuyển đơn và menu"}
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

        {/* Mode Switcher Tabs */}
        <div className="px-4 pt-3 shrink-0">
          <div
            role="tablist"
            aria-label="Chọn kiểu thao tác"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "swap"}
              disabled={!canSwapSameDay}
              title={
                !canSwapSameDay
                  ? "Hai ca hiện giống nhau, không cần đảo"
                  : "Hoán đổi Ca Sáng và Ca Chiều trong cùng ngày"
              }
              onClick={() => setMode("swap")}
              className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-fluid-xs font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                mode === "swap"
                  ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80"
                  : !canSwapSameDay
                    ? "text-slate-300 cursor-not-allowed"
                    : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Đảo Sáng ↔ Chiều</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={mode === "move"}
              onClick={() => setMode("move")}
              className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-fluid-xs font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                mode === "move"
                  ? "bg-white text-orange-700 shadow-xs ring-1 ring-orange-200/80"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Chuyển ngày / ca</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          id={descId}
          className="px-4 py-3.5 space-y-3 overflow-y-auto overscroll-contain"
        >
          {mode === "swap" ? (
            <>
              <p className="text-fluid-xs sm:text-sm text-slate-600 leading-relaxed">
                Toàn bộ <strong className="text-slate-900">đơn hàng</strong> và{" "}
                <strong className="text-slate-900">menu</strong> sẽ được hoán
                đổi giữa Ca Sáng và Ca Chiều:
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
                    <ArrowRight
                      className="w-3.5 h-3.5 text-slate-400"
                      aria-hidden="true"
                    />
                    <Moon
                      className="w-3.5 h-3.5 text-indigo-600"
                      aria-hidden="true"
                    />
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
                    <ArrowRight
                      className="w-3.5 h-3.5 text-slate-400"
                      aria-hidden="true"
                    />
                    <Sun
                      className="w-3.5 h-3.5 text-amber-500"
                      aria-hidden="true"
                    />
                    <span>Sáng</span>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* 1. Chọn ca nguồn */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-fluid-2xs sm:text-xs font-extrabold uppercase tracking-wide text-slate-500">
                    1. Chuyển từ ({formatShortDateVN(dateStr)})
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectSourceSession("morning")}
                    aria-pressed={sourceSession === "morning"}
                    className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-xl border text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      sourceSession === "morning"
                        ? "bg-amber-50 border-amber-400 ring-1 ring-amber-300 shadow-xs"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Sun
                        className="w-3.5 h-3.5 text-amber-500 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-fluid-xs font-extrabold text-slate-900">
                        Ca Sáng
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      {morningOrderCount} đơn · {morningDishCount} món
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectSourceSession("afternoon")}
                    aria-pressed={sourceSession === "afternoon"}
                    className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-xl border text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      sourceSession === "afternoon"
                        ? "bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300 shadow-xs"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Moon
                        className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-fluid-xs font-extrabold text-slate-900">
                        Ca Chiều
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      {afternoonOrderCount} đơn · {afternoonDishCount} món
                    </span>
                  </button>
                </div>
              </div>

              {/* 2. Chọn ngày và ca đích */}
              <div className="space-y-2">
                <label
                  htmlFor={targetDateInputId}
                  className="block text-fluid-2xs sm:text-xs font-extrabold uppercase tracking-wide text-slate-500"
                >
                  2. Sang ngày & ca đích (ghi đè)
                </label>

                {/* Date Picker Row with -1 / +1 buttons */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleStepTargetDate(-1)}
                    aria-label="Lùi 1 ngày"
                    title="Lùi 1 ngày"
                    className="w-9 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 inline-flex items-center justify-center shrink-0 transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <input
                    id={targetDateInputId}
                    type="date"
                    value={targetDate}
                    onChange={(e) => handleSelectTargetDate(e.target.value)}
                    className="finance-input finance-date-input flex-1 h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900 tabular-nums focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
                  />

                  <button
                    type="button"
                    onClick={() => handleStepTargetDate(1)}
                    aria-label="Tăng 1 ngày"
                    title="Tăng 1 ngày"
                    className="w-9 h-10 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 inline-flex items-center justify-center shrink-0 transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Formatted target date + Quick date chips */}
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[11px] font-bold text-slate-600">
                    {isValidTargetDate
                      ? formatDateVN(targetDate)
                      : "Chưa chọn ngày"}
                  </span>

                  <div className="flex items-center gap-1">
                    {[
                      { label: "Hôm qua", value: yesterdayStr },
                      { label: "Hôm nay", value: todayStr },
                      { label: "Ngày mai", value: tomorrowStr },
                    ].map((chip) => {
                      const isActive = targetDate === chip.value;
                      return (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => handleSelectTargetDate(chip.value)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                            isActive
                              ? "bg-orange-500 text-white shadow-xs"
                              : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Target Shift Toggle */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTargetSession("morning")}
                    aria-pressed={targetSession === "morning"}
                    className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-xl border text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                      targetSession === "morning"
                        ? "bg-amber-50 border-amber-400 ring-1 ring-amber-300 shadow-xs"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Sun
                        className="w-3.5 h-3.5 text-amber-500 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-fluid-xs font-extrabold text-slate-900">
                        Ca Sáng
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      Hiện có: {targetDayMorningStats.orderCount} đơn ·{" "}
                      {targetDayMorningStats.dishCount} món
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTargetSession("afternoon")}
                    aria-pressed={targetSession === "afternoon"}
                    className={`flex flex-col items-start gap-0.5 px-2.5 py-2 rounded-xl border text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      targetSession === "afternoon"
                        ? "bg-indigo-50 border-indigo-400 ring-1 ring-indigo-300 shadow-xs"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <Moon
                        className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-fluid-xs font-extrabold text-slate-900">
                        Ca Chiều
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      Hiện có: {targetDayAfternoonStats.orderCount} đơn ·{" "}
                      {targetDayAfternoonStats.dishCount} món
                    </span>
                  </button>
                </div>
              </div>

              {/* 3. Tóm tắt chuyển & Cảnh báo ghi đè */}
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-2 text-fluid-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {sourceSession === "morning" ? (
                      <Sun
                        className="w-3.5 h-3.5 text-amber-500 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Moon
                        className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-bold text-slate-800 truncate">
                      {getSessionLabel(sourceSession)}{" "}
                      {formatShortDateVN(dateStr)}
                    </span>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500 shrink-0 tabular-nums">
                    {sourceStats.orderCount} đơn · {sourceStats.dishCount} món →
                    trống
                  </span>
                </div>

                <div className="border-t border-slate-200/70" />

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ArrowRight
                      className="w-3.5 h-3.5 text-orange-500 shrink-0"
                      aria-hidden="true"
                    />
                    {targetSession === "morning" ? (
                      <Sun
                        className="w-3.5 h-3.5 text-amber-500 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Moon
                        className="w-3.5 h-3.5 text-indigo-600 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="font-bold text-slate-900 truncate">
                      {getSessionLabel(targetSession)}{" "}
                      {isValidTargetDate ? formatShortDateVN(targetDate) : "..."}
                    </span>
                  </div>
                  <span className="text-[11px] font-extrabold text-orange-700 shrink-0 tabular-nums">
                    nhận {sourceStats.orderCount} đơn · {sourceStats.dishCount}{" "}
                    món
                  </span>
                </div>
              </div>

              {/* Trạng thái kiểm tra / Cảnh báo ghi đè */}
              {!isValidTargetDate ? (
                <div className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-fluid-xs text-red-700 font-semibold">
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>Vui lòng chọn ngày đích hợp lệ.</span>
                </div>
              ) : isSameSlot ? (
                <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-fluid-xs text-amber-800 font-semibold">
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    Ngày và ca đích đang trùng với ca nguồn. Hãy chọn ngày khác
                    hoặc ca khác.
                  </span>
                </div>
              ) : !sourceHasContent ? (
                <div className="flex items-start gap-2 rounded-xl bg-slate-100 border border-slate-200 px-3 py-2 text-fluid-xs text-slate-600 font-semibold">
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5 text-slate-400"
                    aria-hidden="true"
                  />
                  <span>
                    {getSessionLabel(sourceSession)} ngày{" "}
                    {formatShortDateVN(dateStr)} hiện chưa có đơn hay menu nào
                    để chuyển.
                  </span>
                </div>
              ) : targetHasExistingData ? (
                <div className="flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-fluid-xs text-rose-800 leading-relaxed">
                  <AlertTriangle
                    className="w-4 h-4 text-rose-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    <strong className="font-extrabold">Cảnh báo ghi đè:</strong>{" "}
                    {getSessionLabel(targetSession)} ngày{" "}
                    <strong>{formatShortDateVN(targetDate)}</strong> đang có{" "}
                    <strong className="tabular-nums">
                      {targetStats.orderCount} đơn · {targetStats.dishCount} món
                    </strong>
                    . Toàn bộ đơn và menu cũ ở ca đích này sẽ bị{" "}
                    <strong className="font-extrabold">ghi đè</strong>.
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-fluid-xs text-emerald-800 font-semibold">
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    {getSessionLabel(targetSession)} ngày{" "}
                    {formatShortDateVN(targetDate)} hiện đang trống — sẵn sàng
                    chuyển.
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 bg-slate-50/80 border-t border-slate-100 shrink-0">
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
            disabled={!canConfirm}
            className={`px-4 py-2 rounded-xl text-white text-fluid-xs sm:text-sm font-black shadow-sm transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 ${
              !canConfirm
                ? "bg-slate-300 text-slate-100 cursor-not-allowed active:scale-100"
                : mode === "swap"
                  ? "bg-gradient-to-r from-amber-500 to-indigo-600 hover:from-amber-600 hover:to-indigo-700 focus-visible:ring-indigo-500"
                  : targetHasExistingData
                    ? "bg-gradient-to-r from-rose-600 to-orange-600 hover:from-rose-700 hover:to-orange-700 focus-visible:ring-rose-500"
                    : "bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 focus-visible:ring-orange-500"
            }`}
          >
            {mode === "swap"
              ? "OK, Đảo ngay"
              : targetHasExistingData
                ? "Ghi đè & Chuyển"
                : "OK, Chuyển ngay"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
