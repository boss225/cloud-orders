'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellOff, BellRing, Send, Smartphone } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { usePushNotifications } from '@/context/PushNotificationContext';

interface Props {
  variant?: 'navbar' | 'invoice';
}

export default function PushNotificationButton({ variant = 'navbar' }: Props) {
  const { isAdmin } = useAuth();
  const {
    isSupported,
    isIosNeedsInstall,
    isConfigured,
    permission,
    isSubscribed,
    isBusy,
    statusMessage,
    subscribe,
    unsubscribe,
    sendTestPush,
  } = usePushNotifications();

  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, right: 12 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const placeMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 288;
    const margin = 12;
    const alignRight = window.innerWidth - rect.right;
    const maxRight = Math.max(margin, window.innerWidth - menuWidth - margin);
    setMenuPos({
      top: rect.bottom + 8,
      right: Math.min(Math.max(margin, alignRight), maxRight),
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    placeMenu();
    const onOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    window.addEventListener('resize', placeMenu);
    window.addEventListener('scroll', placeMenu);
    window.addEventListener('pointerdown', onOutside);
    return () => {
      window.removeEventListener('resize', placeMenu);
      window.removeEventListener('scroll', placeMenu);
      window.removeEventListener('pointerdown', onOutside);
    };
  }, [isOpen]);

  if (!isAdmin) return null;

  const isDenied = permission === 'denied';
  const Icon = isSubscribed ? BellRing : isDenied || !isSupported ? BellOff : Bell;

  const label = isSubscribed
    ? 'Đang bật'
    : isIosNeedsInstall
      ? 'Cài PWA'
      : isDenied
        ? 'Đã chặn'
        : 'Thông báo QR';

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          if (!isOpen) placeMenu();
          setIsOpen((prev) => !prev);
        }}
        disabled={isBusy}
        title="Thông báo đẩy khi nhận tiền chuyển khoản QR"
        aria-label="Cài đặt thông báo đẩy nhận tiền QR"
        aria-expanded={isOpen}
        className={
          variant === 'invoice'
            ? `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-fluid-xs font-bold transition ${
                isSubscribed
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
                  : isDenied
                    ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                    : 'bg-orange-50 border-orange-200 text-orange-700 hover:bg-orange-100'
              }`
            : `relative w-8 h-8 lg:w-9 lg:h-9 rounded-xl border transition inline-flex items-center justify-center shrink-0 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                isSubscribed
                  ? 'border-emerald-200/90 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-700'
                  : isDenied
                    ? 'border-red-200 bg-red-50/80 hover:bg-red-100 text-red-600'
                    : 'border-slate-200/90 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900'
              }`
        }
      >
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        {variant === 'navbar' && isSubscribed && (
          <span
            className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500 ring-2 ring-white"
            aria-hidden="true"
          />
        )}
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed w-72 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-50 text-fluid-xs animate-fadeIn space-y-2.5"
            style={{ top: menuPos.top, right: menuPos.right }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <BellRing className="w-4 h-4 text-orange-500" />
                <span>Thông báo nhận tiền QR</span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  isSubscribed
                    ? 'bg-emerald-100 text-emerald-800'
                    : isDenied
                      ? 'bg-red-100 text-red-700'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {isSubscribed ? 'Đã bật' : isDenied ? 'Bị chặn' : 'Chưa bật'}
              </span>
            </div>

            {isIosNeedsInstall ? (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-amber-900 space-y-1">
                <p className="font-bold flex items-center gap-1">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  Cần thêm vào Màn hình chính
                </p>
                <p className="text-[11px] leading-relaxed text-amber-800">
                  Trên iPhone/iPad, hãy bấm nút <strong>Chia sẻ</strong> rồi chọn{' '}
                  <strong>Thêm vào MH chính</strong>, sau đó mở app từ icon để bật Push
                  Notification.
                </p>
              </div>
            ) : !isSupported ? (
              <p className="text-slate-500 text-[11px] leading-relaxed">
                Trình duyệt hiện tại không hỗ trợ Web Push Notification. Bạn vẫn sẽ nhận thông báo
                nổi kèm âm thanh khi đang mở trang.
              </p>
            ) : !isConfigured ? (
              <p className="text-red-600 text-[11px] leading-relaxed">
                Thiếu cấu hình VAPID public key trên máy chủ.
              </p>
            ) : isDenied ? (
              <p className="text-red-600 text-[11px] leading-relaxed">
                Trình duyệt đang chặn thông báo. Hãy mở Cài đặt trang web và chuyển Thông báo sang{' '}
                <strong>Cho phép (Allow)</strong>.
              </p>
            ) : (
              <p className="text-slate-600 text-[11px] leading-relaxed">
                {isSubscribed
                  ? 'Thiết bị này sẽ chỉ nhận thông báo đẩy khi có tiền chuyển khoản vào qua QR Code (KOVQRCO).'
                  : 'Bật để chỉ nhận thông báo đẩy khi khách chuyển khoản vào qua QR Code (KOVQRCO).'}
              </p>
            )}

            {statusMessage && (
              <p className="text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5">
                {statusMessage}
              </p>
            )}

            {isSupported && isConfigured && !isDenied && (
              <div className="flex items-center gap-1.5 pt-0.5">
                {!isSubscribed ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void subscribe()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold transition disabled:opacity-50"
                  >
                    <BellRing className="w-3.5 h-3.5" />
                    <span>{isBusy ? 'Đang bật...' : 'Bật thông báo'}</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void sendTestPush()}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Gửi thử</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void unsubscribe()}
                      className="px-2.5 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-bold transition disabled:opacity-50"
                    >
                      Tắt
                    </button>
                  </>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
