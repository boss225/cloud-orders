'use client';

import React, { useEffect, useState } from 'react';
import {
  X,
  Plus,
  Check,
  Wallet,
  Building2,
  Calendar,
  Tag,
  StickyNote,
  Banknote,
  CreditCard,
} from 'lucide-react';
import { ExpenseCategoryItem, ExpenseRecord, PaymentMethod } from '@/types';
import { EXPENSE_COLOR_PALETTE } from '@/lib/ledgerSync';
import { getTodayString } from '@/lib/utils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  editingExpense?: ExpenseRecord | null;
  categories: ExpenseCategoryItem[];
  recentSuppliers: string[];
  onSaveExpense: (expense: ExpenseRecord, previousDate?: string) => Promise<void>;
  onCreateCategory: (name: string, color: string) => Promise<ExpenseCategoryItem>;
}

export default function ExpenseModal({
  isOpen,
  onClose,
  editingExpense,
  categories,
  recentSuppliers,
  onSaveExpense,
  onCreateCategory,
}: Props) {
  const [date, setDate] = useState(getTodayString());
  const [amountRaw, setAmountRaw] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [title, setTitle] = useState('');
  const [supplier, setSupplier] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Quick-create dynamic category inline
  const [isAddingCategory, setIsAddingCategory] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState<string>(EXPENSE_COLOR_PALETTE[0]);
  const [isCreatingCat, setIsCreatingCat] = useState(false);

  // CHỈ reset form khi mở modal hoặc đổi phiếu chi đang sửa — KHÔNG phụ thuộc vào `categories`
  // để tránh mất trắng dữ liệu người dùng vừa nhập khi bấm "+ Thêm danh mục mới" ngay trong modal!
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setIsAddingCategory(false);
    setNewCatName('');
    setNewCatColor(
      EXPENSE_COLOR_PALETTE[categories.length % EXPENSE_COLOR_PALETTE.length]
    );

    if (editingExpense) {
      setDate(editingExpense.date || getTodayString());
      setAmountRaw(String(Math.round(editingExpense.amount || 0)));
      setCategoryId(editingExpense.categoryId || '');
      setTitle(editingExpense.title || '');
      setSupplier(editingExpense.supplier || '');
      setPaymentMethod(editingExpense.paymentMethod || 'cash');
      setNote(editingExpense.note || '');
    } else {
      setDate(getTodayString());
      setAmountRaw('');
      setCategoryId(categories[0]?.id || '');
      setTitle('');
      setSupplier('');
      setPaymentMethod('cash');
      setNote('');
      if (categories.length === 0) {
        setIsAddingCategory(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingExpense?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const numericAmount = Math.max(
    0,
    Math.round(Number(amountRaw.replace(/[^\d]/g, '')) || 0)
  );

  const formattedAmount = numericAmount > 0 ? numericAmount.toLocaleString('vi-VN') : '';

  const handleQuickCreateCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      setErrorMsg('Vui lòng nhập tên danh mục chi phí');
      return;
    }
    setIsCreatingCat(true);
    setErrorMsg(null);
    try {
      const created = await onCreateCategory(trimmed, newCatColor);
      setCategoryId(created.id);
      setNewCatName('');
      setIsAddingCategory(false);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Không thể tạo danh mục mới');
    } finally {
      setIsCreatingCat(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (numericAmount <= 0) {
      setErrorMsg('Vui lòng nhập số tiền chi lớn hơn 0');
      return;
    }

    let selectedCat = categories.find((c) => c.id === categoryId);

    // Nếu admin đang gõ tên danh mục mới mà quên bấm nút Tạo thì tự tạo luôn cho tiện
    if (!selectedCat && isAddingCategory && newCatName.trim()) {
      try {
        selectedCat = await onCreateCategory(newCatName.trim(), newCatColor);
        setCategoryId(selectedCat.id);
      } catch (err) {
        setErrorMsg((err as Error).message || 'Không thể tạo danh mục');
        return;
      }
    }

    if (!selectedCat && !editingExpense) {
      setErrorMsg('Vui lòng tạo hoặc chọn một danh mục chi phí');
      return;
    }

    const finalCatId = selectedCat?.id || editingExpense?.categoryId || 'uncategorized';
    const finalCatName = selectedCat?.name || editingExpense?.categoryName || 'Khác';
    const finalCatColor = selectedCat?.color || editingExpense?.categoryColor || '#64748b';
    const finalTitle = title.trim() || finalCatName;
    const now = new Date().toISOString();

    const record: ExpenseRecord = {
      id: editingExpense?.id || `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: date || getTodayString(),
      month: (date || getTodayString()).slice(0, 7),
      categoryId: finalCatId,
      categoryName: finalCatName,
      categoryColor: finalCatColor,
      title: finalTitle,
      amount: numericAmount,
      supplier: supplier.trim() || undefined,
      paymentMethod,
      note: note.trim() || undefined,
      createdAt: editingExpense?.createdAt || now,
      updatedAt: now,
    };

    setIsSaving(true);
    try {
      await onSaveExpense(record, editingExpense?.date);
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Không thể lưu phiếu chi');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden animate-sheetUp"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="expense-modal-title"
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-1.5 pb-0.5 flex justify-center shrink-0">
          <div className="w-8 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Compact Header */}
        <div className="px-3.5 py-2 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <Wallet className="w-3.5 h-3.5" />
            </div>
            <h2 id="expense-modal-title" className="text-sm font-black text-slate-900">
              {editingExpense ? 'Sửa khoản chi' : 'Thêm khoản chi'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Compact Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto px-3.5 py-2.5 space-y-2.5">
          {errorMsg && (
            <div className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-semibold">
              {errorMsg}
            </div>
          )}

          {/* Row 1: Số tiền + Ngày chi */}
          <div className="grid grid-cols-[1.35fr_1fr] gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Số tiền (VNĐ) <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="numeric"
                  value={formattedAmount}
                  onChange={(e) => setAmountRaw(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="0"
                  autoFocus
                  className="h-9 w-full px-2.5 pr-6 rounded-lg border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none text-base font-black text-slate-900 tabular-nums"
                />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
                  đ
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <Calendar className="w-3 h-3 text-slate-400" />
                Ngày chi
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-9 w-full px-2 rounded-lg border border-slate-300 focus:border-blue-500 outline-none text-xs font-semibold tabular-nums"
              />
            </div>
          </div>

          {/* Row 2: Danh mục chi phí động */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                <Tag className="w-3 h-3 text-slate-400" />
                Danh mục <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => setIsAddingCategory((v) => !v)}
                className="text-[11px] font-bold text-blue-600 hover:text-blue-700 flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" />
                {isAddingCategory ? 'Đóng' : 'Thêm danh mục'}
              </button>
            </div>

            {categories.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-1.5">
                {categories.map((cat) => {
                  const active = categoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategoryId(cat.id)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold transition flex items-center gap-1 border ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span>{cat.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {isAddingCategory && (
              <div className="p-2 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2">
                <div className="text-[11px] font-bold text-blue-800">
                  {categories.length === 0
                    ? 'Tạo danh mục chi phí đầu tiên'
                    : 'Tạo nhanh danh mục mới'}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="VD: Nhập hàng, Bao bì, Điện nước..."
                    className="h-8 flex-1 px-2.5 rounded-lg bg-white border border-blue-200 text-xs font-semibold outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    disabled={isCreatingCat || !newCatName.trim()}
                    onClick={handleQuickCreateCategory}
                    className="h-8 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <Check className="w-3 h-3" />
                    Tạo
                  </button>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] text-slate-500 mr-0.5">Màu:</span>
                  {EXPENSE_COLOR_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setNewCatColor(hex)}
                      className={`w-5 h-5 rounded-full transition flex items-center justify-center ${
                        newCatColor === hex
                          ? 'ring-2 ring-offset-1 ring-slate-800 scale-105'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Chọn màu ${hex}`}
                    >
                      {newCatColor === hex && <Check className="w-2.5 h-2.5 text-white stroke-[3]" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Row 3: Nội dung chi */}
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Nội dung chi
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="VD: nhập hàng, rau, bơ sữa..."
              className="h-8 w-full px-2.5 rounded-lg border border-slate-300 focus:border-blue-500 outline-none text-xs"
            />
          </div>

          {/* Row 4: Nhà cung cấp & Ghi chú (2 columns side-by-side!) */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <Building2 className="w-3 h-3 text-slate-400" />
                Nhà cung cấp
              </label>
              <input
                type="text"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                placeholder="VD: Mega, Chợ..."
                className="h-8 w-full px-2.5 rounded-lg border border-slate-300 focus:border-blue-500 outline-none text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                <StickyNote className="w-3 h-3 text-slate-400" />
                Ghi chú
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Hóa đơn, SL..."
                className="h-8 w-full px-2.5 rounded-lg border border-slate-300 focus:border-blue-500 outline-none text-xs"
              />
            </div>
          </div>

          {recentSuppliers.length > 0 && (
            <div className="flex flex-wrap gap-1 -mt-1">
              {recentSuppliers.slice(0, 6).map((sup) => (
                <button
                  key={sup}
                  type="button"
                  onClick={() => setSupplier(sup)}
                  className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-semibold transition"
                >
                  {sup}
                </button>
              ))}
            </div>
          )}

          {/* Row 5: Hình thức thanh toán */}
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Hình thức thanh toán
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`h-8 px-2.5 rounded-lg border font-bold text-xs flex items-center justify-center gap-1.5 transition ${
                  paymentMethod === 'cash'
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Banknote className="w-3.5 h-3.5" />
                Tiền mặt
              </button>
              <button
                type="button"
                onClick={() => setPaymentMethod('bank_transfer')}
                className={`h-8 px-2.5 rounded-lg border font-bold text-xs flex items-center justify-center gap-1.5 transition ${
                  paymentMethod === 'bank_transfer'
                    ? 'bg-blue-50 border-blue-400 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                Chuyển khoản
              </button>
            </div>
          </div>

          {/* Compact Footer actions */}
          <div className="pt-2.5 pb-[max(0.35rem,env(safe-area-inset-bottom,0px))] grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.98] text-slate-700 font-bold text-xs transition touch-manipulation"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white font-bold text-xs shadow-xs transition touch-manipulation"
            >
              {isSaving
                ? 'Đang lưu...'
                : editingExpense
                  ? 'Lưu thay đổi'
                  : 'Lưu khoản chi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
