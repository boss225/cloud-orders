'use client';

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Banknote,
  CreditCard,
  QrCode,
  RotateCcw,
  CheckCircle2,
  Clock,
  Archive,
  Download,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { PaymentMethod } from '@/types';
import { getTodayString } from '@/lib/utils';
import { FinanceOrderEntry } from './OverviewTab';
import {
  downloadCsv,
  formatPlainVnd,
  formatShortDateDMY,
  formatTimeVN,
  formatVnd,
  removeVietnameseTones,
} from './financeHelpers';

interface Props {
  periodLabel: string;
  isAllTime: boolean;
  periodRevenue: number;
  periodPaidCash: number;
  periodPaidBank: number;
  periodUnpaidOrders: FinanceOrderEntry[];
  allTimeUnpaidCount: number;
  allTimeUnpaidAmount: number;
  periodPaidOrders: FinanceOrderEntry[];
  hasArchivedPeriodNotice?: boolean;
  busyOrderId: string | null;
  isBulkBusy?: boolean;
  onSetOrderPaid: (entry: FinanceOrderEntry, method: PaymentMethod | null) => Promise<void>;
  onBulkSetOrdersPaid: (entries: FinanceOrderEntry[], method: PaymentMethod) => Promise<void>;
  onSelectAllTimePeriod?: () => void;
  onOpenBill: (entry: FinanceOrderEntry) => void;
}

