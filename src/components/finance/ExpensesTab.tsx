'use client';

import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Settings2,
  Edit2,
  Trash2,
  Building2,
  Download,
  Tag,
  Banknote,
  CreditCard,
} from 'lucide-react';
import {
  DailyExpenseCategoryStat,
  ExpenseCategoryItem,
  ExpenseRecord,
} from '@/types';
import { getTodayString } from '@/lib/utils';
import ExpenseDonutChart, { DonutSlice } from './ExpenseDonutChart';
import {
  downloadCsv,
  formatPlainVnd,
  formatShortDateDMY,
  formatVnd,
  removeVietnameseTones,
} from './financeHelpers';

interface Props {
  periodLabel: string;
  expenses: ExpenseRecord[];
  categories: ExpenseCategoryItem[];
  aggregatedCategoryStats?: Record<string, DailyExpenseCategoryStat>;
  canLoadMore?: boolean;
  onLoadMore?: () => void;
  hideAmounts: boolean;
  onAddExpense: () => void;
  onEditExpense: (expense: ExpenseRecord) => void;
  onDeleteExpense: (expense: ExpenseRecord) => Promise<void>;
  onOpenCategoryManager: () => void;
}

export default function ExpensesTab({
  periodLabel,
  expenses,
  categories,
  aggregatedCategoryStats,
  canLoadMore = false,
  onLoadMore,
  hideAmounts,
  onAddExpense,
  onEditExpense,
  onDeleteExpense,
  onOpenCategoryManager,
}: Props) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );

  const { slices, totalPeriodExpense } = useMemo(() => {
    const map = new Map<string, DonutSlice>();

    for (const cat of categories) {
      map.set(cat.id, {
        id: cat.id,
        name: cat.name,
        color: cat.color,
        amount: 0,
        count: 0,
      });
    }

    let total = 0;
    if (aggregatedCategoryStats && Object.keys(aggregatedCategoryStats).length > 0) {
      // Toàn thời gian: đọc trực tiếp từ sổ cái tháng để chính xác 100% dù có hàng nghìn phiếu chi
      for (const stat of Object.values(aggregatedCategoryStats)) {
        const amt = Math.max(0, Math.round(stat.amount || 0));
        total += amt;
        const cat = categoryMap.get(stat.categoryId);
        const key = stat.categoryId || 'uncategorized';
        const existing = map.get(key);
        if (existing) {
          existing.amount += amt;
          existing.count += stat.count || 0;
        } else {
          map.set(key, {
            id: key,
            name: cat?.name || stat.name || 'Khác',
            color: cat?.color || stat.color || '#64748b',
            amount: amt,
            count: stat.count || 0,
          });
        }
      }
    } else {
      for (const exp of expenses) {
        const amt = Math.max(0, Math.round(exp.amount || 0));
        total += amt;
        const cat = categoryMap.get(exp.categoryId);
        const key = exp.categoryId || 'uncategorized';
        const existing = map.get(key);
        if (existing) {
          existing.amount += amt;
          existing.count += 1;
        } else {
          map.set(key, {
            id: key,
            name: cat?.name || exp.categoryName || 'Khác',
            color: cat?.color || exp.categoryColor || '#64748b',
            amount: amt,
            count: 1,
          });
        }
      }
    }

    const sorted = Array.from(map.values()).sort(
      (a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'vi')
    );

    return { slices: sorted, totalPeriodExpense: total };
  }, [categories, categoryMap, expenses, aggregatedCategoryStats]);

  const filteredExpenses = useMemo(() => {
    const q = removeVietnameseTones(deferredSearch.trim());
    return expenses.filter((exp) => {
      if (selectedCategoryId && exp.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      const hay = removeVietnameseTones(
        `${exp.title} ${exp.categoryName} ${exp.supplier || ''} ${exp.note || ''}`
      );
      return hay.includes(q);
    });
  }, [expenses, selectedCategoryId, deferredSearch]);

  const groupedByDate = useMemo(() => {
    const groups = new Map<string, { date: string; total: number; items: ExpenseRecord[] }>();
    for (const exp of filteredExpenses) {
      const existing = groups.get(exp.date);
      if (existing) {
        existing.total += exp.amount || 0;
        existing.items.push(exp);
      } else {
        groups.set(exp.date, {
          date: exp.date,
          total: exp.amount || 0,
          items: [exp],
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [filteredExpenses]);

  const handleExportCsv = () => {
    downloadCsv(
      ['Ngày', 'Danh mục', 'Nội dung', 'Nhà cung cấp', 'Hình thức', 'Số tiền (VNĐ)', 'Ghi chú'],
      filteredExpenses.map((e) => [
        e.date,
        categoryMap.get(e.categoryId)?.name || e.categoryName,
        e.title,
        e.supplier || '',
        e.paymentMethod === 'bank_transfer' ? 'Chuyển khoản' : 'Tiền mặt',
        e.amount,
        e.note || '',
      ]),
      `chi-phi-${getTodayString()}.csv`
    );
  };

  const handleDelete = async (exp: ExpenseRecord) => {
    if (!confirm(`Xóa khoản chi "${exp.title}" (${formatVnd(exp.amount)})?`)) return;
    setDeletingId(exp.id);
    try {
      await onDeleteExpense(exp);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* Mobile-friendly Filter & Action Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="grid grid-cols-[auto_1fr] sm:flex sm:items-center gap-2 flex-1">
          {/* Category select pill */}
          <select
            value={selectedCategoryId || ''}
            onChange={(e) => setSelectedCategoryId(e.target.value || null)}
            className="finance-input min-h-[40px] max-w-[165px] sm:max-w-[210px] px-3 py-2 rounded-full sm:rounded-xl bg-white border border-slate-200 text-fluid-xs font-bold text-slate-700 outline-none focus:border-blue-500 shadow-2xs"
          >
            <option value="">Tất cả loại chi</option>
            {slices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({formatPlainVnd(s.amount)}đ)
              </option>
            ))}
          </select>

          {/* Search box */}
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm nội dung, NCC..."
              className="finance-input min-h-[40px] w-full pl-9 pr-3 py-2 rounded-full sm:rounded-xl bg-white border border-slate-200 text-fluid-xs outline-none focus:border-blue-500 shadow-2xs"
            />
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2">
          <button
            type="button"
            onClick={onOpenCategoryManager}
            className="flex-1 sm:flex-initial min-h-[38px] px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 active:scale-[0.98] border border-slate-200 text-slate-700 text-fluid-xs font-bold flex items-center justify-center gap-1.5 shadow-2xs transition touch-manipulation"
          >
            <Settings2 className="w-3.5 h-3.5 text-slate-500" />
            <span>Quản lý danh mục ({categories.length})</span>
          </button>

          {filteredExpenses.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[38px] px-3 py-2 rounded-xl bg-white hover:bg-slate-50 active:scale-[0.98] border border-slate-200 text-slate-700 text-fluid-xs font-bold flex items-center gap-1.5 shadow-2xs transition touch-manipulation"
              title="Xuất danh sách chi phí ra Excel/CSV"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span>CSV</span>
            </button>
          )}

          {/* Desktop Add button (Mobile uses floating '+' FAB) */}
          <button
            type="button"
            onClick={onAddExpense}
            className="hidden sm:inline-flex min-h-[38px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-fluid-xs font-bold items-center gap-1.5 shadow-sm transition touch-manipulation"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Thêm chi</span>
          </button>
        </div>
      </div>

      {/* Category Donut Chart Card */}
      <section className="finance-card rounded-[22px] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-3.5">
          <div>
            <h3 className="text-fluid-base font-black text-slate-900">
              Danh mục chi tiêu
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {periodLabel} · Tổng:{' '}
              <strong className="text-rose-600 tabular-nums">
                {hideAmounts ? '••••••đ' : formatVnd(totalPeriodExpense)}
              </strong>
            </p>
          </div>
          {selectedCategoryId && (
            <button
              type="button"
              onClick={() => setSelectedCategoryId(null)}
              className="px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 text-fluid-2xs font-bold hover:bg-blue-100 transition touch-manipulation"
            >
              Bỏ lọc
            </button>
          )}
        </div>

        {categories.length === 0 && expenses.length === 0 ? (
          <div className="py-6 px-4 text-center rounded-2xl bg-slate-50/90 border border-dashed border-slate-200 space-y-2.5">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <Tag className="w-5 h-5" />
            </div>
            <div className="text-fluid-sm font-bold text-slate-800">
              Chưa có danh mục chi tiêu nào
            </div>
            <p className="text-fluid-xs text-slate-500 max-w-md mx-auto">
              Tạo các loại chi phù hợp với quán (ví dụ: Nhập hàng, Bao bì, Điện nước, Lương...) để theo dõi tỷ trọng chi tiêu.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onOpenCategoryManager}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-fluid-xs font-bold transition touch-manipulation"
              >
                Tạo danh mục chi
              </button>
              <button
                type="button"
                onClick={onAddExpense}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-fluid-xs font-bold transition touch-manipulation"
              >
                + Ghi khoản chi đầu tiên
              </button>
            </div>
          </div>
        ) : (
          <ExpenseDonutChart
            slices={slices}
            totalAmount={totalPeriodExpense}
            hideAmounts={hideAmounts}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={setSelectedCategoryId}
          />
        )}
      </section>

      {/* Expense History Grouped by Date */}
      <section className="finance-card rounded-[22px] p-4 sm:p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-fluid-base font-black text-slate-900">
            Lịch sử chi tiêu
          </h3>
          <span className="text-fluid-2xs font-bold text-slate-500 tabular-nums">
            {filteredExpenses.length} khoản
          </span>
        </div>

        {groupedByDate.length === 0 ? (
          <div className="py-10 text-center text-fluid-xs text-slate-400">
            Chưa có khoản chi nào phù hợp bộ lọc trong kỳ này
          </div>
        ) : (
          <div className="space-y-3">
            {groupedByDate.map((group) => (
              <div
                key={group.date}
                className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden"
              >
                {/* Date Group Header */}
                <div className="px-3.5 py-2.5 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-fluid-xs font-bold text-slate-600 tabular-nums">
                    {formatShortDateDMY(group.date)}
                  </span>
                  <span className="text-fluid-xs font-black text-rose-600 tabular-nums">
                    -{hideAmounts ? '•••••' : formatVnd(group.total)}
                  </span>
                </div>

                {/* Items in Date Group */}
                <div className="divide-y divide-slate-100">
                  {group.items.map((exp) => {
                    const liveCat = categoryMap.get(exp.categoryId);
                    const catName = liveCat?.name || exp.categoryName || 'Khác';
                    const catColor = liveCat?.color || exp.categoryColor || '#2563eb';
                    return (
                      <div
                        key={exp.id}
                        className="px-3.5 py-3 flex items-start justify-between gap-3 hover:bg-slate-50/60 transition"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-bold"
                              style={{
                                backgroundColor: `${catColor}18`,
                                color: catColor,
                              }}
                            >
                              {catName}
                            </span>
                            <span className="inline-flex items-center gap-0.5 text-[11px] text-slate-400 font-semibold">
                              {exp.paymentMethod === 'bank_transfer' ? (
                                <>
                                  <CreditCard className="w-3 h-3" /> CK
                                </>
                              ) : (
                                <>
                                  <Banknote className="w-3 h-3" /> TM
                                </>
                              )}
                            </span>
                          </div>

                          <div className="text-fluid-sm font-bold text-slate-900 break-words">
                            {exp.title}
                          </div>

                          {exp.supplier && (
                            <div className="text-[11px] text-slate-500 flex items-center gap-1">
                              <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                              NCC: <span className="font-semibold">{exp.supplier}</span>
                            </div>
                          )}

                          {exp.note && (
                            <div className="text-[11px] text-slate-400 italic">
                              {exp.note}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <span className="text-fluid-base font-black text-slate-900 tabular-nums">
                            {hideAmounts ? '•••••' : formatPlainVnd(exp.amount)}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onEditExpense(exp)}
                              className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-blue-600 hover:bg-blue-50 active:scale-95 transition touch-manipulation"
                              title="Sửa khoản chi"
                              aria-label="Sửa khoản chi"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === exp.id}
                              onClick={() => handleDelete(exp)}
                              className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 disabled:opacity-40 transition touch-manipulation"
                              title="Xóa khoản chi"
                              aria-label="Xóa khoản chi"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {canLoadMore && onLoadMore && (
          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={onLoadMore}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 text-fluid-xs font-bold transition touch-manipulation"
            >
              Tải thêm lịch sử chi tiêu cũ hơn
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
