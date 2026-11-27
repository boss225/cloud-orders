'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useOrder } from '@/context/OrderContext';
import { useAuth } from '@/context/AuthContext';
import { Dish, OrderRow } from '@/types';
import {
  formatCurrency,
  roundQuantity,
  formatQuantity,
  isValidQuantityDraft,
  parseQuantityInput,
} from '@/lib/utils';
import { 
  Check, 
  Trash2, 
  Edit, 
  Search, 
  Plus, 
  Minus,
  X,
  Lock,
  Sun,
  Moon,
  ChefHat
} from 'lucide-react';

interface Props {
  onEditRow: (row: OrderRow) => void;
  onAddNew: () => void;
  onOpenKitchenSummary: () => void;
  scrollToOrderId?: string | null;
  onScrolledToOrder?: () => void;
}

interface EditableQuantityCellProps {
  orderId: string;
  dish: Dish;
  qty: number;
  isAdmin: boolean;
  isLoggedIn: boolean;
  isDelivered: boolean;
  onChangeQty: (rowId: string, dishId: string, qty: number) => void;
  onRequireLogin: () => void;
}

function EditableQuantityCell({
  orderId,
  dish,
  qty,
  isAdmin,
  isLoggedIn,
  isDelivered,
  onChangeQty,
  onRequireLogin,
}: EditableQuantityCellProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayQty = formatQuantity(qty);

  const commitDraft = (rawValue: string) => {
    const parsed = parseQuantityInput(rawValue);
    setDraft(null);
    if (parsed !== null && parsed !== roundQuantity(qty)) {
      onChangeQty(orderId, dish.id, parsed);
    }
  };

  return (
    <td className="py-0.5 sm:py-1 px-0.5 text-center border-b border-r border-slate-200 relative group/cell select-none">
      {/* Trạng thái bình thường: hiển thị số to hoặc dấu chấm (chỉ ẩn khi hover/focus nếu đơn chưa giao) */}
      <div
        className={`relative py-0.5 sm:py-1 flex items-center justify-center min-h-[26px] sm:min-h-[34px] ${
          isDelivered ? '' : 'group-hover/cell:hidden group-focus-within/cell:hidden'
        }`}
      >
        {qty > 0 ? (
          <span className="text-fluid-lg font-black text-red-700">
            {displayQty}
          </span>
        ) : (
          <span className="text-slate-300 text-fluid-2xs sm:text-xs">•</span>
        )}
      </div>

      {/* Trạng thái khi Rê chuột / Focus: ẨN KHI ĐÃ GIAO, CHỈ KÍCH HOẠT KHI LÀ ADMIN */}
      {!isDelivered && (isAdmin ? (
        <div
          className="absolute inset-0 bg-white rounded hidden group-hover/cell:flex group-focus-within/cell:flex flex-col items-center justify-center p-0.5 shadow-xs border border-orange-200 z-10 animate-fadeIn"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Ô nhập trực tiếp số lượng (hỗ trợ số thập phân như 0.5) */}
          <input
            type="text"
            inputMode="decimal"
            aria-label={`Số lượng ${dish.name}`}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="done"
            value={draft !== null ? draft : displayQty}
            onFocus={(e) => {
              setDraft(qty > 0 ? displayQty : '');
              e.target.select();
            }}
            onChange={(e) => {
              if (!isValidQuantityDraft(e.target.value)) return;
              setDraft(e.target.value);
            }}
            onBlur={(e) => commitDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setDraft(null);
                e.currentTarget.blur();
              }
            }}
            className="w-10 sm:w-12 min-h-[1.25rem] sm:min-h-[1rem] text-center text-fluid-xs font-black text-red-700 leading-tight bg-orange-50/70 rounded border border-orange-200 focus:border-orange-500 focus:bg-white outline-none focus-visible:ring-1 focus-visible:ring-orange-500"
            title="Nhập số lượng (vd: 0.5)"
          />

          {/* Hai nút trừ và cộng */}
          <div className="flex items-center gap-1 mt-0.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setDraft(null);
                onChangeQty(orderId, dish.id, roundQuantity(Math.max(0, qty - 1)));
              }}
              disabled={qty === 0}
              className={`w-5 min-h-[1rem] rounded flex items-center justify-center font-black text-fluid-xs transition active:scale-90 ${
                qty > 0
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                  : 'bg-slate-50 text-slate-300 cursor-not-allowed'
              }`}
              title="Giảm 1"
              aria-label={`Giảm 1 ${dish.name}`}
            >
              -
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setDraft(null);
                onChangeQty(orderId, dish.id, roundQuantity(qty + 1));
              }}
              className="w-5 min-h-[1rem] rounded bg-orange-500 hover:bg-orange-600 active:scale-90 text-white font-black text-fluid-xs flex items-center justify-center transition shadow-xs"
              title="Tăng 1"
              aria-label={`Tăng 1 ${dish.name}`}
            >
              +
            </button>
          </div>
        </div>
      ) : (
        <div
          onClick={onRequireLogin}
          className="absolute inset-0 bg-slate-50/95 rounded hidden group-hover/cell:flex items-center justify-center p-0.5 shadow-xs border border-slate-200 z-10 cursor-pointer"
          title={!isLoggedIn ? 'Bấm để đăng nhập Admin' : 'Chỉ tài khoản Admin mới có quyền cộng/trừ món'}
        >
          <Lock className="w-3.5 h-3.5 text-slate-400" />
        </div>
      ))}
    </td>
  );
}

