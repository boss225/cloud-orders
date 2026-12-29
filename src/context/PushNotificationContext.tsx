'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useAuth } from '@/context/AuthContext';
import { BankEvent, isCloudOrderQrPaymentEvent } from '@/lib/bankNotification';
import { subscribeNewBankEvents } from '@/lib/firestoreSync';
import { PushNotificationPayload } from '@/types';

export const BANK_SYNC_EVENT = 'cloud-order:bank-sync';

export interface BankSyncEventDetail {
  source: 'push' | 'focus';
  payload?: PushNotificationPayload;
}

export interface BankPaymentToastItem {
  id: string;
  title: string;
  body: string;
  url: string;
  amount: number | null;
  receivedAt: string;
}

interface PushContextType {
  isSupported: boolean;
  isIosNeedsInstall: boolean;
  isConfigured: boolean;
  permission: NotificationPermission | 'unsupported';
  isSubscribed: boolean;
  isBusy: boolean;
  statusMessage: string | null;
  toasts: BankPaymentToastItem[];
  subscribe: () => Promise<boolean>;
  unsubscribe: () => Promise<boolean>;
  sendTestPush: () => Promise<{ ok: boolean; message: string }>;
  dismissToast: (id: string) => void;
}

const PushNotificationContext = createContext<PushContextType | undefined>(undefined);

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function sameApplicationServerKey(
  existingKey: ArrayBuffer | null | undefined,
  expectedKey: Uint8Array,
): boolean {
  if (!existingKey) return false;
  const existing = new Uint8Array(existingKey);
  if (existing.length !== expectedKey.length) return false;
  for (let i = 0; i < existing.length; i += 1) {
    if (existing[i] !== expectedKey[i]) return false;
  }
  return true;
}

function detectIosNeedsInstall(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  if (!isIos) return false;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !isStandalone && !('PushManager' in window);
}

function playPaymentChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [880, 1174.66]; // A5 -> D6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });

    window.setTimeout(() => {
      ctx.close().catch(() => undefined);
    }, 900);
  } catch {
    // Trình duyệt có thể chặn audio trước khi người dùng tương tác
  }
}

