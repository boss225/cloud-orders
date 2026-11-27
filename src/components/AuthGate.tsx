'use client';

import React from 'react';
import { Lock } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

// Chỉ hiển thị nội dung (và tải dữ liệu từ Firebase) khi đã đăng nhập
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const { isLoggedIn, openLoginModal } = useAuth();

  if (isLoggedIn) return <>{children}</>;

  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <div className="text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
          <Lock className="w-7 h-7" />
        </div>
        <p className="text-slate-600 text-fluid-sm">Vui lòng đăng nhập để xem dữ liệu</p>
        <button
          onClick={openLoginModal}
          className="px-4 py-2 sm:px-5 sm:py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-fluid-sm shadow-sm transition"
        >
          Đăng nhập
        </button>
      </div>
    </div>
  );
}
