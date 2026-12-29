'use client';

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Copy,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { BankEvent } from '@/lib/bankNotification';
import {
  BankEventsRangeFilter,
  BANK_EVENTS_FILTER_LIMITS,
  fetchBankEventsFromServer,
  subscribeBankEvents,
  deleteBankEventFromFirestore,
  clearBankEventsInFirestore,
} from '@/lib/firestoreSync';
import { useAuth } from '@/context/AuthContext';
import { BANK_SYNC_EVENT } from '@/context/PushNotificationContext';
import PushNotificationButton from '@/components/PushNotificationButton';

const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const ABOVE_FOLD_ROW_COUNT = 12;

function getDateRangeQuery(range: BankEventsRangeFilter): {
  fromIso: string;
  toIso?: string;
  maxCount: number;
} {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const maxCount = BANK_EVENTS_FILTER_LIMITS[range];

  if (range === 'today') {
    return { fromIso: startOfToday.toISOString(), maxCount };
  }
  if (range === 'yesterday') {
    const startOfYesterday = new Date(startOfToday);
    startOfYesterday.setDate(startOfYesterday.getDate() - 1);
    return {
      fromIso: startOfYesterday.toISOString(),
      toIso: startOfToday.toISOString(),
      maxCount,
    };
  }
  const startOf7Days = new Date(startOfToday);
  startOf7Days.setDate(startOf7Days.getDate() - 6);
  return { fromIso: startOf7Days.toISOString(), maxCount };
}

const vnd = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('vi-VN') + 'đ';

function removeVietnameseTones(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getDateKeyFromIso(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return toLocalDateKey(d);
}

function fmtClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function fmtShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
  });
}

function formatDayHeading(dateKey: string, todayKey: string, yesterdayKey: string): string {
  if (dateKey === 'unknown') return 'Không rõ ngày';
  const [y, m, d] = dateKey.split('-');
  const dmy = `${d}/${m}/${y}`;
  if (dateKey === todayKey) return `Hôm nay · ${dmy}`;
  if (dateKey === yesterdayKey) return `Hôm qua · ${dmy}`;
  return dmy;
}

