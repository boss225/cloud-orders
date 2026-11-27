'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Search,
  Trash2,
  Wand2,
  Receipt,
  HelpCircle,
} from 'lucide-react';
import { parseBankNotification, BankEvent } from '@/lib/bankNotification';
import {
  MAX_BANK_EVENTS,
  subscribeBankEvents,
  updateBankEventsInFirestore,
  deleteBankEventFromFirestore,
  clearBankEventsInFirestore,
} from '@/lib/firestoreSync';
import { useAuth } from '@/context/AuthContext';

const vnd = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('vi-VN') + 'đ';

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });

export default function InvoicePage() {
  const { isLoggedIn } = useAuth();
  const [events, setEvents] = useState<BankEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err' | 'idle'; msg: string }>({
    type: 'idle',
    msg: 'Đang kết nối Firebase...',
  });
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | 'in' | 'out' | 'unknown'>('all');
  const [bankFilter, setBankFilter] = useState('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  // Lắng nghe realtime từ Firebase Firestore
  useEffect(() => {
    if (!isLoggedIn) {
      setEvents([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setStatus({ type: 'idle', msg: 'Đang kết nối Firebase...' });

    const unsubscribe = subscribeBankEvents(
      (remote) => {
        setEvents(remote);
        setIsLoading(false);
        setStatus({
          type: 'ok',
          msg: `Đồng bộ Firebase · ${new Date().toLocaleTimeString('vi-VN')}`,
        });
      },
      (err) => {
        setIsLoading(false);
        setStatus({ type: 'err', msg: `Lỗi Firebase: ${err.message}` });
      },
    );

    return () => unsubscribe();
  }, [isLoggedIn]);

  const banks = useMemo(
    () => Array.from(new Set(events.map((e) => e.bank || 'Không rõ'))).sort(),
    [events],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      if (dirFilter !== 'all' && e.direction !== dirFilter) return false;
      if (bankFilter !== 'all' && (e.bank || 'Không rõ') !== bankFilter) return false;
      if (q && !`${e.raw} ${e.orderCode ?? ''} ${e.bank ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [events, query, dirFilter, bankFilter]);

  const stats = useMemo(() => {
    let tin = 0,
      tout = 0,
      unknown = 0;
    for (const e of filtered) {
      if (e.duplicate) continue;
      if (e.direction === 'in') tin += e.amount || 0;
      else if (e.direction === 'out') tout += e.amount || 0;
      if (e.amount == null) unknown++;
    }
    return { tin, tout, unknown };
  }, [filtered]);

  const webhookUrl = origin ? `${origin}/api/bank-webhook` : '/api/bank-webhook';

  const reparseAll = async () => {
    if (busy || events.length === 0) return;
    setBusy(true);
    try {
      const updated = events.map((e) => ({ ...e, ...parseBankNotification(e.raw, e.bank) }));
      await updateBankEventsInFirestore(updated);
    } catch (e) {
      alert('Không cập nhật được lên Firebase: ' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const deleteOne = async (id: string) => {
    try {
      await deleteBankEventFromFirestore(id);
    } catch (e) {
      alert('Không xoá được trên Firebase: ' + (e as Error).message);
    }
  };

  const clearAll = async () => {
    if (busy || events.length === 0) return;
    if (!confirm('Xoá toàn bộ tin nhắn biến động số dư đang lưu trên Firebase?')) return;
    setBusy(true);
    try {
      await clearBankEventsInFirestore();
    } catch (e) {
      alert('Không xoá được dữ liệu trên Firebase: ' + (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bank-notifications-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const copy = (t: string) => navigator.clipboard?.writeText(t);

  return (
    <div className="max-w-6xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="w-10 h-10 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-fluid-xl font-extrabold text-slate-900">Biến động số dư</h1>
            <p className="text-fluid-xs text-slate-500">
              Tin nhắn từ iOS Shortcuts · đồng bộ realtime trên Firebase ({events.length}/{MAX_BANK_EVENTS})
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-fluid-xs px-2.5 py-1 rounded-full font-semibold ${
              status.type === 'ok'
                ? 'bg-emerald-50 text-emerald-700'
                : status.type === 'err'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            {status.type === 'err' ? <CloudOff className="w-3.5 h-3.5" /> : <Cloud className="w-3.5 h-3.5" />}
            {status.msg}
          </span>
        </div>
      </div>

      {/* Cấu hình Shortcut */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2 text-fluid-xs">
        <div className="font-bold text-slate-800 text-fluid-sm">Cấu hình Shortcut (Get Contents of URL)</div>
        <div className="flex items-center gap-2">
          <code className="flex-1 min-w-0 truncate bg-slate-50 px-2 py-1 rounded-lg">POST {webhookUrl}</code>
          <button onClick={() => copy(webhookUrl)} className="p-1.5 rounded-lg hover:bg-slate-100" title="Copy URL">
            <Copy className="w-3.5 h-3.5" />
          </button>
        </div>
        <ul className="text-slate-600 space-y-0.5 list-disc pl-4">
          <li>
            Header: <code>x-webhook-secret</code> = <code>BANK_WEBHOOK_SECRET</code> trong <code>.env</code>
          </li>
          <li>
            JSON: <code>content</code> = biến <b>Notification</b>, <code>bank</code> = tên bank (vd. &quot;MB Bank&quot;)
          </li>
        </ul>
      </div>

      {/* Tổng hợp */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Số tin (đang lọc)" value={String(filtered.length)} />
        <Stat label="Tổng tiền vào" value={vnd(stats.tin)} cls="text-emerald-600" />
        <Stat label="Tổng tiền ra" value={vnd(stats.tout)} cls="text-red-600" />
        <Stat label="Không đọc được số tiền" value={String(stats.unknown)} cls="text-amber-600" />
      </div>

      {/* Bộ lọc + thao tác */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm nội dung, mã đơn, bank..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-fluid-sm focus:outline-none focus:ring-2 focus:ring-orange-300"
          />
        </div>
        <select
          value={dirFilter}
          onChange={(e) => setDirFilter(e.target.value as typeof dirFilter)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-fluid-sm"
        >
          <option value="all">Tất cả</option>
          <option value="in">Tiền vào</option>
          <option value="out">Tiền ra</option>
          <option value="unknown">Không rõ</option>
        </select>
        <select
          value={bankFilter}
          onChange={(e) => setBankFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-fluid-sm"
        >
          <option value="all">Mọi ngân hàng</option>
          {banks.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <ToolBtn onClick={reparseAll} icon={<Wand2 className="w-4 h-4" />} label="Phân tích lại" disabled={busy} />
        <ToolBtn onClick={exportJson} icon={<Download className="w-4 h-4" />} label="Xuất JSON" />
        <ToolBtn onClick={clearAll} icon={<Trash2 className="w-4 h-4" />} label="Xoá hết" danger disabled={busy} />
      </div>

      {/* Danh sách */}
      <div className="space-y-2">
        {isLoading ? (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500 text-fluid-sm">
            Đang tải dữ liệu từ Firebase...
          </div>
        ) : (
          filtered.length === 0 && (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500 text-fluid-sm">
              Chưa có tin nhắn nào trên Firebase. Chuyển khoản thử có chứa KOVQR để kiểm tra.
            </div>
          )
        )}
        {filtered.map((e) => {
          const isIn = e.direction === 'in';
          const isOut = e.direction === 'out';
          return (
            <div
              key={e.id}
              className={`bg-white rounded-2xl border p-3 sm:p-4 ${
                e.duplicate ? 'border-slate-200 opacity-60' : 'border-slate-200'
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center ${
                    isIn
                      ? 'bg-emerald-50 text-emerald-600'
                      : isOut
                        ? 'bg-red-50 text-red-600'
                        : 'bg-amber-50 text-amber-600'
                  }`}
                >
                  {isIn ? (
                    <ArrowDownLeft className="w-5 h-5" />
                  ) : isOut ? (
                    <ArrowUpRight className="w-5 h-5" />
                  ) : (
                    <HelpCircle className="w-5 h-5" />
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span
                      className={`font-extrabold text-fluid-base ${
                        isIn ? 'text-emerald-600' : isOut ? 'text-red-600' : 'text-amber-600'
                      }`}
                    >
                      {e.amount == null ? 'Không đọc được số tiền' : `${isIn ? '+' : isOut ? '-' : ''}${vnd(e.amount)}`}
                    </span>
                    <Badge cls="bg-slate-100 text-slate-700">{e.bank || 'Không rõ bank'}</Badge>
                    {e.orderCode && <Badge cls="bg-orange-100 text-orange-700">{e.orderCode}</Badge>}
                    {e.duplicate && <Badge cls="bg-slate-200 text-slate-600">Trùng</Badge>}
                    <span className="ml-auto text-fluid-2xs text-slate-400">{fmtTime(e.receivedAt)}</span>
                  </div>
                  {e.content && <p className="text-fluid-sm text-slate-700 break-words">{e.content}</p>}
                  <div className="flex flex-wrap gap-x-3 text-fluid-2xs text-slate-500">
                    {e.account && <span>TK: {e.account}</span>}
                    {e.balance != null && <span>SD: {vnd(e.balance)}</span>}
                    {e.transactedAt && <span>GD lúc: {e.transactedAt}</span>}
                    {typeof e.meta?.device === 'string' && <span>Thiết bị: {e.meta.device as string}</span>}
                  </div>
                  <button
                    onClick={() => setExpanded((x) => ({ ...x, [e.id]: !x[e.id] }))}
                    className="text-fluid-2xs text-orange-600 font-semibold"
                  >
                    {expanded[e.id] ? 'Ẩn tin gốc' : 'Xem tin gốc'}
                  </button>
                  {expanded[e.id] && (
                    <pre className="text-fluid-2xs bg-slate-50 rounded-xl p-2 whitespace-pre-wrap break-words text-slate-700">
                      {e.raw}
                      {e.meta && Object.keys(e.meta).length > 0 && '\n\nmeta: ' + JSON.stringify(e.meta)}
                    </pre>
                  )}
                </div>
                <button
                  onClick={() => deleteOne(e.id)}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-red-600 hover:bg-red-50"
                  title="Xoá tin này trên Firebase"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Stat({ label, value, cls = 'text-slate-900' }: { label: string; value: string; cls?: string }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-3">
      <div className="text-fluid-2xs text-slate-500">{label}</div>
      <div className={`font-extrabold text-fluid-lg ${cls}`}>{value}</div>
    </div>
  );
}

function Badge({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`text-fluid-2xs font-bold px-2 py-0.5 rounded-full ${cls}`}>{children}</span>;
}

function ToolBtn({
  onClick,
  icon,
  label,
  danger,
  disabled,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-fluid-sm font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed ${
        danger
          ? 'border-red-200 text-red-600 bg-white hover:bg-red-50'
          : 'border-slate-200 text-slate-700 bg-white hover:bg-slate-50'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
