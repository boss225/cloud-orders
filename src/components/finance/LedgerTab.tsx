'use client';

import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  Search,
  Download,
  RefreshCw,
  ShoppingBag,
  BookOpenCheck,
  CheckCircle2,
  Lock,
  ExternalLink,
  Archive,
} from 'lucide-react';
import { DailyDishStat, DailyLedger, MonthlyLedger } from '@/types';
import { formatQuantity, getTodayString } from '@/lib/utils';
import {
  downloadCsv,
  formatCompactVnd,
  formatMonthLabel,
  formatPlainVnd,
  formatShortDateDMY,
  formatVnd,
  removeVietnameseTones,
} from './financeHelpers';

export type LedgerSubSection = 'dishes' | 'ledger';

interface Props {
  periodLabel: string;
  activeSection: LedgerSubSection;
  onChangeSection: (section: LedgerSubSection) => void;
  dishStats: DailyDishStat[];
  dailyLedgers: DailyLedger[];
  monthlyLedgers: MonthlyLedger[];
  activeSheetDates: Set<string>;
  canLoadMoreDaily?: boolean;
  onLoadMoreDaily?: () => void;
  isRebuilding: boolean;
  onRebuildLedgers: () => Promise<void>;
  onToggleCloseMonth: (month: MonthlyLedger) => Promise<void>;
  onJumpToOrderDate: (dateStr: string) => void;
}

