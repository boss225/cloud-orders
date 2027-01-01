'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Layers,
  Moon,
  Send,
  Smartphone,
  Sun,
  Zap,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useOrder } from '@/context/OrderContext';
import { usePushNotifications } from '@/context/PushNotificationContext';
import { BankEvent, isCloudOrderQrPaymentEvent } from '@/lib/bankNotification';
import { subscribeBankEvents } from '@/lib/firestoreSync';
import { getOrderPaymentCode } from '@/lib/payment';
import { calculateOrderTotal, formatCurrency, getTodayString } from '@/lib/utils';
import { DailySheet, MenuSession, OrderRow } from '@/types';

interface Props {
  variant?: 'navbar' | 'invoice';
}

interface NotifiedTransferOrder {
  key: string;
  orderId: string;
  orderStt: number;
  date: string;
  session: MenuSession;
  customerName: string;
  roomOrAddress: string;
  amount: number;
  expectedAmount: number;
  bank: string | null;
  timestamp: string;
  status: 'settled' | 'mismatch' | 'paid' | 'pending';
  orderCode: string;
  eventId: string;
  mergedCount?: number;
  isQuickOrder?: boolean;
}

const MAX_RENDERED_ITEMS = 50;
const BANK_EVENTS_FETCH_LIMIT = 100;

function getVnDateKey(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(parsed);
  } catch {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

function formatShortOrderDate(dateStr: string, todayStr: string): string {
  if (dateStr === todayStr) return 'Hôm nay';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  return dateStr;
}

function formatNotificationTime(iso: string, todayStr: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  const timeStr = parsed.toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  });
  const dateKey = getVnDateKey(iso);
  if (!dateKey || dateKey === todayStr) return timeStr;
  const parts = dateKey.split('-');
  return parts.length === 3 ? `${timeStr} · ${parts[2]}/${parts[1]}` : timeStr;
}

