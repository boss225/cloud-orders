"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useOrder } from "@/context/OrderContext";
import { getTodayString, formatDateVN, formatCurrency } from "@/lib/utils";
import { MAX_ACTIVE_SALES_DAYS } from "@/lib/firestoreSync";
import PushNotificationButton from "@/components/PushNotificationButton";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Database,
  Download,
  History,
  LogIn,
  LogOut,
  Menu,
  ReceiptText,
  ShieldCheck,
  Trash2,
  UtensilsCrossed,
  Wallet,
  X,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/admin", label: "Order", icon: ClipboardList },
  { href: "/admin/menu", label: "Menu", icon: UtensilsCrossed },
  { href: "/admin/invoice", label: "Invoice", icon: ReceiptText },
  { href: "/admin/finance", label: "Thu chi", icon: Wallet },
] as const;

export default function Navbar() {
  const pathname = usePathname();
  const { user, isAdmin, isLoggedIn, isAuthLoading, openLoginModal, logout } =
    useAuth();
  const {
    selectedDate,
    setSelectedDate,
    activeSalesDays,
    savedDaysCount,
    deleteDailySheet,
    dailySheet,
    dishes,
    allDailySheets,
  } = useOrder();

  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const historyPopoverId = `nav-history-${safeId}`;
  const historyAnchorName = `--nav-history-${safeId}`;
  const drawerId = `mobile-nav-drawer-${safeId}`;

  // Desktop history popover state
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [supportsPopover, setSupportsPopover] = useState(true);

  // Mobile navigation + data drawer state
  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerScrollerRef = useRef<HTMLDivElement>(null);
  const drawerSheetRef = useRef<HTMLDivElement>(null);
  const drawerPhaseRef = useRef<"closed" | "opening" | "open" | "closing">(
    "closed",
  );
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isMobileHistoryExpanded, setIsMobileHistoryExpanded] = useState(false);

  const isToday = selectedDate === getTodayString();
  const currentNavItem =
    NAV_ITEMS.find((item) => item.href === pathname) ?? NAV_ITEMS[0];

  // Fallback positioning for desktop history popover when CSS Anchor Positioning isn't supported
  const positionHistoryFallback = useCallback(() => {
    const triggerEl = historyButtonRef.current;
    const popoverEl = historyPopoverRef.current;
    if (!triggerEl || !popoverEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const gap = 8;
    const margin = 12;
    const popWidth = popRect.width || 304;
    const popHeight = popRect.height || 320;

    let top = triggerRect.bottom + gap;
    if (top + popHeight > window.innerHeight - margin) {
      top = Math.max(margin, triggerRect.top - popHeight - gap);
    }

    const alignLeft = triggerRect.right - popWidth;
    const maxLeft = Math.max(margin, window.innerWidth - popWidth - margin);
    const left = Math.min(Math.max(margin, alignLeft), maxLeft);

    popoverEl.style.position = "fixed";
    popoverEl.style.inset = "auto";
    popoverEl.style.margin = "0";
    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.style.left = `${Math.round(left)}px`;
  }, []);

  const clearHistoryInlinePosition = useCallback(() => {
    const popoverEl = historyPopoverRef.current;
    if (!popoverEl) return;
    popoverEl.style.removeProperty("position");
    popoverEl.style.removeProperty("inset");
    popoverEl.style.removeProperty("margin");
    popoverEl.style.removeProperty("top");
    popoverEl.style.removeProperty("left");
  }, []);

  const closeHistoryPopover = useCallback(() => {
    const popoverEl = historyPopoverRef.current as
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
    setIsHistoryOpen(false);
  }, [supportsPopover]);

  useEffect(() => {
    const hasNativePopover =
      typeof HTMLElement !== "undefined" &&
      Object.hasOwn(HTMLElement.prototype, "popover");
    setSupportsPopover(hasNativePopover);

    const popoverEl = historyPopoverRef.current;
    if (!hasNativePopover || !popoverEl) return;

    const handleToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      const nextOpen =
        toggleEvent.newState === "open" ||
        (toggleEvent.newState === undefined &&
          popoverEl.matches(":popover-open"));
      setIsHistoryOpen(nextOpen);

      const supportsAnchorPos =
        typeof CSS !== "undefined" &&
        typeof CSS.supports === "function" &&
        CSS.supports("position-area: block-end");

      if (!supportsAnchorPos) {
        if (nextOpen) {
          positionHistoryFallback();
        } else {
          clearHistoryInlinePosition();
        }
      }
    };

    popoverEl.addEventListener("toggle", handleToggle);
    return () => {
      popoverEl.removeEventListener("toggle", handleToggle);
    };
  }, [positionHistoryFallback, clearHistoryInlinePosition]);

  // Fallback listeners only when native Popover API is unsupported
  useEffect(() => {
    if (supportsPopover || !isHistoryOpen) return;

    positionHistoryFallback();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !historyButtonRef.current?.contains(target) &&
        !historyPopoverRef.current?.contains(target)
      ) {
        setIsHistoryOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsHistoryOpen(false);
        historyButtonRef.current?.focus();
      }
    };

    window.addEventListener("resize", positionHistoryFallback);
    window.addEventListener("scroll", positionHistoryFallback);
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("resize", positionHistoryFallback);
      window.removeEventListener("scroll", positionHistoryFallback);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      clearHistoryInlinePosition();
    };
  }, [
    supportsPopover,
    isHistoryOpen,
    positionHistoryFallback,
    clearHistoryInlinePosition,
  ]);

  // Mobile drawer open/close helpers
  const openDrawer = useCallback(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    if (!drawer || !scroller || drawer.open) return;

    drawerPhaseRef.current = "opening";
    setIsDrawerOpen(true);
    drawer.showModal();

    // Ensure starting at closed snap stop (scrollLeft = 0) before sliding open
    if (scroller.scrollLeft !== 0) {
      scroller.scrollTo({
        left: 0,
        behavior: "instant" as ScrollBehavior,
      });
    }

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (drawerPhaseRef.current === "opening" && drawer.open) {
          scroller.scrollTo({ left: scroller.scrollWidth, behavior: "auto" });
        }
      });
    });
  }, []);

  const closeDrawer = useCallback((instant = false) => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    if (!drawer || !drawer.open) return;

    if (instant || !scroller) {
      drawerPhaseRef.current = "closed";
      drawer.close();
      setIsDrawerOpen(false);
      return;
    }

    drawerPhaseRef.current = "closing";
    scroller.scrollTo({ left: 0, behavior: "auto" });
  }, []);

  // Wire up mobile drawer IntersectionObserver, backdrop fallback, Escape, and responsive close
  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    const sheet = drawerSheetRef.current;
    if (!drawer || !scroller || !sheet) return;

    const visibleThreshold = Math.min(0.02, 1 / Math.max(window.innerWidth, 320));

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;

        if (entry.intersectionRatio >= 0.95) {
          drawerPhaseRef.current = "open";
          return;
        }

        if (
          entry.intersectionRatio < visibleThreshold &&
          drawer.open &&
          (drawerPhaseRef.current === "open" ||
            drawerPhaseRef.current === "closing")
        ) {
          drawerPhaseRef.current = "closed";
          drawer.close();
          setIsDrawerOpen(false);
        }
      },
      { root: drawer, threshold: [visibleThreshold, 0.95] },
    );
    observer.observe(sheet);

    // Fallback backdrop opacity when scroll-driven animations are not supported
    const supportsScrollTimeline =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("animation-timeline: scroll()");

    const handleScroll = () => {
      const sheetWidth = sheet.offsetWidth;
      if (sheetWidth <= 0) return;
      const ratio = Math.min(1, Math.max(0, scroller.scrollLeft / sheetWidth));
      drawer.style.setProperty("--drawer-backdrop", String(ratio));
    };

    if (!supportsScrollTimeline) {
      scroller.addEventListener("scroll", handleScroll, { passive: true });
    }

    const handleCancel = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeDrawer();
      }
    };

    const handleNativeClose = () => {
      drawerPhaseRef.current = "closed";
      setIsDrawerOpen(false);
    };

    const desktopMql = window.matchMedia("(min-width: 1024px)");
    const handleViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches && drawer.open) {
        closeDrawer(true);
      }
    };

    drawer.addEventListener("cancel", handleCancel);
    drawer.addEventListener("close", handleNativeClose);
    desktopMql.addEventListener("change", handleViewportChange);

    return () => {
      observer.disconnect();
      if (!supportsScrollTimeline) {
        scroller.removeEventListener("scroll", handleScroll);
      }
      drawer.removeEventListener("cancel", handleCancel);
      drawer.removeEventListener("close", handleNativeClose);
      desktopMql.removeEventListener("change", handleViewportChange);
    };
  }, [closeDrawer]);

  // Close overlays on route change
  useEffect(() => {
    closeHistoryPopover();
    closeDrawer(true);
  }, [pathname, closeHistoryPopover, closeDrawer]);

  const handleDateChange = (daysOffset: number) => {
    const [y, m, d] = selectedDate.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    date.setDate(date.getDate() + daysOffset);
    const newY = date.getFullYear();
    const newM = String(date.getMonth() + 1).padStart(2, "0");
    const newD = String(date.getDate()).padStart(2, "0");
    setSelectedDate(`${newY}-${newM}-${newD}`);
  };

  const downloadJson = (data: unknown, fileName: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadData = () => {
    downloadJson(
      allDailySheets
        .filter((sheet) => sheet.orders.length > 0)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(({ date, orders }) => ({ date, orders })),
      "orders-all.json",
    );
    downloadJson(
      {
        date: selectedDate,
        dishes,
        morningDishIds: dailySheet?.morningDishIds ?? dailySheet?.dishIds ?? [],
        afternoonDishIds:
          dailySheet?.afternoonDishIds ?? dailySheet?.dishIds ?? [],
      },
      `menu-${selectedDate}.json`,
    );
  };

  const renderSalesDaysList = (onDaySelected: () => void) => (
    <>
      <div className="max-h-60 overflow-y-auto space-y-1 pr-0.5">
        {activeSalesDays.length === 0 ? (
          <p className="px-2.5 py-4 text-center text-slate-400 italic text-xs">
            Chưa có ngày nào phát sinh đơn
          </p>
        ) : (
          activeSalesDays.map((item) => {
            const isCurrent = item.date === selectedDate;
            return (
              <div
                key={item.date}
                className={`w-full group px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-1.5 transition ${
                  isCurrent
                    ? "bg-orange-50 text-orange-700 font-bold ring-1 ring-orange-200/90"
                    : "hover:bg-slate-50 text-slate-700"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDate(item.date);
                    onDaySelected();
                  }}
                  className="flex-1 text-left flex flex-col min-w-0"
                  title={`Chuyển sang xem ngày ${formatDateVN(item.date)}`}
                >
                  <span className="font-semibold truncate text-xs">
                    {formatDateVN(item.date)}
                  </span>
                  <span className="text-[11px] text-slate-600 font-bold tabular-nums">
                    {item.orderCount} đơn
                    {(item.morningOrderCount !== undefined ||
                      item.afternoonOrderCount !== undefined) && (
                      <span className="text-slate-400 font-normal ml-1">
                        (☀️{item.morningOrderCount || 0} 🌙
                        {item.afternoonOrderCount || 0})
                      </span>
                    )}
                  </span>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[11px] font-bold tabular-nums whitespace-nowrap">
                    {formatCurrency(item.totalRevenue)}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isAdmin) {
                        onDaySelected();
                        openLoginModal();
                        return;
                      }
                      if (
                        confirm(
                          `Bạn có chắc chắn muốn xóa toàn bộ dữ liệu ngày "${formatDateVN(
                            item.date,
                          )}" (${item.orderCount} đơn)?\n\nDữ liệu sẽ bị xóa hoàn toàn khỏi hệ thống.`,
                        )
                      ) {
                        deleteDailySheet(item.date);
                      }
                    }}
                    className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                    title={
                      !isAdmin
                        ? "Cần đăng nhập Admin để xóa"
                        : "Xóa dữ liệu ngày này"
                    }
                    aria-label={`Xóa dữ liệu ngày ${formatDateVN(item.date)}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      <p className="pt-2 mt-2 border-t border-slate-100 text-[11px] text-slate-400 px-1 leading-snug">
        💡 Lưu chi tiết {MAX_ACTIVE_SALES_DAYS} ngày gần nhất. Khi dọn ngày cũ,
        hệ thống tự chốt số tổng vào{" "}
        <strong className="text-slate-500">Sổ cái</strong> &amp; giữ đơn chưa
        trả.
      </p>
    </>
  );

  const nativeHistoryTriggerAttrs = supportsPopover
    ? ({ popovertarget: historyPopoverId } as Record<string, string>)
    : {};
  const nativeHistoryPopoverAttrs = supportsPopover
    ? ({ popover: "auto" } as Record<string, string>)
    : {};

  return (
    <header className="sticky top-0 z-40 shrink-0 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
      <div className="max-w-7xl mx-auto px-2.5 sm:px-4 lg:px-6 h-12 lg:h-14 flex items-center justify-between gap-2 lg:gap-4">
        {/* Left: Brand + Desktop Navigation */}
        <div className="flex items-center gap-2 lg:gap-3 shrink-0 min-w-0">
          <Link
            href="/"
            className="flex items-center gap-2 shrink-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 rounded-xl"
            aria-label="Nhà Mây - Trang chủ"
          >
            <img
              src="/logo.png"
              alt="Nhà Mây - Cloud Order"
              width={36}
              height={36}
              className="w-8 h-8 lg:w-9 lg:h-9 rounded-xl bg-black object-contain shrink-0 border border-slate-900/15 transition-transform group-hover:scale-[1.03]"
            />
          </Link>

          {/* Mobile current page label when date picker is hidden (Finance) */}
          {pathname === "/admin/finance" && (
            <span className="lg:hidden text-sm font-extrabold text-slate-900 truncate">
              {currentNavItem.label}
            </span>
          )}

          {/* Desktop Segmented Navigation */}
          <nav
            aria-label="Điều hướng chính"
            className="hidden lg:flex items-center gap-0.5 bg-slate-100/90 p-1 rounded-xl border border-slate-200/70"
          >
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const isActive = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={isActive ? "page" : undefined}
                  className={`h-7 px-2.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                    isActive
                      ? "bg-white text-orange-700 shadow-sm ring-1 ring-slate-200/80"
                      : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? "text-orange-600" : "text-slate-400"
                    }`}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Center: Date Picker (ẩn ở trang Thu chi vì trang đã có bộ lọc kỳ riêng) */}
        {pathname !== "/admin/finance" && (
          <div className="flex items-center justify-center min-w-0 flex-1 lg:flex-initial">
            <div className="inline-flex items-center gap-0.5 bg-slate-100/90 border border-slate-200/70 p-0.5 rounded-xl h-8 lg:h-9 max-w-full">
              <button
                type="button"
                onClick={() => handleDateChange(-1)}
                className="w-7 h-7 lg:w-8 lg:h-8 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-white active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                title="Ngày trước"
                aria-label="Ngày trước"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>

              <input
                type="date"
                aria-label="Chọn ngày xem đơn"
                value={selectedDate}
                onChange={(e) =>
                  e.target.value && setSelectedDate(e.target.value)
                }
                className="bg-transparent text-xs lg:text-[13px] font-bold text-slate-800 tabular-nums outline-none cursor-pointer px-0.5 lg:px-1 min-w-0 max-w-[8.25rem] sm:max-w-none"
              />

              <button
                type="button"
                onClick={() => handleDateChange(1)}
                className="w-7 h-7 lg:w-8 lg:h-8 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-white active:scale-95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                title="Ngày sau"
                aria-label="Ngày sau"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>

              {!isToday && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(getTodayString())}
                  className="ml-0.5 px-1.5 sm:px-2 h-6 lg:h-7 shrink-0 rounded-lg bg-orange-500 hover:bg-orange-600 active:scale-95 text-white text-[11px] font-bold transition whitespace-nowrap shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  Hôm nay
                </button>
              )}
            </div>
          </div>
        )}

        {/* Right: Notification + Desktop Tools / Mobile Menu Button */}
        <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
          <PushNotificationButton variant="navbar" />

          {/* Desktop Only: Data retention popover trigger + Auth */}
          <div className="hidden lg:flex items-center gap-2">
            <button
              ref={historyButtonRef}
              type="button"
              {...nativeHistoryTriggerAttrs}
              aria-expanded={isHistoryOpen}
              aria-controls={historyPopoverId}
              style={{ anchorName: historyAnchorName } as React.CSSProperties}
              onClick={() => {
                if (!supportsPopover) {
                  setIsHistoryOpen((prev) => !prev);
                }
              }}
              className={`h-9 px-2.5 rounded-xl border text-xs font-bold transition inline-flex items-center gap-1.5 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                isHistoryOpen
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-slate-200/90 bg-white hover:bg-slate-50 hover:border-emerald-300/80 text-slate-700"
              }`}
              title={`Lưu trên Firebase - Hiển thị tối đa ${MAX_ACTIVE_SALES_DAYS} ngày có đơn bán`}
            >
              <Database
                className="w-3.5 h-3.5 text-emerald-600 shrink-0"
                aria-hidden="true"
              />
              <span className="tabular-nums">
                {savedDaysCount}/{MAX_ACTIVE_SALES_DAYS} ngày
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                  isHistoryOpen ? "rotate-180 text-emerald-600" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            <div
              ref={historyPopoverRef}
              id={historyPopoverId}
              {...nativeHistoryPopoverAttrs}
              data-fallback-open={
                !supportsPopover && isHistoryOpen ? "true" : undefined
              }
              style={
                {
                  positionAnchor: historyAnchorName,
                  ...(supportsPopover ? {} : { zIndex: 60 }),
                } as React.CSSProperties
              }
              onClick={(e) => e.stopPropagation()}
              className={`nav-history-popover ${
                !supportsPopover && !isHistoryOpen ? "hidden" : ""
              }`}
            >
              <div className="nav-history-popover-panel w-80 bg-white rounded-2xl shadow-xl border border-slate-200/90 p-2.5 text-xs">
                <div className="px-2 py-1.5 border-b border-slate-100 mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <History
                      className="w-3.5 h-3.5 text-emerald-600"
                      aria-hidden="true"
                    />
                    Dữ liệu bán hàng
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadData}
                      className="p-1 rounded-lg text-emerald-600 hover:bg-emerald-50 transition"
                      title="Tải toàn bộ đơn hàng đang lưu và dữ liệu menu"
                      aria-label="Tải dữ liệu đơn hàng và menu"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="text-[11px] bg-emerald-50 text-emerald-700 border border-emerald-200/80 px-1.5 py-0.5 rounded-full font-bold tabular-nums">
                      {savedDaysCount}/{MAX_ACTIVE_SALES_DAYS}
                    </span>
                  </div>
                </div>

                {renderSalesDaysList(closeHistoryPopover)}
              </div>
            </div>

            {isAuthLoading ? (
              <div
                className="w-24 h-9 rounded-xl bg-slate-100 animate-pulse"
                aria-hidden="true"
              />
            ) : isLoggedIn && user ? (
              <div className="h-9 inline-flex items-center gap-1.5 bg-white border border-slate-200/90 pl-2.5 pr-1 rounded-xl">
                {isAdmin ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-800">
                    <ShieldCheck
                      className="w-3.5 h-3.5 text-amber-600 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Admin</span>
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-slate-700 max-w-[84px] truncate">
                    {user.name || user.phone}
                  </span>
                )}
                <span
                  className="w-px h-4 bg-slate-200"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  onClick={logout}
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                  title="Đăng xuất"
                  aria-label="Đăng xuất"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openLoginModal}
                className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition inline-flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Đăng nhập</span>
              </button>
            )}
          </div>

          {/* Mobile Only: Single icon trigger for Pages + Data Days + Account */}
          <button
            type="button"
            onClick={openDrawer}
            aria-label="Mở menu trang và dữ liệu ngày"
            aria-expanded={isDrawerOpen}
            aria-controls={drawerId}
            className="lg:hidden w-8 h-8 rounded-xl border border-slate-200/90 bg-white hover:bg-slate-50 active:scale-95 text-slate-700 inline-flex items-center justify-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            <Menu className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Mobile Navigation & Data Drawer (modal <dialog> + scroll-snap swipe to close) */}
      <dialog
        ref={drawerRef}
        id={drawerId}
        className="nav-drawer lg:hidden"
        aria-label="Menu điều hướng và dữ liệu ngày"
        onClick={(e) => {
          if (
            drawerSheetRef.current &&
            !drawerSheetRef.current.contains(e.target as Node)
          ) {
            closeDrawer();
          }
        }}
      >
        <div ref={drawerScrollerRef} className="nav-drawer-scroller">
          <div ref={drawerSheetRef} className="nav-drawer-sheet">
            {/* Drawer Header */}
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/logo.png"
                  alt=""
                  width={32}
                  height={32}
                  className="w-8 h-8 rounded-xl bg-black object-contain shrink-0 border border-slate-900/15"
                />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-slate-900 leading-tight truncate">
                    Nhà Mây
                  </p>
                  <p className="text-[11px] font-medium text-slate-500 leading-tight truncate">
                    Đang xem: {currentNavItem.label}
                  </p>
                </div>
              </div>
              <button
                type="button"
                autoFocus
                onClick={() => closeDrawer()}
                aria-label="Đóng menu"
                className="w-8 h-8 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center justify-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Drawer Body: Pages + Data Days */}
            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
              {/* Pages Navigation */}
              <nav aria-label="Các trang quản lý">
                <p className="px-2 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Trang
                </p>
                <ul className="space-y-1">
                  {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                    const isActive = pathname === href;
                    return (
                      <li key={href}>
                        <Link
                          href={href}
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => closeDrawer()}
                          className={`w-full px-3 py-2.5 rounded-xl text-sm font-bold transition flex items-center justify-between gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                            isActive
                              ? "bg-orange-50 text-orange-700 ring-1 ring-orange-200/80"
                              : "text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <span
                              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center ${
                                isActive
                                  ? "bg-orange-500 text-white shadow-sm"
                                  : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <span>{label}</span>
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full bg-orange-100 text-orange-700">
                              Hiện tại
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>

              {/* Data Retention ("Dữ liệu ngày") */}
              <section
                aria-label="Dữ liệu bán hàng theo ngày"
                className="pt-3 border-t border-slate-100"
              >
                <div className="flex items-center justify-between px-2 pb-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Dữ liệu ngày
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadData}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 px-2 py-0.5 rounded-lg hover:bg-emerald-50 transition"
                    title="Tải toàn bộ đơn hàng đang lưu và dữ liệu menu"
                  >
                    <Download className="w-3 h-3" aria-hidden="true" />
                    <span>Sao lưu</span>
                  </button>
                </div>

                <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/40 overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={isMobileHistoryExpanded}
                    onClick={() => setIsMobileHistoryExpanded((prev) => !prev)}
                    className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-emerald-50/80 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 inline-flex items-center justify-center shrink-0">
                        <Database className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-extrabold text-emerald-950 tabular-nums">
                          {savedDaysCount}/{MAX_ACTIVE_SALES_DAYS} ngày đã lưu
                        </span>
                        <span className="block text-[11px] text-emerald-700/80 truncate">
                          Chọn nhanh ngày có đơn bán
                        </span>
                      </span>
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 text-emerald-700 shrink-0 transition-transform ${
                        isMobileHistoryExpanded ? "rotate-180" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {isMobileHistoryExpanded && (
                    <div className="bg-white border-t border-emerald-200/70 p-2">
                      {renderSalesDaysList(() => closeDrawer())}
                    </div>
                  )}
                </div>
              </section>
            </div>

            {/* Drawer Footer: Account / Auth */}
            <div className="shrink-0 border-t border-slate-100 bg-slate-50/70 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
              {isAuthLoading ? (
                <div
                  className="h-9 rounded-xl bg-slate-200/70 animate-pulse"
                  aria-hidden="true"
                />
              ) : isLoggedIn && user ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isAdmin ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-900 bg-amber-100/90 border border-amber-200/80 px-2.5 py-1 rounded-lg">
                        <ShieldCheck
                          className="w-3.5 h-3.5 text-amber-600"
                          aria-hidden="true"
                        />
                        <span>Admin</span>
                      </span>
                    ) : (
                      <span className="text-xs font-bold text-slate-700 truncate">
                        {user.name || user.phone}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeDrawer(true);
                      logout();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-xs font-bold text-slate-600 transition"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Đăng xuất</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    closeDrawer(true);
                    openLoginModal();
                  }}
                  className="w-full h-9 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition inline-flex items-center justify-center gap-1.5"
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Đăng nhập</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </dialog>
    </header>
  );
}
