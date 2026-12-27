"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { useOrder } from "@/context/OrderContext";
import { getTodayString, formatDateVN, formatCurrency } from "@/lib/utils";
import { MAX_ACTIVE_SALES_DAYS } from "@/lib/firestoreSync";
import PushNotificationButton from "@/components/PushNotificationButton";
import {
  Database,
  LogIn,
  LogOut,
  ShieldCheck,
  ChevronDown,
  History,
  Trash2,
  Download,
} from "lucide-react";

export default function Navbar() {
  const pathname = usePathname();
  const { user, isAdmin, isLoggedIn, isAuthLoading, openLoginModal, logout } = useAuth();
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

  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyMenuPos, setHistoryMenuPos] = useState({ top: 0, right: 12 });
  const historyButtonRef = React.useRef<HTMLButtonElement>(null);
  const isToday = selectedDate === getTodayString();

  const placeHistoryMenu = () => {
    const rect = historyButtonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 288;
    const margin = 12;
    const alignRight = window.innerWidth - rect.right;
    const maxRight = Math.max(margin, window.innerWidth - menuWidth - margin);
    setHistoryMenuPos({
      top: rect.bottom + 8,
      right: Math.min(Math.max(margin, alignRight), maxRight),
    });
  };

  useEffect(() => {
    if (!isHistoryOpen) return;
    placeHistoryMenu();
    window.addEventListener("resize", placeHistoryMenu);
    window.addEventListener("scroll", placeHistoryMenu);
    return () => {
      window.removeEventListener("resize", placeHistoryMenu);
      window.removeEventListener("scroll", placeHistoryMenu);
    };
  }, [isHistoryOpen]);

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

  return (
    <header className="sticky top-0 z-40 shrink-0 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-xs">
      <div
        className="max-w-7xl mx-auto overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={isHistoryOpen ? placeHistoryMenu : undefined}
      >
        <div className="w-max min-w-full px-2 sm:px-6 py-1.5 sm:py-2.5 flex items-center justify-between gap-1.5 sm:gap-2">
          {/* Brand & Nav */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link href="/" className="flex items-center gap-2 shrink-0 group">
              <img
                src="/logo.png"
                alt="Nhà Mây - Cloud Order"
                width={44}
                height={44}
                className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-black object-contain shrink-0 shadow-xs border border-slate-900/15 transition-transform group-hover:scale-[1.03]"
              />
            </Link>

            <nav className="flex items-center gap-0.5 sm:gap-1 pl-1.5 sm:pl-2 border-l border-slate-200">
              <Link
                href="/admin"
                className={`px-2 py-1 sm:px-3 sm:py-1.5 rounded-xl text-fluid-xs font-bold transition flex items-center gap-1 ${
                  pathname === "/admin"
                    ? "bg-orange-50 text-orange-700"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>Order</span>
              </Link>

              <Link
                href="/admin/menu"
                className={`px-2 py-1 sm:px-3 sm:py-1.5 rounded-xl text-fluid-xs font-bold transition flex items-center gap-1 sm:gap-1.5 ${
                  pathname === "/admin/menu"
                    ? "bg-orange-50 text-orange-700"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>Menu</span>
              </Link>
              <Link
                href="/admin/invoice"
                className={`px-2 py-1 sm:px-3 sm:py-1.5 rounded-xl text-fluid-xs font-bold transition flex items-center gap-1 sm:gap-1.5 ${
                  pathname === "/admin/invoice"
                    ? "bg-orange-50 text-orange-700"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>Invoice</span>
              </Link>
              <Link
                href="/admin/finance"
                className={`px-2 py-1 sm:px-3 sm:py-1.5 rounded-xl text-fluid-xs font-bold transition flex items-center gap-1 sm:gap-1.5 ${
                  pathname === "/admin/finance"
                    ? "bg-orange-50 text-orange-700"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>Thu chi</span>
              </Link>
            </nav>
          </div>

          {/* Center: Date Picker (ẩn ở trang Thu chi vì trang đã có bộ lọc kỳ riêng) */}
          {pathname !== "/admin/finance" && (
            <div className="flex items-center gap-0.5 sm:gap-1 bg-slate-100 p-0.5 sm:p-1 rounded-xl text-fluid-xs shrink-0">
              <button
                onClick={() => handleDateChange(-1)}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-lg text-slate-700 hover:bg-white transition font-bold"
                title="Ngày trước"
              >
                &larr;
              </button>

              <div className="flex items-center gap-1 px-0.5 sm:px-1 font-bold text-slate-800">
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) =>
                    e.target.value && setSelectedDate(e.target.value)
                  }
                  className="bg-transparent text-fluid-xs font-bold outline-none cursor-pointer"
                />
              </div>

              <button
                onClick={() => handleDateChange(1)}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-lg text-slate-700 hover:bg-white transition font-bold"
                title="Ngày sau"
              >
                &rarr;
              </button>

              {!isToday && (
                <button
                  onClick={() => setSelectedDate(getTodayString())}
                  className="ml-0.5 sm:ml-1 px-1.5 sm:px-2 py-0.5 rounded-lg bg-orange-500 text-white text-fluid-2xs font-bold"
                >
                  Hôm nay
                </button>
              )}
            </div>
          )}

          {/* Right Tools */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PushNotificationButton variant="navbar" />
            {/* Firebase 60-Days Retention Badge & Quick Date Jumper */}
            <div>
              <button
                ref={historyButtonRef}
                onClick={() => {
                  if (isHistoryOpen) {
                    setIsHistoryOpen(false);
                    return;
                  }
                  placeHistoryMenu();
                  setIsHistoryOpen(true);
                }}
                className="px-2 py-1 sm:px-2.5 sm:py-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-fluid-xs font-bold transition flex items-center gap-1 sm:gap-1.5 shadow-xs whitespace-nowrap"
                title={`Lưu trên Firebase - Hiển thị tối đa ${MAX_ACTIVE_SALES_DAYS} ngày có đơn bán`}
              >
                <Database className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-600" />
                <span>{savedDaysCount}/{MAX_ACTIVE_SALES_DAYS} ngày</span>
                <ChevronDown className="w-3 h-3 text-emerald-600" />
              </button>
            </div>

            {/* Auth Button */}
            {isAuthLoading ? (
              <div
                className="w-20 h-7 sm:h-8 rounded-xl bg-slate-100 animate-pulse"
                aria-hidden="true"
              />
            ) : isLoggedIn && user ? (
              <div className="flex items-center gap-1 bg-slate-50 pl-1.5 sm:pl-2 pr-1 py-0.5 sm:py-1 rounded-xl border border-slate-200">
                {isAdmin ? (
                  <span className="text-fluid-2xs sm:text-[0.6875rem] font-black text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-amber-600" />
                    <span>Admin</span>
                  </span>
                ) : (
                  <span className="text-fluid-xs font-medium text-slate-700 max-w-[72px] sm:max-w-[80px] truncate">
                    {user.name || user.phone}
                  </span>
                )}
                <button
                  onClick={logout}
                  className="p-1 text-slate-400 hover:text-red-600 transition"
                  title="Đăng xuất"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={openLoginModal}
                className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-xl bg-slate-900 text-white text-fluid-xs font-bold transition flex items-center gap-1"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Đăng nhập</span>
              </button>
            )}
          </div>
        </div>
      </div>
      {isHistoryOpen &&
        createPortal(
          <div
            className="fixed w-72 bg-white rounded-2xl shadow-xl border border-slate-200 p-2 z-50 text-fluid-xs animate-fadeIn"
            style={{ top: historyMenuPos.top, right: historyMenuPos.right }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-2.5 py-1.5 border-b border-slate-100 mb-1 flex items-center justify-between">
              <span className="font-bold text-slate-800 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-emerald-600" />
                Dữ liệu bán hàng
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleDownloadData}
                  className="p-1 rounded-lg text-emerald-600 hover:bg-emerald-100 transition"
                  title="Tải toàn bộ đơn hàng đang lưu và dữ liệu menu"
                  aria-label="Tải dữ liệu đơn hàng và menu"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
                <span className="text-fluid-2xs bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-full font-bold">
                  {savedDaysCount}/{MAX_ACTIVE_SALES_DAYS}
                </span>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-1">
              {activeSalesDays.length === 0 ? (
                <p className="px-2.5 py-3 text-center text-slate-400 italic">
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
                          ? "bg-orange-50 text-orange-700 font-bold border border-orange-200"
                          : "hover:bg-slate-50 text-slate-700"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(item.date);
                          setIsHistoryOpen(false);
                        }}
                        className="flex-1 text-left flex flex-col min-w-0"
                        title={`Chuyển sang xem ngày ${formatDateVN(item.date)}`}
                      >
                        <span className="font-semibold truncate text-fluid-xs">
                          {formatDateVN(item.date)}
                        </span>
                        <span className="text-fluid-2xs text-slate-600 font-bold tabular-nums">
                          {item.orderCount}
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
                        <span className="px-1 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-fluid-2xs font-bold tabular-nums whitespace-nowrap">
                          {formatCurrency(item.totalRevenue)}
                        </span>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isAdmin) {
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
                          className="rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title={
                            !isAdmin
                              ? "Cần đăng nhập Admin để xóa"
                              : "Xóa dữ liệu ngày này"
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-2 mt-1 border-t border-slate-100 text-fluid-2xs text-slate-400 px-1 leading-tight">
              💡 Chi tiết đơn lưu {MAX_ACTIVE_SALES_DAYS} ngày gần nhất. Trước khi dọn ngày cũ nhất, hệ thống tự động chốt số tổng vào <strong>Sổ cái</strong> &amp; giữ lại đơn chưa trả.
            </div>
          </div>,
          document.body,
        )}
    </header>
  );
}
