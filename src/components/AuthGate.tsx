'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';

// Bảo vệ toàn bộ trang /admin: chỉ cho phép tài khoản có role === 'admin', ngược lại quay về trang chủ
export default function AuthGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { isLoggedIn, isAdmin, isAuthLoading } = useAuth();

  useEffect(() => {
    if (isAuthLoading) return;
    if (!isLoggedIn) {
      router.replace('/');
      return;
    }
    if (!isAdmin) {
      router.replace('/?unauthorized=1');
    }
  }, [isAuthLoading, isLoggedIn, isAdmin, router]);

  if (isAuthLoading || !isLoggedIn || !isAdmin) {
    return (
      <div className="min-h-dvh flex-1 flex items-center justify-center p-6 bg-slate-50">
        <div className="text-center space-y-3">
          <div className="inline-block w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-slate-500 text-fluid-xs font-semibold">
            {isAuthLoading ? 'Đang kiểm tra quyền truy cập...' : 'Đang chuyển về trang chủ...'}
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
