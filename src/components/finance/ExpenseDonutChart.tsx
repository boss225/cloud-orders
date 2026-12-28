'use client';

import React, { useState } from 'react';
import { EXPENSE_COLOR_PALETTE } from '@/lib/ledgerSync';
import { formatCompactVnd, formatPlainVnd } from './financeHelpers';

export interface DonutSlice {
  id: string;
  name: string;
  color?: string;
  amount: number;
  count: number;
}

interface Props {
  slices: DonutSlice[];
  totalAmount: number;
  selectedCategoryId?: string | null;
  onSelectCategory?: (categoryId: string | null) => void;
}

export default React.memo(function ExpenseDonutChart({
  slices,
  totalAmount,
  selectedCategoryId = null,
  onSelectCategory,
}: Props) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const radius = 52;
  const strokeWidth = 20;
  const circumference = 2 * Math.PI * radius;

  const nonZero = slices.filter((s) => s.amount > 0);
  let cumulativeOffset = 0;

  const activeSlice =
    slices.find((s) => s.id === (hoveredId || selectedCategoryId)) || null;

  return (
    <div className="flex flex-row items-center gap-3 sm:gap-5">
      {/* Compact SVG Donut */}
      <div className="relative w-20 h-20 sm:w-28 sm:h-28 shrink-0">
        <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90 touch-manipulation">
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="#f1f5f9"
            strokeWidth={strokeWidth}
          />
          {totalAmount > 0 &&
            nonZero.map((slice, idx) => {
              const fraction = slice.amount / totalAmount;
              const dash = fraction * circumference;
              const gap = nonZero.length > 1 ? 2 : 0;
              const visibleDash = Math.max(0, dash - gap);
              const offset = -cumulativeOffset;
              cumulativeOffset += dash;

              const color =
                slice.color || EXPENSE_COLOR_PALETTE[idx % EXPENSE_COLOR_PALETTE.length];
              const isHighlighted =
                hoveredId === slice.id || selectedCategoryId === slice.id;

              return (
                <circle
                  key={slice.id}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke={color}
                  strokeWidth={isHighlighted ? strokeWidth + 3 : strokeWidth}
                  strokeDasharray={`${visibleDash} ${circumference}`}
                  strokeDashoffset={offset}
                  strokeLinecap="butt"
                  className="transition-all duration-200 cursor-pointer"
                  onMouseEnter={() => setHoveredId(slice.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() =>
                    onSelectCategory?.(selectedCategoryId === slice.id ? null : slice.id)
                  }
                />
              );
            })}
        </svg>

        {/* Center label */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-1.5 pointer-events-none">
          <span className="text-xs sm:text-sm font-black text-slate-900 tabular-nums leading-tight">
            {activeSlice
              ? formatCompactVnd(activeSlice.amount)
              : formatCompactVnd(totalAmount)}
          </span>
          {activeSlice && (
            <span className="text-[9px] font-semibold text-slate-500 truncate max-w-[54px] sm:max-w-[74px]">
              {activeSlice.name}
            </span>
          )}
        </div>
      </div>

      {/* Compact Legend list */}
      <div className="flex-1 min-w-0 space-y-0.5 max-h-28 sm:max-h-36 overflow-y-auto pr-0.5">
        {slices.length === 0 ? (
          <p className="text-xs text-slate-400 italic">
            Chưa có danh mục chi tiêu nào
          </p>
        ) : (
          slices.map((slice, idx) => {
            const color =
              slice.color || EXPENSE_COLOR_PALETTE[idx % EXPENSE_COLOR_PALETTE.length];
            const pct = totalAmount > 0 ? Math.round((slice.amount / totalAmount) * 100) : 0;
            const isSelected = selectedCategoryId === slice.id;

            return (
              <button
                key={slice.id}
                type="button"
                onMouseEnter={() => setHoveredId(slice.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSelectCategory?.(isSelected ? null : slice.id)}
                className={`w-full min-h-[26px] flex items-center justify-between gap-2 px-1.5 py-0.5 rounded-lg text-left transition active:scale-[0.99] touch-manipulation ${
                  isSelected
                    ? 'bg-blue-50 ring-1 ring-blue-200'
                    : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span className="text-[11px] sm:text-xs font-semibold text-slate-700 truncate">
                    {slice.name}
                  </span>
                  {slice.amount > 0 && (
                    <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                      {pct}%
                    </span>
                  )}
                </div>
                <span className="text-[11px] sm:text-xs font-bold text-slate-900 tabular-nums shrink-0">
                  {formatPlainVnd(slice.amount)}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
});