export function PushNotificationProvider({ children }: { children: React.ReactNode }) {
  const { user, isAdmin, isLoggedIn, isAuthLoading } = useAuth();
  const [isSupported, setIsSupported] = useState(false);
  const [isIosNeedsInstall, setIsIosNeedsInstall] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null,
  );
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('unsupported');
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [toasts, setToasts] = useState<BankPaymentToastItem[]>([]);

  const seenToastKeysRef = useRef<Set<string>>(new Set());
  const syncedEndpointRef = useRef<string | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (item: BankPaymentToastItem) => {
      if (seenToastKeysRef.current.has(item.id)) return;
      seenToastKeysRef.current.add(item.id);
      if (seenToastKeysRef.current.size > 100) {
        const first = seenToastKeysRef.current.values().next().value;
        if (first) seenToastKeysRef.current.delete(first);
      }

      setToasts((prev) => [item, ...prev].slice(0, 4));
      playPaymentChime();

      window.setTimeout(() => {
        dismissToast(item.id);
      }, 9000);
    },
    [dismissToast],
  );

  // Kiểm tra hỗ trợ Web Push & đồng bộ trạng thái subscription hiện tại
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const supported =
      'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    setIsSupported(supported);
    setIsIosNeedsInstall(detectIosNeedsInstall());
    if ('Notification' in window) {
      setPermission(Notification.permission);
    }

    let active = true;

    (async () => {
      let liveKey = publicKey;
      try {
        const res = await fetch('/api/push/subscribe', { cache: 'no-store' });
        const data = await res.json();
        if (active && data?.publicKey) {
          liveKey = data.publicKey;
          setPublicKey(data.publicKey);
        }
      } catch {
        // Giữ key hiện có từ env client nếu không tải được
      }

      if (!active || !supported) return;

      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        await reg.update().catch(() => undefined);
        const readyReg = await navigator.serviceWorker.ready;
        let sub = await readyReg.pushManager.getSubscription();
        if (!active) return;

        // Nếu VAPID public key trên server đã đổi, tự huỷ subscription cũ và đăng ký lại
        if (sub && liveKey) {
          const expectedKey = urlBase64ToUint8Array(liveKey);
          if (!sameApplicationServerKey(sub.options?.applicationServerKey, expectedKey)) {
            const oldEndpoint = sub.endpoint;
            await sub.unsubscribe().catch(() => undefined);
            if (isAdmin && user?.phone) {
              await fetch('/api/push/subscribe', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ userPhone: user.phone, endpoint: oldEndpoint }),
              }).catch(() => undefined);
            }
            sub = null;
            if (Notification.permission === 'granted') {
              try {
                sub = await readyReg.pushManager.subscribe({
                  userVisibleOnly: true,
                  applicationServerKey: expectedKey as BufferSource,
                });
              } catch {
                sub = null;
              }
            }
          }
        }

        if (!active) return;
        setIsSubscribed(Boolean(sub));
        if (sub && isAdmin && user?.phone && syncedEndpointRef.current !== sub.endpoint) {
          const res = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userPhone: user.phone,
              subscription: sub.toJSON(),
            }),
          });
          if (res.ok) {
            syncedEndpointRef.current = sub.endpoint;
          }
        }
      } catch {
        // Bỏ qua lỗi khởi tạo SW
      }
    })();

    return () => {
      active = false;
    };
  }, [isAdmin, user?.phone]);

  // Lắng nghe push message từ Service Worker khi app đang mở hoặc được bấm mở từ thông báo (chỉ dành cho Admin)
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || isAuthLoading || !isLoggedIn || !isAdmin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'BANK_PUSH_FOCUS') {
        const payload = (event.data.payload || {}) as PushNotificationPayload;
        window.dispatchEvent(
          new CustomEvent<BankSyncEventDetail>(BANK_SYNC_EVENT, {
            detail: { source: 'focus', payload },
          }),
        );
        return;
      }
      if (event.data?.type !== 'BANK_PUSH_RECEIVED') return;
      const payload = (event.data.payload || {}) as PushNotificationPayload;
      window.dispatchEvent(
        new CustomEvent<BankSyncEventDetail>(BANK_SYNC_EVENT, {
          detail: { source: 'push', payload },
        }),
      );
      const key = payload.eventId || payload.tag || `push-${Date.now()}`;
      pushToast({
        id: key,
        title: payload.title || 'Nhận tiền chuyển khoản QR',
        body: payload.body || '',
        url: payload.url || '/admin/invoice',
        amount: payload.amount ?? null,
        receivedAt: new Date().toISOString(),
      });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [isAuthLoading, isLoggedIn, isAdmin, pushToast]);

  // Lắng nghe realtime Firestore chỉ cho các giao dịch tiền vào QR Cloud Order (KOVQRCO) mới phát sinh sau khi mở app (chỉ dành cho Admin)
  useEffect(() => {
    if (isAuthLoading || !isLoggedIn || !isAdmin) return;
    const mountedAtIso = new Date().toISOString();
    const unsub = subscribeNewBankEvents(mountedAtIso, (evt: BankEvent) => {
      if (!isCloudOrderQrPaymentEvent(evt) || !evt.amount) return;
      const amountStr = `${Math.round(evt.amount).toLocaleString('vi-VN')}đ`;
      pushToast({
        id: evt.id,
        title: `Nhận +${amountStr} · ${evt.bank || 'Chuyển khoản QR'}`,
        body: evt.content || evt.raw.slice(0, 120),
        url: '/admin/invoice',
        amount: evt.amount,
        receivedAt: evt.receivedAt,
      });
    });
    return () => unsub();
  }, [isAuthLoading, isLoggedIn, isAdmin, pushToast]);

  const subscribe = useCallback(async (): Promise<boolean> => {
    if (!isSupported || !isAdmin || !user?.phone) {
      setStatusMessage('Vui lòng đăng nhập Admin trên trình duyệt hỗ trợ Push.');
      return false;
    }
    if (!publicKey) {
      setStatusMessage('Máy chủ chưa cấu hình VAPID public key.');
      return false;
    }

    setIsBusy(true);
    setStatusMessage(null);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== 'granted') {
        setStatusMessage(
          perm === 'denied'
            ? 'Bạn đã chặn thông báo trong cài đặt trình duyệt.'
            : 'Bạn chưa cấp quyền thông báo.',
        );
        return false;
      }

      const reg = await navigator.serviceWorker.register('/sw.js');
      await reg.update().catch(() => undefined);
      const readyReg = await navigator.serviceWorker.ready;

      const expectedKey = urlBase64ToUint8Array(publicKey);
      let sub = await readyReg.pushManager.getSubscription();
      if (sub && !sameApplicationServerKey(sub.options?.applicationServerKey, expectedKey)) {
        const oldEndpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => undefined);
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userPhone: user.phone, endpoint: oldEndpoint }),
        }).catch(() => undefined);
        sub = null;
      }
      if (!sub) {
        sub = await readyReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKey as BufferSource,
        });
      }

      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userPhone: user.phone,
          subscription: sub.toJSON(),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || `HTTP ${res.status}`);
      }

      syncedEndpointRef.current = sub.endpoint;
      setIsSubscribed(true);
      setStatusMessage('Đã bật thông báo nhận tiền QR trên thiết bị này.');
      return true;
    } catch (err) {
      setStatusMessage(`Không bật được thông báo: ${(err as Error).message}`);
      return false;
    } finally {
      setIsBusy(false);
    }
  }, [isSupported, isAdmin, user?.phone, publicKey]);

  const unsubscribe = useCallback(async (): Promise<boolean> => {
    if (!isSupported || !isAdmin || !user?.phone) return false;
    setIsBusy(true);
    setStatusMessage(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userPhone: user.phone,
            endpoint: sub.endpoint,
          }),
        }).catch(() => undefined);
        await sub.unsubscribe();
      }
      syncedEndpointRef.current = null;
      setIsSubscribed(false);
      setStatusMessage('Đã tắt thông báo trên thiết bị này.');
      return true;
    } catch (err) {
      setStatusMessage(`Lỗi khi tắt thông báo: ${(err as Error).message}`);
      return false;
    } finally {
      setIsBusy(false);
    }
  }, [isSupported, isAdmin, user?.phone]);

  const sendTestPush = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    if (!isAdmin || !user?.phone) {
      return { ok: false, message: 'Cần đăng nhập Admin để gửi thử.' };
    }
    setIsBusy(true);
    try {
      // Đảm bảo subscription hiện tại của thiết bị đã được đồng bộ lên Firestore với đúng key mới nhất
      if (isSupported && publicKey) {
        const readyReg = await navigator.serviceWorker.ready;
        let sub = await readyReg.pushManager.getSubscription();
        const expectedKey = urlBase64ToUint8Array(publicKey);
        if (sub && !sameApplicationServerKey(sub.options?.applicationServerKey, expectedKey)) {
          const oldEndpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => undefined);
          await fetch('/api/push/subscribe', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userPhone: user.phone, endpoint: oldEndpoint }),
          }).catch(() => undefined);
          sub = await readyReg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: expectedKey as BufferSource,
          });
        }
        if (sub) {
          const syncRes = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userPhone: user.phone,
              subscription: sub.toJSON(),
            }),
          });
          if (syncRes.ok) {
            syncedEndpointRef.current = sub.endpoint;
          } else {
            const syncErr = await syncRes.json().catch(() => ({}));
            throw new Error(
              `Không đồng bộ được thiết bị (${syncErr?.message || syncErr?.error || `HTTP ${syncRes.status}`})`,
            );
          }
        }
      }

      const res = await fetch('/api/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userPhone: user.phone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        const msg = data?.message || data?.error || 'Không gửi được thông báo thử.';
        setStatusMessage(msg);
        return { ok: false, message: msg };
      }

      const firstErr = Array.isArray(data.errors) && data.errors.length > 0 ? data.errors[0] : '';
      let msg: string;
      if (data.sent > 0 && data.failed > 0) {
        msg = `Đã gửi thử tới ${data.sent}/${data.total} thiết bị (${data.failed} lỗi${firstErr ? `: ${firstErr}` : ''}).`;
      } else if (data.sent > 0) {
        msg = `Đã gửi thử tới ${data.sent} thiết bị.`;
      } else if (data.failed > 0) {
        msg = `Gửi thất bại (${firstErr || 'Push server từ chối'}). Hãy bấm Tắt rồi Bật lại thông báo.`;
      } else {
        msg = 'Chưa có thiết bị nào đăng ký trên máy chủ. Hãy bấm Tắt rồi Bật lại thông báo.';
      }
      setStatusMessage(msg);
      return { ok: data.sent > 0, message: msg };
    } catch (err) {
      const msg = (err as Error).message;
      setStatusMessage(msg);
      return { ok: false, message: msg };
    } finally {
      setIsBusy(false);
    }
  }, [isAdmin, user?.phone, isSupported, publicKey]);

  return (
    <PushNotificationContext.Provider
      value={{
        isSupported,
        isIosNeedsInstall,
        isConfigured: Boolean(publicKey),
        permission,
        isSubscribed,
        isBusy,
        statusMessage,
        toasts,
        subscribe,
        unsubscribe,
        sendTestPush,
        dismissToast,
      }}
    >
      {children}
    </PushNotificationContext.Provider>
  );
}

export function usePushNotifications() {
  const ctx = useContext(PushNotificationContext);
  if (!ctx) {
    throw new Error('usePushNotifications must be used within PushNotificationProvider');
  }
  return ctx;
}
