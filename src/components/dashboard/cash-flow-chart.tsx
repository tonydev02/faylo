"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatMoney } from "@/lib/accounts/money";
import type { CashFlowDay, CashFlowSeriesValue } from "@/lib/dashboard/cash-flow";

// Daily running income and expenses for the Cash flow card. The SVG is decorative; the focusable group carries the
// accessible name and keyboard inspection, and the card's details table is the text alternative.

const DEFAULT_WIDTH = 560;
const HEIGHT = 220;
const MARGIN = { top: 24, right: 14, bottom: 30, left: 60 };
const INCOME_COLOR = "#80c7a2";
const EXPENSE_COLOR = "#dfb49f";
const FLAG_COLOR = "#e2d2a3";
const TICK_DAYS = [1, 5, 10, 15, 20, 25, 30];

type Kind = "income" | "expense";

// Smallest 1, 2, 2.5, 5 or 10 times a power of ten that is at least rawStep, so four steps cover the data.
function niceStep(rawStep: number): number {
  if (!(rawStep > 0)) return 1000;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * magnitude >= rawStep) return factor * magnitude;
  }
  return 10 * magnitude;
}

function compactYen(value: number): string {
  const trimmed = (amount: number) => String(Number(amount.toFixed(1)));
  if (value === 0) return "¥0";
  if (value >= 1_000_000) return `¥${trimmed(value / 1_000_000)}M`;
  if (value >= 1_000) return `¥${trimmed(value / 1_000)}k`;
  return `¥${value}`;
}

function runningText(value: CashFlowSeriesValue): string {
  const amount = formatMoney(value.runningJpy, "JPY");
  if (value.dayUnresolvedCount === 0) return amount;
  return `${amount} · ${value.dayUnresolvedCount} ${value.dayUnresolvedCount === 1 ? "conversion" : "conversions"} unresolved, not drawn`;
}

export type CashFlowChartProps = {
  days: CashFlowDay[];
  todayIndex: number | null;
  monthName: string;
  shortMonth: string;
};