export default function OrderSheetTable({
  onEditRow,
  onOpenKitchenSummary,
  scrollToOrderId,
  onScrolledToOrder,
}: Props) {
  const { 
    dailySheet, 
    activeDishes, 
    sessionOrders,
    morningOrders,
    afternoonOrders,
    selectedSession,
    setSelectedSession,
    quickChangeCell, 
    toggleRowDelivered,
    deleteOrderRow 
  } = useOrder();

  const { isLoggedIn, isAdmin, openLoginModal } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const tableContainerRef = useRef<HTMLDivElement>(null);

  // Lọc danh sách đơn thuộc ca hiện tại
  const filteredOrders = sessionOrders.filter(order => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      (order.roomOrAddress || '').toLowerCase().includes(term) ||
      (order.customerName || '').toLowerCase().includes(term) ||
      (order.extraNote || '').toLowerCase().includes(term) ||
      String(order.stt).includes(term)
    );
  });

  const hasTargetInSession = Boolean(
    scrollToOrderId && sessionOrders.some(order => order.id === scrollToOrderId)
  );
  const hasTargetInFiltered = Boolean(
    scrollToOrderId && filteredOrders.some(order => order.id === scrollToOrderId)
  );

  // Tự động cuộn xuống cuối bảng sau khi tạo đơn mới thành công
  useEffect(() => {
    if (!scrollToOrderId || !hasTargetInSession) return;

    if (!hasTargetInFiltered) {
      if (searchTerm) {
        setSearchTerm('');
      }
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      const container = tableContainerRef.current;
      if (container) {
        const prefersReducedMotion = window.matchMedia(
          '(prefers-reduced-motion: reduce)'
        ).matches;
        container.scrollTo({
          top: container.scrollHeight,
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
        });
      }
      onScrolledToOrder?.();
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [
    scrollToOrderId,
    hasTargetInSession,
    hasTargetInFiltered,
    searchTerm,
    onScrolledToOrder,
  ]);

  if (!dailySheet) {
    return (
      <div className="py-12 sm:py-16 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
        <div className="inline-block w-7 h-7 sm:w-8 sm:h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mb-2"></div>
        <p className="text-fluid-xs font-bold text-slate-600">Đang tải dữ liệu Sheet Order...</p>
      </div>
    );
  }

  // Tính tổng số lượng từng cột cho ca hiện tại
  const columnTotals: Record<string, number> = {};
  activeDishes.forEach(d => {
    columnTotals[d.id] = 0;
  });

  sessionOrders.forEach(order => {
    Object.entries(order.items).forEach(([dishId, qty]) => {
      const cleanQty = roundQuantity(Number(qty));
      if (cleanQty > 0 && columnTotals[dishId] !== undefined) {
        columnTotals[dishId] = roundQuantity(columnTotals[dishId] + cleanQty);
      }
    });
  });

  const isMorning = selectedSession === 'morning';

  return (
    <div className="flex-1 flex flex-col min-h-0 space-y-1.5 sm:space-y-2.5">
      {/* Top Bar: Session Switcher (Ca Sáng / Ca Chiều) & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5 sm:gap-2 shrink-0">
        {/* Session Switcher Tabs (Ca Sáng / Ca Chiều) */}
        <div className="flex items-center bg-slate-200/80 rounded-xl sm:rounded-2xl border border-slate-300/80 shadow-xs">
          <button
            type="button"
            onClick={() => setSelectedSession('morning')}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 sm:gap-2 px-2 py-1 sm:p-1 rounded-xl text-fluid-xs sm:text-sm font-black transition-all ${
              isMorning
                ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-md shadow-orange-500/30'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <Sun className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isMorning ? 'text-amber-100 animate-spin-slow' : 'text-amber-500'}`} />
            <span>Sáng</span>
            <span className={`px-1.5 sm:px-2 py-0.5 rounded-full text-fluid-2xs sm:text-xs font-black ${
              isMorning 
                ? 'bg-white/25 text-white' 
                : 'bg-slate-300 text-slate-700'
            }`}>
              {morningOrders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedSession('afternoon')}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 sm:gap-2 px-2 py-1 sm:p-1 rounded-xl text-fluid-xs sm:text-sm font-black transition-all ${
              !isMorning
                ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
            }`}
          >
            <Moon className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${!isMorning ? 'text-indigo-200' : 'text-indigo-500'}`} />
            <span>Chiều</span>
            <span className={`px-1.5 sm:px-2 py-0.5 rounded-full text-fluid-2xs sm:text-xs font-black ${
              !isMorning 
                ? 'bg-white/25 text-white' 
                : 'bg-slate-300 text-slate-700'
            }`}>
              {afternoonOrders.length}
            </span>
          </button>
        </div>

        {/* Search Bar & Quick Menu Config Link */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-1 sm:max-w-md">
          <div className="flex-1 flex items-center gap-1.5 sm:gap-2 bg-white px-2.5 py-1.5 sm:px-3.5 sm:py-2 rounded-xl sm:rounded-2xl border border-slate-200 shadow-xs">
            <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 flex-shrink-0" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={`Tìm trong ${isMorning ? 'Ca Sáng' : 'Ca Chiều'} (địa chỉ, tên)...`}
              className="w-full text-fluid-xs sm:text-sm font-medium bg-transparent outline-none placeholder:text-slate-400"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="p-0.5 sm:p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                title="Xóa tìm kiếm"
              >
                <X className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenKitchenSummary}
            className="px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl sm:rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-fluid-xs font-bold shadow-xs transition flex items-center justify-center gap-1.5 shrink-0"
            title="Tổng hợp bếp"
          >
            <ChefHat className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span>Bếp</span>
          </button>
        </div>
      </div>

      {/* Main Table Container */}
      <div 
        ref={tableContainerRef}
        tabIndex={0}
        role="region"
        aria-label="Bảng đơn hàng trong ngày"
        className="relative flex-1 min-h-0 overflow-auto rounded-xl sm:rounded-2xl border border-slate-300 bg-white shadow-sm"
        style={{
          height: 'calc(100dvh - 54px - 50px - 40px)',
          maxHeight: 'calc(100dvh - 54px - 50px - 40px)'
        }}
      >
        <table className="w-full text-left border-separate border-spacing-0 select-none text-fluid-xs">
          {/* Sticky Header: Cố định head khi cuộn */}
          <thead className="sticky top-0 z-30">
            <tr className="bg-slate-100 text-slate-800 shadow-xs">
              <th className="sticky left-0 z-40 py-1.5 sm:py-2.5 px-1 sm:px-2 text-center w-7 min-w-[1.75rem] max-w-[1.75rem] sm:w-10 sm:min-w-[2.5rem] sm:max-w-[2.5rem] border-b-2 border-r border-slate-300 font-black text-fluid-2xs sm:text-xs bg-slate-100">
                STT
              </th>

              {/* Address First, Customer Name Below */}
              <th className="sticky left-7 sm:left-10 z-40 py-1.5 sm:py-2.5 px-1 sm:px-2.5 min-w-[82px] sm:min-w-[160px] border-b-2 border-r border-slate-300 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                <span className="block text-fluid-note font-black uppercase tracking-wider text-slate-800 leading-tight">
                  ĐỊA CHỈ
                </span>
                <span className="text-fluid-2xs text-slate-500 font-normal">Tên khách hàng</span>
              </th>

              {/* Dynamic Food Columns matching current session menu */}
              {activeDishes.map((dish) => (
                <th 
                  key={dish.id} 
                  className="py-1.5 sm:py-2 px-0.5 sm:px-1 text-center min-w-[40px] sm:min-w-[62px] border-b-2 border-r border-slate-300 bg-slate-100"
                  title={`${dish.name} - ${formatCurrency(dish.price || 0)}`}
                >
                  <div className="flex flex-col items-center justify-center">
                    <span className="text-fluid-lg font-black text-red-700 leading-none">
                      {dish.shortName}
                    </span>
                    <span className="text-fluid-2xs text-slate-600 font-bold whitespace-nowrap mt-0.5">
                      {formatCurrency(dish.price || 0)}
                    </span>
                  </div>
                </th>
              ))}

              {/* NOTE column header */}
              <th className="py-1.5 sm:py-2.5 px-1 sm:px-2.5 min-w-[74px] sm:min-w-[120px] border-b-2 border-r border-slate-300 text-fluid-note font-black uppercase text-slate-800 bg-slate-100">
                NOTE
              </th>

              <th className="py-1.5 sm:py-2.5 px-0.5 sm:px-1 text-center w-10 sm:w-14 border-b-2 border-r border-slate-300 text-fluid-xs font-black uppercase text-slate-800 bg-slate-100">
                Giao
              </th>

              <th className="py-1.5 sm:py-2.5 px-0.5 sm:px-1 text-center w-14 sm:w-18 border-b-2 border-slate-300 text-fluid-xs font-black uppercase text-slate-800 bg-slate-100">
                Sửa/Xóa
              </th>
            </tr>
          </thead>

          {/* Table Body - Row Odd Xám Nhạt (Zebra striping) */}
          <tbody>
            {filteredOrders.length === 0 ? (
              <tr>
                <td colSpan={activeDishes.length + 5} style={{height: 'calc(100dvh - 240px)'}} className="py-10 sm:py-12 text-center text-slate-400 font-medium text-fluid-xs">
                  <div className="flex flex-col items-center justify-center gap-1.5 sm:gap-2">
                    <span className="text-xl sm:text-2xl">{isMorning ? '☀️' : '🌙'}</span>
                    <p className="font-semibold text-slate-600">
                      Chưa có đơn hàng nào trong {isMorning ? 'Ca Sáng' : 'Ca Chiều'} ngày này.
                    </p>
                    <p className="text-fluid-2xs sm:text-[0.6875rem] text-slate-400">
                      Bấm nút (+) ở góc dưới bên phải để tạo đơn cho {isMorning ? 'Ca Sáng' : 'Ca Chiều'}!
                    </p>
                    {activeDishes.length === 0 && (
                      <Link
                        href="/menu"
                        className="mt-2 px-3 py-1.5 rounded-xl bg-orange-100 text-orange-800 font-bold text-fluid-xs hover:bg-orange-200 transition"
                      >
                        Chọn món cho Menu {isMorning ? 'Sáng' : 'Chiều'} ngay &rarr;
                      </Link>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filteredOrders.map((order, idx) => {
                const isDelivered = !!order.isDelivered;
                const primaryAddress = order.roomOrAddress || order.customerName || '—';
                const secondaryCustomer = order.roomOrAddress ? order.customerName : '';
                const isOddRow = idx % 2 === 1;
                const stickyCellBg = isDelivered
                  ? 'bg-emerald-50'
                  : isOddRow
                    ? 'bg-slate-50 group-hover/row:bg-amber-50'
                    : 'bg-white group-hover/row:bg-amber-50';

                return (
                  <tr 
                    key={order.id} 
                    className={`group/row transition-colors ${
                      isDelivered 
                        ? 'bg-emerald-50/60' 
                        : isOddRow 
                          ? 'bg-slate-50/90 hover:bg-amber-50/40' 
                          : 'bg-white hover:bg-amber-50/40'
                    }`}
                  >
                    {/* STT */}
                    <td className={`sticky left-0 z-20 py-1 sm:py-1.5 px-1 sm:px-1.5 w-7 min-w-[1.75rem] max-w-[1.75rem] sm:w-10 sm:min-w-[2.5rem] sm:max-w-[2.5rem] text-center font-bold text-slate-600 border-b border-r border-slate-200 text-fluid-xs transition-colors ${stickyCellBg}`}>
                      {order.stt || idx + 1}
                    </td>

                    {/* Address First, Customer Name Below */}
                    <td className={`sticky left-7 sm:left-10 z-20 py-1 sm:py-1.5 px-1 sm:px-2.5 border-b border-r border-slate-300 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)] transition-colors ${stickyCellBg}`}>
                      <div className="flex flex-col justify-center">
                        <span className="font-black text-fluid-address text-slate-900 leading-tight">
                          {primaryAddress}
                        </span>
                        {secondaryCustomer && (
                          <span className="text-fluid-2xs text-slate-500 font-medium mt-0.5 leading-tight">
                            {secondaryCustomer}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Food Quantity Cells: Hover/Focus hiển thị ô nhập số thập phân + hai nút - và + */}
                    {activeDishes.map((dish) => (
                      <EditableQuantityCell
                        key={dish.id}
                        orderId={order.id}
                        dish={dish}
                        qty={order.items[dish.id] || 0}
                        isAdmin={isAdmin}
                        isLoggedIn={isLoggedIn}
                        isDelivered={isDelivered}
                        onChangeQty={quickChangeCell}
                        onRequireLogin={openLoginModal}
                      />
                    ))}

                    {/* NOTE Column */}
                    <td className="py-1 sm:py-1.5 px-1 sm:px-2.5 border-b border-r border-slate-200">
                      {order.extraNote ? (
                        <span className="inline-block px-1 sm:px-2 py-0.5 rounded-md text-fluid-note font-semibold bg-amber-50 text-amber-900 border border-amber-200/80 leading-tight sm:leading-snug">
                          {order.extraNote}
                        </span>
                      ) : (
                        <span className="text-slate-300 italic text-fluid-2xs sm:text-[0.6875rem]">—</span>
                      )}
                    </td>

                    {/* Delivered Checkmark (Chỉ Admin mới có quyền tích) */}
                    <td className="py-1 sm:py-1.5 px-0.5 sm:px-1 text-center border-b border-r border-slate-200">
                      <button
                        onClick={isAdmin ? () => toggleRowDelivered(order.id) : openLoginModal}
                        disabled={!isAdmin}
                        className={`w-6 h-6 sm:w-7 sm:h-7 mx-auto rounded-lg flex items-center justify-center transition ${
                          !isAdmin
                            ? 'opacity-30 cursor-not-allowed bg-slate-100 border border-slate-200 text-slate-300'
                            : isDelivered 
                              ? 'bg-emerald-500 text-white shadow-xs active:scale-90' 
                              : 'border-2 border-slate-300 hover:border-emerald-500 text-slate-300 hover:text-emerald-500 bg-white active:scale-90'
                        }`}
                        title={!isAdmin ? 'Chỉ tài khoản Admin mới có quyền đánh dấu đã giao' : isDelivered ? 'Đã giao' : 'Chưa giao (bấm để tích)'}
                      >
                        <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" />
                      </button>
                    </td>

                    {/* Actions (Edit / Delete) - Ẩn khi đã giao, chỉ Admin mới có quyền */}
                    <td className="py-1 sm:py-1.5 px-0.5 sm:px-1 text-center border-b border-slate-200">
                      {!isDelivered && (
                        <div className="flex items-center justify-center gap-0.5">
                          <button
                            onClick={isAdmin ? () => onEditRow(order) : openLoginModal}
                            disabled={!isAdmin}
                            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                              !isAdmin
                                ? 'opacity-25 cursor-not-allowed text-slate-300'
                                : 'text-slate-500 hover:text-orange-600 hover:bg-orange-100/70 active:scale-90'
                            }`}
                            title={!isAdmin ? 'Chỉ tài khoản Admin mới có quyền sửa đơn' : 'Sửa đơn'}
                          >
                            <Edit className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]" />
                          </button>
                          <button
                            onClick={isAdmin ? () => {
                              if (confirm(`Xóa đơn "${primaryAddress}"?`)) {
                                deleteOrderRow(order.id);
                              }
                            } : openLoginModal}
                            disabled={!isAdmin}
                            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                              !isAdmin
                                ? 'opacity-25 cursor-not-allowed text-slate-300'
                                : 'text-slate-400 hover:text-red-600 hover:bg-red-50 active:scale-90'
                            }`}
                            title={!isAdmin ? 'Chỉ tài khoản Admin mới có quyền xóa đơn' : 'Xóa đơn'}
                          >
                            <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>

          {/* Sticky Bottom: Cố định Footer Tổng Bếp Làm khi cuộn */}
          <tbody className="sticky bottom-0 z-30">
            <tr className="bg-slate-100 text-slate-900 shadow-xs">
              <td colSpan={2} className="sticky left-0 z-40 py-1.5 sm:py-2.5 px-1.5 sm:px-2.5 font-black text-fluid-xs uppercase tracking-wider border-t-2 border-r border-slate-300 bg-slate-100 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                <div className="flex items-center justify-between gap-1">
                  <span className="flex items-center gap-1 sm:gap-1.5">
                    {isMorning ? <Sun className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-500" /> : <Moon className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-600" />}
                  </span>
                  <span className={`text-fluid-xs font-black ${isMorning ? 'text-orange-700' : 'text-indigo-700'}`}>
                    {sessionOrders.length} đơn
                  </span>
                </div>
              </td>

              {/* Column Totals for each dish */}
              {activeDishes.map((dish) => {
                const total = columnTotals[dish.id] || 0;
                return (
                  <td 
                    key={dish.id} 
                    className="py-1.5 sm:py-2.5 px-0.5 text-center border-t-2 border-r border-slate-300 bg-slate-100"
                  >
                    <span className={`inline-block px-1 sm:px-1.5 py-0.5 rounded-md text-fluid-sm font-black ${
                      total > 0 
                        ? (isMorning ? 'bg-orange-600 text-white shadow-xs' : 'bg-indigo-600 text-white shadow-xs')
                        : 'text-slate-400'
                    }`}>
                      {formatQuantity(total)}
                    </span>
                  </td>
                );
              })}

              <td colSpan={3} className="py-1.5 sm:py-2.5 px-1.5 sm:px-2 text-right border-t-2 border-slate-300 bg-slate-100">
                <span className="text-fluid-2xs sm:text-[0.6875rem] text-slate-500 font-semibold">
                  {isMorning ? '☀️ Ca Sáng' : '🌙 Ca Chiều'}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
