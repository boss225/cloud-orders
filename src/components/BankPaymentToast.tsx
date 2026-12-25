'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowDownLeft, X } from 'lucide-react';
import { usePushNotifications } from '@/context/PushNotificationContext';

export default function BankPaymentToast() {
  const { toasts, dismissToast } = usePushNotifications();
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed top-16 right-3 sm:right-5 z-[80] flex flex-col gap-2 w-[min(92vw,360px)] pointer-events-none"
      aria-live="polite"
      aria-atomic="true"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto bg-white/95 backdrop-blur-md border border-emerald-200 shadow-xl shadow-emerald-900/10 rounded-2xl p-3.5 flex items-start gap-3 animate-fadeIn"
        >
          <div className="w-9 h-9 rounded-xl bg-emerald-500 text-white flex items-center justify-center shrink-0 shadow-sm">
            <ArrowDownLeft className="w-5 h-5" />
          </div>

          <Link
            href={toast.url || '/admin/invoice'}
            onClick={() => dismissToast(toast.id)}
            className="flex-1 min-w-0"
          >
            <p className="text-fluid-sm font-extrabold text-slate-900 leading-snug">
              {toast.title}
            </p>
            {toast.body && (
              <p className="text-fluid-xs text-slate-600 mt-0.5 line-clamp-2 break-words">
                {toast.body}
              </p>
            )}
          </Link>

          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label="Đóng thông báo"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
