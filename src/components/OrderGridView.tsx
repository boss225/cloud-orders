'use client';

import React from 'react';
import Link from 'next/link';
import { Dish, OrderRow } from '@/types';
import {
  formatCurrency,
  formatQuantity,
  roundQuantity,
  calculateOrderTotal,
} from '@/lib/utils';
import {
  Check,
  Edit,
  Trash2,
  Sun,
  Moon,
  StickyNote,
  X,
  RotateCcw,
} from 'lucide-react';

interface OrderGridViewProps {
  orders: OrderRow[];
  totalSessionOrders: number;
  deliveredCount: number;
  activeDishes: Dish[];
  allDishesMap: Map<string, Dish>;
  columnTotals: Record<string, number>;
  selectedDishId: string | null;
  onToggleDishFilter: (dishId: string) => void;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  isMorning: boolean;
  isAdmin: boolean;
  onToggleDelivered: (orderId: string) => void;
  onEditRow: (order: OrderRow) => void;
  onDeleteRow: (orderId: string) => void;
  onRequireLogin: () => void;
  onOpenPayment: (order: OrderRow) => void;
  highlightedOrderId?: string | null;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
}

interface OrderedDishItem {
  id: string;
  shortName: string;
  name: string;
  price: number;
  qty: number;
}

function getOrderedDishItems(
  order: OrderRow,
  activeDishes: Dish[],
  allDishesMap: Map<string, Dish>
): { items: OrderedDishItem[]; totalQty: number; totalPrice: number } {
  const items: OrderedDishItem[] = [];
  const seen = new Set<string>();
  let totalQty = 0;

  // Giữ thứ tự cột theo menu ca hiện tại trước
  activeDishes.forEach((dish) => {
    const qty = roundQuantity(Number(order.items[dish.id] || 0));
    if (qty > 0) {
      seen.add(dish.id);
      items.push({
        id: dish.id,
        shortName: dish.shortName,
        name: dish.name,
        price: dish.price || 0,
        qty,
      });
      totalQty = roundQuantity(totalQty + qty);
    }
  });

  // Bổ sung các món ngoài menu ca hiện tại nếu đơn vẫn còn lưu
  Object.entries(order.items).forEach(([dishId, rawQty]) => {
    if (seen.has(dishId)) return;
    const qty = roundQuantity(Number(rawQty));
    if (qty <= 0) return;
    const dish = allDishesMap.get(dishId);
    const price = dish?.price || 0;
    items.push({
      id: dishId,
      shortName: dish?.shortName || dishId,
      name: dish?.name || dishId,
      price,
      qty,
    });
    totalQty = roundQuantity(totalQty + qty);
  });

  const { total } = calculateOrderTotal(order, allDishesMap);

  return {
    items,
    totalQty,
    totalPrice: total,
  };
}