export default function DebtsTab({
  periodLabel,
  isAllTime,
  periodRevenue,
  periodPaidCash,
  periodPaidBank,
  periodUnpaidOrders,
  allTimeUnpaidCount,
  allTimeUnpaidAmount,
  periodPaidOrders,
  hasArchivedPeriodNotice = false,
  busyOrderId,
  isBulkBusy = false,
  onSetOrderPaid,
  onBulkSetOrdersPaid,
  onSelectAllTimePeriod,
  onOpenBill,
}: Props) {
  const [subTab, setSubTab] = useState<'unpaid' | 'paid'>('unpaid');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'amount_desc'>('date_desc');
  const [paidMethodFilter, setPaidMethodFilter] = useState<'all' | 'cash' | 'bank_transfer'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMethod, setBulkMethod] = useState<PaymentMethod | null>(null);

  const selectAllRef = useRef<HTMLInputElement>(null);
  const lastToggledIdRef = useRef<string | null>(null);

  const totalPeriodUnpaid = useMemo(
    () => periodUnpaidOrders.reduce((s, o) => s + o.totalAmount, 0),
    [periodUnpaidOrders]
  );

  const filteredList = useMemo(() => {
    const base = subTab === 'unpaid' ? periodUnpaidOrders : periodPaidOrders;
    const q = removeVietnameseTones(deferredSearch.trim());

    const filtered = base.filter((entry) => {
      if (subTab === 'paid' && paidMethodFilter !== 'all') {
        const m = entry.paymentMethod || 'cash';
        if (m !== paidMethodFilter) return false;
      }
      if (!q) return true;
      const hay = removeVietnameseTones(
        `${entry.customerName} ${entry.roomOrAddress} ${entry.phone || ''} ${entry.itemsSummary} ${entry.date}`
      );
      return hay.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'amount_desc') {
        return b.totalAmount - a.totalAmount || b.date.localeCompare(a.date);
      }
      if (sortBy === 'date_asc') {
        return a.date.localeCompare(b.date) || a.stt - b.stt;
      }
      if (subTab === 'paid') {
        return (b.paidAt || b.date).localeCompare(a.paidAt || a.date);
      }
      return b.date.localeCompare(a.date) || b.stt - a.stt;
    });
  }, [subTab, periodUnpaidOrders, periodPaidOrders, deferredSearch, sortBy, paidMethodFilter]);

  // Clear selection when leaving unpaid sub-tab or when period changes
  useEffect(() => {
    if (subTab !== 'unpaid') {
      setSelectedIds(new Set());
      lastToggledIdRef.current = null;
    }
  }, [subTab]);

  // Keep selectedIds pruned to currently unpaid orders in this period
  useEffect(() => {
    const validIds = new Set(periodUnpaidOrders.map((e) => e.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of Array.from(prev)) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [periodUnpaidOrders]);

  // Only operate on currently visible unpaid orders so hidden/filtered-out rows are never affected
  const selectedEntries = useMemo(() => {
    if (subTab !== 'unpaid' || selectedIds.size === 0) return [];
    return filteredList.filter((e) => !e.isPaid && selectedIds.has(e.id));
  }, [subTab, filteredList, selectedIds]);

  const selectedTotalAmount = useMemo(
    () => selectedEntries.reduce((sum, e) => sum + e.totalAmount, 0),
    [selectedEntries]
  );

  const allVisibleSelected =
    subTab === 'unpaid' &&
    filteredList.length > 0 &&
    selectedEntries.length === filteredList.length;
  const someVisibleSelected = selectedEntries.length > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const handleToggleSelectAll = () => {
    if (isBulkBusy) return;
    if (allVisibleSelected) {
      const visibleIds = new Set(filteredList.map((e) => e.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of Array.from(visibleIds)) next.delete(id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const e of filteredList) next.add(e.id);
        return next;
      });
    }
  };

  const handleToggleRow = (entryId: string, shiftKey = false) => {
    if (isBulkBusy) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const willSelect = !next.has(entryId);

      if (shiftKey && lastToggledIdRef.current) {
        const startIdx = filteredList.findIndex((e) => e.id === lastToggledIdRef.current);
        const endIdx = filteredList.findIndex((e) => e.id === entryId);
        if (startIdx !== -1 && endIdx !== -1) {
          const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = from; i <= to; i++) {
            const id = filteredList[i].id;
            if (willSelect) next.add(id);
            else next.delete(id);
          }
          return next;
        }
      }

      if (willSelect) next.add(entryId);
      else next.delete(entryId);
      return next;
    });
    lastToggledIdRef.current = entryId;
  };

  const handleBulkCollect = async (method: PaymentMethod) => {
    if (isBulkBusy || selectedEntries.length === 0) return;
    setBulkMethod(method);
    try {
      await onBulkSetOrdersPaid(selectedEntries, method);
      setSelectedIds(new Set());
      lastToggledIdRef.current = null;
    } finally {
      setBulkMethod(null);
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      [
        'Ngày bán',
        'Ca',
        'Khách hàng',
        'Phòng/Địa chỉ',
        'Chi tiết món',
        'Số tiền (VNĐ)',
        'Trạng thái',
        'Hình thức',
        'Thời gian trả',
      ],
      filteredList.map((e) => [
        e.date,
        e.session === 'afternoon' ? 'Chiều' : 'Sáng',
        e.customerName,
        e.roomOrAddress,
        e.itemsSummary,
        e.totalAmount,
        e.isPaid ? 'Đã trả' : 'Chưa trả',
        e.isPaid ? (e.paymentMethod === 'bank_transfer' ? 'Chuyển khoản' : 'Tiền mặt') : '',
        e.paidAt ? formatTimeVN(e.paidAt) : '',
      ]),
      `${subTab === 'unpaid' ? 'khach-dang-no' : 'don-da-tra'}-${getTodayString()}.csv`
    );
  };

  const hasOtherPeriodUnpaid = !isAllTime && allTimeUnpaidCount > periodUnpaidOrders.length;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Mobile-first compact KPI grid: Hero Debt card on top + 2-col Revenue/Paid below; 3-col on desktop */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
        <div className="col-span-2 sm:col-span-1 sm:order-3 rounded-[20px] bg-gradient-to-br from-amber-50 to-orange-50/90 border border-amber-200/90 shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between sm:block gap-2">
            <div className="min-w-0">
              <div className="text-[11px] sm:text-fluid-2xs font-bold text-amber-800 truncate">
                {isAllTime ? 'Đang nợ · Toàn thời gian' : `Đang nợ kỳ · ${periodLabel}`}
              </div>
              <div className="mt-0.5 sm:mt-1 text-2xl sm:text-xl font-black text-amber-700 tabular-nums leading-tight">
                {formatVnd(totalPeriodUnpaid)}
              </div>
            </div>
            <div className="sm:mt-0.5 px-2.5 py-1 sm:p-0 rounded-full bg-amber-100/90 sm:bg-transparent text-xs sm:text-fluid-2xs text-amber-800 font-bold tabular-nums shrink-0">
              {periodUnpaidOrders.length} đơn nợ
            </div>
          </div>

          {hasOtherPeriodUnpaid && onSelectAllTimePeriod && (
            <button
              type="button"
              onClick={onSelectAllTimePeriod}
              className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-bold text-amber-800/90 hover:text-amber-950 underline decoration-amber-400/80 underline-offset-2 self-start transition touch-manipulation"
            >
              <span className="tabular-nums">
                Tất cả kỳ: {allTimeUnpaidCount} đơn ({formatVnd(allTimeUnpaidAmount)})
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          )}
        </div>

        <div className="sm:order-1 finance-card rounded-[20px] p-3.5 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-fluid-2xs font-bold text-slate-500 truncate">
            Doanh thu kỳ
          </div>
          <div className="mt-1 text-[clamp(0.95rem,4.2vw,1.25rem)] font-black text-blue-600 tabular-nums truncate">
            {formatVnd(periodRevenue)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400 truncate">{periodLabel}</div>
        </div>

        <div className="sm:order-2 finance-card rounded-[20px] p-3.5 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-fluid-2xs font-bold text-slate-500 truncate">
            Đã thu kỳ
          </div>
          <div className="mt-1 text-[clamp(0.95rem,4.2vw,1.25rem)] font-black text-emerald-600 tabular-nums truncate">
            {formatVnd(periodPaidCash + periodPaidBank)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums truncate">
            TM {formatPlainVnd(periodPaidCash)} · CK {formatPlainVnd(periodPaidBank)}
          </div>
        </div>
      </div>

      {/* Sub-tabs & Controls (overflow-clip preserves rounded corners without breaking sticky bar) */}
      <section className="finance-card rounded-[22px] overflow-clip">
        <div className="p-3.5 sm:p-4 border-b border-slate-100 space-y-2.5 sm:space-y-3">
          <div className="flex items-center justify-between gap-2">
            {/* Unpaid / Paid segmented switcher (full-width on mobile) */}
            <div className="flex-1 sm:flex-initial grid grid-cols-2 sm:inline-flex bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setSubTab('unpaid')}
                className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg text-fluid-xs font-bold transition flex items-center justify-center gap-1.5 touch-manipulation ${
                  subTab === 'unpaid'
                    ? 'bg-white text-amber-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>Đang nợ</span>
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black tabular-nums">
                  {periodUnpaidOrders.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('paid')}
                className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg text-fluid-xs font-bold transition flex items-center justify-center gap-1.5 touch-manipulation ${
                  subTab === 'paid'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Đã trả</span>
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black tabular-nums">
                  {periodPaidOrders.length}
                </span>
              </button>
            </div>

            {filteredList.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-700 text-fluid-xs font-bold flex items-center gap-1 shrink-0 transition touch-manipulation"
                title="Xuất CSV"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden sm:inline">Xuất CSV</span>
              </button>
            )}
          </div>

          {/* Search, Sort & Method filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[170px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên khách, phòng, món..."
                className="finance-input min-h-[40px] w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:border-blue-500 text-fluid-xs outline-none transition"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              {subTab === 'paid' && (
                <select
                  value={paidMethodFilter}
                  onChange={(e) =>
                    setPaidMethodFilter(e.target.value as 'all' | 'cash' | 'bank_transfer')
                  }
                  className="finance-input flex-1 sm:flex-initial min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-fluid-xs font-bold text-slate-700 outline-none"
                >
                  <option value="all">Mọi hình thức</option>
                  <option value="cash">Tiền mặt</option>
                  <option value="bank_transfer">Chuyển khoản</option>
                </select>
              )}

              <select
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'date_desc' | 'date_asc' | 'amount_desc')
                }
                className="finance-input flex-1 sm:flex-initial min-h-[40px] px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-fluid-xs font-bold text-slate-700 outline-none"
              >
                <option value="date_desc">Mới nhất</option>
                <option value="date_asc">Cũ nhất</option>
                <option value="amount_desc">Số tiền cao nhất</option>
              </select>
            </div>
          </div>
        </div>

        {/* Sticky Bulk Selection & Quick Collect Bar (Unpaid sub-tab) */}
        {subTab === 'unpaid' && filteredList.length > 0 && (
          <div
            className={`sticky top-[102px] sm:top-[56px] z-20 px-3.5 sm:px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 transition-colors ${
              selectedEntries.length > 0
                ? 'bg-blue-50/95 backdrop-blur-md border-blue-200/80 shadow-xs'
                : 'bg-slate-50/95 backdrop-blur-sm border-slate-100'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <label className="min-h-[34px] inline-flex items-center gap-2.5 cursor-pointer select-none touch-manipulation">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={handleToggleSelectAll}
                  disabled={isBulkBusy}
                  aria-label={
                    allVisibleSelected
                      ? 'Bỏ chọn tất cả đơn đang hiển thị'
                      : 'Chọn tất cả đơn đang hiển thị'
                  }
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 accent-blue-600 cursor-pointer disabled:opacity-50"
                />
                {selectedEntries.length > 0 ? (
                  <span className="text-fluid-xs font-extrabold text-slate-900 tabular-nums">
                    Đã chọn {selectedEntries.length}/{filteredList.length}
                    <span className="ml-1.5 text-amber-700">
                      · {formatVnd(selectedTotalAmount)}
                    </span>
                  </span>
                ) : (
                  <span className="text-fluid-xs font-bold text-slate-700 tabular-nums">
                    Chọn tất cả ({filteredList.length} đơn)
                  </span>
                )}
              </label>

              {selectedEntries.length > 0 && !isBulkBusy && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds(new Set());
                    lastToggledIdRef.current = null;
                  }}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 underline underline-offset-2 transition touch-manipulation shrink-0"
                >
                  Bỏ chọn
                </button>
              )}
            </div>

            {selectedEntries.length > 0 ? (
              <div className="w-full sm:w-auto grid grid-cols-2 sm:flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBulkBusy}
                  onClick={() => handleBulkCollect('cash')}
                  className="min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 text-white text-fluid-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition touch-manipulation"
                >
                  {isBulkBusy && bulkMethod === 'cash' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Banknote className="w-3.5 h-3.5" />
                  )}
                  <span>Thu TM ({selectedEntries.length})</span>
                </button>
                <button
                  type="button"
                  disabled={isBulkBusy}
                  onClick={() => handleBulkCollect('bank_transfer')}
                  className="min-h-[38px] sm:min-h-[34px] px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white text-fluid-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition touch-manipulation"
                >
                  {isBulkBusy && bulkMethod === 'bank_transfer' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CreditCard className="w-3.5 h-3.5" />
                  )}
                  <span>Thu CK ({selectedEntries.length})</span>
                </button>
              </div>
            ) : (
              <span className="hidden sm:inline text-[11px] font-medium text-slate-400">
                Tick chọn nhiều đơn để Thu TM / Thu CK nhanh
              </span>
            )}
          </div>
        )}

        {/* Notice when viewing Paid tab across archived >60-day range */}
        {subTab === 'paid' && hasArchivedPeriodNotice && (
          <div className="px-3.5 sm:px-4 py-2.5 bg-blue-50/80 border-b border-blue-100 text-[11px] sm:text-fluid-2xs text-blue-800">
            ℹ️ Danh sách chi tiết đơn đã trả lưu trong <strong>60 ngày gần nhất</strong> (và các đơn nợ cũ &gt;60 ngày vừa thu). Số tổng <strong>Đã thu</strong> ở thẻ trên luôn chính xác toàn thời gian từ Sổ cái.
          </div>
        )}

        {/* Orders List (1 row = 1 order, thumb-friendly mobile action bar) */}
        {filteredList.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <div className="text-fluid-xs text-slate-400">
              {subTab === 'unpaid'
                ? `Không có đơn nợ nào trong ${isAllTime ? 'toàn thời gian' : periodLabel} 🎉`
                : 'Chưa có đơn đã thanh toán nào trong kỳ này'}
            </div>
            {subTab === 'unpaid' && hasOtherPeriodUnpaid && onSelectAllTimePeriod && !searchQuery.trim() && (
              <button
                type="button"
                onClick={onSelectAllTimePeriod}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-fluid-xs font-bold transition touch-manipulation"
              >
                <span>Xem {allTimeUnpaidCount} đơn nợ ở các kỳ khác</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredList.map((entry) => {
              const isBusy = isBulkBusy || busyOrderId === entry.id;
              const isSelected = !entry.isPaid && selectedIds.has(entry.id);
              const title =
                [entry.customerName, entry.roomOrAddress].filter(Boolean).join(' · ') ||
                `Đơn #${entry.stt}`;

              return (
                <div
                  key={`${entry.source}-${entry.id}`}
                  className={`p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50/55 hover:bg-blue-50/80'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  {/* Left: Optional Checkbox + Order Info */}
                  <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                    {!entry.isPaid && (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        aria-label={`Chọn đơn ${title}`}
                        disabled={isBulkBusy}
                        onClick={(e) => handleToggleRow(entry.id, e.shiftKey)}
                        className="mt-0.5 -ml-1.5 w-9 h-9 rounded-xl flex items-center justify-center hover:bg-slate-200/60 active:scale-95 disabled:opacity-40 shrink-0 transition touch-manipulation"
                      >
                        <span
                          className={`w-[18px] h-[18px] rounded-[5px] border-2 flex items-center justify-center transition ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {isSelected && (
                            <svg
                              viewBox="0 0 12 12"
                              className="w-3 h-3"
                              fill="none"
                              aria-hidden="true"
                            >
                              <path
                                d="M2.5 6.2L4.9 8.6L9.5 3.6"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          )}
                        </span>
                      </button>
                    )}

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-fluid-sm sm:text-base font-black text-slate-900 leading-snug break-words">
                            {title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold tabular-nums">
                              {formatShortDateDMY(entry.date)} ·{' '}
                              {entry.session === 'afternoon' ? '🌙 Chiều' : '☀️ Sáng'}
                            </span>
                            {entry.source === 'archived' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-purple-50 text-purple-700 border border-purple-200 text-[11px] font-bold">
                                <Archive className="w-3 h-3" />
                                &gt;60 ngày
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Mobile prominent amount right-aligned on header row */}
                        <span
                          className={`sm:hidden text-base font-black tabular-nums shrink-0 ${
                            entry.isPaid ? 'text-emerald-600' : 'text-amber-600'
                          }`}
                        >
                          {formatVnd(entry.totalAmount)}
                        </span>
                      </div>

                      <div className="text-fluid-xs text-slate-600 line-clamp-2">
                        {entry.itemsSummary || 'Không có món'}
                      </div>

                      {entry.isPaid && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold ${
                              entry.paymentMethod === 'bank_transfer'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {entry.paymentMethod === 'bank_transfer' ? (
                              <>
                                <CreditCard className="w-3 h-3" /> Chuyển khoản
                              </>
                            ) : (
                              <>
                                <Banknote className="w-3 h-3" /> Tiền mặt
                              </>
                            )}
                          </span>
                          {entry.paidAt && (
                            <span className="text-slate-400 tabular-nums">
                              Trả lúc: {formatTimeVN(entry.paidAt)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Desktop Amount + Mobile/Desktop Quick Actions */}
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`hidden sm:inline text-lg font-black tabular-nums ${
                        entry.isPaid ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {formatVnd(entry.totalAmount)}
                    </span>

                    {!entry.isPaid ? (
                      <div className="w-full sm:w-auto grid grid-cols-[1fr_1fr_auto] sm:flex items-center gap-2 sm:gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSetOrderPaid(entry, 'cash')}
                          className="min-h-[40px] sm:min-h-[34px] px-3 sm:px-2.5 py-2 sm:py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white text-fluid-xs sm:text-fluid-2xs font-bold flex items-center justify-center gap-1.5 transition touch-manipulation"
                          title="Đánh dấu đã thu tiền mặt"
                        >
                          <Banknote className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>Thu TM</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSetOrderPaid(entry, 'bank_transfer')}
                          className="min-h-[40px] sm:min-h-[34px] px-3 sm:px-2.5 py-2 sm:py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 text-white text-fluid-xs sm:text-fluid-2xs font-bold flex items-center justify-center gap-1.5 transition touch-manipulation"
                          title="Đánh dấu đã nhận chuyển khoản"
                        >
                          <CreditCard className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                          <span>Thu CK</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenBill(entry)}
                          className="min-h-[40px] sm:min-h-[34px] w-11 sm:w-9 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 flex items-center justify-center transition touch-manipulation"
                          title={
                            entry.source === 'sheet'
                              ? 'Mở Bill & mã VietQR nhắc nợ'
                              : 'Xem chi tiết đơn lưu trữ'
                          }
                          aria-label="Mở hóa đơn QR"
                        >
                          <QrCode className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="w-full sm:w-auto grid grid-cols-[auto_1fr] sm:flex items-center gap-2 sm:gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenBill(entry)}
                          className="min-h-[38px] sm:min-h-[34px] px-3 sm:px-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-600 text-fluid-xs font-bold flex items-center justify-center gap-1 transition touch-manipulation"
                          title="Xem chi tiết hóa đơn"
                        >
                          <QrCode className="w-4 h-4" />
                          <span className="sm:hidden">Xem bill</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (
                              confirm(
                                `Hoàn tác trạng thái thanh toán đơn của "${title}" (${formatVnd(
                                  entry.totalAmount
                                )}) về Chưa trả?`
                              )
                            ) {
                              onSetOrderPaid(entry, null);
                            }
                          }}
                          className="min-h-[38px] sm:min-h-[34px] px-3 sm:px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-amber-50 hover:text-amber-700 active:scale-[0.98] disabled:opacity-50 text-slate-600 text-fluid-xs sm:text-fluid-2xs font-bold flex items-center justify-center gap-1 transition touch-manipulation"
                          title="Hoàn tác về Chưa trả"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Hoàn tác</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