function buildPageItems(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: (number | 'ellipsis')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export default function InvoicePage() {
  const { isLoggedIn, isAdmin, isAuthLoading } = useAuth();
  const canAccessAdminData = isLoggedIn && isAdmin;
  const [events, setEvents] = useState<BankEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [syncVersion, setSyncVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copiedApi, setCopiedApi] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err' | 'idle'; msg: string }>({
    type: 'idle',
    msg: 'Đang kết nối Firebase...',
  });

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [dateRange, setDateRange] = useState<BankEventsRangeFilter>('today');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const listTopRef = useRef<HTMLDivElement>(null);
  const statusTypeRef = useRef<'ok' | 'err' | 'idle'>('idle');
  const dateRangeRef = useRef<BankEventsRangeFilter>(dateRange);
  const subscribedDayKeyRef = useRef<string>(toLocalDateKey(new Date()));
  const hiddenAtRef = useRef<number | null>(null);
  const lastServerFetchAtRef = useRef<number>(0);

  useEffect(() => {
    statusTypeRef.current = status.type;
  }, [status.type]);

  useEffect(() => {
    dateRangeRef.current = dateRange;
  }, [dateRange]);

  const refreshFromServer = useCallback(
    async (opts?: { force?: boolean; resubscribe?: boolean }) => {
      if (!canAccessAdminData) return;
      const nowMs = Date.now();
      if (!opts?.force && nowMs - lastServerFetchAtRef.current < 1500) {
        return;
      }
      lastServerFetchAtRef.current = nowMs;

      const currentDayKey = toLocalDateKey(new Date());
      const dayRolledOver = subscribedDayKeyRef.current !== currentDayKey;
      const shouldResubscribe = Boolean(
        opts?.resubscribe || dayRolledOver || statusTypeRef.current === 'err',
      );

      setIsRefreshing(true);
      try {
        const rangeQuery = getDateRangeQuery(dateRangeRef.current);
        const fresh = await fetchBankEventsFromServer(rangeQuery);
        setEvents(fresh);
        setIsLoading(false);
        setStatus({
          type: 'ok',
          msg: `Đồng bộ · ${new Date().toLocaleTimeString('vi-VN')}`,
        });
        if (shouldResubscribe) {
          setSyncVersion((v) => v + 1);
        }
      } catch (err) {
        setIsLoading(false);
        setStatus({ type: 'err', msg: `Lỗi Firebase: ${(err as Error).message}` });
      } finally {
        setIsRefreshing(false);
      }
    },
    [canAccessAdminData],
  );

  // Lắng nghe realtime từ Firebase Firestore theo bộ lọc ngày (Hôm nay / Hôm qua: 100, 7 ngày: 300)
  useEffect(() => {
    if (isAuthLoading) {
      setIsLoading(true);
      return;
    }

    if (!canAccessAdminData) {
      setEvents([]);
      setIsLoading(false);
      return;
    }

    let active = true;
    let receivedServerSnapshot = false;
    subscribedDayKeyRef.current = toLocalDateKey(new Date());
    setIsLoading(true);
    setStatus({ type: 'idle', msg: 'Đang kết nối Firebase...' });

    const rangeQuery = getDateRangeQuery(dateRange);
    const unsubscribe = subscribeBankEvents(
      (remote, meta) => {
        if (!active) return;
        const fromCache = Boolean(meta?.fromCache);
        setEvents(remote);
        setIsLoading(false);
        if (!fromCache) {
          receivedServerSnapshot = true;
          lastServerFetchAtRef.current = Date.now();
          setStatus({
            type: 'ok',
            msg: `Đồng bộ · ${new Date().toLocaleTimeString('vi-VN')}`,
          });
        } else if (!receivedServerSnapshot) {
          setStatus({
            type: 'idle',
            msg: 'Đang đồng bộ từ máy chủ...',
          });
        }
      },
      (err) => {
        if (!active) return;
        setIsLoading(false);
        setStatus({ type: 'err', msg: `Lỗi Firebase: ${err.message}` });
      },
      rangeQuery,
    );

    const stallTimer = window.setTimeout(() => {
      if (!active || receivedServerSnapshot) return;
      refreshFromServer({ force: true });
    }, 10000);

    return () => {
      active = false;
      window.clearTimeout(stallTimer);
      unsubscribe();
    };
  }, [isAuthLoading, canAccessAdminData, dateRange, syncVersion, refreshFromServer]);

  // Tự động đồng bộ ngay khi có Push Notification, khi mở lại tab/PWA từ nền, hoặc khi mạng khôi phục
  useEffect(() => {
    if (typeof window === 'undefined' || isAuthLoading || !canAccessAdminData) return;

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        return;
      }
      const hiddenDuration = hiddenAtRef.current ? Date.now() - hiddenAtRef.current : 0;
      hiddenAtRef.current = null;
      refreshFromServer({ resubscribe: hiddenDuration >= 10000 });
    };

    const handleOnline = () => {
      refreshFromServer({ force: true, resubscribe: true });
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        refreshFromServer({ force: true, resubscribe: true });
      }
    };

    const handleBankSync = () => {
      refreshFromServer({ force: true });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener(BANK_SYNC_EVENT, handleBankSync);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener(BANK_SYNC_EVENT, handleBankSync);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isAuthLoading, canAccessAdminData, refreshFromServer]);

  // Tự huỷ trạng thái xác nhận xoá sau 3.5 giây
  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  const { todayKey, yesterdayKey } = useMemo(() => {
    const now = new Date();
    const today = toLocalDateKey(now);
    const yest = new Date(now);
    yest.setDate(now.getDate() - 1);
    return {
      todayKey: today,
      yesterdayKey: toLocalDateKey(yest),
    };
  }, [events.length, dateRange]);

  // Danh sách sau khi lọc theo từ khoá (khoảng ngày đã lọc trực tiếp trên Firestore)
  const filtered = useMemo(() => {
    const rawQ = deferredQuery.trim();
    if (!rawQ) return events;
    const normQ = removeVietnameseTones(rawQ);
    const digitsQ = rawQ.replace(/[^\d]/g, '');

    return events.filter((e) => {
      const haystack = removeVietnameseTones(
        `${e.content ?? ''} ${e.raw ?? ''} ${e.orderCode ?? ''} ${e.bank ?? ''} ${e.account ?? ''}`,
      );
      const amountMatch =
        digitsQ.length >= 2 && e.amount != null && String(e.amount).includes(digitsQ);
      return haystack.includes(normQ) || amountMatch;
    });
  }, [events, deferredQuery]);

  // Tổng theo từng ngày trong tập kết quả đang lọc (để hiển thị trên tiêu đề nhóm ngày)
  const daySubtotals = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    for (const e of filtered) {
      const key = getDateKeyFromIso(e.receivedAt);
      const curr = map.get(key) ?? { count: 0, total: 0 };
      curr.count += 1;
      if (!e.duplicate && e.direction === 'in') {
        curr.total += e.amount || 0;
      }
      map.set(key, curr);
    }
    return map;
  }, [filtered]);

  // Reset về trang 1 khi thay đổi bộ lọc hoặc kích thước trang
  useEffect(() => {
    setPage(1);
  }, [deferredQuery, dateRange, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const pageStartIndex = (safePage - 1) * pageSize;
  const paginatedEvents = useMemo(
    () => filtered.slice(pageStartIndex, pageStartIndex + pageSize),
    [filtered, pageStartIndex, pageSize],
  );

  // Gom các item trên trang hiện tại theo ngày để dễ đối soát
  const groupedPageEvents = useMemo(() => {
    const groups: { dateKey: string; items: { event: BankEvent; pageIdx: number }[] }[] = [];
    paginatedEvents.forEach((event, idx) => {
      const dateKey = getDateKeyFromIso(event.receivedAt);
      const last = groups[groups.length - 1];
      if (last && last.dateKey === dateKey) {
        last.items.push({ event, pageIdx: idx });
      } else {
        groups.push({ dateKey, items: [{ event, pageIdx: idx }] });
      }
    });
    return groups;
  }, [paginatedEvents]);

  const pageNumbers = useMemo(() => buildPageItems(safePage, totalPages), [safePage, totalPages]);

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    if (clamped === safePage) return;
    setPage(clamped);
    setConfirmDeleteId(null);
    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const copyWebhookApi = async () => {
    const url = `${window.location.origin}/api/bank-webhook`;
    const payload = [
      `Webhook POST: ${url}`,
      '',
      'Method: POST',
      'Headers:',
      '- Content-Type: application/json',
      '- x-webhook-secret: <BANK_WEBHOOK_SECRET>',
      '',
      'Body (JSON):',
      '{',
      '  "content": "<Biến Notification>",',
      '  "bank": "MB Bank",',
      '  "device": "iphone-shop"',
      '}',
      '',
      'Lưu ý: Chỉ nhận thông báo có chứa "KOVQR" trong content.',
    ].join('\n');

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
      } else {
        const ta = document.createElement('textarea');
        ta.value = payload;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedApi(true);
      setTimeout(() => setCopiedApi(false), 2000);
    } catch {
      alert('Không thể copy tự động. URL: ' + url);
    }
  };

  const deleteOne = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    try {
      await deleteBankEventFromFirestore(id);
    } catch (e) {
      alert('Không xoá được trên Firebase: ' + (e as Error).message);
    }
  };

  const clearAll = async () => {
    if (busy || events.length === 0) return;
    if (!confirm('Xoá toàn bộ tin biến động số dư đang lưu trên Firebase?')) return;
    setBusy(true);
    try {
      await clearBankEventsInFirestore();
      setPage(1);
    } catch (e) {
      alert('Không xoá được dữ liệu trên Firebase: ' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rangeOptions: { id: BankEventsRangeFilter; label: string }[] = [
    { id: 'today', label: 'Hôm nay' },
    { id: 'yesterday', label: 'Hôm qua' },
    { id: '7d', label: '7 ngày' },
  ];

  const rangeStart = filtered.length === 0 ? 0 : pageStartIndex + 1;
  const rangeEnd = Math.min(filtered.length, pageStartIndex + paginatedEvents.length);
  const hasSearchQuery = query.trim().length > 0;
  const emptyRangeLabel =
    dateRange === 'today' ? 'hôm nay' : dateRange === 'yesterday' ? 'hôm qua' : 'trong 7 ngày qua';

  return (
    <div className="max-w-6xl w-full mx-auto px-2.5 sm:px-6 py-3 sm:py-6 space-y-3 sm:space-y-4">
      {/* Page Header */}
      <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl bg-gradient-to-tr from-orange-500 to-amber-500 text-white flex items-center justify-center shadow-md shadow-orange-500/20 shrink-0">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-fluid-xl font-extrabold text-slate-900 leading-tight">
              Biến động số dư
            </h1>
            <p className="text-fluid-xs text-slate-500 mt-0.5">
              Tiền chuyển khoản nhận từ thiết bị realtime
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-fluid-xs px-2.5 py-1.5 rounded-xl font-semibold border ${
              status.type === 'ok'
                ? 'bg-emerald-50/80 border-emerald-200/80 text-emerald-700'
                : status.type === 'err'
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            {status.type === 'err' ? (
              <CloudOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Cloud className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="tabular-nums">{status.msg}</span>
          </span>

          <button
            type="button"
            onClick={() => refreshFromServer({ force: true, resubscribe: true })}
            disabled={isRefreshing}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-fluid-xs font-bold transition disabled:opacity-60 ${
              status.type === 'err'
                ? 'bg-orange-500 hover:bg-orange-600 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="Tải dữ liệu mới nhất trực tiếp từ Firebase"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{status.type === 'err' ? 'Tải lại' : 'Làm mới'}</span>
          </button>

          <button
            type="button"
            onClick={copyWebhookApi}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-fluid-xs font-bold transition ${
              copiedApi
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="Copy đầy đủ thông tin API webhook POST"
          >
            {copiedApi ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedApi ? 'Đã copy!' : 'Copy API'}</span>
          </button>

          <PushNotificationButton variant="invoice" />
        </div>
      </div>

      {/* Main List Card (Toolbar + Grouped List + Pagination) */}
      <div
        ref={listTopRef}
        className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden scroll-mt-20"
      >
        {/* Toolbar */}
        <div className="p-3 sm:p-4 border-b border-slate-100 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm nội dung, số tiền, mã đơn, ngân hàng..."
                aria-label="Tìm kiếm giao dịch biến động số dư"
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-fluid-sm focus:outline-none focus:ring-2 focus:ring-orange-300/80 focus:border-orange-400 transition [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Xoá từ khoá tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={clearAll}
              disabled={busy || events.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200/90 text-red-600 bg-white hover:bg-red-50 text-fluid-xs sm:text-fluid-sm font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              title="Xoá toàn bộ thông báo đang lưu trên Firebase"
            >
              <Trash2 className="w-4 h-4" />
              <span>Xoá hết</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Quick Date Chips */}
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Lọc theo thời gian">
              {rangeOptions.map((opt) => {
                const active = dateRange === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDateRange(opt.id)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 rounded-lg text-fluid-xs font-bold transition ${
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}

              {hasSearchQuery && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="px-2 py-1 rounded-lg text-fluid-xs font-semibold text-orange-600 hover:bg-orange-50 transition"
                >
                  Xoá tìm kiếm
                </button>
              )}
            </div>

            {/* Page Size + Count */}
            <div className="flex items-center gap-2 text-fluid-xs text-slate-500">
              <span className="tabular-nums hidden sm:inline">
                {filtered.length > 0 ? `Hiển thị ${rangeStart}–${rangeEnd} / ${filtered.length}` : '0 giao dịch'}
              </span>
              <label className="inline-flex items-center gap-1.5">
                <span className="text-slate-400">Mỗi trang:</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  aria-label="Số giao dịch mỗi trang"
                  className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold text-fluid-xs focus:outline-none focus:ring-2 focus:ring-orange-300"
                >
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </div>

        {/* Transaction List */}
        {isLoading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 animate-pulse">
                <div className="w-9 h-9 rounded-xl bg-slate-100 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-36 bg-slate-100 rounded" />
                  <div className="h-3 w-3/4 bg-slate-100 rounded" />
                </div>
                <div className="h-4 w-16 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Receipt className="w-6 h-6" />
            </div>
            <p className="text-fluid-sm font-semibold text-slate-700">
              {hasSearchQuery
                ? 'Không tìm thấy giao dịch phù hợp'
                : `Chưa có giao dịch nào ${emptyRangeLabel}`}
            </p>
            <p className="text-fluid-xs text-slate-400 mt-1">
              {hasSearchQuery
                ? 'Thử đổi từ khoá hoặc chuyển sang khoảng thời gian khác.'
                : dateRange === 'today'
                  ? 'Chuyển khoản thử có chứa KOVQR để kiểm tra đồng bộ từ thiết bị.'
                  : 'Thử chọn khoảng thời gian khác để xem các giao dịch đã nhận.'}
            </p>
            {hasSearchQuery && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="px-3.5 py-1.5 rounded-xl bg-orange-50 text-orange-700 hover:bg-orange-100 text-fluid-xs font-bold transition"
                >
                  Xoá từ khoá tìm kiếm
                </button>
              </div>
            )}
          </div>
        ) : (
          <div>
            {groupedPageEvents.map((group) => {
              const subtotal = daySubtotals.get(group.dateKey);
              return (
                <section key={group.dateKey} aria-label={formatDayHeading(group.dateKey, todayKey, yesterdayKey)}>
                  <div className="px-3.5 sm:px-4 py-1.5 bg-slate-50/90 border-y border-slate-100 first:border-t-0 flex items-center justify-between gap-2 text-fluid-2xs font-bold text-slate-500">
                    <span>{formatDayHeading(group.dateKey, todayKey, yesterdayKey)}</span>
                    {subtotal && (
                      <span className="tabular-nums text-slate-600">
                        {subtotal.count} GD ·{' '}
                        <span className="text-emerald-600">+{vnd(subtotal.total)}</span>
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.items.map(({ event: e, pageIdx }) => {
                      const deviceName = typeof e.meta?.device === 'string' ? (e.meta.device as string) : null;
                      const metaParts: string[] = [];
                      if (e.account) metaParts.push(`TK ${e.account}`);
                      if (e.balance != null) metaParts.push(`SD ${vnd(e.balance)}`);
                      if (deviceName) metaParts.push(deviceName);

                      const isConfirming = confirmDeleteId === e.id;
                      const isDeferred = pageIdx >= ABOVE_FOLD_ROW_COUNT;

                      return (
                        <div
                          key={e.id}
                          className={`px-3.5 sm:px-4 py-3 hover:bg-slate-50/70 transition-colors flex items-start gap-3 ${
                            e.duplicate ? 'opacity-60' : ''
                          } ${isDeferred ? 'invoice-row-deferred' : ''}`}
                        >
                          <div className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center bg-emerald-50 text-emerald-600 mt-0.5">
                            <ArrowDownLeft className="w-4 h-4 sm:w-5 sm:h-5" />
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="font-extrabold text-fluid-base text-emerald-600 tabular-nums">
                                {e.amount != null ? `+${vnd(e.amount)}` : '—'}
                              </span>
                              <Badge cls="bg-slate-100 text-slate-700">{e.bank || 'Không rõ bank'}</Badge>
                              {e.duplicate && <Badge cls="bg-slate-200 text-slate-600">Trùng</Badge>}
                            </div>

                            {e.content && (
                              <p className="text-fluid-sm text-slate-700 break-words leading-snug mt-1">
                                {e.content}
                              </p>
                            )}

                            {metaParts.length > 0 && (
                              <p className="text-fluid-2xs text-slate-400 mt-1 break-words">
                                {metaParts.join(' · ')}
                              </p>
                            )}
                          </div>

                          <div className="shrink-0 flex items-center gap-2 sm:gap-2.5 pl-1">
                            <div className="text-right tabular-nums leading-tight">
                              <div className="text-fluid-xs font-semibold text-slate-600">
                                {fmtClock(e.receivedAt)}
                              </div>
                              <div className="text-fluid-2xs text-slate-400 mt-0.5">
                                {fmtShortDate(e.receivedAt)}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => deleteOne(e.id)}
                              aria-label={isConfirming ? 'Xác nhận xoá giao dịch này' : 'Xoá giao dịch này'}
                              title={isConfirming ? 'Bấm lần nữa để xác nhận xoá' : 'Xoá tin này trên Firebase'}
                              className={`shrink-0 rounded-lg transition flex items-center justify-center ${
                                isConfirming
                                  ? 'px-2 py-1 bg-red-600 text-white text-fluid-2xs font-bold shadow-xs'
                                  : 'p-1.5 text-slate-300 hover:text-red-600 hover:bg-red-50'
                              }`}
                            >
                              {isConfirming ? <span>Xoá?</span> : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {/* Pagination Footer */}
        {!isLoading && filtered.length > 0 && (
          <nav
            aria-label="Phân trang danh sách biến động số dư"
            className="px-3.5 sm:px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2.5"
          >
            <div className="text-fluid-xs text-slate-500 tabular-nums">
              Hiển thị <strong className="text-slate-800">{rangeStart}–{rangeEnd}</strong> /{' '}
              <strong className="text-slate-800">{filtered.length}</strong> giao dịch
              {totalPages > 1 && (
                <span className="text-slate-400"> · Trang {safePage}/{totalPages}</span>
              )}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => goToPage(safePage - 1)}
                  disabled={safePage <= 1}
                  aria-label="Trang trước"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-fluid-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Trước</span>
                </button>

                <div className="flex items-center gap-1">
                  {pageNumbers.map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span
                        key={`ellipsis-${idx}`}
                        className="px-1.5 text-slate-400 text-fluid-xs select-none"
                        aria-hidden="true"
                      >
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => goToPage(item)}
                        aria-current={item === safePage ? 'page' : undefined}
                        className={`min-w-[32px] h-8 px-2 rounded-xl text-fluid-xs font-bold tabular-nums transition ${
                          item === safePage
                            ? 'bg-orange-500 text-white shadow-sm shadow-orange-500/20'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {item}
                      </button>
                    ),
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => goToPage(safePage + 1)}
                  disabled={safePage >= totalPages}
                  aria-label="Trang sau"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-fluid-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span className="hidden sm:inline">Sau</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}

function Badge({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`text-fluid-2xs font-bold px-2 py-0.5 rounded-full ${cls}`}>{children}</span>;
}
