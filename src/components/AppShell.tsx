'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { AuthProvider } from '@/context/AuthContext';
import { OrderProvider } from '@/context/OrderContext';
import { PushNotificationProvider } from '@/context/PushNotificationContext';
import AuthGate from '@/components/AuthGate';
import Navbar from '@/components/Navbar';
import LoginModal from '@/components/LoginModal';
import BankPaymentToast from '@/components/BankPaymentToast';

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // Đăng ký Service Worker cho PWA & Web Push (sw.js tự bỏ qua cache khi chạy localhost)
  React.useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('PWA SW register info:', err);
      });
    }
  }, []);

  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');
  const isAdminOrderPage = pathname === '/admin';

  return (
    <AuthProvider>
      <OrderProvider>
        <PushNotificationProvider>
          {isAdminRoute ? (
            <AuthGate>
              <div
                className={`flex flex-col bg-slate-50 selection:bg-orange-500 selection:text-white ${
                  isAdminOrderPage ? 'app-shell-locked' : 'min-h-dvh'
                }`}
              >
                <Navbar />

                <main
                  className={`flex-1 flex flex-col min-h-0 ${
                    isAdminOrderPage
                      ? 'overflow-hidden pb-[max(0.625rem,env(safe-area-inset-bottom,0px))]'
                      : 'pb-16'
                  }`}
                >
                  {children}
                </main>

                {/* Chỉ hiển thị footer ở các trang phụ trong Admin */}
                {!isAdminOrderPage && (
                  <footer className="py-4 sm:py-6 border-t border-slate-200/80 bg-white text-center text-fluid-xs text-slate-500">
                    <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
                      <p>
                        <strong>Cloud Order</strong> &bull; Hệ thống Sheet Order món ăn hàng ngày
                      </p>
                    </div>
                  </footer>
                )}

                <BankPaymentToast />
              </div>
            </AuthGate>
          ) : (
            <div className="min-h-dvh flex flex-col bg-slate-50 selection:bg-orange-500 selection:text-white">
              {children}
            </div>
          )}

          {/* Global Auth Modal */}
          <LoginModal />
        </PushNotificationProvider>
      </OrderProvider>
    </AuthProvider>
  );
}