export default function PushNotificationButton({ variant = 'navbar' }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const { isAdmin, isLoggedIn } = useAuth();
  const { allDailySheets, dishes, focusOrder } = useOrder();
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

  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `push-notif-${safeId}`;
  const anchorName = `--push-notif-${safeId}`;

  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [supportsPopover, setSupportsPopover] = useState(true);
  const [bankEvents, setBankEvents] = useState<BankEvent[]>([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [filterScope, setFilterScope] = useState<'all' | 'today'>('all');

  const positionFallback = useCallback(() => {
    const triggerEl = buttonRef.current;
    const popoverEl = popoverRef.current;
    if (!triggerEl || !popoverEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const gap = 8;
    const margin = 12;
    const popWidth = popRect.width || (isSubscribed ? 352 : 288);
    const popHeight = popRect.height || 260;

    let top = triggerRect.bottom + gap;
    if (top + popHeight > window.innerHeight - margin) {
      top = Math.max(margin, triggerRect.top - popHeight - gap);
    }

    const alignLeft = triggerRect.right - popWidth;
    const maxLeft = Math.max(margin, window.innerWidth - popWidth - margin);
    const left = Math.min(Math.max(margin, alignLeft), maxLeft);

    popoverEl.style.position = 'fixed';
    popoverEl.style.inset = 'auto';
    popoverEl.style.margin = '0';
    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.style.left = `${Math.round(left)}px`;
  }, [isSubscribed]);

  const clearInlinePosition = useCallback(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;
    popoverEl.style.removeProperty('position');
    popoverEl.style.removeProperty('inset');
    popoverEl.style.removeProperty('margin');
    popoverEl.style.removeProperty('top');
    popoverEl.style.removeProperty('left');
  }, []);

  const closePopover = useCallback(() => {
    const popoverEl = popoverRef.current as
      | (HTMLDivElement & { hidePopover?: () => void })
      | null;
    if (
      supportsPopover &&
      popoverEl &&
      typeof popoverEl.hidePopover === 'function'
    ) {
      try {
        if (popoverEl.matches(':popover-open')) {
          popoverEl.hidePopover();
        }
      } catch {
        // Ignore if already closed
      }
    }
    setIsOpen(false);
  }, [supportsPopover]);

  useEffect(() => {
    const hasNativePopover =
      typeof HTMLElement !== 'undefined' &&
      Object.hasOwn(HTMLElement.prototype, 'popover');
    setSupportsPopover(hasNativePopover);

    const popoverEl = popoverRef.current;
    if (!hasNativePopover || !popoverEl) return;

    const handleToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      const nextOpen =
        toggleEvent.newState === 'open' ||
        (toggleEvent.newState === undefined && popoverEl.matches(':popover-open'));
      setIsOpen(nextOpen);

      const supportsAnchorPos =
        typeof CSS !== 'undefined' &&
        typeof CSS.supports === 'function' &&
        CSS.supports('position-area: block-end');

      if (!supportsAnchorPos) {
        if (nextOpen) {
          positionFallback();
        } else {
          clearInlinePosition();
        }
      }
    };

    popoverEl.addEventListener('toggle', handleToggle);
    return () => {
      popoverEl.removeEventListener('toggle', handleToggle);
    };
  }, [isAdmin, positionFallback, clearInlinePosition]);

  // Reposition fallback popover when CSS Anchor Positioning isn't supported (e.g. Firefox) or width changes
  useEffect(() => {
    if (!isOpen) return;
    const supportsAnchorPos =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');
    if (supportsPopover && supportsAnchorPos) return;
    const frameId = window.requestAnimationFrame(() => {
      positionFallback();
    });
    window.addEventListener('resize', positionFallback);
    window.addEventListener('scroll', positionFallback);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', positionFallback);
      window.removeEventListener('scroll', positionFallback);
    };
  }, [isOpen, isSubscribed, supportsPopover, positionFallback]);

  // Fallback listeners only when native Popover API is unsupported
  useEffect(() => {
    if (supportsPopover || !isOpen) return;

    positionFallback();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !buttonRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };

    window.addEventListener('resize', positionFallback);
    window.addEventListener('scroll', positionFallback);
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', positionFallback);
      window.removeEventListener('scroll', positionFallback);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      clearInlinePosition();
    };
  }, [supportsPopover, isOpen, positionFallback, clearInlinePosition]);

  // Đóng popover khi chuyển trang
  useEffect(() => {
    closePopover();
  }, [pathname, closePopover]);

  // Chỉ lắng nghe realtime các giao dịch nhận chuyển khoản khi đã bật thông báo và đang mở popover
  useEffect(() => {
    if (!isOpen || !isSubscribed || !isAdmin || !isLoggedIn) return;

    let active = true;
    setIsLoadingEvents(true);
    const unsub = subscribeBankEvents(
      (events) => {
        if (!active) return;
        setBankEvents(events);
        setIsLoadingEvents(false);
      },
      () => {
        if (!active) return;
        setIsLoadingEvents(false);
      },
      { maxCount: BANK_EVENTS_FETCH_LIMIT },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [isOpen, isSubscribed, isAdmin, isLoggedIn]);

  const todayStr = getTodayString();

  // Ghép dữ liệu thông báo chuyển khoản (bank_events) với đơn hàng thực tế (allDailySheets)
  const notifiedOrders = useMemo<NotifiedTransferOrder[]>(() => {
    if (!isSubscribed) return [];

    const dishMap = new Map(dishes.map((d) => [d.id, d]));
    const ordersByEventId = new Map<string, Array<{ sheet: DailySheet; order: OrderRow }>>();
    const orderByPaymentCode = new Map<string, { sheet: DailySheet; order: OrderRow }>();

    for (const sheet of allDailySheets) {
      for (const order of sheet.orders || []) {
        const paymentCode = getOrderPaymentCode(order.id).toUpperCase();
        orderByPaymentCode.set(paymentCode, { sheet, order });
        if (order.paymentEventId) {
          const list = ordersByEventId.get(order.paymentEventId) || [];
          list.push({ sheet, order });
          ordersByEventId.set(order.paymentEventId, list);
        }
      }
    }

    const items: NotifiedTransferOrder[] = [];
    const seenEventIds = new Set<string>();
    const matchedOrderIds = new Set<string>();

    // 1. Ưu tiên ghép từ các sự kiện biến động số dư QR (KOVQRCO) mới nhất
    for (const evt of bankEvents) {
      if (!isCloudOrderQrPaymentEvent(evt) || !evt.amount) continue;

      const matchedList = ordersByEventId.get(evt.id);
      if (matchedList && matchedList.length > 0) {
        const sorted = [...matchedList].sort((a, b) => b.sheet.date.localeCompare(a.sheet.date));
        const primary = sorted[0];
        const expectedAmount = sorted.reduce(
          (sum, entry) => sum + calculateOrderTotal(entry.order, dishMap).total,
          0,
        );
        const allPaid = sorted.every((entry) => entry.order.isPaid);
        const status: NotifiedTransferOrder['status'] = allPaid ? 'settled' : 'pending';

        seenEventIds.add(evt.id);
        for (const entry of sorted) matchedOrderIds.add(entry.order.id);

        items.push({
          key: `event-${evt.id}`,
          orderId: primary.order.id,
          orderStt: primary.order.stt,
          date: primary.sheet.date,
          session: primary.order.session || 'morning',
          customerName: (primary.order.customerName || '').trim(),
          roomOrAddress: (primary.order.roomOrAddress || '').trim(),
          amount: evt.amount,
          expectedAmount,
          bank: evt.bank || null,
          timestamp:
            evt.receivedAt ||
            primary.order.paidAt ||
            primary.order.updatedAt ||
            primary.order.createdAt,
          status,
          orderCode: evt.orderCode || getOrderPaymentCode(primary.order.id),
          eventId: evt.id,
          ...(sorted.length > 1 ? { mergedCount: sorted.length } : {}),
          ...(sorted.length === 1 && primary.order.isQuickOrder ? { isQuickOrder: true } : {}),
        });
        continue;
      }

      const matchedSingle = evt.orderCode
        ? orderByPaymentCode.get(evt.orderCode.toUpperCase())
        : undefined;
      if (!matchedSingle) continue;

      const { sheet, order } = matchedSingle;
      const expectedAmount = calculateOrderTotal(order, dishMap).total;
      let status: NotifiedTransferOrder['status'];
      if (order.isPaid && order.paymentEventId === evt.id) {
        status = 'settled';
      } else if (!order.isPaid && evt.amount !== expectedAmount) {
        status = 'mismatch';
      } else if (order.isPaid) {
        status = 'paid';
      } else {
        status = 'pending';
      }

      seenEventIds.add(evt.id);
      matchedOrderIds.add(order.id);

      items.push({
        key: `event-${evt.id}`,
        orderId: order.id,
        orderStt: order.stt,
        date: sheet.date,
        session: order.session || 'morning',
        customerName: (order.customerName || '').trim(),
        roomOrAddress: (order.roomOrAddress || '').trim(),
        amount: evt.amount,
        expectedAmount,
        bank: evt.bank || null,
        timestamp: evt.receivedAt || order.paidAt || order.updatedAt || order.createdAt,
        status,
        orderCode: evt.orderCode || getOrderPaymentCode(order.id),
        eventId: evt.id,
        ...(order.isQuickOrder ? { isQuickOrder: true } : {}),
      });
    }

    // 2. Bổ sung các đơn đã có paymentEventId trên sheet (gom nhóm theo paymentEventId nếu là bill gộp)
    for (const [eventId, list] of Array.from(ordersByEventId.entries())) {
      if (seenEventIds.has(eventId)) continue;
      const remaining = list.filter((entry) => !matchedOrderIds.has(entry.order.id));
      if (remaining.length === 0) continue;

      const sorted = [...remaining].sort((a, b) => b.sheet.date.localeCompare(a.sheet.date));
      const primary = sorted[0];
      const expectedAmount = sorted.reduce(
        (sum, entry) => sum + calculateOrderTotal(entry.order, dishMap).total,
        0,
      );
      const allPaid = sorted.every((entry) => entry.order.isPaid);
      for (const entry of sorted) matchedOrderIds.add(entry.order.id);

      items.push({
        key: `order-${primary.order.id}-${eventId}`,
        orderId: primary.order.id,
        orderStt: primary.order.stt,
        date: primary.sheet.date,
        session: primary.order.session || 'morning',
        customerName: (primary.order.customerName || '').trim(),
        roomOrAddress: (primary.order.roomOrAddress || '').trim(),
        amount: expectedAmount,
        expectedAmount,
        bank: null,
        timestamp: primary.order.paidAt || primary.order.updatedAt || primary.order.createdAt,
        status: allPaid ? 'settled' : 'pending',
        orderCode: getOrderPaymentCode(primary.order.id),
        eventId,
        ...(sorted.length > 1 ? { mergedCount: sorted.length } : {}),
        ...(sorted.length === 1 && primary.order.isQuickOrder ? { isQuickOrder: true } : {}),
      });
    }

    items.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
    return items;
  }, [isSubscribed, dishes, allDailySheets, bankEvents]);

  const todayOrders = useMemo(
    () =>
      notifiedOrders.filter(
        (item) => item.date === todayStr || getVnDateKey(item.timestamp) === todayStr,
      ),
    [notifiedOrders, todayStr],
  );

  const visibleOrders = useMemo(() => {
    const source = filterScope === 'today' ? todayOrders : notifiedOrders;
    return source.slice(0, MAX_RENDERED_ITEMS);
  }, [filterScope, todayOrders, notifiedOrders]);

  const handleSelectOrder = (item: NotifiedTransferOrder) => {
    focusOrder(item.date, item.session, item.orderId);
    closePopover();
    if (pathname !== '/admin') {
      router.push('/admin');
    }
  };

  if (!isAdmin) return null;

  const isDenied = permission === 'denied';
  const Icon = isSubscribed ? BellRing : isDenied || !isSupported ? BellOff : Bell;

  const nativeTriggerAttrs = supportsPopover
    ? ({ popovertarget: popoverId } as Record<string, string>)
    : {};
  const nativePopoverAttrs = supportsPopover
    ? ({ popover: 'auto' } as Record<string, string>)
    : {};

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        {...nativeTriggerAttrs}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        style={{ anchorName } as React.CSSProperties}
        onClick={() => {
          if (!supportsPopover) {
            setIsOpen((prev) => !prev);
          }
        }}
        disabled={isBusy}
        title={
          isSubscribed
            ? 'Danh sách đơn có thông báo nhận chuyển khoản QR'
            : 'Thông báo đẩy khi nhận tiền chuyển khoản QR'
        }
        aria-label={
          isSubscribed
            ? 'Mở danh sách đơn có thông báo nhận chuyển khoản'
            : 'Cài đặt thông báo đẩy nhận tiền QR'
        }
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

      <div
        ref={popoverRef}
        id={popoverId}
        {...nativePopoverAttrs}
        data-fallback-open={!supportsPopover && isOpen ? 'true' : undefined}
        style={
          {
            positionAnchor: anchorName,
            ...(supportsPopover ? {} : { zIndex: 60 }),
          } as React.CSSProperties
        }
        onClick={(e) => e.stopPropagation()}
        className={`push-notif-popover ${!supportsPopover && !isOpen ? 'hidden' : ''}`}
      >
        <div
          className={`push-notif-popover-panel bg-white rounded-2xl shadow-xl border border-slate-200 p-3 text-fluid-xs space-y-2.5 ${
            isSubscribed ? 'w-[min(23rem,calc(100vw-1.5rem))] sm:w-96' : 'w-72'
          }`}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="flex items-center gap-1.5 font-bold text-slate-900 min-w-0">
              <BellRing
                className={`w-4 h-4 shrink-0 ${
                  isSubscribed ? 'text-emerald-600' : 'text-orange-500'
                }`}
                aria-hidden="true"
              />
              <span className="truncate">
                {isSubscribed ? 'Đơn nhận chuyển khoản' : 'Thông báo nhận tiền QR'}
              </span>
              {isSubscribed && notifiedOrders.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10px] font-extrabold tabular-nums shrink-0">
                  {notifiedOrders.length}
                </span>
              )}
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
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

          {isSubscribed ? (
            <>
              {/* Filter Bar + Link to Invoice */}
              <div className="flex items-center justify-between gap-2">
                <div
                  className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg"
                  role="group"
                  aria-label="Lọc danh sách đơn nhận chuyển khoản"
                >
                  <button
                    type="button"
                    onClick={() => setFilterScope('all')}
                    aria-pressed={filterScope === 'all'}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition tabular-nums ${
                      filterScope === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Tất cả ({notifiedOrders.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterScope('today')}
                    aria-pressed={filterScope === 'today'}
                    className={`px-2 py-1 rounded-md text-[11px] font-bold transition tabular-nums ${
                      filterScope === 'today'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Hôm nay ({todayOrders.length})
                  </button>
                </div>

                {pathname !== '/admin/invoice' && (
                  <Link
                    href="/admin/invoice"
                    onClick={closePopover}
                    className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 hover:text-emerald-800 hover:underline shrink-0"
                  >
                    <span>Biến động</span>
                    <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                  </Link>
                )}
              </div>

              {/* Transfer Notified Orders List */}
              <div className="max-h-[min(21rem,52dvh)] overflow-y-auto overscroll-contain space-y-1.5 pr-0.5">
                {isLoadingEvents && notifiedOrders.length === 0 ? (
                  <div className="space-y-1.5 py-1">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-2.5 p-2 rounded-xl border border-slate-100 animate-pulse"
                      >
                        <div className="w-7 h-7 rounded-lg bg-slate-100 shrink-0" />
                        <div className="flex-1 space-y-1.5">
                          <div className="h-3 w-28 bg-slate-100 rounded" />
                          <div className="h-2.5 w-40 bg-slate-100 rounded" />
                        </div>
                        <div className="h-3.5 w-14 bg-slate-100 rounded" />
                      </div>
                    ))}
                  </div>
                ) : visibleOrders.length === 0 ? (
                  <div className="py-6 px-3 text-center rounded-xl bg-slate-50/80 border border-dashed border-slate-200 space-y-1.5">
                    <p className="text-xs font-bold text-slate-600">
                      {filterScope === 'today' && notifiedOrders.length > 0
                        ? 'Hôm nay chưa có đơn nhận chuyển khoản'
                        : 'Chưa có đơn nào có thông báo chuyển khoản'}
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {filterScope === 'today' && notifiedOrders.length > 0
                        ? 'Chuyển sang tab Tất cả để xem các đơn đã nhận chuyển khoản trước đó.'
                        : 'Khi khách chuyển khoản qua mã QR (KOVQRCO), đơn sẽ tự động xuất hiện tại đây.'}
                    </p>
                    {filterScope === 'today' && notifiedOrders.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterScope('all')}
                        className="mt-1 inline-flex items-center px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold transition"
                      >
                        Xem tất cả ({notifiedOrders.length})
                      </button>
                    )}
                  </div>
                ) : (
                  visibleOrders.map((item) => {
                    const primaryLabel =
                      item.roomOrAddress || item.customerName || `Đơn #${item.orderStt}`;
                    const secondaryCustomer = item.roomOrAddress ? item.customerName : '';
                    const isMismatch = item.status === 'mismatch';
                    const isMorning = item.session === 'morning';

                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => handleSelectOrder(item)}
                        className={`w-full text-left p-2 rounded-xl border transition flex items-start gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isMismatch
                            ? 'bg-amber-50/70 border-amber-200/90 hover:bg-amber-50'
                            : 'bg-white border-slate-100 hover:bg-emerald-50/40 hover:border-emerald-200/90'
                        }`}
                      >
                        <div
                          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                            isMismatch
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-emerald-100/90 text-emerald-700'
                          }`}
                        >
                          {isMismatch ? (
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <ArrowDownLeft className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-extrabold text-slate-900 truncate leading-snug">
                                {primaryLabel}
                                {secondaryCustomer && (
                                  <span className="font-medium text-slate-500">
                                    {' '}
                                    · {secondaryCustomer}
                                  </span>
                                )}
                              </p>
                            </div>
                            <span
                              className={`text-xs font-extrabold tabular-nums whitespace-nowrap shrink-0 ${
                                isMismatch ? 'text-amber-700' : 'text-emerald-600'
                              }`}
                            >
                              +{formatCurrency(item.amount)}
                            </span>
                          </div>

                          <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] leading-tight">
                            <div className="flex flex-wrap items-center gap-1 min-w-0">
                              {item.isQuickOrder ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-bold bg-emerald-50 text-emerald-700">
                                  <Zap className="w-2.5 h-2.5" aria-hidden="true" />
                                  <span>
                                    Đơn ngoài · {formatShortOrderDate(item.date, todayStr)}
                                  </span>
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-bold ${
                                    isMorning
                                      ? 'bg-amber-50 text-amber-700'
                                      : 'bg-indigo-50 text-indigo-700'
                                  }`}
                                >
                                  {isMorning ? (
                                    <Sun className="w-2.5 h-2.5" aria-hidden="true" />
                                  ) : (
                                    <Moon className="w-2.5 h-2.5" aria-hidden="true" />
                                  )}
                                  <span>
                                    {formatShortOrderDate(item.date, todayStr)}
                                  </span>
                                </span>
                              )}

                              {item.mergedCount && item.mergedCount > 1 && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-orange-50 text-orange-700 font-bold">
                                  <Layers className="w-2.5 h-2.5" aria-hidden="true" />
                                  <span>Gộp {item.mergedCount} đơn</span>
                                </span>
                              )}

                              {item.status === 'settled' ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-100/90 text-emerald-800 font-bold">
                                  <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />
                                  <span>Đã CK</span>
                                </span>
                              ) : item.status === 'mismatch' ? (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-200/80 text-amber-900 font-bold">
                                  Lệch tiền
                                </span>
                              ) : item.status === 'paid' ? (
                                <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">
                                  Đã thu
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded-md bg-orange-100 text-orange-800 font-bold">
                                  Chờ XN
                                </span>
                              )}
                            </div>

                            <span className="text-slate-400 font-medium tabular-nums whitespace-nowrap shrink-0">
                              {formatNotificationTime(item.timestamp, todayStr)}
                            </span>
                          </div>

                          {isMismatch && (
                            <p className="mt-1 text-[10px] font-semibold text-amber-800 tabular-nums">
                              Tổng đơn cần thanh toán: {formatCurrency(item.expectedAmount)}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {statusMessage && (
                <p className="text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5">
                  {statusMessage}
                </p>
              )}

              {/* Footer Controls: Send Test + Turn Off */}
              <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void sendTestPush()}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Gửi thử</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void unsubscribe()}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-bold transition disabled:opacity-50"
                >
                  Tắt thông báo
                </button>
              </div>
            </>
          ) : (
            <>
              {isIosNeedsInstall ? (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-amber-900 space-y-1">
                  <p className="font-bold flex items-center gap-1">
                    <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
                  Bật để chỉ nhận thông báo đẩy khi khách chuyển khoản vào qua QR Code (KOVQRCO).
                </p>
              )}

              {statusMessage && (
                <p className="text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5">
                  {statusMessage}
                </p>
              )}

              {isSupported && isConfigured && !isDenied && (
                <div className="flex items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void subscribe()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold transition disabled:opacity-50"
                  >
                    <BellRing className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isBusy ? 'Đang bật...' : 'Bật thông báo'}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