export function CashFlowChart({ days, todayIndex, monthName, shortMonth }: CashFlowChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const measured = Math.round(entries[0]?.contentRect.width ?? 0);
      if (measured > 0) setWidth(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (days.length === 0) return null;

  const lastIndex = days.length - 1;
  const plotLeft = MARGIN.left;
  const plotRight = Math.max(plotLeft + 40, width - MARGIN.right);
  const plotTop = MARGIN.top;
  const plotBottom = HEIGHT - MARGIN.bottom;
  const largest = Math.max(0, ...days.flatMap((day) => [Number(day.income.runningJpy), Number(day.expense.runningJpy)]));
  const step = niceStep(largest / 4);
  const ceiling = step * 4;
  const x = (index: number) => (lastIndex === 0 ? plotLeft : plotLeft + ((plotRight - plotLeft) * index) / lastIndex);
  const y = (value: number) => plotBottom - ((plotBottom - plotTop) * value) / ceiling;
  const defaultIndex = todayIndex ?? lastIndex;

  // A day with an unresolved conversion breaks the line instead of being drawn at a guessed value.
  const linePath = (kind: Kind) => {
    let path = "";
    let open = false;
    days.forEach((day, index) => {
      const value = day[kind];
      if (value.dayUnresolvedCount > 0) {
        open = false;
        return;
      }
      path += `${open ? "L" : "M"}${x(index).toFixed(1)} ${y(Number(value.runningJpy)).toFixed(1)} `;
      open = true;
    });
    return path.trim();
  };

  const lastKnownIndex = (kind: Kind) => {
    for (let index = lastIndex; index >= 0; index -= 1) {
      if (days[index][kind].dayUnresolvedCount === 0) return index;
    }
    return null;
  };
  const unresolvedIndexes = (kind: Kind) => days.flatMap((day, index) => (day[kind].dayUnresolvedCount > 0 ? [index] : []));

  const tickIndexes = [
    ...TICK_DAYS.filter((day) => day <= days.length && days.length - day >= 3).map((day) => day - 1),
    lastIndex,
  ];
  const yTicks = [1, 2, 3, 4].map((multiple) => multiple * step);

  const indexAt = (clientX: number, left: number) => {
    const ratio = (clientX - left - plotLeft) / (plotRight - plotLeft);
    return Math.min(lastIndex, Math.max(0, Math.round(ratio * lastIndex)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = active ?? defaultIndex;
    let next: number | null;
    switch (event.key) {
      case "ArrowLeft": next = Math.max(0, current - 1); break;
      case "ArrowRight": next = Math.min(lastIndex, current + 1); break;
      case "Home": next = 0; break;
      case "End": next = lastIndex; break;
      case "Escape": next = null; break;
      default: return;
    }
    event.preventDefault();
    setActive(next);
  };

  const onPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setActive(indexAt(event.clientX, rect.left));
  };

  const inspected = active === null ? null : days[active];
  const inspectedRight = active !== null && x(active) > width / 2;
  const inspectedLeft = active === null ? 0 : x(active);
  const lastIncome = lastKnownIndex("income");
  const lastExpense = lastKnownIndex("expense");

  return (
    <div
      aria-label={`Daily cash flow, ${monthName}. Use arrow keys to inspect days.`}
      className="relative min-w-0 rounded-[8px] outline-none focus-visible:outline-2 focus-visible:outline-mint focus-visible:outline-offset-4"
      onBlur={() => setActive(null)}
      onFocus={() => setActive((current) => current ?? defaultIndex)}
      onKeyDown={onKeyDown}
      onPointerDown={onPointer}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setActive(null);
      }}
      onPointerMove={onPointer}
      ref={containerRef}
      role="group"
      tabIndex={0}
    >
      <svg aria-hidden="true" className="block h-auto max-w-full overflow-visible" focusable="false" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} width={width}>
        {yTicks.map((value) => (
          <g key={value}>
            <line stroke="#383a39" strokeDasharray="3 5" x1={plotLeft} x2={plotRight} y1={y(value)} y2={y(value)} />
            <text fill="#a3aaa6" fontSize="12" textAnchor="end" x={plotLeft - 8} y={y(value) + 4}>{compactYen(value)}</text>
          </g>
        ))}
        <line stroke="#4a4d4b" x1={plotLeft} x2={plotRight} y1={plotBottom} y2={plotBottom} />
        <text fill="#a3aaa6" fontSize="12" textAnchor="end" x={plotLeft - 8} y={plotBottom + 4}>¥0</text>

        {todayIndex !== null && (
          <g>
            <line stroke="#8c948d" strokeDasharray="3 4" x1={x(todayIndex)} x2={x(todayIndex)} y1={plotTop - 6} y2={plotBottom} />
            <text fill="#c6cbc8" fontSize="12" fontWeight="500" textAnchor={todayIndex === lastIndex ? "end" : "middle"} x={x(todayIndex)} y={plotTop - 10}>Today</text>
          </g>
        )}

        {(["expense", "income"] as const).flatMap((kind) => unresolvedIndexes(kind).map((index) => (
          <circle cx={x(index)} cy={plotBottom} fill="none" key={`${kind}-flag-${index}`} r="3.5" stroke={FLAG_COLOR} strokeWidth="1.5" />
        )))}

        <path d={linePath("expense")} fill="none" stroke={EXPENSE_COLOR} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.45" />
        <path d={linePath("income")} fill="none" stroke={INCOME_COLOR} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.45" />

        {lastExpense !== null && <circle cx={x(lastExpense)} cy={y(Number(days[lastExpense].expense.runningJpy))} fill={EXPENSE_COLOR} r="4" stroke="#171717" strokeWidth="1.5" />}
        {lastIncome !== null && <circle cx={x(lastIncome)} cy={y(Number(days[lastIncome].income.runningJpy))} fill={INCOME_COLOR} r="4" stroke="#171717" strokeWidth="1.5" />}

        {active !== null && (
          <g>
            <line stroke="#adbaaf" strokeDasharray="3 4" x1={x(active)} x2={x(active)} y1={plotTop} y2={plotBottom} />
            {days[active].income.dayUnresolvedCount === 0 && <circle cx={x(active)} cy={y(Number(days[active].income.runningJpy))} fill="#ffffff" r="4" stroke="#171717" strokeWidth="2" />}
            {days[active].expense.dayUnresolvedCount === 0 && <circle cx={x(active)} cy={y(Number(days[active].expense.runningJpy))} fill="#ffffff" r="4" stroke="#171717" strokeWidth="2" />}
          </g>
        )}

        {tickIndexes.map((index, position) => (
          <text
            fill="#a3aaa6"
            fontSize="12"
            key={index}
            textAnchor={position === 0 ? "start" : index === lastIndex ? "end" : "middle"}
            x={x(index)}
            y={HEIGHT - 8}
          >
            {position === 0 ? `${shortMonth} ${index + 1}` : index + 1}
          </text>
        ))}
      </svg>

      <div aria-live="polite">
        {inspected !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-[220px] max-w-[70%] rounded-[10px] border border-[#414843] bg-[#101211] px-3 py-2 text-[12px] leading-5 text-ink shadow-[0_6px_20px_#0003]"
            style={{ left: inspectedRight ? inspectedLeft - 12 : inspectedLeft + 12, transform: inspectedRight ? "translateX(-100%)" : undefined }}
          >
            <p className="font-medium">{shortMonth} {inspected.day}{inspected.isToday ? " · today" : ""}</p>
            <p><span className="text-mint">Income to date</span> {runningText(inspected.income)}</p>
            <p><span className="text-[#dfb49f]">Expenses to date</span> {runningText(inspected.expense)}</p>
          </div>
        )}
      </div>
    </div>
  );
}
