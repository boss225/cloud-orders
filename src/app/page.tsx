'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { LogIn, LogOut, ShieldCheck, AlertCircle, X, Loader2 } from 'lucide-react';

export default function HomePage() {
  const { user, isLoggedIn, isAdmin, isAuthLoading, openLoginModal, logout } = useAuth();
  const [unauthorizedMsg, setUnauthorizedMsg] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('unauthorized') === '1') {
      setUnauthorizedMsg(true);
      params.delete('unauthorized');
      const nextUrl = params.toString()
        ? `${window.location.pathname}?${params.toString()}`
        : window.location.pathname;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    if (!isLoggedIn || isAdmin) {
      setUnauthorizedMsg(false);
    }
  }, [isLoggedIn, isAdmin]);

  return (
    <div className="min-h-dvh w-full bg-slate-50 flex flex-col relative">
      {/* Thanh tài khoản tối giản góc trên phải khi đã đăng nhập */}
      {!isAuthLoading && isLoggedIn && user && (
        <div className="absolute top-4 right-4 flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs text-fluid-xs">
          <span className="font-semibold text-slate-700">
            {user.name || user.phone}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded text-fluid-2xs font-bold uppercase ${
              isAdmin
                ? 'bg-amber-100 text-amber-800'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {user.role}
          </span>
          <button
            type="button"
            onClick={logout}
            title="Đăng xuất"
            className="p-1 text-slate-400 hover:text-red-600 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Nội dung trống, nút ở chính giữa màn hình */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 gap-4">
        {isAuthLoading ? (
          <div className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white border border-slate-200 text-slate-500 font-semibold text-fluid-sm shadow-xs">
            <Loader2 className="w-4 h-4 animate-spin text-orange-500" />
            <span>Đang tải...</span>
          </div>
        ) : isLoggedIn ? (
          <Link
            href="/admin"
            className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-2xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 active:scale-[0.98] text-white font-bold text-fluid-base shadow-lg shadow-orange-500/25 transition"
          >
            <ShieldCheck className="w-5 h-5" />
            <span>Trang Admin</span>
          </Link>
        ) : (
          <button
            type="button"
            onClick={openLoginModal}
            className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-2xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 active:scale-[0.98] text-white font-bold text-fluid-base shadow-lg shadow-orange-500/25 transition"
          >
            <LogIn className="w-5 h-5" />
            <span>Đăng nhập</span>
          </button>
        )}

        {unauthorizedMsg && (
          <div className="max-w-sm w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-fluid-xs font-medium shadow-xs">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Tài khoản của bạn không có quyền Admin để vào trang quản trị.</span>
            </div>
            <button
              type="button"
              onClick={() => setUnauthorizedMsg(false)}
              aria-label="Đóng thông báo"
              className="p-0.5 text-red-400 hover:text-red-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
