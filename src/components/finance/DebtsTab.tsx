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
  Truck,
  Archive,
  Download,
  ChevronRight,
  ChevronDown,
  Loader2,
  Layers,
  Users,
  List,
} from 'lucide-react';
import { PaymentMethod } from '@/types';
import { getTodayString } from '@/lib/utils';
import { getCustomerGroupKey } from '@/lib/mergedBill';
import { FinanceOrderEntry } from './OverviewTab';
import {
  downloadCsv,
  formatCompactVnd,
  formatPlainVnd,
  formatShortDateDM,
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
  onOpenMergedBill: (entries: FinanceOrderEntry[]) => void;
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
  onOpenMergedBill,
}: Props) {
  const [subTab, setSubTab] = useState<'unpaid' | 'undelivered' | 'paid'>('unpaid');
  const [unpaidViewMode, setUnpaidViewMode] = useState<'orders' | 'customers'>('orders');
  const [expandedCustomerKeys, setExpandedCustomerKeys] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'amount_desc'>('date_desc');
  const [paidMethodFilter, setPaidMethodFilter] = useState<'all' | 'cash' | 'bank_transfer'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkMethod, setBulkMethod] = useState<PaymentMethod | null>(null);

  const selectAllRef = useRef<HTMLInputElement>(null);
  const lastToggledIdRef = useRef<string | null>(null);

  const periodUndeliveredOrders = useMemo(
    () => periodUnpaidOrders.filter((o) => !o.isDelivered),
    [periodUnpaidOrders]
  );

  const totalPeriodUnpaid = useMemo(
    () => periodUnpaidOrders.reduce((s, o) => s + o.totalAmount, 0),
    [periodUnpaidOrders]
  );

  const filteredList = useMemo(() => {
    const base =
      subTab === 'unpaid'
        ? periodUnpaidOrders
        : subTab === 'undelivered'
          ? periodUndeliveredOrders
          : periodPaidOrders;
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
  }, [
    subTab,
    periodUnpaidOrders,
    periodUndeliveredOrders,
    periodPaidOrders,
    deferredSearch,
    sortBy,
    paidMethodFilter,
  ]);

  // Clear selection when leaving unpaid sub-tab or when period changes
  useEffect(() => {
    if (subTab !== 'unpaid') {
      setSelectedIds(new Set());
      lastToggledIdRef.current = null;
    }
  }, [subTab]);

  // Keep selectedIds pruned to currently unpaid & delivered orders in this period
  useEffect(() => {
    const validIds = new Set(
      periodUnpaidOrders.filter((e) => e.isDelivered).map((e) => e.id)
    );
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

  // Only delivered unpaid orders in the current visible list can be selected for bulk payment
  const selectableVisibleEntries = useMemo(() => {
    if (subTab !== 'unpaid') return [];
    return filteredList.filter((e) => !e.isPaid && e.isDelivered);
  }, [subTab, filteredList]);

  // Gom nhóm đơn đã giao chưa trả theo từng khách hàng cho chế độ "Theo khách"
  const customerDebtGroups = useMemo(() => {
    if (subTab !== 'unpaid' || unpaidViewMode !== 'customers') return [];
    const map = new Map<
      string,
      {
        key: string;
        roomOrAddress: string;
        customerName: string;
        deliveredEntries: FinanceOrderEntry[];
        undeliveredCount: number;
        totalDeliveredAmount: number;
        earliestDate: string;
        latestDate: string;
      }
    >();

    for (const entry of filteredList) {
      const key = getCustomerGroupKey(entry.customerName, entry.roomOrAddress, entry.id);
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          roomOrAddress: entry.roomOrAddress?.trim() || '',
          customerName: entry.customerName?.trim() || '',
          deliveredEntries: [],
          undeliveredCount: 0,
          totalDeliveredAmount: 0,
          earliestDate: entry.date,
          latestDate: entry.date,
        };
        map.set(key, group);
      }
      if (!group.roomOrAddress && entry.roomOrAddress?.trim()) {
        group.roomOrAddress = entry.roomOrAddress.trim();
      }
      if (!group.customerName && entry.customerName?.trim()) {
        group.customerName = entry.customerName.trim();
      }

      if (entry.isDelivered && !entry.isPaid) {
        group.deliveredEntries.push(entry);
        group.totalDeliveredAmount += entry.totalAmount;
        if (entry.date < group.earliestDate) group.earliestDate = entry.date;
        if (entry.date > group.latestDate) group.latestDate = entry.date;
      } else if (!entry.isDelivered && !entry.isPaid) {
        group.undeliveredCount += 1;
      }
    }

    const groups = Array.from(map.values()).filter((g) => g.deliveredEntries.length > 0);
    for (const g of groups) {
      g.deliveredEntries.sort((a, b) => b.date.localeCompare(a.date) || b.stt - a.stt);
      g.earliestDate = g.deliveredEntries[g.deliveredEntries.length - 1]?.date || g.earliestDate;
      g.latestDate = g.deliveredEntries[0]?.date || g.latestDate;
    }

    return groups.sort((a, b) => {
      if (sortBy === 'amount_desc') {
        return b.totalDeliveredAmount - a.totalDeliveredAmount || b.latestDate.localeCompare(a.latestDate);
      }
      if (sortBy === 'date_asc') {
        return a.earliestDate.localeCompare(b.earliestDate) || b.deliveredEntries.length - a.deliveredEntries.length;
      }
      // Mặc định: ưu tiên khách có >= 2 đơn lên trên để gộp bill nhanh
      const multiDiff = Number(b.deliveredEntries.length >= 2) - Number(a.deliveredEntries.length >= 2);
      if (multiDiff !== 0) return multiDiff;
      return b.deliveredEntries.length - a.deliveredEntries.length || b.totalDeliveredAmount - a.totalDeliveredAmount;
    });
  }, [subTab, unpaidViewMode, filteredList, sortBy]);

  const toggleCustomerExpand = (key: string) => {
    setExpandedCustomerKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Only operate on currently visible selectable unpaid orders so hidden/undelivered rows are never affected
  const selectedEntries = useMemo(() => {
    if (subTab !== 'unpaid' || selectedIds.size === 0) return [];
    return selectableVisibleEntries.filter((e) => selectedIds.has(e.id));
  }, [subTab, selectableVisibleEntries, selectedIds]);

  const selectedTotalAmount = useMemo(
    () => selectedEntries.reduce((sum, e) => sum + e.totalAmount, 0),
    [selectedEntries]
  );

  const allVisibleSelected =
    subTab === 'unpaid' &&
    selectableVisibleEntries.length > 0 &&
    selectedEntries.length === selectableVisibleEntries.length;
  const someVisibleSelected = selectedEntries.length > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const handleToggleSelectAll = () => {
    if (isBulkBusy || selectableVisibleEntries.length === 0) return;
    if (allVisibleSelected) {
      const visibleIds = new Set(selectableVisibleEntries.map((e) => e.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of Array.from(visibleIds)) next.delete(id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const e of selectableVisibleEntries) next.add(e.id);
        return next;
      });
    }
  };

  const handleToggleRow = (entryId: string, shiftKey = false) => {
    if (isBulkBusy) return;
    const targetEntry = filteredList.find((e) => e.id === entryId);
    if (!targetEntry || targetEntry.isPaid || !targetEntry.isDelivered) return;

    setSelectedIds((prev) => {
      const next = new Set(prev);
      const willSelect = !next.has(entryId);

      if (shiftKey && lastToggledIdRef.current) {
        const startIdx = filteredList.findIndex((e) => e.id === lastToggledIdRef.current);
        const endIdx = filteredList.findIndex((e) => e.id === entryId);
        if (startIdx !== -1 && endIdx !== -1) {
          const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = from; i <= to; i++) {
            const row = filteredList[i];
            if (row.isPaid || !row.isDelivered) continue;
            if (willSelect) next.add(row.id);
            else next.delete(row.id);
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
        e.isPaid ? 'Đã trả' : !e.isDelivered ? 'Chưa giao' : 'Chưa trả',
        e.isPaid ? (e.paymentMethod === 'bank_transfer' ? 'Chuyển khoản' : 'Tiền mặt') : '',
        e.paidAt ? formatTimeVN(e.paidAt) : '',
      ]),
      `${
        subTab === 'unpaid'
          ? 'khach-dang-no'
          : subTab === 'undelivered'
            ? 'don-chua-giao'
            : 'don-da-tra'
      }-${getTodayString()}.csv`
    );
  };

  const hasOtherPeriodUnpaid = !isAllTime && allTimeUnpaidCount > periodUnpaidOrders.length;

  return (
    <div className="space-y-2 sm:space-y-2.5">
      {/* Ultra-compact KPI strip on mobile & desktop */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 sm:gap-2">
        <div className="col-span-2 sm:col-span-1 sm:order-3 rounded-xl sm:rounded-2xl bg-gradient-to-br from-amber-50 to-orange-50/90 border border-amber-200/90 shadow-2xs px-2.5 py-1.5 sm:px-3.5 sm:py-2.5 flex flex-col justify-center gap-0.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-amber-800 truncate">
              <span className="sm:hidden">{isAllTime ? 'Đang nợ · Toàn bộ' : 'Đang nợ kỳ'}</span>
              <span className="hidden sm:inline">
                {isAllTime ? 'Đang nợ · Toàn thời gian' : `Đang nợ · ${periodLabel}`}
              </span>
            </span>
            <span className="px-1.5 py-[1px] rounded-full bg-amber-100/90 text-[10px] text-amber-900 font-extrabold tabular-nums shrink-0">
              {periodUnpaidOrders.length} đơn
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 flex-wrap">
            <span className="text-base sm:text-lg font-black text-amber-700 tabular-nums leading-tight">
              {formatVnd(totalPeriodUnpaid)}
            </span>
            {hasOtherPeriodUnpaid && onSelectAllTimePeriod && (
              <button
                type="button"
                onClick={onSelectAllTimePeriod}
                className="inline-flex items-center gap-0.5 text-[10px] sm:text-[11px] font-bold text-amber-800/90 hover:text-amber-950 underline decoration-amber-400/80 underline-offset-2 transition touch-manipulation"
              >
                <span className="tabular-nums">
                  Tất cả: {allTimeUnpaidCount} ({formatVnd(allTimeUnpaidAmount)})
                </span>
                <ChevronRight className="w-3 h-3 shrink-0" />
              </button>
            )}
          </div>
        </div>

        <div className="sm:order-1 finance-card rounded-xl sm:rounded-2xl px-2.5 py-1.5 sm:px-3.5 sm:py-2.5 min-w-0 flex flex-col justify-center gap-0.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[10px] sm:text-[11px] font-bold text-slate-500 truncate">
              Doanh thu kỳ
            </span>
            <span className="hidden md:inline text-[10px] text-slate-400 truncate max-w-[55%]">
              {periodLabel}
            </span>
          </div>
          <div className="text-sm sm:text-lg font-black text-blue-600 tabular-nums leading-tight truncate">
            {formatVnd(periodRevenue)}
          </div>
          <div className="hidden sm:block md:hidden text-[10px] text-slate-400 truncate">
            {periodLabel}
          </div>
        </div>

        <div className="sm:order-2 finance-card rounded-xl sm:rounded-2xl px-2.5 py-1.5 sm:px-3.5 sm:py-2.5 min-w-0 flex flex-col justify-center gap-0.5">
          <div className="text-[10px] sm:text-[11px] font-bold text-slate-500 truncate">
            Đã thu kỳ
          </div>
          <div className="flex items-baseline justify-between gap-1.5 flex-wrap">
            <span className="text-sm sm:text-lg font-black text-emerald-600 tabular-nums leading-tight truncate">
              {formatVnd(periodPaidCash + periodPaidBank)}
            </span>
            <span className="sm:hidden text-[10px] text-slate-500 tabular-nums truncate">
              TM {formatCompactVnd(periodPaidCash)} · CK {formatCompactVnd(periodPaidBank)}
            </span>
            <span className="hidden sm:inline text-[10px] text-slate-500 tabular-nums truncate">
              TM {formatPlainVnd(periodPaidCash)} · CK {formatPlainVnd(periodPaidBank)}
            </span>
          </div>
        </div>
      </div>

      {/* Sub-tabs & Controls: 2 tight rows on mobile, 1 row on desktop */}
      <section className="finance-card rounded-xl sm:rounded-2xl overflow-clip">
        <div className="px-2 py-1.5 sm:px-3 sm:py-2 border-b border-slate-100 flex flex-col md:flex-row md:items-center gap-1.5 sm:gap-2">
          {/* Row 1 on mobile / Left on desktop: Unpaid-Undelivered-Paid switcher + mobile CSV */}
          <div className="flex items-center justify-between gap-1.5 shrink-0">
            <div className="flex-1 md:flex-initial grid grid-cols-3 md:inline-flex bg-slate-100 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => setSubTab('unpaid')}
                className={`h-7 px-1.5 sm:px-2.5 rounded-md text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 touch-manipulation whitespace-nowrap ${
                  subTab === 'unpaid'
                    ? 'bg-white text-amber-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Clock className="hidden sm:inline w-3.5 h-3.5 shrink-0" />
                <span>Nợ</span>
                <span className="px-1.5 py-[1px] rounded-full bg-amber-100 text-amber-800 text-[10px] font-black tabular-nums">
                  {periodUnpaidOrders.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('undelivered')}
                className={`h-7 px-1.5 sm:px-2.5 rounded-md text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 touch-manipulation whitespace-nowrap ${
                  subTab === 'undelivered'
                    ? 'bg-white text-slate-800 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Truck className="hidden sm:inline w-3.5 h-3.5 shrink-0" />
                <span>Chưa giao</span>
                <span className="px-1.5 py-[1px] rounded-full bg-slate-200 text-slate-700 text-[10px] font-black tabular-nums">
                  {periodUndeliveredOrders.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('paid')}
                className={`h-7 px-1.5 sm:px-2.5 rounded-md text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 touch-manipulation whitespace-nowrap ${
                  subTab === 'paid'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CheckCircle2 className="hidden sm:inline w-3.5 h-3.5 shrink-0" />
                <span>Đã trả</span>
                <span className="px-1.5 py-[1px] rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black tabular-nums">
                  {periodPaidOrders.length}
                </span>
              </button>
            </div>

            {filteredList.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="md:hidden h-7 w-8 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0 transition touch-manipulation"
                title="Xuất CSV"
                aria-label="Xuất CSV"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
              </button>
            )}
          </div>

          {/* Row 2 on mobile (single line: Search + Sort!) / Right on desktop */}
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm khách, phòng, món..."
                className="h-8 w-full pl-7 pr-2 py-1 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white focus:border-blue-500 text-xs outline-none transition"
              />
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {subTab === 'unpaid' && (
                <div
                  className="inline-flex h-8 bg-slate-100 p-0.5 rounded-lg border border-slate-200/70"
                  role="group"
                  aria-label="Chế độ xem đơn nợ"
                >
                  <button
                    type="button"
                    onClick={() => setUnpaidViewMode('orders')}
                    title="Xem danh sách từng đơn"
                    className={`px-1.5 sm:px-2 rounded-md text-[11px] font-bold inline-flex items-center gap-1 transition touch-manipulation ${
                      unpaidViewMode === 'orders'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <List className="w-3 h-3 shrink-0" />
                    <span className="hidden sm:inline">Đơn</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnpaidViewMode('customers')}
                    title="Gom nhóm theo từng khách hàng để tạo Bill gộp QR"
                    className={`px-1.5 sm:px-2 rounded-md text-[11px] font-bold inline-flex items-center gap-1 transition touch-manipulation ${
                      unpaidViewMode === 'customers'
                        ? 'bg-white text-orange-700 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Users className="w-3 h-3 shrink-0" />
                    <span>Khách</span>
                  </button>
                </div>
              )}

              {subTab === 'paid' && (
                <select
                  value={paidMethodFilter}
                  onChange={(e) =>
                    setPaidMethodFilter(e.target.value as 'all' | 'cash' | 'bank_transfer')
                  }
                  aria-label="Lọc hình thức thanh toán"
                  className="h-8 px-1.5 sm:px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] sm:text-xs font-bold text-slate-700 outline-none"
                >
                  <option value="all">TM &amp; CK</option>
                  <option value="cash">Tiền mặt</option>
                  <option value="bank_transfer">CK</option>
                </select>
              )}

              <select
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'date_desc' | 'date_asc' | 'amount_desc')
                }
                aria-label="Sắp xếp đơn"
                className="h-8 px-1.5 sm:px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[11px] sm:text-xs font-bold text-slate-700 outline-none"
              >
                <option value="date_desc">Mới nhất</option>
                <option value="date_asc">Cũ nhất</option>
                <option value="amount_desc">Cao nhất</option>
              </select>

              {filteredList.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="hidden md:inline-flex h-8 px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-700 text-xs font-bold items-center gap-1 shrink-0 transition touch-manipulation"
                  title="Xuất CSV"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-600" />
                  <span>CSV</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Bulk Selection & Quick Collect Bar (Unpaid sub-tab, orders mode, delivered orders only) */}
        {subTab === 'unpaid' && unpaidViewMode === 'orders' && selectableVisibleEntries.length > 0 && (
          <div
            className={`sticky top-[88px] sm:top-[56px] z-20 px-2.5 sm:px-3 py-1 sm:py-1.5 border-b flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 transition-colors ${
              selectedEntries.length > 0
                ? 'bg-blue-50/95 backdrop-blur-md border-blue-200/80 shadow-xs'
                : 'bg-slate-50/95 backdrop-blur-sm border-slate-100'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <label className="min-h-[26px] inline-flex items-center gap-2 cursor-pointer select-none touch-manipulation">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={handleToggleSelectAll}
                  disabled={isBulkBusy}
                  aria-label={
                    allVisibleSelected
                      ? 'Bỏ chọn tất cả đơn đã giao đang hiển thị'
                      : 'Chọn tất cả đơn đã giao đang hiển thị'
                  }
                  className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 accent-blue-600 cursor-pointer disabled:opacity-50"
                />
                {selectedEntries.length > 0 ? (
                  <span className="text-[11px] sm:text-xs font-extrabold text-slate-900 tabular-nums">
                    Chọn {selectedEntries.length}/{selectableVisibleEntries.length}
                    <span className="ml-1 text-amber-700">
                      · {formatVnd(selectedTotalAmount)}
                    </span>
                  </span>
                ) : (
                  <span className="text-[11px] sm:text-xs font-bold text-slate-700 tabular-nums">
                    Chọn tất cả ({selectableVisibleEntries.length})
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
                  Bỏ
                </button>
              )}
            </div>

            {selectedEntries.length > 0 ? (
              <div
                className={`w-full sm:w-auto grid ${
                  selectedEntries.length >= 2 ? 'grid-cols-3' : 'grid-cols-2'
                } sm:flex items-center gap-1.5`}
              >
                {selectedEntries.length >= 2 && (
                  <button
                    type="button"
                    disabled={isBulkBusy}
                    onClick={() => onOpenMergedBill(selectedEntries)}
                    className="h-7 px-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 active:scale-[0.98] disabled:opacity-60 text-white text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 shadow-2xs transition touch-manipulation whitespace-nowrap"
                    title="Tổng hợp các đơn đã chọn thành 1 Bill QR duy nhất"
                  >
                    <Layers className="w-3.5 h-3.5 shrink-0" />
                    <span>Gộp QR ({selectedEntries.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBulkBusy}
                  onClick={() => handleBulkCollect('cash')}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-60 text-white text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 shadow-2xs transition touch-manipulation"
                >
                  {isBulkBusy && bulkMethod === 'cash' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Banknote className="w-3.5 h-3.5" />
                  )}
                  <span>TM ({selectedEntries.length})</span>
                </button>
                <button
                  type="button"
                  disabled={isBulkBusy}
                  onClick={() => handleBulkCollect('bank_transfer')}
                  className="h-7 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 shadow-2xs transition touch-manipulation"
                >
                  {isBulkBusy && bulkMethod === 'bank_transfer' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CreditCard className="w-3.5 h-3.5" />
                  )}
                  <span>CK ({selectedEntries.length})</span>
                </button>
              </div>
            ) : (
              <span className="hidden sm:inline text-[11px] font-medium text-slate-400">
                Tick nhiều đơn (hoặc Shift+Click) để thu nhanh hoặc Gộp Bill QR
              </span>
            )}
          </div>
        )}

        {/* Notice when viewing Paid tab across archived >60-day range */}
        {subTab === 'paid' && hasArchivedPeriodNotice && (
          <div className="px-2.5 sm:px-3 py-1.5 bg-blue-50/80 border-b border-blue-100 text-[11px] text-blue-800">
            ℹ️ Danh sách chi tiết đơn đã trả lưu trong <strong>60 ngày gần nhất</strong> (và các đơn nợ cũ &gt;60 ngày vừa thu). Số tổng <strong>Đã thu</strong> ở thẻ trên luôn chính xác toàn thời gian từ Sổ cái.
          </div>
        )}

        {/* Grouped by Customer View (Unpaid sub-tab -> Theo khách, delivered orders only) */}
        {subTab === 'unpaid' && unpaidViewMode === 'customers' ? (
          customerDebtGroups.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <div className="text-xs text-slate-400">
                Không có khách hàng nào có đơn đã giao chưa trả trong{' '}
                {isAllTime ? 'toàn thời gian' : periodLabel} 🎉
              </div>
              {hasOtherPeriodUnpaid && onSelectAllTimePeriod && !searchQuery.trim() && (
                <button
                  type="button"
                  onClick={onSelectAllTimePeriod}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold transition touch-manipulation"
                >
                  <span>Xem {allTimeUnpaidCount} đơn nợ ở các kỳ khác</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {customerDebtGroups.map((group) => {
                const isExpanded = expandedCustomerKeys.has(group.key);
                const count = group.deliveredEntries.length;
                const isMulti = count >= 2;
                const displayTitle =
                  [group.roomOrAddress, group.customerName].filter(Boolean).join(' · ') ||
                  `Khách (${count} đơn)`;
                const dateRangeText =
                  group.earliestDate === group.latestDate
                    ? formatShortDateDM(group.latestDate)
                    : `${formatShortDateDM(group.earliestDate)} – ${formatShortDateDM(group.latestDate)}`;

                return (
                  <div key={group.key} className="bg-white">
                    <div className="px-2.5 py-2 sm:px-3.5 sm:py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 transition-colors">
                      {/* Left: Expandable customer info */}
                      <button
                        type="button"
                        onClick={() => toggleCustomerExpand(group.key)}
                        className="flex items-start sm:items-center gap-2 min-w-0 flex-1 text-left touch-manipulation"
                      >
                        <span className="mt-0.5 sm:mt-0 w-5 h-5 rounded-md bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span className="text-[13px] sm:text-sm font-extrabold text-slate-900 truncate max-w-[165px] sm:max-w-[280px]">
                                {displayTitle}
                              </span>
                              <span
                                className={`px-1.5 py-[1px] rounded-full text-[10px] font-black tabular-nums whitespace-nowrap ${
                                  isMulti
                                    ? 'bg-orange-100 text-orange-800'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {count} đơn
                              </span>
                              <span className="text-[10px] font-semibold text-slate-500 tabular-nums whitespace-nowrap">
                                {dateRangeText}
                              </span>
                              {group.undeliveredCount > 0 && (
                                <span
                                  className="px-1.5 py-[1px] rounded bg-slate-100 text-slate-500 text-[10px] font-semibold whitespace-nowrap"
                                  title="Đơn chưa giao không được gộp vào bill"
                                >
                                  +{group.undeliveredCount} chưa giao
                                </span>
                              )}
                            </div>

                            {/* Mobile total amount */}
                            <span className="sm:hidden text-[13px] font-black text-amber-600 tabular-nums shrink-0">
                              {formatVnd(group.totalDeliveredAmount)}
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* Right: Desktop total + Actions */}
                      <div className="flex items-center justify-end gap-1.5 sm:gap-2 pl-7 sm:pl-0 shrink-0">
                        <span className="hidden sm:inline text-sm font-black text-amber-600 tabular-nums min-w-[88px] text-right">
                          {formatVnd(group.totalDeliveredAmount)}
                        </span>

                        {isMulti ? (
                          <button
                            type="button"
                            disabled={isBulkBusy}
                            onClick={() => onOpenMergedBill(group.deliveredEntries)}
                            className="h-7 px-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 active:scale-[0.97] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 shadow-2xs transition touch-manipulation whitespace-nowrap"
                            title={`Gộp ${count} đơn đã giao của khách thành 1 Bill QR`}
                          >
                            <Layers className="w-3.5 h-3.5 shrink-0" />
                            <span>Bill gộp QR</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenBill(group.deliveredEntries[0])}
                            className="h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 text-[11px] font-bold inline-flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap"
                            title="Mở Bill QR"
                          >
                            <QrCode className="w-3.5 h-3.5 shrink-0" />
                            <span>Bill QR</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBulkBusy}
                          onClick={() => onBulkSetOrdersPaid(group.deliveredEntries, 'cash')}
                          className="h-7 px-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-[0.97] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap"
                          title={`Đánh dấu đã thu tiền mặt ${count} đơn`}
                        >
                          <Banknote className="hidden sm:inline w-3.5 h-3.5" />
                          <span>TM</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBulkBusy}
                          onClick={() => onBulkSetOrdersPaid(group.deliveredEntries, 'bank_transfer')}
                          className="h-7 px-2 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.97] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap"
                          title={`Đánh dấu đã nhận chuyển khoản ${count} đơn`}
                        >
                          <CreditCard className="hidden sm:inline w-3.5 h-3.5" />
                          <span>CK</span>
                        </button>
                      </div>
                    </div>

                    {/* Expanded individual orders under this customer */}
                    {isExpanded && (
                      <div className="bg-slate-50/70 border-t border-slate-100 divide-y divide-slate-100/90 pl-7 sm:pl-10 pr-2.5 sm:pr-3.5">
                        {group.deliveredEntries.map((entry) => (
                          <div
                            key={`${entry.source}-${entry.id}`}
                            className="py-1.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-700 tabular-nums">
                                  {formatShortDateDMY(entry.date)} ·{' '}
                                  {entry.session === 'afternoon' ? '🌙 Chiều' : '☀️ Sáng'}
                                </span>
                                {entry.source === 'archived' && (
                                  <span className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold">
                                    <Archive className="w-2.5 h-2.5" />
                                    &gt;60d
                                  </span>
                                )}
                              </div>
                              <p
                                className="text-[11px] text-slate-500 truncate"
                                title={entry.itemsSummary || 'Không có món'}
                              >
                                {entry.itemsSummary || 'Không có món'}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-extrabold text-slate-800 tabular-nums">
                                {formatVnd(entry.totalAmount)}
                              </span>
                              <button
                                type="button"
                                onClick={() => onOpenBill(entry)}
                                className="h-6 w-6 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 flex items-center justify-center transition"
                                title="Mở hóa đơn lẻ của đơn này"
                                aria-label="Mở hóa đơn lẻ"
                              >
                                <QrCode className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : filteredList.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-2">
            <div className="text-xs text-slate-400">
              {subTab === 'unpaid'
                ? `Không có đơn nợ nào trong ${isAllTime ? 'toàn thời gian' : periodLabel} 🎉`
                : subTab === 'undelivered'
                  ? `Không có đơn chưa giao nào trong ${isAllTime ? 'toàn thời gian' : periodLabel} 🎉`
                  : 'Chưa có đơn đã thanh toán nào trong kỳ này'}
            </div>
            {subTab === 'unpaid' && hasOtherPeriodUnpaid && onSelectAllTimePeriod && !searchQuery.trim() && (
              <button
                type="button"
                onClick={onSelectAllTimePeriod}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold transition touch-manipulation"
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
              const isSelectable = !entry.isPaid && entry.isDelivered;
              const isSelected = isSelectable && selectedIds.has(entry.id);
              const title =
                [entry.customerName, entry.roomOrAddress].filter(Boolean).join(' · ') ||
                `Đơn #${entry.stt}`;

              const renderActionButtons = (compactMobile: boolean) =>
                !entry.isPaid ? (
                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    {!entry.isDelivered ? (
                      <span
                        className={`h-6 sm:h-7 ${
                          compactMobile ? 'px-2.5' : 'px-3 sm:min-w-[115px]'
                        } rounded-md sm:rounded-lg bg-slate-200/85 text-slate-500 text-[11px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap select-none cursor-default`}
                        title="Đơn chưa giao"
                      >
                        <Truck className="hidden sm:inline w-3.5 h-3.5" />
                        <span>Chưa giao</span>
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSetOrderPaid(entry, 'cash')}
                          className={`h-6 sm:h-7 ${
                            compactMobile ? 'px-2' : 'px-2.5'
                          } rounded-md sm:rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-[0.97] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap`}
                          title="Đánh dấu đã thu tiền mặt"
                        >
                          <Banknote className="hidden sm:inline w-3.5 h-3.5" />
                          <span>TM</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSetOrderPaid(entry, 'bank_transfer')}
                          className={`h-6 sm:h-7 ${
                            compactMobile ? 'px-2' : 'px-2.5'
                          } rounded-md sm:rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.97] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap`}
                          title="Đánh dấu đã nhận chuyển khoản"
                        >
                          <CreditCard className="hidden sm:inline w-3.5 h-3.5" />
                          <span>CK</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenBill(entry)}
                      className="h-6 w-6 sm:h-7 sm:w-7 rounded-md sm:rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 flex items-center justify-center transition touch-manipulation"
                      title={
                        entry.source === 'sheet'
                          ? 'Mở Bill & mã VietQR nhắc nợ'
                          : 'Xem chi tiết đơn lưu trữ'
                      }
                      aria-label="Mở hóa đơn QR"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenBill(entry)}
                      className="h-6 w-6 sm:h-7 sm:w-7 rounded-md sm:rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-600 flex items-center justify-center transition touch-manipulation"
                      title="Xem chi tiết hóa đơn"
                      aria-label="Xem hóa đơn"
                    >
                      <QrCode className="w-3.5 h-3.5" />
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
                      className="h-6 sm:h-7 px-2 sm:px-2.5 rounded-md sm:rounded-lg bg-slate-100 hover:bg-amber-50 hover:text-amber-700 active:scale-[0.97] disabled:opacity-50 text-slate-600 text-[11px] font-bold inline-flex items-center justify-center gap-1 transition touch-manipulation whitespace-nowrap"
                      title="Hoàn tác về Chưa trả"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Hoàn tác</span>
                    </button>
                  </div>
                );

              return (
                <div
                  key={`${entry.source}-${entry.id}`}
                  className={`px-2 py-1.5 sm:px-3 sm:py-2 flex items-center justify-between gap-2 sm:gap-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50/55 hover:bg-blue-50/80'
                      : 'hover:bg-slate-50/70'
                  }`}
                >
                  {/* Checkbox (unpaid tab only; disabled for undelivered orders) */}
                  {subTab === 'unpaid' && !entry.isPaid && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      aria-label={
                        entry.isDelivered
                          ? `Chọn đơn ${title}`
                          : `Đơn ${title} chưa giao nên chưa thể chọn thu tiền`
                      }
                      title={entry.isDelivered ? undefined : 'Đơn chưa giao chưa thể thu tiền'}
                      disabled={isBulkBusy || !entry.isDelivered}
                      onClick={(e) => handleToggleRow(entry.id, e.shiftKey)}
                      className="-ml-0.5 w-6 h-7 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center hover:bg-slate-200/60 active:scale-95 disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed shrink-0 transition touch-manipulation"
                    >
                      <span
                        className={`w-4 h-4 rounded-[4px] border-[1.75px] flex items-center justify-center transition ${
                          isSelected
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {isSelected && (
                          <svg
                            viewBox="0 0 12 12"
                            className="w-2.5 h-2.5"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M2.5 6.2L4.9 8.6L9.5 3.6"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        )}
                      </span>
                    </button>
                  )}

                  {/* Main 2-line content block */}
                  <div className="min-w-0 flex-1 space-y-1 sm:space-y-0.5">
                    {/* Line 1: Title + Date/Session (+ Paid badge) + Mobile Amount */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-wrap">
                        <span className="text-[13px] sm:text-sm font-extrabold text-slate-900 leading-tight truncate max-w-[140px] sm:max-w-[260px]">
                          {title}
                        </span>
                        <span className="px-1.5 py-[1px] rounded bg-slate-100 text-slate-600 text-[10px] font-bold tabular-nums leading-tight whitespace-nowrap">
                          <span className="sm:hidden">
                            {formatShortDateDM(entry.date)}·
                            {entry.session === 'afternoon' ? '🌙' : '☀️'}
                          </span>
                          <span className="hidden sm:inline">
                            {formatShortDateDMY(entry.date)} ·{' '}
                            {entry.session === 'afternoon' ? '🌙 Chiều' : '☀️ Sáng'}
                          </span>
                        </span>
                        {entry.source === 'archived' && (
                          <span className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-bold leading-tight">
                            <Archive className="w-2.5 h-2.5" />
                            &gt;60d
                          </span>
                        )}
                        {entry.isPaid && (
                          <span
                            className={`inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full text-[10px] font-bold leading-tight ${
                              entry.paymentMethod === 'bank_transfer'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            }`}
                          >
                            {entry.paymentMethod === 'bank_transfer' ? (
                              <>
                                <CreditCard className="w-2.5 h-2.5" /> CK
                              </>
                            ) : (
                              <>
                                <Banknote className="w-2.5 h-2.5" /> TM
                              </>
                            )}
                          </span>
                        )}
                        {entry.isPaid && entry.paidAt && (
                          <span className="hidden md:inline text-[10px] text-slate-400 tabular-nums">
                            {formatTimeVN(entry.paidAt)}
                          </span>
                        )}
                      </div>

                      {/* Mobile Amount right-aligned on Line 1 */}
                      <span
                        className={`sm:hidden text-[13px] font-black tabular-nums shrink-0 ${
                          entry.isPaid ? 'text-emerald-600' : 'text-amber-600'
                        }`}
                      >
                        {formatVnd(entry.totalAmount)}
                      </span>
                    </div>

                    {/* Line 2: Items summary on left + Inline Mobile Action Buttons on right */}
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className="text-[11px] sm:text-xs text-slate-500 line-clamp-1 min-w-0 flex-1"
                        title={entry.itemsSummary || 'Không có món'}
                      >
                        {entry.itemsSummary || 'Không có món'}
                      </div>

                      {/* Mobile inline actions right on Line 2 — saves an entire row! */}
                      <div className="sm:hidden shrink-0">{renderActionButtons(true)}</div>
                    </div>
                  </div>

                  {/* Desktop Amount + Action Buttons */}
                  <div className="hidden sm:flex items-center gap-2.5 shrink-0">
                    <span
                      className={`text-sm font-black tabular-nums min-w-[82px] text-right ${
                        entry.isPaid ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {formatVnd(entry.totalAmount)}
                    </span>
                    {renderActionButtons(false)}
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
