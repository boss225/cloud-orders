import {
  DailyLedger,
  DailySheet,
  Dish,
  MonthlyLedger,
} from '@/types';
import { calculateOrderTotal, getTodayString } from '@/lib/utils';

export type FinancePeriodPreset =
  | 'today'
  | 'yesterday'
  | 'this_month'
  | 'last_month'
  | 'all_time'
  | 'custom_month'
  | 'custom_range';

export interface PeriodFilterState {
  preset: FinancePeriodPreset;
  customMonth: string; // YYYY-MM
  customFrom: string;  // YYYY-MM-DD
  customTo: string;    // YYYY-MM-DD
}

export interface ResolvedPeriodRange {
  fromDate: string | null; // null = all_time
  toDate: string | null;
  label: string;
  isSingleDay: boolean;
  isMonth: boolean;
  monthKey?: string;
}

export interface ChartBucket {
  key: string;
  label: string;
  fullLabel: string;
  revenue: number;
  expense: number;
  orderCount: number;
}

export function formatPlainVnd(amount: number): string {
  return Math.round(amount || 0).toLocaleString('vi-VN');
}

export function formatVnd(amount: number): string {
  return `${Math.round(amount || 0).toLocaleString('vi-VN')}đ`;
}

export function formatCompactVnd(amount: number): string {
  const abs = Math.abs(amount || 0);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}tỷ`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}tr`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)}k`;
  }
  return `${sign}${Math.round(abs)}đ`;
}

export function formatShortDateDMY(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr || '';
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

export function formatShortDateDM(dateStr: string): string {
  if (!dateStr || dateStr.length < 10) return dateStr || '';
  const [, m, d] = dateStr.split('-');
  return `${d}/${m}`;
}

export function formatMonthLabel(monthStr: string): string {
  if (!monthStr || monthStr.length < 7) return monthStr || '';
  const [y, m] = monthStr.split('-');
  return `Tháng ${parseInt(m, 10)}/${y}`;
}

export function formatTimeVN(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function removeVietnameseTones(str?: string | null): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function shiftDateStr(dateStr: string, offsetDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + offsetDays);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function getMonthBounds(monthStr: string): { fromDate: string; toDate: string; lastDay: number } {
  const [y, m] = monthStr.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    fromDate: `${monthStr}-01`,
    toDate: `${monthStr}-${String(lastDay).padStart(2, '0')}`,
    lastDay,
  };
}

export function getPreviousMonthStr(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  const dt = new Date(y, m - 2, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function resolvePeriodRange(state: PeriodFilterState): ResolvedPeriodRange {
  const today = getTodayString();
  const thisMonth = today.slice(0, 7);

  switch (state.preset) {
    case 'today':
      return {
        fromDate: today,
        toDate: today,
        label: `Hôm nay (${formatShortDateDM(today)})`,
        isSingleDay: true,
        isMonth: false,
      };
    case 'yesterday': {
      const yest = shiftDateStr(today, -1);
      return {
        fromDate: yest,
        toDate: yest,
        label: `Hôm qua (${formatShortDateDM(yest)})`,
        isSingleDay: true,
        isMonth: false,
      };
    }
    case 'this_month': {
      const { fromDate, toDate } = getMonthBounds(thisMonth);
      return {
        fromDate,
        toDate,
        label: `Tháng này (${formatMonthLabel(thisMonth)})`,
        isSingleDay: false,
        isMonth: true,
        monthKey: thisMonth,
      };
    }
    case 'last_month': {
      const prev = getPreviousMonthStr(thisMonth);
      const { fromDate, toDate } = getMonthBounds(prev);
      return {
        fromDate,
        toDate,
        label: `Tháng trước (${formatMonthLabel(prev)})`,
        isSingleDay: false,
        isMonth: true,
        monthKey: prev,
      };
    }
    case 'custom_month': {
      const mKey = state.customMonth || thisMonth;
      const { fromDate, toDate } = getMonthBounds(mKey);
      return {
        fromDate,
        toDate,
        label: formatMonthLabel(mKey),
        isSingleDay: false,
        isMonth: true,
        monthKey: mKey,
      };
    }
    case 'custom_range': {
      const from = state.customFrom || today;
      const to = state.customTo || from;
      const orderedFrom = from <= to ? from : to;
      const orderedTo = from <= to ? to : from;
      return {
        fromDate: orderedFrom,
        toDate: orderedTo,
        label:
          orderedFrom === orderedTo
            ? formatShortDateDMY(orderedFrom)
            : `${formatShortDateDM(orderedFrom)} – ${formatShortDateDMY(orderedTo)}`,
        isSingleDay: orderedFrom === orderedTo,
        isMonth: false,
      };
    }
    case 'all_time':
    default:
      return {
        fromDate: null,
        toDate: null,
        label: 'Toàn thời gian',
        isSingleDay: false,
        isMonth: false,
      };
  }
}

export function isDateInRange(
  dateStr: string,
  fromDate: string | null,
  toDate: string | null
): boolean {
  if (!fromDate || !toDate) return true;
  return dateStr >= fromDate && dateStr <= toDate;
}

export function buildChartBuckets(params: {
  range: ResolvedPeriodRange;
  filteredDailyLedgers: DailyLedger[];
  monthlyLedgers: MonthlyLedger[];
  allDailySheets: DailySheet[];
  dishes: Dish[];
}): ChartBucket[] {
  const { range, filteredDailyLedgers, monthlyLedgers, allDailySheets, dishes } = params;

  // 1. Một ngày cụ thể: chia Ca Sáng / Ca Chiều
  if (range.isSingleDay && range.fromDate) {
    const targetDate = range.fromDate;
    const sheet = allDailySheets.find((s) => s.date === targetDate);
    const ledger = filteredDailyLedgers.find((l) => l.date === targetDate);

    if (sheet && sheet.orders.length > 0) {
      const dishMap = new Map(dishes.map((d) => [d.id, d]));
      let morningRev = 0;
      let morningCount = 0;
      let afternoonRev = 0;
      let afternoonCount = 0;

      for (const order of sheet.orders) {
        const total = calculateOrderTotal(order, dishMap).total;
        if (order.session === 'afternoon') {
          afternoonRev += total;
          afternoonCount += 1;
        } else {
          morningRev += total;
          morningCount += 1;
        }
      }

      return [
        {
          key: 'morning',
          label: 'Ca Sáng',
          fullLabel: `Ca Sáng · ${formatShortDateDM(targetDate)}`,
          revenue: morningRev,
          expense: 0,
          orderCount: morningCount,
        },
        {
          key: 'afternoon',
          label: 'Ca Chiều',
          fullLabel: `Ca Chiều · ${formatShortDateDM(targetDate)}`,
          revenue: afternoonRev,
          expense: ledger?.totalExpense || 0,
          orderCount: afternoonCount,
        },
      ];
    }

    return [
      {
        key: targetDate,
        label: formatShortDateDM(targetDate),
        fullLabel: formatShortDateDMY(targetDate),
        revenue: ledger?.totalRevenue || 0,
        expense: ledger?.totalExpense || 0,
        orderCount: ledger?.orderCount || 0,
      },
    ];
  }

  // 2. Theo tháng: chia 5 cụm tuần giống Knote (1-7, 8-14, 15-21, 22-28, 29-cuối tháng)
  if (range.isMonth && range.monthKey) {
    const monthKey = range.monthKey;
    const { lastDay } = getMonthBounds(monthKey);
    const monthNum = parseInt(monthKey.split('-')[1], 10);
    const ranges: Array<[number, number]> = [
      [1, 7],
      [8, 14],
      [15, 21],
      [22, 28],
    ];
    if (lastDay >= 29) {
      ranges.push([29, lastDay]);
    }

    return ranges.map(([startDay, endDay]) => {
      let revenue = 0;
      let expense = 0;
      let orderCount = 0;
      for (const dl of filteredDailyLedgers) {
        const day = parseInt(dl.date.slice(8, 10), 10);
        if (day >= startDay && day <= endDay) {
          revenue += dl.totalRevenue || 0;
          expense += dl.totalExpense || 0;
          orderCount += dl.orderCount || 0;
        }
      }
      const label =
        startDay === endDay
          ? `${startDay}/${monthNum}`
          : `${startDay}-${endDay}/${monthNum}`;
      return {
        key: `${monthKey}-${startDay}-${endDay}`,
        label,
        fullLabel: `Ngày ${label}/${monthKey.slice(0, 4)}`,
        revenue,
        expense,
        orderCount,
      };
    });
  }

  // 3. Toàn thời gian: theo từng tháng (tối đa 12 tháng gần nhất có dữ liệu)
  if (!range.fromDate || !range.toDate) {
    const sorted = [...monthlyLedgers]
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-12);

    if (sorted.length > 0) {
      return sorted.map((ml) => {
        const [y, m] = ml.month.split('-');
        return {
          key: ml.month,
          label: `T${parseInt(m, 10)}/${y.slice(2)}`,
          fullLabel: formatMonthLabel(ml.month),
          revenue: ml.totalRevenue || 0,
          expense: ml.totalExpense || 0,
          orderCount: ml.orderCount || 0,
        };
      });
    }

    // Fallback từ dailyLedgers nếu monthly chưa sync
    const byMonth = new Map<string, ChartBucket>();
    for (const dl of filteredDailyLedgers) {
      const m = dl.date.slice(0, 7);
      const [y, mm] = m.split('-');
      const prev = byMonth.get(m);
      if (prev) {
        prev.revenue += dl.totalRevenue || 0;
        prev.expense += dl.totalExpense || 0;
        prev.orderCount += dl.orderCount || 0;
      } else {
        byMonth.set(m, {
          key: m,
          label: `T${parseInt(mm, 10)}/${y.slice(2)}`,
          fullLabel: formatMonthLabel(m),
          revenue: dl.totalRevenue || 0,
          expense: dl.totalExpense || 0,
          orderCount: dl.orderCount || 0,
        });
      }
    }
    return Array.from(byMonth.values())
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(-12);
  }

  // 4. Khoảng ngày tùy chọn
  const fromDt = new Date(range.fromDate);
  const toDt = new Date(range.toDate);
  const diffDays = Math.max(
    1,
    Math.round((toDt.getTime() - fromDt.getTime()) / (1000 * 60 * 60 * 24)) + 1
  );

  if (diffDays <= 14) {
    const map = new Map(filteredDailyLedgers.map((l) => [l.date, l]));
    const buckets: ChartBucket[] = [];
    for (let i = 0; i < diffDays; i++) {
      const d = shiftDateStr(range.fromDate, i);
      const l = map.get(d);
      buckets.push({
        key: d,
        label: formatShortDateDM(d),
        fullLabel: formatShortDateDMY(d),
        revenue: l?.totalRevenue || 0,
        expense: l?.totalExpense || 0,
        orderCount: l?.orderCount || 0,
      });
    }
    return buckets;
  }

  // > 14 ngày: nhóm theo tháng
  const byMonth = new Map<string, ChartBucket>();
  for (const dl of filteredDailyLedgers) {
    const m = dl.date.slice(0, 7);
    const [y, mm] = m.split('-');
    const prev = byMonth.get(m);
    if (prev) {
      prev.revenue += dl.totalRevenue || 0;
      prev.expense += dl.totalExpense || 0;
      prev.orderCount += dl.orderCount || 0;
    } else {
      byMonth.set(m, {
        key: m,
        label: `T${parseInt(mm, 10)}/${y.slice(2)}`,
        fullLabel: formatMonthLabel(m),
        revenue: dl.totalRevenue || 0,
        expense: dl.totalExpense || 0,
        orderCount: dl.orderCount || 0,
      });
    }
  }
  return Array.from(byMonth.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export function downloadCsv(
  headers: string[],
  rows: Array<Array<string | number>>,
  fileName: string
): void {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvBody = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');

  // BOM UTF-8 để mở tiếng Việt chuẩn trên Excel
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
