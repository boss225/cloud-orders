'use client';

import React, { useEffect, useState } from 'react';
import { X, Plus, Trash2, Edit2, Check, Tag } from 'lucide-react';
import { ExpenseCategoryItem } from '@/types';
import { EXPENSE_COLOR_PALETTE } from '@/lib/ledgerSync';
import { removeVietnameseTones } from './financeHelpers';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  categories: ExpenseCategoryItem[];
  onSaveCategories: (categories: ExpenseCategoryItem[]) => Promise<void>;
}

export default function ExpenseCategoryManagerModal({
  isOpen,
  onClose,
  categories,
  onSaveCategories,
}: Props) {
  const [name, setName] = useState('');
  const [color, setColor] = useState<string>(EXPENSE_COLOR_PALETTE[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setEditingId(null);
    setName('');
    setErrorMsg(null);
    setColor(EXPENSE_COLOR_PALETTE[categories.length % EXPENSE_COLOR_PALETTE.length]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    const norm = removeVietnameseTones(trimmed);
    const duplicate = categories.find(
      (c) => c.id !== editingId && removeVietnameseTones(c.name) === norm
    );
    if (duplicate) {
      setErrorMsg(`Danh mục "${duplicate.name}" đã tồn tại`);
      return;
    }

    setErrorMsg(null);
    setIsSaving(true);
    try {
      const now = new Date().toISOString();
      let next: ExpenseCategoryItem[];
      if (editingId) {
        next = categories.map((c) =>
          c.id === editingId ? { ...c, name: trimmed, color, updatedAt: now } : c
        );
      } else {
        const created: ExpenseCategoryItem = {
          id: `ecat-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: trimmed,
          color,
          orderIndex: categories.length,
          createdAt: now,
          updatedAt: now,
        };
        next = [...categories, created];
      }
      await onSaveCategories(next);
      setEditingId(null);
      setName('');
      setColor(EXPENSE_COLOR_PALETTE[next.length % EXPENSE_COLOR_PALETTE.length]);
    } finally {
      setIsSaving(false);
    }
  };

  const handleStartEdit = (cat: ExpenseCategoryItem) => {
    setEditingId(cat.id);
    setName(cat.name);
    setColor(cat.color || EXPENSE_COLOR_PALETTE[0]);
  };

  const handleDelete = async (cat: ExpenseCategoryItem) => {
    if (
      !confirm(
        `Xóa danh mục "${cat.name}"?\n\nCác khoản chi đã ghi trước đây vẫn giữ nguyên tên danh mục và số tiền trong lịch sử & sổ cái.`
      )
    ) {
      return;
    }
    setIsSaving(true);
    try {
      const next = categories
        .filter((c) => c.id !== cat.id)
        .map((c, idx) => ({ ...c, orderIndex: idx }));
      await onSaveCategories(next);
      if (editingId === cat.id) {
        setEditingId(null);
        setName('');
      }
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
        className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[88dvh] flex flex-col overflow-hidden animate-sheetUp"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cat-manager-title"
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Tag className="w-4 h-4" />
            </div>
            <div>
              <h2 id="cat-manager-title" className="text-fluid-base font-black text-slate-900">
                Quản lý danh mục chi phí
              </h2>
              <p className="text-fluid-2xs text-slate-500">
                Tự tạo và tùy chỉnh các loại chi theo nhu cầu quán
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] overflow-y-auto space-y-4">
          {/* Add / Edit form */}
          <form onSubmit={handleSubmit} className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
            <div className="text-fluid-xs font-bold text-slate-700">
              {editingId ? 'Chỉnh sửa danh mục' : 'Thêm danh mục mới'}
            </div>
            {errorMsg && (
              <div className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-fluid-2xs font-semibold">
                {errorMsg}
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Nhập hàng, Mặt bằng, Điện nước..."
                className="finance-input flex-1 px-3 py-2.5 rounded-xl bg-white border border-slate-300 focus:border-blue-500 outline-none text-fluid-xs font-semibold"
              />
              <button
                type="submit"
                disabled={isSaving || !name.trim()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 text-white text-fluid-xs font-bold flex items-center gap-1 shrink-0 transition touch-manipulation"
              >
                {editingId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {editingId ? 'Lưu' : 'Thêm'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                {EXPENSE_COLOR_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColor(hex)}
                    className={`w-6 h-6 rounded-full transition flex items-center justify-center ${
                      color === hex
                        ? 'ring-2 ring-offset-2 ring-slate-800 scale-105'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Chọn màu ${hex}`}
                  >
                    {color === hex && <Check className="w-3 h-3 text-white stroke-[3]" />}
                  </button>
                ))}
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setName('');
                  }}
                  className="text-fluid-2xs font-bold text-slate-500 hover:text-slate-700 shrink-0"
                >
                  Hủy sửa
                </button>
              )}
            </div>
          </form>

          {/* Existing categories list */}
          <div className="space-y-1.5">
            <div className="text-fluid-xs font-bold text-slate-500">
              Danh sách hiện có ({categories.length})
            </div>
            {categories.length === 0 ? (
              <div className="py-6 text-center text-fluid-xs text-slate-400 bg-slate-50/70 rounded-xl border border-dashed border-slate-200">
                Chưa có danh mục nào. Hãy thêm danh mục đầu tiên ở trên!
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden">
                {categories.map((cat) => (
                  <div
                    key={cat.id}
                    className="px-3 py-2.5 bg-white flex items-center justify-between gap-2 hover:bg-slate-50 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="text-fluid-sm font-bold text-slate-800 truncate">
                        {cat.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(cat)}
                        className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition touch-manipulation"
                        title="Sửa danh mục"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(cat)}
                        className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition touch-manipulation"
                        title="Xóa danh mục"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
