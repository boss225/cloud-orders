'use client';

import React, { useId, useState } from 'react';
import { ChartBucket, formatCompactVnd, formatVnd } from './financeHelpers';

interface Props {
  buckets: ChartBucket[];
  showExpense?: boolean;
  hideAmounts?: boolean;
}

export default React.memo(function RevenueBarChart({
  buckets,
  showExpense = false,
  hideAmounts = false,
}: Props) {
  const gradRevId = useId();
  const gradRevActiveId = useId();
  const gradExpId = useId();
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (!buckets || buckets.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-fluid-xs text-slate-400 bg-slate-50/70 rounded-2xl border border-dashed border-slate-200">
        Chưa có dữ liệu biểu đồ trong kỳ này
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...buckets.map((b) => (showExpense ? Math.max(b.revenue, b.expense) : b.revenue))
  );

  const selectedBucket = activeIdx !== null ? buckets[activeIdx] : null;
  const count = buckets.length;
  // Giữ độ rộng mỗi cột đủ lớn trên mobile: nếu >6 cột thì cho cuộn ngang mượt
  const slotW = count <= 5 ? 68 : 60;
  const viewWidth = Math.max(320, count * slotW);
  const viewHeight = 196;
  const topPad = 22;
  const bottomPad = 30;
  const chartH = viewHeight - topPad - bottomPad;
  const minScrollWidth = count > 6 ? `${count * 58}px` : undefined;

  return (
    <div className="w-full">
      {/* Selected bar detail strip */}
      <div className="min-h-[34px] mb-1.5 flex items-center justify-between gap-2 text-fluid-xs">
        {selectedBucket ? (
          <div className="w-full flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5 rounded-2xl bg-blue-50/80 border border-blue-200/70 animate-fadeIn">
            <span className="font-bold text-slate-800">
              {selectedBucket.fullLabel}
              <span className="text-slate-500 font-medium ml-1.5">
                ({selectedBucket.orderCount} đơn)
              </span>
            </span>
            <div className="flex items-center gap-3 tabular-nums">
              <span className="font-black text-blue-600">
                Thu: {hideAmounts ? '•••••' : formatVnd(selectedBucket.revenue)}
              </span>
              {showExpense && (
                <span className="font-black text-rose-600">
                  Chi: {hideAmounts ? '•••••' : formatVnd(selectedBucket.expense)}
                </span>
              )}
            </div>
          </div>
        ) : (
          <span className="text-fluid-2xs text-slate-400">
            Chạm vào cột để xem chi tiết
          </span>
        )}
      </div>

      {/* SVG Bar Chart */}
      <div className="w-full overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden -mx-1 px-1">
        <div style={minScrollWidth ? { minWidth: minScrollWidth } : undefined}>
          <svg
            viewBox={`0 0 ${viewWidth} ${viewHeight}`}
            className="w-full h-48 sm:h-52 select-none touch-manipulation"
            role="img"
            aria-label="Biểu đồ doanh thu"
          >
            <defs>
              <linearGradient id={gradRevId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#bae6fd" />
                <stop offset="45%" stopColor="#93c5fd" />
                <stop offset="100%" stopColor="#60a5fa" />
              </linearGradient>
              <linearGradient id={gradRevActiveId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="100%" stopColor="#2563eb" />
              </linearGradient>
              <linearGradient id={gradExpId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#fda4af" />
                <stop offset="100%" stopColor="#f43f5e" />
              </linearGradient>
            </defs>

            {/* Subtle horizontal gridlines */}
            {[0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = topPad + chartH * (1 - ratio);
              return (
                <line
                  key={ratio}
                  x1={6}
                  x2={viewWidth - 6}
                  y1={y}
                  y2={y}
                  stroke="#f1f5f9"
                  strokeWidth="1"
                />
              );
            })}

            {buckets.map((bucket, idx) => {
              const isActive = activeIdx === idx;
              const centerX = idx * slotW + slotW / 2;
              const revRatio = bucket.revenue / maxVal;
              const revH = bucket.revenue > 0 ? Math.max(12, revRatio * chartH) : 5;
              const revY = topPad + chartH - revH;

              const expRatio = bucket.expense / maxVal;
              const expH = bucket.expense > 0 ? Math.max(8, expRatio * chartH) : 0;
              const expY = topPad + chartH - expH;

              const singleBarW = Math.min(48, Math.max(24, slotW * 0.72));
              const dualBarW = Math.min(22, Math.max(12, slotW * 0.35));
              const barGap = 4;

              return (
                <g
                  key={bucket.key}
                  className="cursor-pointer"
                  onClick={() => setActiveIdx((prev) => (prev === idx ? null : idx))}
                  onMouseEnter={() => setActiveIdx(idx)}
                >
                  {/* Full-slot tap target */}
                  <rect
                    x={idx * slotW}
                    y={0}
                    width={slotW}
                    height={viewHeight}
                    fill={isActive ? 'rgba(59, 130, 246, 0.05)' : 'transparent'}
                    rx="12"
                  />

                  {showExpense ? (
                    <>
                      <rect
                        x={centerX - dualBarW - barGap / 2}
                        y={revY}
                        width={dualBarW}
                        height={revH}
                        rx={Math.min(8, dualBarW / 2)}
                        fill={
                          bucket.revenue === 0
                            ? '#e2e8f0'
                            : isActive
                              ? `url(#${gradRevActiveId})`
                              : `url(#${gradRevId})`
                        }
                        className="transition-all duration-200"
                      />
                      {expH > 0 && (
                        <rect
                          x={centerX + barGap / 2}
                          y={expY}
                          width={dualBarW}
                          height={expH}
                          rx={Math.min(8, dualBarW / 2)}
                          fill={`url(#${gradExpId})`}
                          opacity={isActive ? 1 : 0.88}
                          className="transition-all duration-200"
                        />
                      )}
                    </>
                  ) : (
                    <rect
                      x={centerX - singleBarW / 2}
                      y={revY}
                      width={singleBarW}
                      height={revH}
                      rx={Math.min(12, singleBarW / 2)}
                      fill={
                        bucket.revenue === 0
                          ? '#e2e8f0'
                          : isActive
                            ? `url(#${gradRevActiveId})`
                            : `url(#${gradRevId})`
                      }
                      className="transition-all duration-200"
                    />
                  )}

                  {/* Top compact value */}
                  {(isActive || count <= 5) && bucket.revenue > 0 && !hideAmounts && (
                    <text
                      x={centerX}
                      y={Math.max(13, revY - 6)}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill={isActive ? '#1d4ed8' : '#64748b'}
                    >
                      {formatCompactVnd(bucket.revenue)}
                    </text>
                  )}

                  {/* X-axis label */}
                  <text
                    x={centerX}
                    y={viewHeight - 8}
                    textAnchor="middle"
                    fontSize="11.5"
                    fontWeight={isActive ? '700' : '500'}
                    fill={isActive ? '#0f172a' : '#64748b'}
                  >
                    {bucket.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center justify-center gap-4 mt-1 text-fluid-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <span className="w-2.5 h-2.5 rounded-full bg-blue-500" />
          Doanh thu
        </span>
        {showExpense && (
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            Chi phí
          </span>
        )}
      </div>
    </div>
  );
});
