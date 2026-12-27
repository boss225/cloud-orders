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
    <div className="space-y-3.5 sm:space-y-4">
      {/* Top 2-Card Section Switcher: instant 1-tap access to both Hàng hóa & Sổ cái without long scrolling */}
      <div
        role="tablist"
        aria-label="Chọn mục Hàng hóa hoặc Sổ cái"
        className="grid grid-cols-2 gap-2.5 sm:gap-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'dishes'}
          onClick={() => onChangeSection('dishes')}
          className={`text-left rounded-[20px] p-3.5 sm:p-4 border transition active:scale-[0.99] touch-manipulation flex flex-col justify-between gap-1.5 ${
            activeSection === 'dishes'
              ? 'bg-gradient-to-br from-white via-orange-50/40 to-amber-50/70 border-orange-300 ring-2 ring-orange-400/35 shadow-sm'
              : 'finance-card hover:border-slate-300/90 opacity-85 hover:opacity-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-fluid-xs sm:text-fluid-sm font-black text-slate-900 truncate">
              <span
                className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                  activeSection === 'dishes'
                    ? 'bg-orange-500 text-white shadow-xs'
                    : 'bg-orange-50 text-orange-600'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Hàng hóa</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black tabular-nums shrink-0 ${
                activeSection === 'dishes'
                  ? 'bg-orange-100 text-orange-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {dishStats.length} món
            </span>
          </div>

          <div className="min-w-0">
            <div className="text-[clamp(0.95rem,4vw,1.25rem)] font-black text-slate-900 tabular-nums truncate">
              {formatVnd(totalDishRevenue)}
            </div>
            <div className="text-[11px] text-slate-500 truncate tabular-nums">
              {formatQuantity(totalDishQty)} phần · {periodLabel}
            </div>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'ledger'}
          onClick={() => onChangeSection('ledger')}
          className={`text-left rounded-[20px] p-3.5 sm:p-4 border transition active:scale-[0.99] touch-manipulation flex flex-col justify-between gap-1.5 ${
            activeSection === 'ledger'
              ? 'bg-gradient-to-br from-white via-emerald-50/40 to-teal-50/60 border-emerald-300 ring-2 ring-emerald-400/35 shadow-sm'
              : 'finance-card hover:border-slate-300/90 opacity-85 hover:opacity-100'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-fluid-xs sm:text-fluid-sm font-black text-slate-900 truncate">
              <span
                className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                  activeSection === 'ledger'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-emerald-50 text-emerald-600'
                }`}
              >
                <BookOpenCheck className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Sổ cái</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black tabular-nums shrink-0 ${
                activeSection === 'ledger'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {monthlyLedgers.length} tháng
            </span>
          </div>

          <div className="min-w-0">
            <div className="text-[clamp(0.95rem,4vw,1.25rem)] font-black text-emerald-700 tabular-nums truncate">
              {dailyLedgers.length} ngày đối chiếu
            </div>
            <div className="text-[11px] text-slate-500 truncate tabular-nums">
              {closedMonthsCount > 0
                ? `Đã chốt ${closedMonthsCount}/${monthlyLedgers.length} tháng`
                : 'Lưu trữ số tổng vĩnh viễn'}
            </div>
          </div>
        </button>
      </div>

      {/* Section 1: Hàng hóa bán ra */}
      {activeSection === 'dishes' && (
        <section
          role="tabpanel"
          aria-label="Hàng hóa bán ra"
          className="finance-card rounded-[22px] overflow-hidden"
        >
          <div className="p-3.5 sm:p-4 border-b border-slate-100 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-fluid-base font-black text-slate-900 flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-orange-500 shrink-0" />
                  <span className="truncate">Hàng hóa · {periodLabel}</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {filteredDishes.length} món · Tổng tiền hàng:{' '}
                  <strong className="text-slate-800">{formatVnd(totalDishRevenue)}</strong>
                </p>
              </div>
              {filteredDishes.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportDishesCsv}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-700 text-fluid-xs font-bold flex items-center gap-1 shrink-0 transition touch-manipulation"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-600" />
                  <span>CSV</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:flex sm:items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={dishSearch}
                  onChange={(e) => setDishSearch(e.target.value)}
                  placeholder="Tìm tên món..."
                  className="finance-input min-h-[40px] w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-blue-500 text-fluid-xs outline-none transition"
                />
              </div>
              <select
                value={dishSort}
                onChange={(e) =>
                  setDishSort(e.target.value as 'qty_desc' | 'rev_desc' | 'qty_asc')
                }
                className="finance-input min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-fluid-xs font-bold text-slate-700 outline-none"
              >
                <option value="qty_desc">Bán chạy nhất (SL)</option>
                <option value="rev_desc">Doanh thu cao nhất</option>
                <option value="qty_asc">Bán ít nhất (SL)</option>
              </select>
            </div>
          </div>

          {filteredDishes.length === 0 ? (
            <div className="py-10 text-center text-fluid-xs text-slate-400">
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
                    className="px-3.5 sm:px-4 py-3 flex items-center justify-between gap-3 border-b border-slate-100 lg:odd:border-r hover:bg-slate-50/60 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`w-6 h-6 rounded-full text-xs font-black flex items-center justify-center shrink-0 tabular-nums ${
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
                        <div className="text-fluid-sm font-bold text-slate-800 truncate">
                          {dish.name}
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <div className="h-1.5 flex-1 max-w-[110px] sm:max-w-[150px] rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-blue-500"
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {dish.orderCount} đơn · {pct}%
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-fluid-sm font-black text-slate-900">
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
          className="finance-card rounded-[22px] overflow-hidden"
        >
          <div className="p-3.5 sm:p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-fluid-base font-black text-slate-900 flex items-center gap-2">
                  <BookOpenCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  Sổ cái đối chiếu (Vĩnh viễn)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Số tổng tự chốt an toàn trước khi dọn chi tiết sau 60 ngày
                </p>
              </div>
            </div>

            {/* Mobile-friendly controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="grid grid-cols-2 sm:inline-flex bg-slate-100 p-1 rounded-xl text-fluid-xs font-bold">
                <button
                  type="button"
                  onClick={() => setLedgerView('monthly')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg transition touch-manipulation ${
                    ledgerView === 'monthly'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Theo Tháng ({monthlyLedgers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setLedgerView('daily')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg transition touch-manipulation ${
                    ledgerView === 'daily'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Theo Ngày ({dailyLedgers.length})
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRebuilding}
                  onClick={onRebuildLedgers}
                  className="flex-1 sm:flex-initial min-h-[38px] px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 active:scale-[0.98] disabled:opacity-50 text-blue-700 border border-blue-200 text-fluid-xs font-bold flex items-center justify-center gap-1.5 transition touch-manipulation"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRebuilding ? 'animate-spin' : ''}`} />
                  <span>{isRebuilding ? 'Đang đồng bộ...' : 'Đồng bộ sổ cái'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportLedgerCsv}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 active:scale-[0.98] border border-slate-200 text-slate-700 text-fluid-xs font-bold flex items-center gap-1.5 transition touch-manipulation"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-600" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
          </div>

          {/* MONTHLY VIEW */}
          {ledgerView === 'monthly' ? (
            monthlyLedgers.length === 0 ? (
              <div className="py-10 text-center text-fluid-xs text-slate-400">
                Chưa có sổ cái tháng nào. Bấm &quot;Đồng bộ sổ cái&quot; để khởi tạo từ dữ liệu hiện có.
              </div>
            ) : (
              <>
                {/* Mobile Card View (zero horizontal scroll!) */}
                <div className="sm:hidden p-3 space-y-3 bg-slate-50/50">
                  {monthlyLedgers.map((m) => (
                    <div
                      key={m.month}
                      className="rounded-2xl bg-white border border-slate-200/80 shadow-2xs overflow-hidden"
                    >
                      <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div>
                          <div className="text-fluid-sm font-black text-slate-900">
                            {formatMonthLabel(m.month)}
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {m.activeDaysCount} ngày · {m.orderCount} đơn
                          </div>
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
                          className={`min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition touch-manipulation ${
                            m.isClosed
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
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
                      </div>

                      <div className="p-3.5 grid grid-cols-2 gap-3 tabular-nums">
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Doanh thu</div>
                          <div className="text-sm font-black text-blue-600">
                            {formatVnd(m.totalRevenue)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Chi phí</div>
                          <div className="text-sm font-black text-rose-600">
                            {formatVnd(m.totalExpense)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Đã thu</div>
                          <div className="text-sm font-bold text-emerald-700">
                            {formatVnd(m.paidTotalAmount)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            TM {formatPlainVnd(m.paidCashAmount)} · CK{' '}
                            {formatPlainVnd(m.paidBankAmount)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Còn nợ</div>
                          <div className="text-sm font-bold text-amber-600">
                            {formatVnd(m.unpaidAmount)}
                          </div>
                        </div>
                      </div>

                      <div className="px-3.5 py-2.5 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between tabular-nums">
                        <span className="text-xs font-bold text-slate-600">Lãi (Thu − Chi)</span>
                        <span
                          className={`text-sm font-black ${
                            m.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {`${m.netProfit >= 0 ? '+' : ''}${formatVnd(m.netProfit)}`}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table View */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[720px]">
                    <thead>
                      <tr className="bg-slate-50/80 border-b border-slate-100 text-fluid-2xs font-bold text-slate-500 uppercase">
                        <th className="py-2.5 px-4">Tháng</th>
                        <th className="py-2.5 px-3 text-right">Đơn</th>
                        <th className="py-2.5 px-3 text-right">Doanh thu</th>
                        <th className="py-2.5 px-3 text-right">Đã thu (TM/CK)</th>
                        <th className="py-2.5 px-3 text-right">Còn nợ</th>
                        <th className="py-2.5 px-3 text-right">Chi phí</th>
                        <th className="py-2.5 px-3 text-right">Lãi (Thu−Chi)</th>
                        <th className="py-2.5 px-4 text-center">Đối chiếu</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-fluid-xs tabular-nums">
                      {monthlyLedgers.map((m) => (
                        <tr key={m.month} className="hover:bg-slate-50/60 transition">
                          <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap">
                            <div>{formatMonthLabel(m.month)}</div>
                            <div className="text-fluid-2xs text-slate-400 font-normal">
                              {m.activeDaysCount} ngày hoạt động
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-semibold text-slate-700">
                            {m.orderCount}
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-blue-600 whitespace-nowrap">
                            {formatPlainVnd(m.totalRevenue)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="font-bold text-emerald-700">
                              {formatPlainVnd(m.paidTotalAmount)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              TM {formatPlainVnd(m.paidCashAmount)} / CK{' '}
                              {formatPlainVnd(m.paidBankAmount)}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-amber-600 whitespace-nowrap">
                            {formatPlainVnd(m.unpaidAmount)}
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-rose-600 whitespace-nowrap">
                            {formatPlainVnd(m.totalExpense)}
                          </td>
                          <td
                            className={`py-3 px-3 text-right font-black whitespace-nowrap ${
                              m.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {`${m.netProfit >= 0 ? '+' : ''}${formatPlainVnd(m.netProfit)}`}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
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
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-fluid-2xs font-bold border transition ${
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
            <div className="py-10 text-center text-fluid-xs text-slate-400">
              Chưa có sổ cái ngày nào
            </div>
          ) : (
            <>
              {/* Mobile Card View for Daily Ledgers */}
              <div className="sm:hidden p-3 space-y-2.5 bg-slate-50/50">
                {dailyLedgers.map((d) => {
                  const hasSheet = activeSheetDates.has(d.date);
                  const net = (d.totalRevenue || 0) - (d.totalExpense || 0);
                  return (
                    <div
                      key={d.date}
                      className="rounded-2xl bg-white border border-slate-200/80 shadow-2xs overflow-hidden"
                    >
                      <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-fluid-sm font-black text-slate-900 tabular-nums">
                            {formatShortDateDMY(d.date)}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold tabular-nums">
                            {d.orderCount} đơn
                          </span>
                        </div>
                        {hasSheet ? (
                          <button
                            type="button"
                            onClick={() => onJumpToOrderDate(d.date)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-bold active:scale-95 transition touch-manipulation"
                          >
                            Chi tiết <ExternalLink className="w-3 h-3" />
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[11px] font-bold">
                            <Archive className="w-3 h-3" /> Sổ cái
                          </span>
                        )}
                      </div>

                      <div className="p-3.5 grid grid-cols-2 gap-2.5 tabular-nums">
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Doanh thu</div>
                          <div className="text-sm font-black text-blue-600">
                            {formatVnd(d.totalRevenue)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Chi phí</div>
                          <div className="text-sm font-black text-rose-600">
                            {formatVnd(d.totalExpense)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Đã thu</div>
                          <div className="text-xs font-bold text-emerald-700">
                            {formatVnd(d.paidTotalAmount)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400 font-semibold">Còn nợ</div>
                          <div className="text-xs font-bold text-amber-600">
                            {formatVnd(d.unpaidAmount)}
                          </div>
                        </div>
                      </div>

                      <div className="px-3.5 py-2 bg-slate-50/90 border-t border-slate-100 flex items-center justify-between tabular-nums">
                        <span className="text-[11px] font-bold text-slate-600">Lãi (Thu − Chi)</span>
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
                <table className="w-full text-left border-collapse min-w-[700px]">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-100 text-fluid-2xs font-bold text-slate-500 uppercase">
                      <th className="py-2.5 px-4">Ngày</th>
                      <th className="py-2.5 px-3 text-right">Đơn</th>
                      <th className="py-2.5 px-3 text-right">Doanh thu</th>
                      <th className="py-2.5 px-3 text-right">Đã thu</th>
                      <th className="py-2.5 px-3 text-right">Còn nợ</th>
                      <th className="py-2.5 px-3 text-right">Chi phí</th>
                      <th className="py-2.5 px-3 text-right">Lãi (Thu−Chi)</th>
                      <th className="py-2.5 px-4 text-center">Nguồn</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-fluid-xs tabular-nums">
                    {dailyLedgers.map((d) => {
                      const hasSheet = activeSheetDates.has(d.date);
                      const net = (d.totalRevenue || 0) - (d.totalExpense || 0);
                      return (
                        <tr key={d.date} className="hover:bg-slate-50/60 transition">
                          <td className="py-2.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                            {formatShortDateDMY(d.date)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-slate-700">
                            {d.orderCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-blue-600 whitespace-nowrap">
                            {formatPlainVnd(d.totalRevenue)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                            {formatPlainVnd(d.paidTotalAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-amber-600 whitespace-nowrap">
                            {formatPlainVnd(d.unpaidAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-rose-600 whitespace-nowrap">
                            {formatPlainVnd(d.totalExpense)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-black whitespace-nowrap ${
                              net >= 0 ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {`${net >= 0 ? '+' : ''}${formatPlainVnd(net)}`}
                          </td>
                          <td className="py-2.5 px-4 text-center whitespace-nowrap">
                            {hasSheet ? (
                              <button
                                type="button"
                                onClick={() => onJumpToOrderDate(d.date)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 text-fluid-2xs font-bold transition"
                                title="Mở bảng Order chi tiết ngày này"
                              >
                                Chi tiết <ExternalLink className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-fluid-2xs font-bold">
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
                <div className="p-3.5 text-center border-t border-slate-100">
                  <button
                    type="button"
                    onClick={onLoadMoreDaily}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 text-fluid-xs font-bold transition touch-manipulation"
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
