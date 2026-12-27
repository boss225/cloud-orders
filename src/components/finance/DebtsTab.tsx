'use client';

import React, { useDeferredValue, useMemo, useState } from 'react';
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
  periodRevenue: number;
  periodPaidCash: number;
  periodPaidBank: number;
  allUnpaidOrders: FinanceOrderEntry[];
  periodPaidOrders: FinanceOrderEntry[];
  hasArchivedPeriodNotice?: boolean;
  hideAmounts: boolean;
  busyOrderId: string | null;
  onSetOrderPaid: (entry: FinanceOrderEntry, method: PaymentMethod | null) => Promise<void>;
  onOpenBill: (entry: FinanceOrderEntry) => void;
}

export default function DebtsTab({
  periodLabel,
  periodRevenue,
  periodPaidCash,
  periodPaidBank,
  allUnpaidOrders,
  periodPaidOrders,
  hasArchivedPeriodNotice = false,
  hideAmounts,
  busyOrderId,
  onSetOrderPaid,
  onOpenBill,
}: Props) {
  const [subTab, setSubTab] = useState<'unpaid' | 'paid'>('unpaid');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'amount_desc'>('date_desc');
  const [paidMethodFilter, setPaidMethodFilter] = useState<'all' | 'cash' | 'bank_transfer'>('all');

  const totalUnpaidAllTime = useMemo(
    () => allUnpaidOrders.reduce((s, o) => s + o.totalAmount, 0),
    [allUnpaidOrders]
  );

  const filteredList = useMemo(() => {
    const base = subTab === 'unpaid' ? allUnpaidOrders : periodPaidOrders;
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
  }, [subTab, allUnpaidOrders, periodPaidOrders, deferredSearch, sortBy, paidMethodFilter]);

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

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Mobile-first compact KPI grid: Hero Debt card on top + 2-col Revenue/Paid below; 3-col on desktop */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
        <div className="col-span-2 sm:col-span-1 sm:order-3 rounded-[20px] bg-gradient-to-br from-amber-50 to-orange-50/90 border border-amber-200/90 shadow-xs p-3.5 sm:p-4 flex items-center justify-between sm:block">
          <div>
            <div className="text-[11px] sm:text-fluid-2xs font-bold text-amber-800">
              Đang nợ · tính đến hôm nay
            </div>
            <div className="mt-0.5 sm:mt-1 text-2xl sm:text-xl font-black text-amber-700 tabular-nums leading-tight">
              {hideAmounts ? '••••••đ' : formatVnd(totalUnpaidAllTime)}
            </div>
          </div>
          <div className="sm:mt-0.5 px-2.5 py-1 sm:p-0 rounded-full bg-amber-100/90 sm:bg-transparent text-xs sm:text-fluid-2xs text-amber-800 font-bold tabular-nums shrink-0">
            {allUnpaidOrders.length} đơn nợ
          </div>
        </div>

        <div className="sm:order-1 finance-card rounded-[20px] p-3.5 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-fluid-2xs font-bold text-slate-500 truncate">
            Doanh thu kỳ
          </div>
          <div className="mt-1 text-[clamp(0.95rem,4.2vw,1.25rem)] font-black text-blue-600 tabular-nums truncate">
            {hideAmounts ? '••••••đ' : formatVnd(periodRevenue)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-400 truncate">{periodLabel}</div>
        </div>

        <div className="sm:order-2 finance-card rounded-[20px] p-3.5 sm:p-4 min-w-0">
          <div className="text-[11px] sm:text-fluid-2xs font-bold text-slate-500 truncate">
            Đã thu kỳ
          </div>
          <div className="mt-1 text-[clamp(0.95rem,4.2vw,1.25rem)] font-black text-emerald-600 tabular-nums truncate">
            {hideAmounts ? '••••••đ' : formatVnd(periodPaidCash + periodPaidBank)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums truncate">
            TM {hideAmounts ? '••' : formatPlainVnd(periodPaidCash)} · CK{' '}
            {hideAmounts ? '••' : formatPlainVnd(periodPaidBank)}
          </div>
        </div>
      </div>

      {/* Sub-tabs & Controls */}
      <section className="finance-card rounded-[22px] overflow-hidden">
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
                  {allUnpaidOrders.length}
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

        {/* Notice when viewing Paid tab across archived >60-day range */}
        {subTab === 'paid' && hasArchivedPeriodNotice && (
          <div className="px-3.5 sm:px-4 py-2.5 bg-blue-50/80 border-b border-blue-100 text-[11px] sm:text-fluid-2xs text-blue-800">
            ℹ️ Danh sách chi tiết đơn đã trả lưu trong <strong>60 ngày gần nhất</strong> (và các đơn nợ cũ &gt;60 ngày vừa thu). Số tổng <strong>Đã thu</strong> ở thẻ trên luôn chính xác toàn thời gian từ Sổ cái.
          </div>
        )}

        {/* Orders List (1 row = 1 order, thumb-friendly mobile action bar) */}
        {filteredList.length === 0 ? (
          <div className="py-12 text-center text-fluid-xs text-slate-400">
            {subTab === 'unpaid'
              ? 'Không có đơn nợ nào phù hợp 🎉'
              : 'Chưa có đơn đã thanh toán nào trong kỳ này'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredList.map((entry) => {
              const isBusy = busyOrderId === entry.id;
              const title =
                [entry.customerName, entry.roomOrAddress].filter(Boolean).join(' · ') ||
                `Đơn #${entry.stt}`;

              return (
                <div
                  key={`${entry.source}-${entry.id}`}
                  className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition"
                >
                  {/* Top row on mobile: Title + Amount side-by-side */}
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
                        {hideAmounts ? '••••••đ' : formatVnd(entry.totalAmount)}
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

                  {/* Desktop Amount + Mobile/Desktop Quick Actions */}
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`hidden sm:inline text-lg font-black tabular-nums ${
                        entry.isPaid ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      {hideAmounts ? '••••••đ' : formatVnd(entry.totalAmount)}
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
