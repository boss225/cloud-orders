"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { ActiveSalesDayInfo } from "@/context/OrderContext";
import { formatCurrency, formatDateVN, getTodayString } from "@/lib/utils";

interface DatePickerCalendarProps {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  activeSalesDays: ActiveSalesDayInfo[];
}

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const;
const MONTH_SHORT_LABELS = [
  "Thg 1",
  "Thg 2",
  "Thg 3",
  "Thg 4",
  "Thg 5",
  "Thg 6",
  "Thg 7",
  "Thg 8",
  "Thg 9",
  "Thg 10",
  "Thg 11",
  "Thg 12",
] as const;

interface CalendarDayCell {
  dateStr: string;
  day: number;
  month: number;
  year: number;
  isCurrentMonth: boolean;
}

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const parts = dateStr.split("-").map(Number);
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return { year: parts[0], month: parts[1] - 1, day: parts[2] };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
}

function toDateStr(year: number, monthIndex: number, day: number): string {
  const normalized = new Date(year, monthIndex, day);
  const y = normalized.getFullYear();
  const m = String(normalized.getMonth() + 1).padStart(2, "0");
  const d = String(normalized.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function shiftDateStr(dateStr: string, daysOffset: number): string {
  const { year, month, day } = parseDateParts(dateStr);
  return toDateStr(year, month, day + daysOffset);
}

function formatDisplayDate(dateStr: string): string {
  const { year, month, day } = parseDateParts(dateStr);
  const dd = String(day).padStart(2, "0");
  const mm = String(month + 1).padStart(2, "0");
  return `${dd}/${mm}/${year}`;
}

function buildMonthGrid(year: number, monthIndex: number): CalendarDayCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  // Monday = 0, ..., Sunday = 6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const cells: CalendarDayCell[] = [];

  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(year, monthIndex, 1 - startOffset + i);
    const cellYear = cellDate.getFullYear();
    const cellMonth = cellDate.getMonth();
    const cellDay = cellDate.getDate();
    cells.push({
      dateStr: toDateStr(cellYear, cellMonth, cellDay),
      day: cellDay,
      month: cellMonth,
      year: cellYear,
      isCurrentMonth: cellYear === year && cellMonth === monthIndex,
    });
  }
  return cells;
}