export default function LedgerTab({
  periodLabel,
  activeSection,
  onChangeSection,
  dishStats,
  dailyLedgers,
  monthlyLedgers,
  activeSheetDates,
  canLoadMoreDaily = false,
  onLoadMoreDaily,
  isRebuilding,
  onRebuildLedgers,
  onToggleCloseMonth,
  onJumpToOrderDate,
}: Props) {
  const [dishSearch, setDishSearch] = useState('');
  const deferredDishSearch = useDeferredValue(dishSearch);
  const [dishSort, setDishSort] = useState<'qty_desc' | 'rev_desc' | 'qty_asc'>('qty_desc');
  const [ledgerView, setLedgerView] = useState<'monthly' | 'daily'>('monthly');
  const [closingMonth, setClosingMonth] = useState<string | null>(null);

  const totalDishRevenue = useMemo(
    () => dishStats.reduce((sum, d) => sum + (d.revenue || 0), 0),
    [dishStats]
  );

  const totalDishQty = useMemo(
    () => dishStats.reduce((sum, d) => sum + (d.qty || 0), 0),
    [dishStats]
  );

  const closedMonthsCount = useMemo(
    () => monthlyLedgers.filter((m) => m.isClosed).length,
    [monthlyLedgers]
  );

  const filteredDishes = useMemo(() => {
    const q = removeVietnameseTones(deferredDishSearch.trim());
    const list = dishStats.filter((d) => {
      if (!q) return true;
      return removeVietnameseTones(`${d.name} ${d.shortName}`).includes(q);
    });
    return [...list].sort((a, b) => {
      if (dishSort === 'rev_desc') return b.revenue - a.revenue || b.qty - a.qty;
      if (dishSort === 'qty_asc') return a.qty - b.qty || a.revenue - b.revenue;
      return b.qty - a.qty || b.revenue - a.revenue;
    });
  }, [dishStats, deferredDishSearch, dishSort]);

  const handleExportDishesCsv = () => {
    downloadCsv(
      ['Tên món', 'Tên ngắn', 'Số lượng bán', 'Số đơn có món', 'Doanh thu (VNĐ)', 'Tỷ trọng (%)'],
      filteredDishes.map((d) => [
        d.name,
        d.shortName,
        d.qty,
        d.orderCount,
        d.revenue,
        totalDishRevenue > 0 ? ((d.revenue / totalDishRevenue) * 100).toFixed(1) : '0',
      ]),
      `thong-ke-hang-hoa-${getTodayString()}.csv`
    );
  };

  const handleExportLedgerCsv = () => {
    if (ledgerView === 'monthly') {
      downloadCsv(
        [
          'Tháng',
          'Ngày hoạt động',
          'Số đơn',
          'Doanh thu',
          'Đã thu TM',
          'Đã thu CK',
          'Tổng đã thu',
          'Còn nợ',
          'Chi phí',
          'Lãi (DT - Chi)',
          'Thực thu - Chi',
          'Trạng thái chốt',
        ],
        monthlyLedgers.map((m) => [
          m.month,
          m.activeDaysCount,
          m.orderCount,
          m.totalRevenue,
          m.paidCashAmount,
          m.paidBankAmount,
          m.paidTotalAmount,
          m.unpaidAmount,
          m.totalExpense,
          m.netProfit,
          m.cashflowNet,
          m.isClosed ? 'Đã chốt' : 'Đang mở',
        ]),
        `so-cai-thang-${getTodayString()}.csv`
      );
    } else {
      downloadCsv(
        [
          'Ngày',
          'Số đơn',
          'Doanh thu',
          'Đã thu TM',
          'Đã thu CK',
          'Tổng đã thu',
          'Còn nợ',
          'Chi phí',
          'Lãi (DT - Chi)',
          'Nguồn dữ liệu',
        ],
        dailyLedgers.map((d) => [
          d.date,
          d.orderCount,
          d.totalRevenue,
          d.paidCashAmount,
          d.paidBankAmount,
          d.paidTotalAmount,
          d.unpaidAmount,
          d.totalExpense,
          d.totalRevenue - d.totalExpense,
          activeSheetDates.has(d.date) ? 'Chi tiết (<=60 ngày)' : 'Sổ cái lưu trữ',
        ]),
        `so-cai-ngay-${getTodayString()}.csv`
      );
    }
  };

  return (
    <div className="space-y-2 sm:space-y-2.5">
      {/* Compact 2-Card Section Switcher: fits cleanly on mobile with zero title truncation */}
      <div
        role="tablist"
        aria-label="Chọn mục Hàng hóa hoặc Sổ cái"
        className="grid grid-cols-2 gap-1.5 sm:gap-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'dishes'}
          onClick={() => onChangeSection('dishes')}
          className={`text-left rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 border transition active:scale-[0.99] touch-manipulation flex flex-col justify-center gap-1 ${
            activeSection === 'dishes'
              ? 'bg-gradient-to-br from-white via-orange-50/40 to-amber-50/70 border-orange-300 ring-1 sm:ring-2 ring-orange-400/35 shadow-2xs'
              : 'finance-card hover:border-slate-300/90 opacity-85 hover:opacity-100'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-black text-slate-900 min-w-0">
              <ShoppingBag
                className={`w-3.5 h-3.5 shrink-0 ${
                  activeSection === 'dishes' ? 'text-orange-600' : 'text-orange-500'
                }`}
              />
              <span className="truncate">Hàng hóa</span>
            </span>
            <span
              className={`px-1.5 py-[1px] rounded-full text-[10px] font-black tabular-nums shrink-0 ${
                activeSection === 'dishes'
                  ? 'bg-orange-100 text-orange-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {dishStats.length} món
            </span>
          </div>

          <div className="flex items-baseline justify-between gap-1.5 flex-wrap min-w-0">
            <span className="text-sm sm:text-lg font-black text-slate-900 tabular-nums leading-tight truncate">
              {formatVnd(totalDishRevenue)}
            </span>
            <span className="text-[10px] text-slate-500 truncate tabular-nums">
              {formatQuantity(totalDishQty)} phần
            </span>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'ledger'}
          onClick={() => onChangeSection('ledger')}
          className={`text-left rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5 border transition active:scale-[0.99] touch-manipulation flex flex-col justify-center gap-1 ${
            activeSection === 'ledger'
              ? 'bg-gradient-to-br from-white via-emerald-50/40 to-teal-50/60 border-emerald-300 ring-1 sm:ring-2 ring-emerald-400/35 shadow-2xs'
              : 'finance-card hover:border-slate-300/90 opacity-85 hover:opacity-100'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-black text-slate-900 min-w-0">
              <BookOpenCheck
                className={`w-3.5 h-3.5 shrink-0 ${
                  activeSection === 'ledger' ? 'text-emerald-600' : 'text-emerald-500'
                }`}
              />
              <span className="truncate">Sổ cái</span>
            </span>
            <span
              className={`px-1.5 py-[1px] rounded-full text-[10px] font-black tabular-nums shrink-0 ${
                activeSection === 'ledger'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {monthlyLedgers.length} tháng
            </span>
          </div>

          <div className="flex items-baseline justify-between gap-1.5 flex-wrap min-w-0">
            <span className="text-sm sm:text-lg font-black text-emerald-700 tabular-nums leading-tight truncate">
              {dailyLedgers.length} ngày
            </span>
            <span className="text-[10px] text-slate-500 truncate tabular-nums">
              {closedMonthsCount > 0
                ? `Chốt ${closedMonthsCount}/${monthlyLedgers.length}T`
                : 'Lưu vĩnh viễn'}
            </span>
          </div>
        </button>
      </div>

      {/* Section 1: Hàng hóa bán ra */}
      {activeSection === 'dishes' && (
        <section
          role="tabpanel"
          aria-label="Hàng hóa bán ra"
          className="finance-card rounded-xl sm:rounded-2xl overflow-hidden"
        >
          {/* Compact 1-row toolbar on mobile & desktop */}
          <div className="px-2 py-1.5 sm:px-3 sm:py-2 border-b border-slate-100 flex items-center gap-1.5">
            <div className="hidden md:flex items-center gap-1.5 pr-2 border-r border-slate-200/80 shrink-0">
              <ShoppingBag className="w-3.5 h-3.5 text-orange-500" />
              <span className="text-xs font-black text-slate-800 whitespace-nowrap">
                {filteredDishes.length} món · {periodLabel}
              </span>
            </div>

            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={dishSearch}
                onChange={(e) => setDishSearch(e.target.value)}
                placeholder="Tìm tên món..."
                className="h-8 w-full pl-7 pr-2 py-1 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white focus:border-blue-500 text-xs outline-none transition"
              />
            </div>

            <select
              value={dishSort}
              onChange={(e) =>
                setDishSort(e.target.value as 'qty_desc' | 'rev_desc' | 'qty_asc')
              }
              aria-label="Sắp xếp hàng hóa"
              className="h-8 px-1.5 sm:px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] sm:text-xs font-bold text-slate-700 outline-none shrink-0"
            >
              <option value="qty_desc">Bán chạy (SL)</option>
              <option value="rev_desc">Doanh thu</option>
              <option value="qty_asc">Bán ít (SL)</option>
            </select>

            {filteredDishes.length > 0 && (
              <button
                type="button"
                onClick={handleExportDishesCsv}
                className="h-8 w-8 sm:w-auto sm:px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-1 shrink-0 transition touch-manipulation"
                title="Xuất CSV hàng hóa"
                aria-label="Xuất CSV hàng hóa"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden sm:inline">CSV</span>
              </button>
            )}
          </div>

          {filteredDishes.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Chưa có dữ liệu hàng hóa trong kỳ này
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2">
              {filteredDishes.map((dish, idx) => {
                const pct =
                  totalDishRevenue > 0
                    ? Math.round((dish.revenue / totalDishRevenue) * 100)
                    : 0;
                return (
                  <div
                    key={dish.dishId}
                    className="px-2.5 py-1.5 sm:px-3 sm:py-2 flex items-center justify-between gap-2.5 border-b border-slate-100 lg:odd:border-r hover:bg-slate-50/60 transition"
                  >
                    <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
                      <span
                        className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center shrink-0 tabular-nums ${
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
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] sm:text-sm font-bold text-slate-800 leading-tight truncate">
                          {dish.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <div className="h-1 flex-1 max-w-[68px] sm:max-w-[120px] rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-500"
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
                            {dish.orderCount} đơn · {pct}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums leading-tight">
                      <div className="text-[13px] sm:text-sm font-black text-slate-900">
                        x{formatQuantity(dish.qty)}
                      </div>
                      <div className="text-[11px] font-bold text-blue-600">
                        {formatVnd(dish.revenue)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Section 2: Bảng Sổ cái đối chiếu vĩnh viễn */}
      {activeSection === 'ledger' && (
        <section
          role="tabpanel"
          aria-label="Sổ cái đối chiếu vĩnh viễn"
          className="finance-card rounded-xl sm:rounded-2xl overflow-hidden"
        >
          {/* Compact toolbar: 1 single row on both mobile & desktop! */}
          <div className="px-2 py-1.5 sm:px-3 sm:py-2 border-b border-slate-100 flex items-center justify-between gap-1.5">
            <div className="inline-flex bg-slate-100 p-0.5 rounded-lg text-[11px] sm:text-xs font-bold shrink-0">
              <button
                type="button"
                onClick={() => setLedgerView('monthly')}
                className={`h-7 px-2 sm:px-2.5 rounded-md transition touch-manipulation whitespace-nowrap ${
                  ledgerView === 'monthly'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Tháng ({monthlyLedgers.length})
              </button>
              <button
                type="button"
                onClick={() => setLedgerView('daily')}
                className={`h-7 px-2 sm:px-2.5 rounded-md transition touch-manipulation whitespace-nowrap ${
                  ledgerView === 'daily'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Ngày ({dailyLedgers.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isRebuilding}
                onClick={onRebuildLedgers}
                className="h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg bg-blue-50 hover:bg-blue-100 active:scale-[0.98] disabled:opacity-50 text-blue-700 border border-blue-200 text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap"
                title="Đồng bộ sổ cái từ dữ liệu hiện có"
              >
                <RefreshCw className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${isRebuilding ? 'animate-spin' : ''}`} />
                <span className="sm:hidden">{isRebuilding ? 'Đang chạy...' : 'Đồng bộ'}</span>
                <span className="hidden sm:inline">
                  {isRebuilding ? 'Đang đồng bộ...' : 'Đồng bộ sổ cái'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleExportLedgerCsv}
                className="h-7 w-7 sm:h-8 sm:w-auto sm:px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-[0.98] border border-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-1 transition touch-manipulation"
                title="Xuất CSV sổ cái"
                aria-label="Xuất CSV sổ cái"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden sm:inline">CSV</span>
              </button>
            </div>
          </div>

          {/* MONTHLY VIEW */}
          {ledgerView === 'monthly' ? (
            monthlyLedgers.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Chưa có sổ cái tháng nào. Bấm &quot;Đồng bộ&quot; để khởi tạo từ dữ liệu hiện có.
              </div>
            ) : (
              <>
                {/* Compact Mobile Card View (~2.3x higher density) */}
                <div className="sm:hidden p-2 space-y-1.5 bg-slate-50/50">
                  {monthlyLedgers.map((m) => (
                    <div
                      key={m.month}
                      className="rounded-xl bg-white border border-slate-200/80 shadow-2xs overflow-hidden"
                    >
                      <div className="px-2.5 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-1.5 min-w-0">
                          <span className="text-[13px] font-black text-slate-900 truncate">
                            {formatMonthLabel(m.month)}
                          </span>
                          <span className="text-[10px] text-slate-400 font-semibold tabular-nums whitespace-nowrap">
                            {m.activeDaysCount} ngày · {m.orderCount} đơn
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={closingMonth === m.month}
                          onClick={async () => {
                            setClosingMonth(m.month);
                            try {
                              await onToggleCloseMonth(m);
                            } finally {
                              setClosingMonth(null);
                            }
                          }}
                          className={`h-6 inline-flex items-center gap-1 px-2 rounded-full text-[10px] font-bold border transition touch-manipulation shrink-0 ${
                            m.isClosed
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {m.isClosed ? (
                            <>
                              <CheckCircle2 className="w-2.5 h-2.5" /> Đã chốt
                            </>
                          ) : (
                            <>
                              <Lock className="w-2.5 h-2.5" /> Chốt sổ
                            </>
                          )}
                        </button>
                      </div>

                      <div className="px-2.5 py-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Doanh thu</span>
                          <span className="font-black text-blue-600">
                            {formatPlainVnd(m.totalRevenue)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Chi phí</span>
                          <span className="font-black text-rose-600">
                            {formatPlainVnd(m.totalExpense)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Đã thu</span>
                          <span className="font-bold text-emerald-700">
                            {formatPlainVnd(m.paidTotalAmount)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Còn nợ</span>
                          <span className="font-bold text-amber-600">
                            {formatPlainVnd(m.unpaidAmount)}
                          </span>
                        </div>
                      </div>

                      <div className="px-2.5 py-1 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="text-[10px] text-slate-400 truncate">
                          TM {formatCompactVnd(m.paidCashAmount)} · CK{' '}
                          {formatCompactVnd(m.paidBankAmount)}
                        </span>
                        <span className="inline-flex items-baseline gap-1 shrink-0">
                          <span className="text-[10px] font-bold text-slate-500">Lãi:</span>
                          <span
                            className={`text-xs font-black ${
                              m.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {`${m.netProfit >= 0 ? '+' : ''}${formatVnd(m.netProfit)}`}
                          </span>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table View */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[700px]">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase">
                        <th className="py-2 px-3">Tháng</th>
                        <th className="py-2 px-2.5 text-right">Đơn</th>
                        <th className="py-2 px-2.5 text-right">Doanh thu</th>
                        <th className="py-2 px-2.5 text-right">Đã thu (TM/CK)</th>
                        <th className="py-2 px-2.5 text-right">Còn nợ</th>
                        <th className="py-2 px-2.5 text-right">Chi phí</th>
                        <th className="py-2 px-2.5 text-right">Lãi (Thu−Chi)</th>
                        <th className="py-2 px-3 text-center">Đối chiếu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                      {monthlyLedgers.map((m) => (
                        <tr key={m.month} className="hover:bg-slate-50/60 transition">
                          <td className="py-2 px-3 font-bold text-slate-900 whitespace-nowrap">
                            <div>{formatMonthLabel(m.month)}</div>
                            <div className="text-[10px] text-slate-400 font-normal">
                              {m.activeDaysCount} ngày hoạt động
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-right font-semibold text-slate-700">
                            {m.orderCount}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-blue-600 whitespace-nowrap">
                            {formatPlainVnd(m.totalRevenue)}
                          </td>
                          <td className="py-2 px-2.5 text-right whitespace-nowrap">
                            <div className="font-bold text-emerald-700">
                              {formatPlainVnd(m.paidTotalAmount)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              TM {formatPlainVnd(m.paidCashAmount)} / CK{' '}
                              {formatPlainVnd(m.paidBankAmount)}
                            </div>
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-amber-600 whitespace-nowrap">
                            {formatPlainVnd(m.unpaidAmount)}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-rose-600 whitespace-nowrap">
                            {formatPlainVnd(m.totalExpense)}
                          </td>
                          <td
                            className={`py-2 px-2.5 text-right font-black whitespace-nowrap ${
                              m.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {`${m.netProfit >= 0 ? '+' : ''}${formatPlainVnd(m.netProfit)}`}
                          </td>
                          <td className="py-2 px-3 text-center whitespace-nowrap">
                            <button
                              type="button"
                              disabled={closingMonth === m.month}
                              onClick={async () => {
                                setClosingMonth(m.month);
                                try {
                                  await onToggleCloseMonth(m);
                                } finally {
                                  setClosingMonth(null);
                                }
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border transition ${
                                m.isClosed
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {m.isClosed ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3" /> Đã chốt
                                </>
                              ) : (
                                <>
                                  <Lock className="w-3 h-3" /> Chốt sổ
                                </>
                              )}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )
          ) : dailyLedgers.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              Chưa có sổ cái ngày nào
            </div>
          ) : (
            <>
              {/* Compact Mobile Card View for Daily Ledgers */}
              <div className="sm:hidden p-2 space-y-1.5 bg-slate-50/50">
                {dailyLedgers.map((d) => {
                  const hasSheet = activeSheetDates.has(d.date);
                  const net = (d.totalRevenue || 0) - (d.totalExpense || 0);
                  return (
                    <div
                      key={d.date}
                      className="rounded-xl bg-white border border-slate-200/80 shadow-2xs overflow-hidden"
                    >
                      <div className="px-2.5 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-black text-slate-900 tabular-nums">
                            {formatShortDateDMY(d.date)}
                          </span>
                          <span className="px-1.5 py-[1px] rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold tabular-nums">
                            {d.orderCount} đơn
                          </span>
                        </div>
                        {hasSheet ? (
                          <button
                            type="button"
                            onClick={() => onJumpToOrderDate(d.date)}
                            className="h-6 inline-flex items-center gap-1 px-2 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold active:scale-95 transition touch-manipulation"
                          >
                            Chi tiết <ExternalLink className="w-2.5 h-2.5" />
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">
                            <Archive className="w-2.5 h-2.5" /> Sổ cái
                          </span>
                        )}
                      </div>

                      <div className="px-2.5 py-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Doanh thu</span>
                          <span className="font-black text-blue-600">
                            {formatPlainVnd(d.totalRevenue)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Chi phí</span>
                          <span className="font-black text-rose-600">
                            {formatPlainVnd(d.totalExpense)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Đã thu</span>
                          <span className="font-bold text-emerald-700">
                            {formatPlainVnd(d.paidTotalAmount)}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-1">
                          <span className="text-slate-400 font-semibold">Còn nợ</span>
                          <span className="font-bold text-amber-600">
                            {formatPlainVnd(d.unpaidAmount)}
                          </span>
                        </div>
                      </div>

                      <div className="px-2.5 py-1 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between tabular-nums">
                        <span className="text-[10px] font-bold text-slate-500">Lãi (Thu − Chi)</span>
                        <span
                          className={`text-xs font-black ${
                            net >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {`${net >= 0 ? '+' : ''}${formatVnd(net)}`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View for Daily Ledgers */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-100 text-[11px] font-bold text-slate-500 uppercase">
                      <th className="py-2 px-3">Ngày</th>
                      <th className="py-2 px-2.5 text-right">Đơn</th>
                      <th className="py-2 px-2.5 text-right">Doanh thu</th>
                      <th className="py-2 px-2.5 text-right">Đã thu</th>
                      <th className="py-2 px-2.5 text-right">Còn nợ</th>
                      <th className="py-2 px-2.5 text-right">Chi phí</th>
                      <th className="py-2 px-2.5 text-right">Lãi (Thu−Chi)</th>
                      <th className="py-2 px-3 text-center">Nguồn</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                    {dailyLedgers.map((d) => {
                      const hasSheet = activeSheetDates.has(d.date);
                      const net = (d.totalRevenue || 0) - (d.totalExpense || 0);
                      return (
                        <tr key={d.date} className="hover:bg-slate-50/60 transition">
                          <td className="py-1.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            {formatShortDateDMY(d.date)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold text-slate-700">
                            {d.orderCount}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-blue-600 whitespace-nowrap">
                            {formatPlainVnd(d.totalRevenue)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-emerald-700 whitespace-nowrap">
                            {formatPlainVnd(d.paidTotalAmount)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-amber-600 whitespace-nowrap">
                            {formatPlainVnd(d.unpaidAmount)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-rose-600 whitespace-nowrap">
                            {formatPlainVnd(d.totalExpense)}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 text-right font-black whitespace-nowrap ${
                              net >= 0 ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {`${net >= 0 ? '+' : ''}${formatPlainVnd(net)}`}
                          </td>
                          <td className="py-1.5 px-3 text-center whitespace-nowrap">
                            {hasSheet ? (
                              <button
                                type="button"
                                onClick={() => onJumpToOrderDate(d.date)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 text-[11px] font-bold transition"
                                title="Mở bảng Order chi tiết ngày này"
                              >
                                Chi tiết <ExternalLink className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[11px] font-bold">
                                <Archive className="w-3 h-3" /> Sổ cái
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {canLoadMoreDaily && onLoadMoreDaily && (
                <div className="p-2.5 text-center border-t border-slate-100">
                  <button
                    type="button"
                    onClick={onLoadMoreDaily}
                    className="h-8 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 text-xs font-bold transition touch-manipulation"
                  >
                    Tải thêm các ngày cũ hơn
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