export default function OrderGridView({
  orders,
  totalSessionOrders,
  deliveredCount,
  activeDishes,
  allDishesMap,
  columnTotals,
  selectedDishId,
  onToggleDishFilter,
  hasActiveFilters,
  onClearFilters,
  isMorning,
  isAdmin,
  onToggleDelivered,
  onEditRow,
  onDeleteRow,
  onRequireLogin,
  onOpenPayment,
  highlightedOrderId,
  scrollContainerRef,
}: OrderGridViewProps) {
  return (
    <div className="relative flex-1 min-h-0 flex flex-col rounded-xl sm:rounded-2xl border border-slate-300 bg-slate-50/80 shadow-sm overflow-hidden">
      {/* Vùng cuộn lưới thẻ đơn hàng */}
      <div
        ref={scrollContainerRef}
        tabIndex={0}
        role="region"
        aria-label="Danh sách đơn hàng dạng lưới"
        className="order-grid-scroll flex-1 min-h-0 overflow-y-auto overscroll-contain p-1.5 sm:p-3 pb-20 sm:pb-24"
      >
        {orders.length === 0 ? (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center text-center text-slate-400 font-medium text-fluid-xs gap-2 px-4">
            <span className="text-2xl sm:text-3xl" aria-hidden="true">
              {hasActiveFilters ? '🔎' : isMorning ? '☀️' : '🌙'}
            </span>
            <p className="font-semibold text-slate-600 text-fluid-sm">
              {hasActiveFilters
                ? 'Không tìm thấy đơn hàng nào khớp với bộ lọc hiện tại.'
                : `Chưa có đơn hàng nào trong ${isMorning ? 'Ca Sáng' : 'Ca Chiều'} ngày này.`}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={onClearFilters}
                className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold text-fluid-xs hover:bg-slate-800 active:scale-95 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Xóa tất cả bộ lọc</span>
              </button>
            ) : (
              <>
                <p className="text-fluid-2xs sm:text-xs text-slate-400">
                  Bấm nút (+) ở góc dưới bên phải để tạo đơn cho {isMorning ? 'Ca Sáng' : 'Ca Chiều'}!
                </p>
                {activeDishes.length === 0 && (
                  <Link
                    href="/admin/menu"
                    className="mt-1 px-3 py-1.5 rounded-xl bg-orange-100 text-orange-800 font-bold text-fluid-xs hover:bg-orange-200 transition"
                  >
                    Chọn món cho Menu {isMorning ? 'Sáng' : 'Chiều'} ngay &rarr;
                  </Link>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="order-card-grid">
            {orders.map((order, idx) => {
              const isDelivered = !!order.isDelivered;
              const primaryAddress = order.roomOrAddress || order.customerName || '—';
              const secondaryCustomer = order.roomOrAddress ? order.customerName : '';
              const { items, totalQty, totalPrice } = getOrderedDishItems(
                order,
                activeDishes,
                allDishesMap
              );
              const orderStt = order.stt || idx + 1;

              const isHighlighted = highlightedOrderId === order.id;

              return (
                <article
                  key={order.id}
                  data-order-id={order.id}
                  className={`order-card rounded-xl border shadow-xs transition-colors ${
                    isHighlighted
                      ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-400/70'
                      : order.isPaid
                        ? 'bg-orange-50/75 border-orange-500'
                        : isDelivered
                          ? 'bg-emerald-50/75 border-emerald-300'
                          : 'bg-white border-slate-400 hover:border-slate-900'
                  }`}
                >
                  {/* 1. Header: STT + Địa chỉ / Tên khách + Nút tích Giao gọn */}
                  <header className="flex items-start justify-between gap-1.5 sm:gap-2 px-2 sm:px-3 pt-2 sm:pt-2.5 pb-1.5 sm:pb-2 border-b border-slate-100/90 bg-pink-100/20 rounded-t-xl">
                    <div className="flex items-start gap-1.5 sm:gap-2 min-w-0 flex-1">
                      <span
                        className={`shrink-0 inline-flex items-center justify-center min-w-[1.35rem] sm:min-w-[1.625rem] h-5 sm:h-6 px-1 sm:px-1.5 rounded-md sm:rounded-lg text-[10px] sm:text-fluid-2xs font-black tabular-nums ${
                          isDelivered
                            ? 'bg-emerald-100 text-emerald-800'
                            : isMorning
                              ? 'bg-orange-50 text-orange-700 border border-orange-200/80'
                              : 'bg-indigo-50 text-indigo-700 border border-indigo-200/80'
                        }`}
                      >
                        #{orderStt}
                      </span>

                      <div className="min-w-0 flex-1">
                        <h3 className="order-card-title font-black text-fluid-sm sm:text-fluid-base text-slate-900 leading-tight">
                          {primaryAddress}
                        </h3>
                        {secondaryCustomer && (
                          <p className="text-fluid-2xs sm:text-fluid-xs text-slate-500 font-medium leading-tight mt-0.5">
                            {secondaryCustomer}
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={isAdmin ? () => onToggleDelivered(order.id) : onRequireLogin}
                      disabled={!isAdmin}
                      aria-pressed={isDelivered}
                      aria-label={
                        isDelivered
                          ? `Bỏ đánh dấu đã giao đơn ${primaryAddress}`
                          : `Đánh dấu đã giao đơn ${primaryAddress}`
                      }
                      title={
                        !isAdmin
                          ? 'Chỉ tài khoản Admin mới có quyền đánh dấu đã giao'
                          : isDelivered
                            ? 'Đã giao (bấm để bỏ tích)'
                            : 'Chưa giao (bấm để tích đã giao)'
                      }
                      className={`order-touch-target shrink-0 w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                        !isAdmin
                          ? 'opacity-30 cursor-not-allowed bg-slate-100 border border-slate-200 text-slate-300'
                          : isDelivered
                            ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-xs active:scale-90'
                            : 'border-2 border-slate-300 hover:border-emerald-500 text-slate-300 hover:text-emerald-500 bg-white active:scale-90'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[3]" aria-hidden="true" />
                    </button>
                  </header>

                  {/* 2. Content: Món đã đặt (> 0) + Ghi chú */}
                  <div className="px-2 sm:px-3 py-1.5 sm:py-2.5 flex flex-col gap-1.5 sm:gap-2 min-w-0">
                    {!isDelivered && isAdmin ? (
                      <button
                        type="button"
                        onClick={() => onEditRow(order)}
                        aria-label={`Sửa món cho đơn ${primaryAddress}`}
                        title="Bấm để sửa món"
                        className="text-left -m-1 p-1 rounded-lg hover:bg-orange-50/60 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                      >
                        {items.length > 0 ? (
                          <span className="flex flex-wrap gap-1 sm:gap-1.5">
                            {items.map((item) => {
                              const isFilteredDish = selectedDishId === item.id;
                              return (
                                <span
                                  key={item.id}
                                  title={`${item.name} - ${formatCurrency(item.price)}`}
                                  className={`inline-flex items-baseline gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md sm:rounded-lg border text-fluid-2xs sm:text-fluid-xs transition ${
                                    isFilteredDish
                                      ? isMorning
                                        ? 'bg-orange-50 border-orange-400 ring-1 ring-orange-400'
                                        : 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-400'
                                      : 'bg-slate-50 border-slate-200/90'
                                  }`}
                                >
                                  <span className="font-bold text-slate-700 leading-none">
                                    {item.shortName}
                                  </span>
                                  <span className="font-black text-red-700 text-fluid-xs sm:text-fluid-sm leading-none tabular-nums">
                                    &times;{formatQuantity(item.qty)}
                                  </span>
                                </span>
                              );
                            })}
                          </span>
                        ) : (
                          <span className="text-fluid-2xs sm:text-fluid-xs text-slate-400 italic">
                            Chưa chọn món — bấm để thêm
                          </span>
                        )}
                      </button>
                    ) : items.length > 0 ? (
                      <ul
                        className="flex flex-wrap gap-1 sm:gap-1.5"
                        aria-label={`Các món của đơn ${primaryAddress}`}
                      >
                        {items.map((item) => {
                          const isFilteredDish = selectedDishId === item.id;
                          return (
                            <li
                              key={item.id}
                              title={`${item.name} - ${formatCurrency(item.price)}`}
                              className={`inline-flex items-baseline gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md sm:rounded-lg border text-fluid-2xs sm:text-fluid-xs transition ${
                                isFilteredDish
                                  ? isMorning
                                    ? 'bg-orange-50 border-orange-400 ring-1 ring-orange-400'
                                    : 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-400'
                                  : isDelivered
                                    ? 'bg-white/80 border-emerald-200/80'
                                    : 'bg-slate-50 border-slate-200/90'
                              }`}
                            >
                              <span className="font-bold text-slate-700 leading-none">
                                {item.shortName}
                              </span>
                              <span className="font-black text-red-700 text-fluid-xs sm:text-fluid-sm leading-none tabular-nums">
                                &times;{formatQuantity(item.qty)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-fluid-2xs sm:text-fluid-xs text-slate-400 italic">
                        Chưa chọn món
                      </p>
                    )}

                    {order.extraNote && (
                      <div className="order-card-note inline-flex items-start gap-1 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md sm:rounded-lg bg-amber-50 text-amber-900 border border-amber-200/90 text-fluid-2xs sm:text-fluid-note font-semibold leading-snug w-fit max-w-full">
                        <StickyNote
                          className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-600 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{order.extraNote}</span>
                      </div>
                    )}
                  </div>

                  {/* 3. Footer: Tạm tính tổng tiền + Sửa / Xóa */}
                  <footer className="flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 border-t border-slate-100/90 bg-slate-50/50 rounded-b-xl">
                    <div className="flex items-baseline gap-1 sm:gap-1.5 min-w-0 flex-wrap">
                      <span className="font-black text-fluid-xs sm:text-fluid-sm text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrency(totalPrice)}
                      </span>
                    </div>

                    {isDelivered ? (
                      <button type="button" onClick={() => onOpenPayment(order)} className={`order-card-delivered-pill inline-flex items-center gap-1 px-2 py-1 rounded-md text-fluid-2xs font-bold shrink-0 ${order.isPaid ? 'bg-emerald-600 text-white' : 'bg-orange-100 text-orange-800 hover:bg-orange-200'}`} title="Mở bill thanh toán">
                        {order.isPaid ? <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" /> : null}
                        <span>{order.isPaid ? (order.paymentMethod === 'bank_transfer' ? 'Đã CK' : 'Nhận Tiền') : 'Bill / QR'}</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5 sm:gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={isAdmin ? () => onEditRow(order) : onRequireLogin}
                          disabled={!isAdmin}
                          aria-label={`Sửa đơn ${primaryAddress}`}
                          title={!isAdmin ? 'Chỉ tài khoản Admin mới có quyền sửa đơn' : 'Sửa đơn'}
                          className={`order-touch-target order-touch-target-tight w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                            !isAdmin
                              ? 'opacity-25 cursor-not-allowed text-slate-300'
                              : 'text-slate-600 hover:text-orange-600 hover:bg-orange-100/80 bg-white border border-slate-200/80 active:scale-90'
                          }`}
                        >
                          <Edit className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={
                            isAdmin
                              ? () => {
                                  if (confirm(`Xóa đơn "${primaryAddress}"?`)) {
                                    onDeleteRow(order.id);
                                  }
                                }
                              : onRequireLogin
                          }
                          disabled={!isAdmin}
                          aria-label={`Xóa đơn ${primaryAddress}`}
                          title={!isAdmin ? 'Chỉ tài khoản Admin mới có quyền xóa đơn' : 'Xóa đơn'}
                          className={`order-touch-target order-touch-target-tight w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center transition ${
                            !isAdmin
                              ? 'opacity-25 cursor-not-allowed text-slate-300'
                              : 'text-slate-500 hover:text-red-600 hover:bg-red-50 bg-white border border-slate-200/80 active:scale-90'
                          }`}
                        >
                          <Trash2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 stroke-[2.5]" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Thanh tổng kết bếp cố định ở đáy khung Grid (bấm chip món để lọc nhanh) */}
      <div className="order-summary-bar shrink-0 border-t-2 border-slate-300 bg-slate-100/95 px-2 sm:px-3 pt-1.5 sm:pt-2 pr-16 sm:pr-52 flex items-center gap-2 sm:gap-3">
        {/* Tổng đơn & tiến độ giao */}
        <div className="flex items-center gap-1.5 shrink-0 pr-2 border-r border-slate-300/80">
          {isMorning ? (
            <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-hidden="true" />
          ) : (
            <Moon className="w-3.5 h-3.5 text-indigo-600 shrink-0" aria-hidden="true" />
          )}
          <span
            className={`text-fluid-xs font-black whitespace-nowrap tabular-nums ${
              isMorning ? 'text-orange-700' : 'text-indigo-700'
            }`}
          >
            {totalSessionOrders} đơn
          </span>
          <span
            className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-fluid-2xs font-bold whitespace-nowrap tabular-nums"
            title="Số đơn đã giao / tổng đơn trong ca"
          >
            {deliveredCount}/{totalSessionOrders}
          </span>
        </div>

        {/* Các chip tổng từng món (cuộn ngang mượt, bấm để lọc theo món) */}
        <div
          className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="group"
          aria-label="Tổng số lượng từng món (bấm để lọc)"
        >
          {activeDishes.length === 0 ? (
            <span className="text-fluid-2xs text-slate-400 italic whitespace-nowrap">
              Chưa có món trong menu ca này
            </span>
          ) : (
            activeDishes.map((dish) => {
              const total = columnTotals[dish.id] || 0;
              const isSelected = selectedDishId === dish.id;
              return (
                <button
                  key={dish.id}
                  type="button"
                  onClick={() => onToggleDishFilter(dish.id)}
                  aria-pressed={isSelected}
                  title={`${
                    isSelected ? 'Bỏ lọc' : 'Lọc đơn có'
                  } ${dish.name} (${formatQuantity(total)} phần)`}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-fluid-xs font-bold whitespace-nowrap shrink-0 transition active:scale-95 ${
                    isSelected
                      ? isMorning
                        ? 'bg-orange-600 text-white shadow-sm ring-2 ring-orange-300'
                        : 'bg-indigo-600 text-white shadow-sm ring-2 ring-indigo-300'
                      : total > 0
                        ? 'bg-white border border-slate-300 text-slate-800 hover:border-slate-400 shadow-xs'
                        : 'bg-slate-200/60 border border-slate-200 text-slate-400 hover:text-slate-600'
                  }`}
                >
                  <span>{dish.shortName}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-fluid-2xs font-black tabular-nums ${
                      isSelected
                        ? 'bg-white/25 text-white'
                        : total > 0
                          ? isMorning
                            ? 'bg-orange-600 text-white'
                            : 'bg-indigo-600 text-white'
                          : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {formatQuantity(total)}
                  </span>
                  {isSelected && <X className="w-3 h-3 ml-0.5" aria-hidden="true" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