export default function DatePickerCalendar({
  selectedDate,
  onSelectDate,
  activeSalesDays,
}: DatePickerCalendarProps) {
  const pathname = usePathname();
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const popoverId = `nav-calendar-${safeId}`;
  const anchorName = `--nav-calendar-${safeId}`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const pendingFocusDateRef = useRef<string | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [supportsPopover, setSupportsPopover] = useState(true);
  const [viewMode, setViewMode] = useState<"days" | "months">("days");
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const initialParts = parseDateParts(selectedDate);
  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month);

  const todayStr = getTodayString();

  // Map YYYY-MM-DD -> sales info (only days with orders)
  const salesByDate = useMemo(() => {
    const map = new Map<string, ActiveSalesDayInfo>();
    for (const item of activeSalesDays) {
      if (item.orderCount > 0) {
        map.set(item.date, item);
      }
    }
    return map;
  }, [activeSalesDays]);

  // Count how many order days exist per YYYY-MM for quick month badges
  const orderDaysByMonth = useMemo(() => {
    const counts = new Map<string, number>();
    salesByDate.forEach((_info, dateStr) => {
      const ym = dateStr.slice(0, 7);
      counts.set(ym, (counts.get(ym) || 0) + 1);
    });
    return counts;
  }, [salesByDate]);

  const currentMonthKey = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;
  const currentMonthOrderDaysCount = orderDaysByMonth.get(currentMonthKey) || 0;

  const calendarCells = useMemo(
    () => buildMonthGrid(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  const previewDate = hoveredDate || selectedDate;
  const previewInfo = salesByDate.get(previewDate);

  const syncViewToDate = useCallback((dateStr: string) => {
    const { year, month } = parseDateParts(dateStr);
    setViewYear(year);
    setViewMonth(month);
    setViewMode("days");
    setHoveredDate(null);
  }, []);

  const positionFallback = useCallback(() => {
    const triggerEl = triggerRef.current;
    const popoverEl = popoverRef.current;
    if (!triggerEl || !popoverEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const gap = 8;
    const margin = 8;
    const popWidth = popRect.width || Math.min(304, window.innerWidth - margin * 2);
    const popHeight = popRect.height || 360;

    let top = triggerRect.bottom + gap;
    if (top + popHeight > window.innerHeight - margin) {
      top = Math.max(margin, triggerRect.top - popHeight - gap);
    }

    const centeredLeft = triggerRect.left + triggerRect.width / 2 - popWidth / 2;
    const maxLeft = Math.max(margin, window.innerWidth - popWidth - margin);
    const left = Math.min(Math.max(margin, centeredLeft), maxLeft);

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

  const closePopover = useCallback(
    (restoreFocus = false) => {
      const popoverEl = popoverRef.current as
        | (HTMLDivElement & { hidePopover?: () => void })
        | null;
      if (
        supportsPopover &&
        popoverEl &&
        typeof popoverEl.hidePopover === "function"
      ) {
        try {
          if (popoverEl.matches(":popover-open")) {
            popoverEl.hidePopover();
          }
        } catch {
          // Ignore if already closed
        }
      }
      setIsOpen(false);
      setHoveredDate(null);
      if (restoreFocus) {
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus();
        });
      }
    },
    [supportsPopover],
  );

  // Sync calendar view whenever popover opens
  useEffect(() => {
    if (isOpen) {
      syncViewToDate(selectedDate);
    }
  }, [isOpen, selectedDate, syncViewToDate]);

  // Move focus to a newly navigated day after month change via keyboard
  useEffect(() => {
    const targetDate = pendingFocusDateRef.current;
    if (!targetDate || !isOpen || viewMode !== "days") return;
    pendingFocusDateRef.current = null;
    const btn = popoverRef.current?.querySelector<HTMLButtonElement>(
      `button[data-date="${targetDate}"]`,
    );
    btn?.focus();
  }, [viewYear, viewMonth, isOpen, viewMode]);

  // Wire up native Popover toggle events & anchor fallback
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
        (toggleEvent.newState === undefined && popoverEl.matches(":popover-open"));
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

  // Reposition on viewport resize/scroll when using JS positioning fallback
  useEffect(() => {
    if (!isOpen) return;
    const supportsAnchorPos =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("position-area: block-end");
    if (supportsPopover && supportsAnchorPos) return;

    positionFallback();
    window.addEventListener("resize", positionFallback);
    window.addEventListener("scroll", positionFallback, true);
    return () => {
      window.removeEventListener("resize", positionFallback);
      window.removeEventListener("scroll", positionFallback, true);
    };
  }, [isOpen, supportsPopover, positionFallback]);

  // Light-dismiss + Escape fallback only when native Popover API is unsupported
  useEffect(() => {
    if (supportsPopover || !isOpen) return;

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
  }, [supportsPopover, isOpen, clearInlinePosition]);

  // Close calendar when navigating between routes
  useEffect(() => {
    closePopover(false);
  }, [pathname, closePopover]);

  const handleSelectDay = (dateStr: string) => {
    onSelectDate(dateStr);
    closePopover(true);
  };

  const handleStepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const handleDayKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    dateStr: string,
  ) => {
    let targetDate: string | null = null;
    if (event.key === "ArrowLeft") targetDate = shiftDateStr(dateStr, -1);
    else if (event.key === "ArrowRight") targetDate = shiftDateStr(dateStr, 1);
    else if (event.key === "ArrowUp") targetDate = shiftDateStr(dateStr, -7);
    else if (event.key === "ArrowDown") targetDate = shiftDateStr(dateStr, 7);
    else if (event.key === "PageUp") {
      const { year, month, day } = parseDateParts(dateStr);
      const maxDay = new Date(year, month, 0).getDate();
      targetDate = toDateStr(year, month - 1, Math.min(day, maxDay));
    } else if (event.key === "PageDown") {
      const { year, month, day } = parseDateParts(dateStr);
      const maxDay = new Date(year, month + 2, 0).getDate();
      targetDate = toDateStr(year, month + 1, Math.min(day, maxDay));
    }

    if (!targetDate) return;
    event.preventDefault();

    const { year, month } = parseDateParts(targetDate);
    if (year !== viewYear || month !== viewMonth) {
      pendingFocusDateRef.current = targetDate;
      setViewYear(year);
      setViewMonth(month);
    } else {
      const btn = popoverRef.current?.querySelector<HTMLButtonElement>(
        `button[data-date="${targetDate}"]`,
      );
      btn?.focus();
    }
  };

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
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-label={`Chọn ngày xem đơn, hiện tại ${formatDisplayDate(selectedDate)}`}
        style={{ anchorName } as React.CSSProperties}
        onClick={() => {
          if (!supportsPopover) {
            setIsOpen((prev) => !prev);
          }
        }}
        className={`h-7 lg:h-8 px-1.5 lg:px-2 rounded-lg inline-flex items-center gap-1.5 text-xs lg:text-[13px] font-bold tabular-nums whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
          isOpen
            ? "bg-white text-orange-700 shadow-sm ring-1 ring-orange-200/90"
            : "text-slate-800 hover:bg-white/80"
        }`}
      >
        <span>{formatDisplayDate(selectedDate)}</span>
        <Calendar
          className={`w-3.5 h-3.5 shrink-0 ${
            isOpen ? "text-orange-600" : "text-slate-500"
          }`}
          aria-hidden="true"
        />
      </button>

      <div
        ref={popoverRef}
        id={popoverId}
        role="dialog"
        aria-label="Lịch chọn ngày"
        {...nativePopoverAttrs}
        data-fallback-open={!supportsPopover && isOpen ? "true" : undefined}
        style={
          {
            positionAnchor: anchorName,
            ...(supportsPopover ? {} : { zIndex: 60 }),
          } as React.CSSProperties
        }
        onClick={(e) => e.stopPropagation()}
        className={`nav-calendar-popover ${
          !supportsPopover && !isOpen ? "hidden" : ""
        }`}
      >
        <div className="nav-calendar-popover-panel w-[19rem] max-w-[calc(100vw-1rem)] bg-white rounded-2xl shadow-xl border border-slate-200/90 p-3 text-xs select-none">
          {/* Calendar Header */}
          <div className="flex items-center justify-between gap-1 mb-2.5">
            <button
              type="button"
              onClick={() =>
                viewMode === "days"
                  ? handleStepMonth(-1)
                  : setViewYear((y) => y - 1)
              }
              className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              aria-label={viewMode === "days" ? "Tháng trước" : "Năm trước"}
              title={viewMode === "days" ? "Tháng trước" : "Năm trước"}
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() =>
                setViewMode((mode) => (mode === "days" ? "months" : "days"))
              }
              className="px-2.5 h-8 rounded-xl inline-flex items-center gap-1 text-[13px] font-extrabold text-slate-900 hover:bg-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              aria-label={
                viewMode === "days"
                  ? `Đang xem Tháng ${viewMonth + 1}, ${viewYear}. Bấm để chọn nhanh tháng`
                  : `Đang chọn tháng của năm ${viewYear}. Bấm để quay lại lịch ngày`
              }
            >
              <span>
                {viewMode === "days"
                  ? `Tháng ${viewMonth + 1}, ${viewYear}`
                  : `Năm ${viewYear}`}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-500 transition-transform ${
                  viewMode === "months" ? "rotate-180 text-orange-600" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() =>
                viewMode === "days"
                  ? handleStepMonth(1)
                  : setViewYear((y) => y + 1)
              }
              className="w-8 h-8 rounded-xl inline-flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              aria-label={viewMode === "days" ? "Tháng sau" : "Năm sau"}
              title={viewMode === "days" ? "Tháng sau" : "Năm sau"}
            >
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {viewMode === "months" ? (
            /* Quick Month Selector */
            <div className="grid grid-cols-3 gap-1.5 py-1">
              {MONTH_SHORT_LABELS.map((label, idx) => {
                const ymKey = `${viewYear}-${String(idx + 1).padStart(2, "0")}`;
                const orderDays = orderDaysByMonth.get(ymKey) || 0;
                const isViewingMonth = idx === viewMonth;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setViewMonth(idx);
                      setViewMode("days");
                    }}
                    className={`h-10 rounded-xl flex flex-col items-center justify-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                      isViewingMonth
                        ? "bg-orange-500 text-white font-extrabold shadow-sm"
                        : orderDays > 0
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-300/90 font-bold hover:bg-emerald-100"
                          : "text-slate-700 font-semibold hover:bg-slate-100"
                    }`}
                  >
                    <span className="text-xs leading-tight">{label}</span>
                    {orderDays > 0 && (
                      <span
                        className={`text-[10px] leading-tight tabular-nums ${
                          isViewingMonth ? "text-orange-100" : "text-emerald-600"
                        }`}
                      >
                        {orderDays} ngày
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              {/* Weekday Header */}
              <div
                className="grid grid-cols-7 gap-1 mb-1 text-center"
                aria-hidden="true"
              >
                {WEEKDAYS.map((wd, idx) => (
                  <span
                    key={wd}
                    className={`h-6 inline-flex items-center justify-center text-[11px] font-bold ${
                      idx === 6 ? "text-orange-600/80" : "text-slate-400"
                    }`}
                  >
                    {wd}
                  </span>
                ))}
              </div>

              {/* Days Grid */}
              <div
                className="grid grid-cols-7 gap-1"
                onMouseLeave={() => setHoveredDate(null)}
              >
                {calendarCells.map((cell) => {
                  const salesInfo = salesByDate.get(cell.dateStr);
                  const hasOrders = Boolean(salesInfo);
                  const isSelected = cell.dateStr === selectedDate;
                  const isToday = cell.dateStr === todayStr;

                  let cellClasses = "";
                  if (isSelected) {
                    cellClasses = hasOrders
                      ? "bg-orange-500 text-white font-extrabold shadow-sm ring-2 ring-emerald-300 ring-offset-1"
                      : "bg-orange-500 text-white font-extrabold shadow-sm";
                  } else if (hasOrders) {
                    if (cell.isCurrentMonth) {
                      cellClasses = isToday
                        ? "bg-emerald-50 text-emerald-900 border border-emerald-400 ring-2 ring-orange-300 font-extrabold hover:bg-emerald-100"
                        : "bg-emerald-50 text-emerald-800 border border-emerald-300/90 font-bold hover:bg-emerald-100 hover:border-emerald-400";
                    } else {
                      cellClasses =
                        "bg-emerald-50/50 text-emerald-700/60 border border-emerald-200/70 font-semibold hover:bg-emerald-50 hover:text-emerald-800";
                    }
                  } else if (isToday) {
                    cellClasses =
                      "text-orange-600 font-extrabold ring-1 ring-inset ring-orange-400 hover:bg-orange-50";
                  } else if (cell.isCurrentMonth) {
                    cellClasses =
                      "text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-900";
                  } else {
                    cellClasses =
                      "text-slate-300 font-normal hover:bg-slate-50 hover:text-slate-500";
                  }

                  const dayTooltip = hasOrders && salesInfo
                    ? `${formatDateVN(cell.dateStr)} • ${salesInfo.orderCount} đơn (${formatCurrency(salesInfo.totalRevenue)})`
                    : formatDateVN(cell.dateStr);

                  const dayAriaLabel = hasOrders && salesInfo
                    ? `${formatDateVN(cell.dateStr)}, có ${salesInfo.orderCount} đơn hàng`
                    : formatDateVN(cell.dateStr);

                  return (
                    <button
                      key={cell.dateStr}
                      type="button"
                      data-date={cell.dateStr}
                      onClick={() => handleSelectDay(cell.dateStr)}
                      onMouseEnter={() => setHoveredDate(cell.dateStr)}
                      onFocus={() => setHoveredDate(cell.dateStr)}
                      onKeyDown={(e) => handleDayKeyDown(e, cell.dateStr)}
                      aria-label={dayAriaLabel}
                      aria-pressed={isSelected}
                      aria-current={isToday ? "date" : undefined}
                      title={dayTooltip}
                      className={`w-9 h-9 mx-auto rounded-full inline-flex items-center justify-center text-xs tabular-nums transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${cellClasses}`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* Compact Preview Strip */}
          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] min-h-[1.375rem]">
            <span className="text-slate-500 font-medium tabular-nums truncate">
              {formatDisplayDate(previewDate)}
            </span>
            {previewInfo ? (
              <span className="font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                {previewInfo.orderCount} đơn · {formatCurrency(previewInfo.totalRevenue)}
              </span>
            ) : (
              <span className="text-slate-400 italic whitespace-nowrap">
                Chưa có đơn
              </span>
            )}
          </div>

          {/* Footer: Legend + Today Quick Action */}
          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <span
                className="w-3.5 h-3.5 rounded-full bg-emerald-50 border border-emerald-300/90 inline-block shrink-0"
                aria-hidden="true"
              />
              <span>
                Có đơn
                {currentMonthOrderDaysCount > 0 && (
                  <strong className="ml-1 text-emerald-700 tabular-nums">
                    ({currentMonthOrderDaysCount})
                  </strong>
                )}
              </span>
            </div>

            <button
              type="button"
              onClick={() => handleSelectDay(todayStr)}
              className="px-2.5 py-1 rounded-lg bg-orange-50 hover:bg-orange-100 text-orange-700 font-bold text-[11px] transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            >
              Hôm nay
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
