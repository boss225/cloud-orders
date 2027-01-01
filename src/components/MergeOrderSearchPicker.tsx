"use client";

import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Archive, Check, ChevronDown, Layers, Plus, Search, X } from "lucide-react";
import { formatQuantity } from "@/lib/utils";
import { filterMergeableOrders, MergeableOrderItem } from "@/lib/mergedBill";

const plainVnd = (amount: number) => Math.round(amount).toLocaleString("vi-VN");

function formatShortDM(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr;
  const [, m, d] = dateStr.split("-");
  return `${d}/${m}`;
}

interface DropdownStyle {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
  placement: "bottom" | "top";
}

interface StartMergeProps {
  mode: "start-merge";
  availableOrders: MergeableOrderItem[];
  referenceOrder?: { id?: string; customerName?: string; roomOrAddress?: string } | null;
  anchorContainerRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  onConfirmMerge: (selectedOrders: MergeableOrderItem[]) => void;
}

interface AddMoreProps {
  mode: "add-more";
  availableOrders: MergeableOrderItem[];
  referenceOrder?: { id?: string; customerName?: string; roomOrAddress?: string } | null;
  anchorContainerRef?: React.RefObject<HTMLElement | null>;
  className?: string;
  onAddOrders: (selectedOrders: MergeableOrderItem[]) => void;
}

type Props = StartMergeProps | AddMoreProps;

