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
    <div className="space-y-2 sm:space-y-2.5">
      {/* Compact Single-Row Filter & Action Toolbar */}
      <div className="flex items-center gap-1.5">
        <select
          value={selectedCategoryId || ''}
          onChange={(e) => setSelectedCategoryId(e.target.value || null)}
          aria-label="Lọc theo loại chi"
          className="h-8 max-w-[122px] sm:max-w-[190px] px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] sm:text-xs font-bold text-slate-700 outline-none focus:border-blue-500 shadow-2xs shrink-0"
        >
          <option value="">Tất cả loại chi</option>
          {slices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({formatPlainVnd(s.amount)}đ)
            </option>
          ))}
        </select>

        <div className="relative flex-1 min-w-0 sm:max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm nội dung, NCC..."
            className="h-8 w-full pl-7 pr-2 py-1 rounded-lg bg-white border border-slate-200 text-xs outline-none focus:border-blue-500 shadow-2xs"
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0 sm:ml-auto">
          {filteredExpenses.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-8 w-8 sm:w-auto sm:px-2.5 rounded-lg bg-white hover:bg-slate-50 active:scale-95 border border-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-1 shadow-2xs transition touch-manipulation"
              title="Xuất danh sách chi phí ra Excel/CSV"
              aria-label="Xuất CSV chi phí"
            >
              <Download className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={onAddExpense}
            className="hidden sm:inline-flex h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs font-bold items-center gap-1 shadow-2xs transition touch-manipulation"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Thêm chi</span>
          </button>
        </div>
      </div>

      {/* Compact Category Donut Chart Card */}
      <section className="finance-card rounded-xl sm:rounded-2xl px-2.5 py-2 sm:px-3.5 sm:py-2.5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
            <h3 className="text-xs sm:text-sm font-black text-slate-900 whitespace-nowrap">
              Chi tiêu
            </h3>
            <span className="text-xs sm:text-sm font-black text-rose-600 tabular-nums whitespace-nowrap">
              {formatVnd(totalPeriodExpense)}
            </span>
            <span className="hidden sm:inline text-[11px] text-slate-400 truncate">
              · {periodLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {selectedCategoryId && (
              <button
                type="button"
                onClick={() => setSelectedCategoryId(null)}
                className="h-6 px-2 rounded-md bg-blue-50 text-blue-700 text-[11px] font-bold hover:bg-blue-100 transition touch-manipulation"
              >
                Bỏ lọc
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCategoryManager}
              className="h-6 px-2 rounded-md bg-slate-50 hover:bg-slate-100 active:scale-95 border border-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 transition touch-manipulation"
              title="Quản lý danh mục chi phí"
            >
              <Settings2 className="w-3 h-3 text-slate-500" />
              <span>Danh mục ({categories.length})</span>
            </button>
          </div>
        </div>

        {categories.length === 0 && expenses.length === 0 ? (
          <div className="py-4 px-3 text-center rounded-xl bg-slate-50/90 border border-dashed border-slate-200 space-y-2">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <Tag className="w-4 h-4" />
            </div>
            <div className="text-xs font-bold text-slate-800">
              Chưa có danh mục chi tiêu nào
            </div>
            <p className="text-[11px] text-slate-500 max-w-md mx-auto">
              Tạo các loại chi phù hợp với quán (ví dụ: Nhập hàng, Bao bì, Điện nước, Lương...) để theo dõi tỷ trọng chi tiêu.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={onOpenCategoryManager}
                className="h-8 px-3 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold transition touch-manipulation"
              >
                Tạo danh mục chi
              </button>
              <button
                type="button"
                onClick={onAddExpense}
                className="h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition touch-manipulation"
              >
                + Ghi khoản chi đầu tiên
              </button>
            </div>
          </div>
        ) : (
          <ExpenseDonutChart
            slices={slices}
            totalAmount={totalPeriodExpense}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={setSelectedCategoryId}
          />
        )}
      </section>

      {/* Flat High-Density Expense History Grouped by Date */}
      <section className="finance-card rounded-xl sm:rounded-2xl overflow-hidden">
        <div className="px-2.5 py-1.5 sm:px-3 sm:py-2 border-b border-slate-100 flex items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-black text-slate-900">
            Lịch sử chi tiêu
          </h3>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
              {filteredExpenses.length} khoản
            </span>
            <button
              type="button"
              onClick={onAddExpense}
              className="sm:hidden h-6 px-2 rounded-md bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-[11px] font-bold inline-flex items-center gap-0.5 transition touch-manipulation"
            >
              <Plus className="w-3 h-3 stroke-[2.5]" />
              <span>Thêm</span>
            </button>
          </div>
        </div>

        {groupedByDate.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Chưa có khoản chi nào phù hợp bộ lọc trong kỳ này
          </div>
        ) : (
          <div>
            {groupedByDate.map((group) => (
              <div key={group.date}>
                {/* Slim Date Divider Header */}
                <div className="px-2.5 py-1 sm:px-3 sm:py-1.5 bg-slate-50/90 border-y border-slate-100 first:border-t-0 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                    {formatShortDateDMY(group.date)}
                  </span>
                  <span className="text-[11px] font-black text-rose-600 tabular-nums">
                    -{formatVnd(group.total)}
                  </span>
                </div>

                {/* Compact 2-line Expense Items */}
                <div className="divide-y divide-slate-100">
                  {group.items.map((exp) => {
                    const liveCat = categoryMap.get(exp.categoryId);
                    const catName = liveCat?.name || exp.categoryName || 'Khác';
                    const catColor = liveCat?.color || exp.categoryColor || '#2563eb';
                    return (
                      <div
                        key={exp.id}
                        className="px-2.5 py-1.5 sm:px-3 sm:py-2 flex items-center justify-between gap-2 hover:bg-slate-50/60 transition"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          {/* Line 1: Title + Mobile Amount */}
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[13px] sm:text-sm font-bold text-slate-900 leading-tight truncate">
                              {exp.title}
                            </span>
                            <span className="sm:hidden text-[13px] font-black text-slate-900 tabular-nums shrink-0">
                              {formatPlainVnd(exp.amount)}
                            </span>
                          </div>

                          {/* Line 2: Category badge + Payment method + Supplier/Note (+ Mobile Actions) */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span
                                className="inline-flex items-center px-1.5 py-[1px] rounded text-[10px] font-bold leading-tight whitespace-nowrap"
                                style={{
                                  backgroundColor: `${catColor}18`,
                                  color: catColor,
                                }}
                              >
                                {catName}
                              </span>
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 font-semibold whitespace-nowrap">
                                {exp.paymentMethod === 'bank_transfer' ? (
                                  <>
                                    <CreditCard className="w-2.5 h-2.5" /> CK
                                  </>
                                ) : (
                                  <>
                                    <Banknote className="w-2.5 h-2.5" /> TM
                                  </>
                                )}
                              </span>
                              {exp.supplier && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-500 truncate max-w-[120px] sm:max-w-[180px]">
                                  <Building2 className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                  <span className="truncate">{exp.supplier}</span>
                                </span>
                              )}
                              {exp.note && (
                                <span className="text-[10px] text-slate-400 italic truncate max-w-[140px] sm:max-w-[220px]">
                                  · {exp.note}
                                </span>
                              )}
                            </div>

                            {/* Mobile compact action icons inline on Line 2 */}
                            <div className="sm:hidden flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => onEditExpense(exp)}
                                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-blue-600 hover:bg-blue-50 active:scale-95 transition touch-manipulation"
                                title="Sửa khoản chi"
                                aria-label="Sửa khoản chi"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === exp.id}
                                onClick={() => handleDelete(exp)}
                                className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 disabled:opacity-40 transition touch-manipulation"
                                title="Xóa khoản chi"
                                aria-label="Xóa khoản chi"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Desktop Amount + Actions */}
                        <div className="hidden sm:flex items-center gap-2 shrink-0">
                          <span className="text-sm font-black text-slate-900 tabular-nums min-w-[82px] text-right">
                            {formatPlainVnd(exp.amount)}
                          </span>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => onEditExpense(exp)}
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-blue-600 hover:bg-blue-50 active:scale-95 transition touch-manipulation"
                              title="Sửa khoản chi"
                              aria-label="Sửa khoản chi"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === exp.id}
                              onClick={() => handleDelete(exp)}
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 disabled:opacity-40 transition touch-manipulation"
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
          <div className="p-2.5 text-center border-t border-slate-100">
            <button
              type="button"
              onClick={onLoadMore}
              className="h-8 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 text-xs font-bold transition touch-manipulation"
            >
              Tải thêm lịch sử chi tiêu cũ hơn
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
