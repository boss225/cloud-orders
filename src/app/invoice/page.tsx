'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Copy,
  Download,
  FlaskConical,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Wand2,
  Receipt,
  HelpCircle,
} from 'lucide-react';
import { parseBankNotification, ParsedBankNotification } from '@/lib/bankNotification';

interface StoredEvent extends ParsedBankNotification {
  id: string;
  receivedAt: string;
  duplicate?: boolean;
  title?: string | null;
  body?: string | null;
  meta?: Record<string, unknown>;
  source: 'webhook' | 'local';
}

const LS_EVENTS = 'bankWebhook.events';
const LS_SECRET = 'bankWebhook.secret';
const LS_LAST = 'bankWebhook.lastReceivedAt';
const MAX_STORED = 2000;
const POLL_MS = 5000;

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

function loadEvents(): StoredEvent[] {
  try {
    const raw = localStorage.getItem(LS_EVENTS);
    return raw ? (JSON.parse(raw) as StoredEvent[]) : [];
  } catch {
    return [];
  }
}

function saveEvents(list: StoredEvent[]) {
  localStorage.setItem(LS_EVENTS, JSON.stringify(list.slice(0, MAX_STORED)));
}

function noId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);
}

export default function InvoicePage() {
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [secret, setSecret] = useState('');
  const [secretDraft, setSecretDraft] = useState('');
  const [polling, setPolling] = useState(true);
  const [status, setStatus] = useState<{ type: 'ok' | 'err' | 'idle'; msg: string }>({
    type: 'idle',
    msg: 'Chưa kết nối',
  });
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | 'in' | 'out' | 'unknown'>('all');
  const [bankFilter, setBankFilter] = useState('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [origin, setOrigin] = useState('');

  // Khu vực test
  const [testText, setTestText] = useState(
    'TK 05xxx120|GD: +150,000VND 27/11/26 14:20 |SD: 1,250,000VND|ND: NGUYEN VAN A chuyen tien DH1024',
  );
  const [testBank, setTestBank] = useState('');
  const testParsed = useMemo(
    () => (testText.trim() ? parseBankNotification(testText, testBank || null) : null),
    [testText, testBank],
  );

  const eventsRef = useRef<StoredEvent[]>([]);
  eventsRef.current = events;

  // Nạp từ localStorage
  useEffect(() => {
    setEvents(loadEvents());
    const s = localStorage.getItem(LS_SECRET) || '';
    setSecret(s);
    setSecretDraft(s);
    setOrigin(window.location.origin);
  }, []);

  const commit = useCallback((next: StoredEvent[]) => {
    next.sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1));
    setEvents(next);
    saveEvents(next);
  }, []);

  const fetchNew = useCallback(async () => {
    if (!secret) return;
    try {
      const since = localStorage.getItem(LS_LAST) || '';
      const url = `/api/bank-webhook?key=${encodeURIComponent(secret)}${
        since ? `&since=${encodeURIComponent(since)}` : ''
      }`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 401) {
        setStatus({ type: 'err', msg: 'Sai secret (401)' });
        return;
      }
      const data = (await res.json()) as { events: Omit<StoredEvent, 'source'>[] };
      const known = new Set(eventsRef.current.map((e) => e.id));
      const incoming = (data.events || [])
        .filter((e) => !known.has(e.id))
        .map((e) => ({ ...e, source: 'webhook' as const }));
      if (incoming.length) {
        commit([...incoming, ...eventsRef.current]);
        const newest = incoming.reduce((m, e) => (e.receivedAt > m ? e.receivedAt : m), since);
        localStorage.setItem(LS_LAST, newest);
      }
      setStatus({
        type: 'ok',
        msg: `Đã đồng bộ ${new Date().toLocaleTimeString('vi-VN')}${
          incoming.length ? ` · +${incoming.length} tin mới` : ''
        }`,
      });
    } catch (e) {
      setStatus({ type: 'err', msg: 'Lỗi kết nối: ' + (e as Error).message });
    }
  }, [secret, commit]);

  useEffect(() => {
    if (!secret) return;
    fetchNew();
    if (!polling) return;
    const t = setInterval(fetchNew, POLL_MS);
    return () => clearInterval(t);
  }, [secret, polling, fetchNew]);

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

  const saveSecret = () => {
    localStorage.setItem(LS_SECRET, secretDraft.trim());
    localStorage.removeItem(LS_LAST); // lấy lại toàn bộ tin đang có trên server
    setSecret(secretDraft.trim());
  };

  const reparseAll = () =>
    commit(eventsRef.current.map((e) => ({ ...e, ...parseBankNotification(e.raw, e.bank) })));

  const clearAll = () => {
    if (!confirm('Xoá toàn bộ tin nhắn đã lưu trong localStorage của trình duyệt này?')) return;
    commit([]);
    // Giữ mốc thời gian để không kéo lại tin cũ từ server
    localStorage.setItem(LS_LAST, new Date().toISOString());
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bank-notifications-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const addLocal = () => {
    if (!testParsed) return;
    commit([
      { ...testParsed, id: noId(), receivedAt: new Date().toISOString(), source: 'local' },
      ...eventsRef.current,
    ]);
  };

  const sendViaWebhook = async () => {
    if (!secret) return alert('Nhập secret trước');
    const res = await fetch('/api/bank-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-secret': secret },
      body: JSON.stringify({ content: testText, bank: testBank || undefined, device: 'web-test' }),
    });
    if (!res.ok) alert('Lỗi ' + res.status);
    fetchNew();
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
              Tin nhắn từ iOS Shortcuts · lưu tạm ở localStorage ({events.length}/{MAX_STORED})
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`text-fluid-xs px-2.5 py-1 rounded-full font-semibold ${
              status.type === 'ok'
                ? 'bg-emerald-50 text-emerald-700'
                : status.type === 'err'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            {status.msg}
          </span>
          <button
            onClick={() => setPolling((p) => !p)}
            className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50"
            title={polling ? 'Tạm dừng tự cập nhật' : 'Bật tự cập nhật (5s)'}
          >
            {polling ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
          <button
            onClick={fetchNew}
            className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50"
            title="Lấy tin mới ngay"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Cấu hình */}
      <div className="grid md:grid-cols-2 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
          <div className="flex items-center gap-2 font-bold text-slate-800 text-fluid-sm">
            <KeyRound className="w-4 h-4 text-orange-500" /> Webhook secret
          </div>
          <div className="flex gap-2">
            <input
              type="password"
              value={secretDraft}
              onChange={(e) => setSecretDraft(e.target.value)}
              placeholder="BANK_WEBHOOK_SECRET trong .env"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 text-fluid-sm focus:outline-none focus:ring-2 focus:ring-orange-300"
            />
            <button
              onClick={saveSecret}
              className="px-3 py-2 rounded-xl bg-orange-500 text-white font-bold text-fluid-sm hover:bg-orange-600"
            >
              Lưu
            </button>
          </div>
          <p className="text-fluid-2xs text-slate-400">Secret chỉ lưu trong trình duyệt này.</p>
        </div>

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
              Header: <code>x-webhook-secret</code> = secret
            </li>
            <li>
              JSON: <code>content</code> = biến <b>Notification</b>, <code>bank</code> = tên bank (vd. &quot;MB Bank&quot;)
            </li>
            <li>Mỗi app ngân hàng tạo 1 automation riêng, chỉ khác field <code>bank</code></li>
          </ul>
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
        <ToolBtn onClick={reparseAll} icon={<Wand2 className="w-4 h-4" />} label="Phân tích lại" />
        <ToolBtn onClick={exportJson} icon={<Download className="w-4 h-4" />} label="Xuất JSON" />
        <ToolBtn onClick={clearAll} icon={<Trash2 className="w-4 h-4" />} label="Xoá hết" danger />
      </div>

      {/* Danh sách */}
      <div className="space-y-2">
        {filtered.length === 0 && (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-slate-500 text-fluid-sm">
            Chưa có tin nhắn nào. Nhập secret, rồi chuyển khoản thử hoặc dùng khu vực test bên dưới.
          </div>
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
                    {e.source === 'local' && <Badge cls="bg-violet-100 text-violet-700">Test local</Badge>}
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
                  onClick={() => commit(eventsRef.current.filter((x) => x.id !== e.id))}
                  className="p-1.5 rounded-lg text-slate-300 hover:text-red-600 hover:bg-red-50"
                  title="Xoá tin này"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Khu vực test */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex items-center gap-2 font-bold text-slate-800 text-fluid-sm">
          <FlaskConical className="w-4 h-4 text-violet-500" /> Test mẫu thông báo của ngân hàng khác
        </div>
        <textarea
          value={testText}
          onChange={(e) => setTestText(e.target.value)}
          rows={3}
          placeholder="Dán nguyên văn thông báo từ app ngân hàng..."
          className="w-full px-3 py-2 rounded-xl border border-slate-200 text-fluid-sm font-mono focus:outline-none focus:ring-2 focus:ring-violet-300"
        />
        <div className="flex flex-wrap gap-2">
          <input
            value={testBank}
            onChange={(e) => setTestBank(e.target.value)}
            placeholder="Tên bank (tuỳ chọn)"
            className="px-3 py-2 rounded-xl border border-slate-200 text-fluid-sm"
          />
          <ToolBtn onClick={addLocal} icon={<Receipt className="w-4 h-4" />} label="Lưu vào localStorage" />
          <ToolBtn onClick={sendViaWebhook} icon={<Send className="w-4 h-4" />} label="Gửi qua webhook" />
        </div>
        {testParsed && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-fluid-xs">
            <Field k="Bank" v={testParsed.bank} />
            <Field
              k="Hướng"
              v={testParsed.direction === 'in' ? 'Tiền vào' : testParsed.direction === 'out' ? 'Tiền ra' : 'Không rõ'}
            />
            <Field k="Số tiền" v={vnd(testParsed.amount)} />
            <Field k="Số dư" v={vnd(testParsed.balance)} />
            <Field k="Tài khoản" v={testParsed.account} />
            <Field k="Thời gian" v={testParsed.transactedAt} />
            <Field k="Mã đơn" v={testParsed.orderCode} />
            <Field k="Nội dung" v={testParsed.content} />
          </div>
        )}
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

function Field({ k, v }: { k: string; v: string | null }) {
  return (
    <div className="bg-slate-50 rounded-xl px-2.5 py-1.5 min-w-0">
      <div className="text-slate-400 text-fluid-2xs">{k}</div>
      <div className={`font-semibold break-words ${v ? 'text-slate-800' : 'text-slate-300'}`}>{v || '—'}</div>
    </div>
  );
}

function ToolBtn({
  onClick,
  icon,
  label,
  danger,
}: {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-fluid-sm font-semibold transition ${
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
