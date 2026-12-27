'use client';

import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  ChevronRight,
  Wallet,
  TrendingUp,
  TrendingDown,
  ShoppingBag,
  AlertCircle,
  BarChart3,
} from 'lucide-react';
import { DailyDishStat } from '@/types';
import { formatQuantity } from '@/lib/utils';
import RevenueBarChart from './RevenueBarChart';
import {
  ChartBucket,
  formatPlainVnd,
  formatShortDateDM,
  formatVnd,
} from './financeHelpers';

export interface FinanceOrderEntry {
  id: string;
  source: 'sheet' | 'archived';
  date: string;
  session: 'morning' | 'afternoon';
  stt: number;
  customerName: string;
  roomOrAddress: string;
  phone?: string;
  itemsSummary: string;
  totalAmount: number;
  isPaid: boolean;
  paymentMethod?: 'cash' | 'bank_transfer';
  paidAt?: string;
  createdAt: string;
}

interface PeriodTotals {
  orderCount: number;
  morningOrderCount: number;
  afternoonOrderCount: number;
  totalRevenue: number;
  paidCashAmount: number;
  paidBankAmount: number;
  paidTotalAmount: number;
  unpaidAmount: number;
  totalExpense: number;
  expenseCount: number;
  netProfit: number;
  cashflowNet: number;
}

interface Props {
  periodLabel: string;
  totals: PeriodTotals;
  chartBuckets: ChartBucket[];
  topDishes: DailyDishStat[];
  allUnpaidOrders: FinanceOrderEntry[];
  totalAllTimeUnpaidAmount: number;
  hideAmounts: boolean;
  onToggleHideAmounts: () => void;
  onGoToTab: (tab: 'overview' | 'expenses' | 'debts' | 'ledger') => void;
  onQuickOpenOrder: (entry: FinanceOrderEntry) => void;
}

