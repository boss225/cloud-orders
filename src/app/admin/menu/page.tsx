"use client";

import React, { useState, useEffect } from "react";
import { useOrder } from "@/context/OrderContext";
import { useAuth } from "@/context/AuthContext";
import { Dish, MenuSession } from "@/types";
import { formatCurrency, formatDateVN } from "@/lib/utils";
import {
  UtensilsCrossed,
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  Circle,
  Calendar,
  ShieldCheck,
  Lock,
  Save,
  X,
  Search,
  BookOpen,
  Sun,
  Moon,
  Copy,
  ListChecks,
  ListX,
} from "lucide-react";
import Link from "next/link";

function removeVietnameseTones(str?: string | null): string {
  if (!str) return "";
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export default function MenuManagementPage() {
  const {
    dishes = [],
    dailySheet,
    selectedDate,
    selectedSession,
    setSelectedSession,
    isLoading,
    loadError,
    retryLoad,
    addOrUpdateDish,
    deleteDish,
    toggleDishInDailyMenu,
    setDailyMenuColumns,
    copyMenuSession,
  } = useOrder();
  const { isAdmin, isLoggedIn, openLoginModal } = useAuth();

  const [activeMenuTab, setActiveMenuTab] = useState<MenuSession>(
    selectedSession || "morning",
  );

  // Đồng bộ tab menu khi selectedSession từ context thay đổi (ví dụ: tự động sang ca chiều sau 13h)
  useEffect(() => {
    if (selectedSession) {
      setActiveMenuTab(selectedSession);
    }
  }, [selectedSession]);
  const [isDishModalOpen, setIsDishModalOpen] = useState(false);
  const [editingDish, setEditingDish] = useState<Dish | null>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");

  // Form states for Add / Edit dish
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [price, setPrice] = useState<number>(20000);
  const [description, setDescription] = useState("");

  const morningDishIds =
    dailySheet?.morningDishIds ?? dailySheet?.dishIds ?? [];
  const afternoonDishIds =
    dailySheet?.afternoonDishIds ?? dailySheet?.dishIds ?? [];
  const currentTabDishIds =
    activeMenuTab === "morning" ? morningDishIds : afternoonDishIds;

  // Filter dishes by search term (name & shortName, accent-insensitive)
  const filteredDishes = (dishes || []).filter((dish) => {
    if (!dish) return false;
    if (!searchQuery.trim()) return true;
    const term = searchQuery.trim().toLowerCase();
    const normalizedTerm = removeVietnameseTones(term);

    const dishName = (dish.name || "").toLowerCase();
    const dishShort = (dish.shortName || "").toLowerCase();
    const normalizedName = removeVietnameseTones(dishName);
    const normalizedShort = removeVietnameseTones(dishShort);

    return (
      dishName.includes(term) ||
      dishShort.includes(term) ||
      normalizedName.includes(normalizedTerm) ||
      normalizedShort.includes(normalizedTerm)
    );
  });

  const handleOpenAdd = () => {
    setEditingDish(null);
    setName("");
    setShortName("");
    setPrice(20000);
    setDescription("");
    setIsDishModalOpen(true);
  };

  const handleOpenEdit = (dish: Dish) => {
    setEditingDish(dish);
    setName(dish.name);
    setShortName(dish.shortName);
    setPrice(dish.price || 0);
    setDescription(dish.description || "");
    setIsDishModalOpen(true);
  };

  const handleSaveDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !shortName.trim()) return;

    const dishData: Dish = {
      id: editingDish ? editingDish.id : `dish-${Date.now()}`,
      name: name.trim(),
      shortName: shortName.trim(),
      price: Number(price) || 0,
      description: description.trim(),
      isAvailable: true,
      orderIndex: editingDish?.orderIndex || dishes.length + 1,
    };

    await addOrUpdateDish(dishData);
    setIsDishModalOpen(false);
  };

  const handleSelectAllInTab = () => {
    if (searchQuery.trim()) {
      const filteredIds = filteredDishes.map((d) => d.id);
      const combined = Array.from(
        new Set([...currentTabDishIds, ...filteredIds]),
      );
      setDailyMenuColumns(combined, activeMenuTab);
    } else {
      const allIds = dishes.map((d) => d.id);
      setDailyMenuColumns(allIds, activeMenuTab);
    }
  };

  const handleDeselectAllInTab = () => {
    if (searchQuery.trim()) {
      const filteredIdSet = new Set(filteredDishes.map((d) => d.id));
      setDailyMenuColumns(
        currentTabDishIds.filter((id) => !filteredIdSet.has(id)),
        activeMenuTab,
      );
    } else {
      setDailyMenuColumns([], activeMenuTab);
    }
  };

  const handleCopyMenu = () => {
    const fromTab = activeMenuTab === "morning" ? "afternoon" : "morning";
    const fromName = fromTab === "morning" ? "Sáng" : "Chiều";
    const toName = activeMenuTab === "morning" ? "Sáng" : "Chiều";
    if (
      confirm(
        `Bạn có muốn sao chép toàn bộ món từ ${fromName} sang ${toName} ngày ${formatDateVN(
          selectedDate,
        )}?`,
      )
    ) {
      copyMenuSession(fromTab, activeMenuTab);
    }
  };

  const handleSwitchTab = (tab: MenuSession) => {
    setActiveMenuTab(tab);
    setSelectedSession(tab);
  };

  const isMorningTab = activeMenuTab === "morning";

  return (
    <div className="max-w-6xl mx-auto px-2.5 sm:px-6 py-3 sm:py-6 space-y-3 sm:space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-sm">
        <div className="flex items-center gap-2.5 sm:gap-3.5">
          <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-orange-500 to-amber-500 text-white flex items-center justify-center shadow-md shadow-orange-500/20 shrink-0">
            <UtensilsCrossed className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className="text-fluid-xl font-bold text-slate-900">
              Cài Đặt Menu
            </h1>
            <p className="text-fluid-xs text-slate-500">
              <strong className="text-amber-600">Sáng</strong> và{" "}
              <strong className="text-indigo-600">Chiều</strong> ngày{" "}
              <span className="font-semibold text-slate-800">
                {formatDateVN(selectedDate)}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <Link
            href="/admin"
            className="px-3 py-1.5 sm:px-4 sm:py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-fluid-xs font-semibold transition flex items-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Quay lại Order</span>
          </Link>

          {isAdmin ? (
            <button
              onClick={handleOpenAdd}
              className="px-3 py-1.5 sm:px-4 sm:py-2 bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-600 hover:to-amber-600 text-white rounded-xl text-fluid-xs font-bold shadow-sm transition flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>Thêm món mới</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Daily Selection Control Section */}
      <div className="bg-white p-3 sm:p-5 rounded-2xl border border-slate-200/80 shadow-sm space-y-3 sm:space-y-4">
        {/* BIG TABS: Switch between Menu Sáng & Menu Chiều */}
        <div className="p-1 sm:p-1.5 bg-slate-100 rounded-xl sm:rounded-2xl border border-slate-200/90 grid grid-cols-2 sm:flex gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => handleSwitchTab("morning")}
            className={`flex-1 py-2 px-2.5 sm:py-3 sm:px-4 rounded-xl font-black text-fluid-sm transition-all flex items-center justify-center gap-1.5 sm:gap-2.5 ${
              isMorningTab
                ? "bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-orange-500/25"
                : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
            }`}
          >
            <Sun
              className={`w-4 h-4 sm:w-5 sm:h-5 ${isMorningTab ? "text-amber-100 animate-spin-slow" : "text-amber-500"}`}
            />
            <span>Sáng</span>
            <span
              className={`px-1.5 sm:px-2 py-0.5 rounded-full text-fluid-2xs sm:text-xs font-black ${
                isMorningTab
                  ? "bg-white/25 text-white"
                  : "bg-slate-200 text-slate-700"
              }`}
            >
              {morningDishIds.length} món
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchTab("afternoon")}
            className={`flex-1 py-2 px-1 sm:py-3 sm:px-4 rounded-xl font-black text-fluid-sm transition-all flex items-center justify-center gap-1.5 sm:gap-2.5 ${
              !isMorningTab
                ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/25"
                : "text-slate-600 hover:text-slate-900 hover:bg-white/70"
            }`}
          >
            <Moon
              className={`w-4 h-4 sm:w-5 sm:h-5 ${!isMorningTab ? "text-indigo-200" : "text-indigo-500"}`}
            />
            <span>Chiều</span>
            <span
              className={`px-1.5 sm:px-2 py-0.5 rounded-full text-fluid-2xs sm:text-xs font-black ${
                !isMorningTab
                  ? "bg-white/25 text-white"
                  : "bg-slate-200 text-slate-700"
              }`}
            >
              {afternoonDishIds.length} món
            </span>
          </button>
        </div>

        {/* Toolbar of the active tab */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 sm:pb-3 pt-0.5 sm:pt-1">
          <div>
            <h2 className="text-fluid-base font-bold text-slate-900 flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="flex items-center gap-1.5">
                {isMorningTab ? (
                  <Sun className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-500" />
                ) : (
                  <Moon className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-600" />
                )}
                <span>{formatDateVN(selectedDate)}</span>
              </span>
              <span
                className={`text-fluid-xs px-2 sm:px-2.5 py-0.5 rounded-full font-black ${
                  isMorningTab
                    ? "bg-amber-100 text-amber-800 border border-amber-300"
                    : "bg-indigo-100 text-indigo-800 border border-indigo-300"
                }`}
              >
                {currentTabDishIds.length} món
              </span>
            </h2>
            <p className="text-fluid-xs text-slate-500 mt-0.5">
              Bật/Tắt các món xuất hiện trên cột đơn{" "}
              {isMorningTab ? "Sáng" : "Chiều"}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
            {/* Search Input */}
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm món theo tên..."
                className="w-full pl-8 pr-7 py-1.5 text-fluid-xs bg-slate-50 hover:bg-slate-100/60 focus:bg-white border border-slate-200 focus:border-orange-500 focus:ring-1 focus:ring-orange-200 rounded-xl outline-none transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 rounded-full"
                  title="Xóa tìm kiếm"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Quick Copy button between Sáng and Chiều */}
            <button
              onClick={isAdmin ? handleCopyMenu : openLoginModal}
              disabled={!isAdmin}
              className={`px-2.5 sm:px-3 py-1.5 text-fluid-xs font-bold rounded-xl transition flex items-center gap-1 sm:gap-1.5 ${
                !isAdmin
                  ? "opacity-40 cursor-not-allowed bg-slate-100 text-slate-400"
                  : isMorningTab
                    ? "text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200"
                    : "text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200"
              }`}
              title={
                !isAdmin
                  ? "Cần đăng nhập Admin"
                  : isMorningTab
                    ? "Sao chép danh sách món từ Chiều sang Sáng"
                    : "Sao chép danh sách món từ Sáng sang Chiều"
              }
            >
              <Copy className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span>{isMorningTab ? "Lấy từ Chiều" : "Lấy từ Sáng"}</span>
            </button>

            <button
              type="button"
              onClick={isAdmin ? handleSelectAllInTab : openLoginModal}
              disabled={!isAdmin}
              aria-label="Chọn tất cả"
              className={`p-1.5 sm:p-2 rounded-xl transition flex items-center justify-center shrink-0 ${
                !isAdmin
                  ? "opacity-40 cursor-not-allowed bg-slate-100 text-slate-400"
                  : "text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 active:scale-95"
              }`}
              title="Chọn tất cả món cho ngày này"
            >
              <ListChecks className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={isAdmin ? handleDeselectAllInTab : openLoginModal}
              disabled={!isAdmin}
              aria-label="Bỏ chọn tất cả"
              className={`p-1.5 sm:p-2 rounded-xl transition flex items-center justify-center shrink-0 ${
                !isAdmin
                  ? "opacity-40 cursor-not-allowed bg-slate-100 text-slate-400"
                  : "text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 active:scale-95"
              }`}
              title="Bỏ chọn tất cả món cho ngày này"
            >
              <ListX className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dishes Cards Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3.5">
          {isLoading && dishes.length === 0 ? (
            <div className="col-span-full py-10 sm:py-12 text-center text-slate-400">
              <div className="inline-block w-7 h-7 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mb-2" />
              <p className="text-fluid-xs font-bold text-slate-600">
                Đang tải danh sách món...
              </p>
            </div>
          ) : loadError && dishes.length === 0 ? (
            <div className="col-span-full py-10 sm:py-12 text-center space-y-2.5">
              <p className="text-fluid-sm font-bold text-red-700">
                Không tải được danh sách món từ Firebase
              </p>
              <p className="text-fluid-xs text-slate-500">{loadError}</p>
              <button
                type="button"
                onClick={retryLoad}
                className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-fluid-xs font-bold shadow-sm transition"
              >
                Thử tải lại
              </button>
            </div>
          ) : filteredDishes.length === 0 ? (
            <div className="col-span-full py-10 sm:py-12 text-center text-slate-400">
              <p className="text-fluid-sm font-medium">
                Không tìm thấy món nào phù hợp với &quot;{searchQuery}&quot;
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="mt-2 text-fluid-xs font-semibold text-orange-600 hover:underline"
              >
                Xóa tìm kiếm
              </button>
            </div>
          ) : (
            filteredDishes.map((dish) => {
              const isSelectedInActiveTab = currentTabDishIds.includes(dish.id);
              const isInMorning = morningDishIds.includes(dish.id);
              const isInAfternoon = afternoonDishIds.includes(dish.id);

              return (
                <div
                  key={dish.id}
                  onClick={() => {
                    if (!isAdmin) {
                      openLoginModal();
                      return;
                    }
                    toggleDishInDailyMenu(dish.id, activeMenuTab);
                  }}
                  className={`relative p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border transition-all ${
                    !isAdmin ? "cursor-not-allowed" : "cursor-pointer"
                  } ${
                    isSelectedInActiveTab
                      ? isMorningTab
                        ? "bg-amber-50/70 border-amber-400 ring-2 ring-amber-400/40 shadow-xs"
                        : "bg-indigo-50/70 border-indigo-400 ring-2 ring-indigo-400/40 shadow-xs"
                      : "bg-white border-slate-200 opacity-60 hover:opacity-100"
                  }`}
                  title={
                    !isAdmin
                      ? "Vui lòng đăng nhập Admin để bật/tắt món"
                      : `Bấm để ${isSelectedInActiveTab ? "tắt" : "bật"} món "${dish.name}" trong ${isMorningTab ? "Sáng" : "Chiều"}`
                  }
                >
                  {/* Header with Short Name pill */}
                  <div className="flex items-start justify-between gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      <span
                        className={`w-7 h-7 sm:w-8 sm:h-8 shrink-0 rounded-lg sm:rounded-xl text-white font-black text-fluid-xs sm:text-sm flex items-center justify-center shadow-xs ${
                          isMorningTab ? "bg-orange-500" : "bg-indigo-600"
                        }`}
                      >
                        {dish.shortName}
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-bold text-fluid-sm text-slate-900 line-clamp-1">
                          {dish.name}
                        </h3>
                        <span className="text-fluid-xs font-semibold text-orange-600">
                          {formatCurrency(dish.price || 0)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {isSelectedInActiveTab ? (
                        <CheckCircle2
                          className={`w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0 ${
                            isMorningTab ? "text-amber-600" : "text-indigo-600"
                          }`}
                        />
                      ) : (
                        <Circle className="w-4 h-4 sm:w-5 sm:h-5 text-slate-300 flex-shrink-0" />
                      )}
                    </div>
                  </div>

                  {/* Multi-Shift Indicator Badges: Hiển thị món này đang bán ca nào */}
                  <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 mb-1.5 sm:mb-2">
                    <span
                      className={`px-1.5 sm:px-2 py-0.5 rounded-lg text-fluid-2xs font-bold transition flex items-center gap-0.5 sm:gap-1 ${
                        isInMorning
                          ? "bg-amber-100 text-amber-800 border border-amber-300"
                          : "bg-slate-100 text-slate-400 opacity-50"
                      }`}
                    >
                      <span>☀️ Sáng</span>
                      {isInMorning && <span>✓</span>}
                    </span>

                    <span
                      className={`px-1.5 sm:px-2 py-0.5 rounded-lg text-fluid-2xs font-bold transition flex items-center gap-0.5 sm:gap-1 ${
                        isInAfternoon
                          ? "bg-indigo-100 text-indigo-800 border border-indigo-300"
                          : "bg-slate-100 text-slate-400 opacity-50"
                      }`}
                    >
                      <span>🌙 Chiều</span>
                      {isInAfternoon && <span>✓</span>}
                    </span>
                  </div>

                  {dish.description && (
                    <p className="text-fluid-2xs sm:text-[0.6875rem] text-slate-500 line-clamp-2 mb-1.5 sm:mb-2">
                      {dish.description}
                    </p>
                  )}

                  {/* Status bar */}
                  <div className="pt-1.5 sm:pt-2 border-t border-slate-100 flex items-center justify-between gap-1 text-fluid-2xs sm:text-[0.6875rem]">
                    <span
                      className={`font-semibold truncate ${
                        isSelectedInActiveTab
                          ? isMorningTab
                            ? "text-amber-700"
                            : "text-indigo-700"
                          : "text-slate-400"
                      }`}
                    >
                      {isSelectedInActiveTab
                        ? `✓ Mở bán ${isMorningTab ? "Sáng" : "Chiều"}`
                        : `✕ Tạm ẩn ${isMorningTab ? "Sáng" : "Chiều"}`}
                    </span>

                    {isAdmin ? (
                      <div
                        className="flex items-center gap-0.5 sm:gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => handleOpenEdit(dish)}
                          className="p-1 rounded text-slate-400 hover:text-orange-600 hover:bg-orange-50 transition"
                          title="Sửa thông tin món"
                        >
                          <Edit2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            if (
                              confirm(
                                `Bạn có chắc muốn xóa món "${dish.name}" khỏi hệ thống?`,
                              )
                            ) {
                              deleteDish(dish.id);
                            }
                          }}
                          className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title="Xóa món"
                        >
                          <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div
                        className="flex items-center gap-0.5 sm:gap-1 opacity-25 cursor-not-allowed shrink-0"
                        title="Cần đăng nhập Admin để sửa/xóa"
                      >
                        <Edit2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400" />
                        <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Dish Add/Edit Modal */}
      {isDishModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <div
            className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-4 py-3 sm:px-6 sm:py-4 bg-gradient-to-r from-orange-50 to-amber-50 border-b border-orange-200/60 flex items-center justify-between">
              <h3 className="text-fluid-lg font-bold text-slate-900">
                {editingDish ? "Sửa Món Ăn" : "Thêm Món Ăn Mới"}
              </h3>
              <button
                onClick={() => setIsDishModalOpen(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-white/80 transition"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* Modal Form */}
            <form
              onSubmit={handleSaveDish}
              className="p-4 sm:p-6 space-y-3 sm:space-y-4 text-fluid-sm"
            >
              <div>
                <label className="block text-fluid-xs font-semibold text-slate-700 mb-1">
                  Tên đầy đủ của món <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ví dụ: Bánh Mì Bò, Bánh Hoa Cúc..."
                  required
                  autoFocus
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-1 focus:ring-orange-200 outline-none text-fluid-sm font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="block text-fluid-xs font-semibold text-slate-700 mb-1">
                    Tên viết tắt (Cột sổ){" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={shortName}
                    onChange={(e) => setShortName(e.target.value)}
                    placeholder="Ví dụ: Bò, Quế, Cúc..."
                    required
                    maxLength={10}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-1 focus:ring-orange-200 outline-none text-fluid-sm font-black text-red-700"
                  />
                  <span className="text-fluid-2xs text-slate-400 mt-0.5 block">
                    Hiện trên đầu cột bảng
                  </span>
                </div>

                <div>
                  <label className="block text-fluid-xs font-semibold text-slate-700 mb-1">
                    Đơn giá (VND)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={price}
                    onChange={(e) => setPrice(Number(e.target.value))}
                    placeholder="25000"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-1 focus:ring-orange-200 outline-none text-fluid-sm font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-fluid-xs font-semibold text-slate-700 mb-1">
                  Mô tả / Lưu ý món (Không bắt buộc)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ví dụ: Bánh ngọt nhân phô mai hoặc sốt bơ..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-orange-500 focus:ring-1 focus:ring-orange-200 outline-none text-fluid-sm resize-none"
                />
              </div>

              <div className="pt-2.5 sm:pt-3 border-t border-slate-200 flex items-center justify-end gap-2 sm:gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsDishModalOpen(false)}
                  className="px-3.5 py-2 sm:px-4 text-fluid-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 sm:px-5 sm:py-2.5 text-fluid-xs font-bold text-white bg-orange-600 hover:bg-orange-700 rounded-xl shadow transition flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span>{editingDish ? "Cập nhật món" : "Thêm vào Menu"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
