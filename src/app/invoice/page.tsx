'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Cloud,
  CloudOff,
  Copy,
  Search,
  Trash2,
  Receipt,
  HelpCircle,
} from 'lucide-react';
import { BankEvent } from '@/lib/bankNotification';
import {
  MAX_BANK_EVENTS,
  subscribeBankEvents,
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
  const [copiedApi, setCopiedApi] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err' | 'idle'; msg: string }>({
    type: 'idle',
    msg: 'Đang kết nối Firebase...',
  });
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | 'in' | 'out' | 'unknown'>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      if (dirFilter !== 'all' && e.direction !== dirFilter) return false;
      if (q && !`${e.raw} ${e.orderCode ?? ''} ${e.bank ?? ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [events, query, dirFilter]);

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
              Thông báo từ device ({events.length}/{MAX_BANK_EVENTS})
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <button
            onClick={copyWebhookApi}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-fluid-xs font-bold shadow-sm transition ${
              copiedApi
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="Copy đầy đủ thông tin API webhook POST"
          >
            {copiedApi ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedApi ? 'Đã copy!' : 'Copy API'}</span>
          </button>
        </div>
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