export default function MergeOrderSearchPicker(props: Props) {
  const { mode, availableOrders, referenceOrder, anchorContainerRef, className } = props;
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [dropdownStyle, setDropdownStyle] = useState<DropdownStyle | null>(null);

  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const referenceKey = `${referenceOrder?.id || ""}|${referenceOrder?.roomOrAddress || ""}|${referenceOrder?.customerName || ""}`;

  // Reset khi chuyển sang đơn khác
  useEffect(() => {
    setQuery("");
    setIsOpen(false);
    setSelectedIds(new Set());
  }, [referenceKey]);

  // Prune selectedIds nếu đơn đã bị xoá hoặc vừa thanh toán
  useEffect(() => {
    const valid = new Set(availableOrders.map((o) => o.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of Array.from(prev)) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [availableOrders]);

  const updateDropdownPosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const containerRect = anchorContainerRef?.current?.getBoundingClientRect() ?? triggerRect;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const gap = 6;
    const margin = 12;

    // Nếu thanh tìm kiếm đã cuộn khuất khỏi khung nhìn thì đóng dropdown
    if (triggerRect.bottom < 0 || triggerRect.top > viewportHeight) {
      setIsOpen(false);
      return;
    }

    const width = Math.min(containerRect.width, viewportWidth - margin * 2);
    const left = Math.max(margin, Math.min(containerRect.left, viewportWidth - width - margin));
    const spaceBelow = viewportHeight - triggerRect.bottom - margin - gap;
    const spaceAbove = triggerRect.top - margin - gap;

    const openBelow = spaceBelow >= 230 || spaceBelow >= spaceAbove;
    if (openBelow) {
      setDropdownStyle({
        left,
        width,
        top: triggerRect.bottom + gap,
        maxHeight: Math.max(160, Math.min(340, spaceBelow)),
        placement: "bottom",
      });
    } else {
      setDropdownStyle({
        left,
        width,
        bottom: window.innerHeight - triggerRect.top + gap,
        maxHeight: Math.max(160, Math.min(340, spaceAbove)),
        placement: "top",
      });
    }
  }, [anchorContainerRef]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setDropdownStyle(null);
      return;
    }
    updateDropdownPosition();
  }, [isOpen, updateDropdownPosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsOpen(false);
        inputRef.current?.blur();
      }
    };

    const handleViewportUpdate = (event?: Event) => {
      if (event?.type === "scroll" && panelRef.current?.contains(event.target as Node)) {
        return;
      }
      updateDropdownPosition();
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
  }, [isOpen, updateDropdownPosition]);

  const filteredOrders = useMemo(
    () => filterMergeableOrders(availableOrders, deferredQuery, referenceOrder),
    [availableOrders, deferredQuery, referenceOrder],
  );

  const selectedOrders = useMemo(
    () => availableOrders.filter((o) => selectedIds.has(o.id)),
    [availableOrders, selectedIds],
  );

  const selectedTotal = useMemo(
    () => selectedOrders.reduce((sum, o) => sum + o.totalAmount, 0),
    [selectedOrders],
  );

  if (availableOrders.length === 0) return null;

  const toggleSelect = (orderId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const handleSubmitSelected = () => {
    if (selectedOrders.length === 0) return;
    if (mode === "start-merge") {
      props.onConfirmMerge(selectedOrders);
    } else {
      props.onAddOrders(selectedOrders);
    }
    setSelectedIds(new Set());
    setQuery("");
    setIsOpen(false);
  };

  const placeholder =
    mode === "start-merge"
      ? `Tìm đơn để gộp (${availableOrders.length} đơn chưa trả)...`
      : `Tìm thêm đơn (${availableOrders.length})...`;

  const dropdownPanel =
    isOpen && dropdownStyle && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label="Danh sách đơn đã giao chưa trả để gộp"
            style={{
              position: "fixed",
              left: dropdownStyle.left,
              width: dropdownStyle.width,
              ...(dropdownStyle.top !== undefined ? { top: dropdownStyle.top } : {}),
              ...(dropdownStyle.bottom !== undefined ? { bottom: dropdownStyle.bottom } : {}),
              maxHeight: dropdownStyle.maxHeight,
            }}
            onClick={(e) => e.stopPropagation()}
            className="z-[85] flex flex-col overflow-hidden rounded-xl border border-orange-200 bg-white shadow-2xl shadow-slate-900/20 ring-1 ring-slate-900/5 animate-fadeIn"
          >
            {/* Scrollable results area */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {filteredOrders.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-slate-400">
                  Không tìm thấy đơn đã giao chưa trả nào khớp &ldquo;{query.trim()}&rdquo;
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filteredOrders.slice(0, 40).map((ord) => {
                    const checked = selectedIds.has(ord.id);
                    const title =
                      [ord.roomOrAddress, ord.customerName].filter(Boolean).join(" · ") ||
                      `Đơn #${ord.stt}`;
                    const itemsText = ord.lines
                      .map((l) => `${l.shortName} x${formatQuantity(l.qty)}`)
                      .join(", ");

                    return (
                      <div
                        key={`${ord.source}-${ord.id}`}
                        className={`flex items-center gap-2 px-2.5 py-2 transition-colors ${
                          checked ? "bg-orange-50/80" : "hover:bg-slate-50"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSelect(ord.id)}
                          className="flex min-w-0 flex-1 items-start gap-2 text-left touch-manipulation"
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border-[1.75px] transition ${
                              checked
                                ? "border-orange-600 bg-orange-600 text-white"
                                : "border-slate-300 bg-white"
                            }`}
                          >
                            {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1 min-w-0 flex-wrap">
                                <span className="truncate max-w-[160px] text-xs font-extrabold text-slate-900">
                                  {title}
                                </span>
                                <span className="rounded bg-slate-100 px-1 py-[1px] text-[10px] font-bold text-slate-600 tabular-nums whitespace-nowrap">
                                  {formatShortDM(ord.date)}·
                                  {ord.session === "afternoon" ? "🌙" : "☀️"}
                                </span>
                                {ord.source === "archived" && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-purple-50 px-1 py-[1px] text-[10px] font-bold text-purple-700">
                                    <Archive className="h-2.5 w-2.5" />
                                    &gt;60d
                                  </span>
                                )}
                              </div>
                              <span className="shrink-0 text-xs font-extrabold tabular-nums text-amber-700">
                                {plainVnd(ord.totalAmount)} ₫
                              </span>
                            </div>
                            {itemsText && (
                              <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                {itemsText}
                              </p>
                            )}
                          </div>
                        </button>

                        {mode === "add-more" && !checked && (
                          <button
                            type="button"
                            onClick={() => {
                              props.onAddOrders([ord]);
                            }}
                            className="shrink-0 inline-flex items-center justify-center rounded-lg bg-orange-50 p-1.5 text-orange-700 border border-orange-200 hover:bg-orange-100 active:scale-95 transition"
                            title="Thêm đơn này vào bill gộp ngay"
                            aria-label={`Thêm đơn ${title} vào bill gộp`}
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {filteredOrders.length > 40 && (
                    <div className="px-3 py-1.5 text-center text-[11px] text-slate-400">
                      Còn {filteredOrders.length - 40} đơn nữa — gõ thêm từ khoá để lọc nhanh
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Sticky footer action bar inside dropdown */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/95 px-2.5 py-2">
              <span className="min-w-0 truncate text-[11px] font-semibold text-slate-600 tabular-nums">
                {selectedOrders.length > 0 ? (
                  <>
                    Đã chọn <strong className="text-slate-900">+{selectedOrders.length} đơn</strong> (
                    <strong className="text-orange-700">+{plainVnd(selectedTotal)} ₫</strong>)
                  </>
                ) : (
                  "Tick các đơn muốn gộp (chỉ hiện đơn đã giao)"
                )}
              </span>
              <button
                type="button"
                disabled={selectedOrders.length === 0}
                onClick={handleSubmitSelected}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-orange-600 px-2.5 py-1.5 text-[11px] font-black text-white shadow-2xs hover:bg-orange-700 active:scale-95 disabled:opacity-40 transition"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {mode === "start-merge"
                    ? `Gộp ${selectedOrders.length + 1} đơn · 1 QR`
                    : `Thêm ${selectedOrders.length} đơn`}
                </span>
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div
      ref={triggerRef}
      className={`${className ?? "mx-auto w-full max-w-[430px]"} rounded-xl border transition-colors ${
        isOpen
          ? "border-orange-400 bg-white ring-2 ring-orange-200/70"
          : "border-orange-200/90 bg-orange-50/55 hover:border-orange-300"
      }`}
    >
      {/* Fixed-height Search Trigger Bar (never shifts layout) */}
      <div className="flex h-9 items-center gap-1.5 px-2.5">
        <Search className="h-3.5 w-3.5 shrink-0 text-orange-600" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          placeholder={placeholder}
          aria-label="Tìm đơn đã giao chưa trả để gộp"
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          className="min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-800 placeholder:text-slate-500 outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            className="rounded-md p-0.5 text-slate-400 hover:bg-orange-100 hover:text-slate-700 transition"
            aria-label="Xoá từ khoá tìm kiếm"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {selectedOrders.length > 0 && !isOpen && (
          <span className="shrink-0 rounded-full bg-orange-600 px-1.5 py-0.5 text-[10px] font-black text-white tabular-nums">
            +{selectedOrders.length}
          </span>
        )}
        <button
          type="button"
          onClick={() => {
            setIsOpen((prev) => {
              const next = !prev;
              if (next) {
                window.requestAnimationFrame(() => inputRef.current?.focus());
              }
              return next;
            });
          }}
          aria-label={isOpen ? "Đóng danh sách chọn đơn" : "Mở danh sách chọn đơn"}
          className={`shrink-0 inline-flex h-6 w-6 items-center justify-center rounded-lg transition ${
            isOpen
              ? "bg-orange-100 text-orange-700"
              : "bg-orange-100/80 text-orange-700 hover:bg-orange-200/80"
          }`}
        >
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-150 ${
              isOpen ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {dropdownPanel}
    </div>
  );
}
