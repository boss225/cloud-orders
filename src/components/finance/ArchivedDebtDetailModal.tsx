'use client';

import React, { useEffect } from 'react';
import { X, Archive, Banknote, CreditCard, RotateCcw, CheckCircle2 } from 'lucide-react';
import { ArchivedDebt, PaymentMethod } from '@/types';
import { formatQuantity } from '@/lib/utils';
import { formatShortDateDMY, formatTimeVN, formatVnd } from './financeHelpers';

interface Props {
  debt: ArchivedDebt | null;
  onClose: () => void;
  onSetPayment: (debtId: string, method: PaymentMethod | null) => Promise<void>;
  isBusy?: boolean;
}

export default function ArchivedDebtDetailModal({
  debt,
  onClose,
  onSetPayment,
  isBusy = false,
}: Props) {
  useEffect(() => {
    if (!debt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [debt, onClose]);

  if (!debt) return null;

  const customerLabel =
    [debt.customerName, debt.roomOrAddress].filter(Boolean).join(' · ') ||
    `Đơn #${debt.stt}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden animate-sheetUp"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-fluid-sm font-black text-slate-900 truncate">
                {customerLabel}
              </h2>
              <p className="text-fluid-2xs text-slate-500">
                Đơn lưu trữ &gt;60 ngày · {formatShortDateDMY(debt.date)} (
                {debt.session === 'afternoon' ? 'Ca chiều' : 'Ca sáng'})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Status badge */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-fluid-xs font-bold text-slate-600">Trạng thái</span>
            {debt.isPaid ? (
              <span className="inline-flex items-center gap-1 text-fluid-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Đã trả ({debt.paymentMethod === 'bank_transfer' ? 'CK' : 'Tiền mặt'})
              </span>
            ) : (
              <span className="text-fluid-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                Chưa thanh toán
              </span>
            )}
          </div>

          {/* Items snapshot */}
          <div className="border border-slate-200/80 rounded-2xl overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 text-fluid-xs font-bold text-slate-600">
              Chi tiết món đã đặt
            </div>
            <div className="divide-y divide-slate-100">
              {debt.itemsSnapshot.map((item) => (
                <div
                  key={item.dishId}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-fluid-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-800">{item.name}</span>
                    <span className="text-slate-400 ml-1.5">
                      x{formatQuantity(item.qty)} ({formatVnd(item.unitPrice)})
                    </span>
                  </div>
                  <span className="font-bold text-slate-800 tabular-nums shrink-0">
                    {formatVnd(item.subtotal)}
                  </span>
                </div>
              ))}
            </div>
            <div className="px-3 py-2.5 bg-slate-50/70 border-t border-slate-100 space-y-1 text-fluid-xs">
              {debt.shippingAmount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Phí ship</span>
                  <span className="tabular-nums">+{formatVnd(debt.shippingAmount)}</span>
                </div>
              )}
              {debt.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Giảm giá</span>
                  <span className="tabular-nums">-{formatVnd(debt.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between font-black text-fluid-sm text-slate-900 pt-1 border-t border-slate-200/70">
                <span>Tổng cộng</span>
                <span className="tabular-nums text-amber-700">{formatVnd(debt.totalAmount)}</span>
              </div>
            </div>
          </div>

          {debt.extraNote && (
            <div className="px-3 py-2 rounded-xl bg-amber-50/60 border border-amber-200/70 text-fluid-xs text-amber-900">
              <strong>Ghi chú:</strong> {debt.extraNote}
            </div>
          )}

          {debt.isPaid && debt.paidAt && (
            <div className="text-fluid-2xs text-slate-500 text-center">
              Thanh toán lúc: {formatTimeVN(debt.paidAt)}
            </div>
          )}

          {/* Actions */}
          <div className="pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] flex flex-wrap gap-2">
            {!debt.isPaid ? (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onSetPayment(debt.id, 'cash');
                    onClose();
                  }}
                  className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50 text-white font-bold text-fluid-xs flex items-center justify-center gap-1.5 transition touch-manipulation"
                >
                  <Banknote className="w-4 h-4" />
                  Thu tiền mặt
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onSetPayment(debt.id, 'bank_transfer');
                    onClose();
                  }}
                  className="flex-1 min-h-[44px] py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 text-white font-bold text-fluid-xs flex items-center justify-center gap-1.5 transition touch-manipulation"
                >
                  <CreditCard className="w-4 h-4" />
                  Thu chuyển khoản
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={async () => {
                  await onSetPayment(debt.id, null);
                  onClose();
                }}
                className="w-full min-h-[44px] py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 active:scale-[0.98] disabled:opacity-50 text-slate-700 font-bold text-fluid-xs flex items-center justify-center gap-1.5 transition touch-manipulation"
              >
                <RotateCcw className="w-4 h-4" />
                Hoàn tác về Chưa trả
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