export default function OverviewTab({
  periodLabel,
  totals,
  chartBuckets,
  topDishes,
  allUnpaidOrders,
  totalAllTimeUnpaidAmount,
  hideAmounts,
  onToggleHideAmounts,
  onGoToTab,
  onQuickOpenOrder,
}: Props) {
  const [showExpenseInChart, setShowExpenseInChart] = useState(false);
  const [topDishMode, setTopDishMode] = useState<'qty' | 'revenue'>('qty');

  const sortedTopDishes = React.useMemo(() => {
    return [...topDishes]
      .sort((a, b) =>
        topDishMode === 'qty'
          ? b.qty - a.qty || b.revenue - a.revenue
          : b.revenue - a.revenue || b.qty - a.qty
      )
      .slice(0, 5);
  }, [topDishes, topDishMode]);

  const topUnpaidOrders = React.useMemo(() => {
    return [...allUnpaidOrders]
      .sort((a, b) => b.totalAmount - a.totalAmount || b.date.localeCompare(a.date))
      .slice(0, 5);
  }, [allUnpaidOrders]);

  const paidPercent =
    totals.totalRevenue > 0
      ? Math.min(100, Math.round((totals.paidTotalAmount / totals.totalRevenue) * 100))
      : 0;

  const isProfitPositive = totals.netProfit >= 0;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Row 1: Revenue & Chart + Expense/Profit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4">
        {/* Main Revenue + Bar Chart Card */}
        <section className="lg:col-span-8 finance-card rounded-[22px] p-4 sm:p-5 space-y-3.5 sm:space-y-4">
          <div className="flex items-start justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-fluid-xs font-bold text-violet-700">
                  Doanh thu ({totals.orderCount} đơn)
                </span>
                {(totals.morningOrderCount > 0 || totals.afternoonOrderCount > 0) && (
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold tabular-nums">
                    ☀️{totals.morningOrderCount} · 🌙{totals.afternoonOrderCount}
                  </span>
                )}
              </div>
              <div className="mt-1 text-[clamp(1.65rem,7vw,2.15rem)] font-black text-blue-600 tabular-nums tracking-tight leading-none">
                {hideAmounts ? '••••••••đ' : formatVnd(totals.totalRevenue)}
              </div>
              <div className="mt-1 text-fluid-2xs text-slate-400 font-medium">
                {periodLabel}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowExpenseInChart((v) => !v)}
                className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-fluid-2xs font-bold border transition active:scale-95 flex items-center gap-1 touch-manipulation ${
                  showExpenseInChart
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
                title="Bật/tắt cột chi phí trên biểu đồ"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>So chi</span>
              </button>
              <button
                type="button"
                onClick={onToggleHideAmounts}
                className="w-9 h-9 rounded-xl bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition touch-manipulation"
                title={hideAmounts ? 'Hiện số tiền' : 'Ẩn số tiền'}
                aria-label={hideAmounts ? 'Hiện số tiền' : 'Ẩn số tiền'}
              >
                {hideAmounts ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Paid vs Unpaid strip */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <div className="text-fluid-2xs font-semibold text-slate-500">Đã nhận</div>
                <div className="text-[clamp(0.95rem,4.3vw,1.15rem)] font-black text-slate-900 tabular-nums truncate">
                  {hideAmounts ? '••••••đ' : formatVnd(totals.paidTotalAmount)}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 flex flex-wrap gap-x-2">
                  <span>TM: {hideAmounts ? '•••' : formatPlainVnd(totals.paidCashAmount)}</span>
                  <span>CK: {hideAmounts ? '•••' : formatPlainVnd(totals.paidBankAmount)}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onGoToTab('debts')}
                className="min-w-0 text-left group rounded-xl -m-1.5 p-1.5 hover:bg-amber-50/70 active:bg-amber-50 transition touch-manipulation"
              >
                <div className="text-fluid-2xs font-semibold text-slate-500 flex items-center gap-0.5">
                  <span className="truncate">Còn nợ kỳ</span>
                  <ChevronRight className="w-3.5 h-3.5 text-amber-500 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                </div>
                <div className="text-[clamp(0.95rem,4.3vw,1.15rem)] font-black text-amber-600 tabular-nums truncate">
                  {hideAmounts ? '••••••đ' : formatVnd(totals.unpaidAmount)}
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Đã thu: <strong className="text-emerald-600">{paidPercent}%</strong>
                </div>
              </button>
            </div>

            {totals.totalRevenue > 0 && (
              <div className="h-2 rounded-full bg-amber-100/90 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-blue-500 transition-all duration-300"
                  style={{ width: `${paidPercent}%` }}
                />
              </div>
            )}
          </div>

          {/* Bar Chart */}
          <div className="pt-0.5">
            <RevenueBarChart
              buckets={chartBuckets}
              showExpense={showExpenseInChart}
              hideAmounts={hideAmounts}
            />
          </div>
        </section>

        {/* Expense & Net Profit Card (like Knote Screenshot 1) */}
        <div className="lg:col-span-4 flex flex-col gap-3.5 sm:gap-4">
          <section className="finance-card rounded-[22px] p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3.5">
            <div className="grid grid-cols-2 lg:grid-cols-1 gap-3 sm:gap-4 divide-x lg:divide-x-0 lg:divide-y divide-slate-100">
              {/* Total Expense */}
              <button
                type="button"
                onClick={() => onGoToTab('expenses')}
                className="text-left group pr-2 lg:pr-0 lg:pb-3 active:opacity-80 transition touch-manipulation min-w-0"
              >
                <div className="flex items-center justify-between gap-1 text-fluid-xs font-bold text-slate-600">
                  <span className="flex items-center gap-1.5 truncate">
                    <Wallet className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span className="truncate">Chi phí kỳ</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                </div>
                <div className="mt-1.5 text-[clamp(1.05rem,4.6vw,1.5rem)] font-black text-rose-600 tabular-nums truncate">
                  {hideAmounts ? '••••••' : formatPlainVnd(totals.totalExpense)}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {totals.expenseCount} khoản chi
                </div>
              </button>

              {/* Doanh thu - Chi phí */}
              <div className="pl-3 lg:pl-0 lg:pt-3 min-w-0">
                <div className="flex items-center justify-between gap-1 text-fluid-xs font-bold text-slate-600">
                  <span className="flex items-center gap-1 truncate">
                    {isProfitPositive ? (
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    )}
                    <span className="truncate">Doanh thu − Chi</span>
                  </span>
                  <button
                    type="button"
                    onClick={onToggleHideAmounts}
                    className="p-1 -mr-1 rounded-lg text-slate-400 hover:text-slate-700 transition touch-manipulation"
                    aria-label={hideAmounts ? 'Hiện lợi nhuận' : 'Ẩn lợi nhuận'}
                  >
                    {hideAmounts ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <div
                  className={`mt-1.5 text-[clamp(1.05rem,4.6vw,1.5rem)] font-black tabular-nums truncate ${
                    isProfitPositive ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {hideAmounts
                    ? '••••••'
                    : `${totals.netProfit >= 0 ? '+' : ''}${formatPlainVnd(totals.netProfit)}`}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums truncate">
                  Thực thu − Chi:{' '}
                  <strong
                    className={
                      totals.cashflowNet >= 0 ? 'text-emerald-700' : 'text-rose-600'
                    }
                  >
                    {hideAmounts
                      ? '•••••'
                      : `${totals.cashflowNet >= 0 ? '+' : ''}${formatPlainVnd(totals.cashflowNet)}`}
                  </strong>
                </div>
              </div>
            </div>

            <div className="px-3 py-2 rounded-xl bg-slate-50/90 border border-slate-100 text-[11px] text-slate-500 leading-relaxed">
              💡 <strong>Thực thu − Chi</strong> phản ánh tiền mặt &amp; CK đã cầm tay trừ chi phí.
            </div>
          </section>
        </div>
      </div>

      {/* Row 2: Best-selling items & Customers owing debt (like Knote Screenshot 2) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
        {/* Top 5 Hàng hóa bán chạy */}
        <section className="finance-card rounded-[22px] p-4 sm:p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <h3 className="text-fluid-base font-black text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-orange-500" />
              Hàng hóa bán chạy
            </h3>
            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setTopDishMode('qty')}
                className={`px-2.5 py-1 rounded-lg transition touch-manipulation ${
                  topDishMode === 'qty'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Số lượng
              </button>
              <button
                type="button"
                onClick={() => setTopDishMode('revenue')}
                className={`px-2.5 py-1 rounded-lg transition touch-manipulation ${
                  topDishMode === 'revenue'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Doanh thu
              </button>
            </div>
          </div>

          {sortedTopDishes.length === 0 ? (
            <div className="py-8 text-center text-fluid-xs text-slate-400">
              Chưa có dữ liệu món bán trong kỳ này
            </div>
          ) : (
            <div className="divide-y divide-slate-100 flex-1">
              {sortedTopDishes.map((dish, idx) => (
                <div
                  key={dish.dishId}
                  className="min-h-[52px] py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-full text-xs font-black flex items-center justify-center shrink-0 ${
                        idx === 0
                          ? 'bg-amber-100 text-amber-800'
                          : idx === 1
                            ? 'bg-slate-200 text-slate-700'
                            : idx === 2
                              ? 'bg-orange-100 text-orange-800'
                              : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-fluid-sm font-bold text-slate-800 truncate">
                        {dish.name}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {dish.orderCount} đơn ·{' '}
                        {hideAmounts ? '•••••' : formatVnd(dish.revenue)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    {topDishMode === 'qty' ? (
                      <span className="text-fluid-sm font-black text-slate-900">
                        x{formatQuantity(dish.qty)}
                      </span>
                    ) : (
                      <span className="text-fluid-sm font-black text-blue-600">
                        {hideAmounts ? '•••••' : formatVnd(dish.revenue)}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {topDishes.length > 0 && (
            <button
              type="button"
              onClick={() => onGoToTab('ledger')}
              className="mt-2 pt-3 min-h-[42px] border-t border-slate-100 text-center text-fluid-xs font-bold text-blue-600 hover:text-blue-700 active:opacity-70 transition touch-manipulation"
            >
              Xem tất cả ({topDishes.length} món)
            </button>
          )}
        </section>

        {/* Top 5 Đơn khách đang nợ */}
        <section className="finance-card rounded-[22px] p-4 sm:p-5 flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-2.5">
            <div>
              <h3 className="text-fluid-base font-black text-slate-900 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-500" />
                Khách đang nợ
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                Tổng{' '}
                <strong className="text-amber-700">
                  {hideAmounts ? '••••••đ' : formatVnd(totalAllTimeUnpaidAmount)}
                </strong>{' '}
                · {allUnpaidOrders.length} đơn · tính đến hôm nay
              </p>
            </div>
          </div>

          {topUnpaidOrders.length === 0 ? (
            <div className="py-8 text-center text-fluid-xs text-emerald-600 font-semibold">
              🎉 Hiện không có đơn hàng nào đang nợ!
            </div>
          ) : (
            <div className="divide-y divide-slate-100 flex-1">
              {topUnpaidOrders.map((entry, idx) => {
                const label =
                  [entry.customerName, entry.roomOrAddress].filter(Boolean).join(' · ') ||
                  `Đơn #${entry.stt}`;
                return (
                  <button
                    key={`${entry.source}-${entry.id}`}
                    type="button"
                    onClick={() => onQuickOpenOrder(entry)}
                    className="w-full min-h-[54px] py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 active:bg-slate-100/80 -mx-2 px-2 rounded-xl transition touch-manipulation"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-6 h-6 rounded-full bg-amber-50 text-amber-700 text-xs font-black flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-fluid-sm font-bold text-slate-800 truncate">
                          {label}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {formatShortDateDM(entry.date)} ·{' '}
                          {entry.session === 'afternoon' ? 'Chiều' : 'Sáng'}
                          {entry.source === 'archived' && ' · Lưu trữ'}
                        </div>
                      </div>
                    </div>
                    <span className="text-fluid-sm font-black text-amber-600 tabular-nums shrink-0">
                      {hideAmounts ? '•••••' : formatVnd(entry.totalAmount)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {allUnpaidOrders.length > 0 && (
            <button
              type="button"
              onClick={() => onGoToTab('debts')}
              className="mt-2 pt-3 min-h-[42px] border-t border-slate-100 text-center text-fluid-xs font-bold text-blue-600 hover:text-blue-700 active:opacity-70 transition touch-manipulation"
            >
              Xem tất cả công nợ ({allUnpaidOrders.length} đơn)
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
