"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Amount, useAmountsHidden } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import { cashFlowAxisTicks, dayUnresolvedNote, runningIncompleteNote, type CashFlowDay, type CashFlowSeriesValue } from "@/lib/dashboard/cash-flow";
import { formatShortDate } from "@/lib/dashboard/period-label";

// Daily running income and expenses for the Cash flow card. The SVG is decorative; the focusable group carries the
// accessible name and keyboard inspection, and the card's details table is the text alternative.
// A running total that leaves out an unresolved conversion is drawn dashed from its first unresolved day onward,
// and each unresolved day is a ring at the break in the line. Before any conversion has resolved a total is unknown,
// so nothing is drawn for it: the line starts at the first resolved amount, never at a zero.

const DEFAULT_WIDTH = 560;
const HEIGHT = 220;
const MARGIN = { top: 24, right: 14, bottom: 30, left: 60 };
const INCOME_COLOR = "var(--color-mint)";
const EXPENSE_COLOR = "var(--color-peach)";
const FLAG_COLOR = "var(--color-amber)";

type Kind = "income" | "expense";

// Four equal steps that cover rawStep, rounded up to a unit of about a twentieth of its magnitude (e.g. 150k, 300k).
function niceStep(rawStep: number): number {
  if (!(rawStep > 0)) return 1000;
  const unit = 5 * 10 ** (Math.floor(Math.log10(rawStep)) - 1);
  return Math.ceil(rawStep / unit) * unit;
}

function compactYen(value: number): string {
  const trimmed = (amount: number) => String(Number(amount.toFixed(1)));
  if (value === 0) return "¥0";
  if (value >= 1_000_000) return `¥${trimmed(value / 1_000_000)}M`;
  if (value >= 1_000) return `¥${trimmed(value / 1_000)}k`;
  return `¥${value}`;
}

// The running figure is an amount; the notes never contain one, so they stay visible while amounts are hidden.
function ReadoutValue({ value }: { value: CashFlowSeriesValue }) {
  const notes = [runningIncompleteNote(value), dayUnresolvedNote(value)].filter((note): note is string => note !== null);
  return (
    <>
      {value.runningJpy === null ? <span aria-hidden="true">—</span> : <Amount>{formatMoney(value.runningJpy, "JPY")}</Amount>}
      {notes.map((note) => <span key={note}> · {note}</span>)}
    </>
  );
}

export type CashFlowChartProps = {
  // Reported days (the running totals); the axis below runs over every day of the period.
  days: CashFlowDay[];
  periodDays: number;
  periodStartOn: string;
  periodEndOn: string;
  todayIndex: number | null;
  periodName: string;
};

export function CashFlowChart({ days, periodDays, periodEndOn, periodStartOn, todayIndex, periodName }: CashFlowChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [active, setActive] = useState<number | null>(null);
  const amountsHidden = useAmountsHidden();
  const hasDays = days.length > 0;

  // The container is only rendered when there are days, so observe again when that changes; otherwise a chart that
  // first mounts empty keeps the default width after its data arrives.
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const measured = Math.round(entries[0]?.contentRect.width ?? 0);
      if (measured > 0) setWidth(measured);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasDays]);

  if (days.length === 0) return null;

  // Data ends at the last reported day; the x-axis runs to the last day of the period.
  const lastIndex = days.length - 1;
  const axisLast = Math.max(periodDays - 1, lastIndex);
  const plotLeft = MARGIN.left;
  const plotRight = Math.max(plotLeft + 40, width - MARGIN.right);
  const plotTop = MARGIN.top;
  const plotBottom = HEIGHT - MARGIN.bottom;
  // Labels are fitted to the width the plot actually renders at, so a phone never gets the desktop label set.
  const axisTicks = cashFlowAxisTicks(periodStartOn, periodEndOn, plotRight - plotLeft);
  const largest = Math.max(0, ...days.flatMap((day) => [Number(day.income.runningJpy ?? 0), Number(day.expense.runningJpy ?? 0)]));
  const step = niceStep(largest / 4);
  const ceiling = step * 4;
  const x = (index: number) => (axisLast === 0 ? plotLeft : plotLeft + ((plotRight - plotLeft) * index) / axisLast);
  const y = (value: number) => plotBottom - ((plotBottom - plotTop) * value) / ceiling;
  const defaultIndex = todayIndex ?? lastIndex;

  // Segment i-1 -> i is left out when day i has its own unresolved conversion (the break). It is dashed once the
  // running total has been incomplete, so every later value stays visibly marked as not complete.
  const segments = (kind: Kind) => {
    let complete = "";
    let incomplete = "";
    for (let index = 1; index < days.length; index += 1) {
      const target = days[index][kind];
      const from = days[index - 1][kind];
      if (target.dayUnresolvedCount > 0 || target.runningJpy === null || from.runningJpy === null) continue;
      const segment = `M${x(index - 1).toFixed(1)} ${y(Number(from.runningJpy)).toFixed(1)} L${x(index).toFixed(1)} ${y(Number(target.runningJpy)).toFixed(1)} `;
      if (target.runningUnresolvedCount > 0) incomplete += segment;
      else complete += segment;
    }
    return { complete: complete.trim(), incomplete: incomplete.trim() };
  };

  // Days with a known running total: the end point is the last of these with no unresolved conversion of its own.
  const lastKnownIndex = (kind: Kind) => {
    for (let index = lastIndex; index >= 0; index -= 1) {
      if (days[index][kind].dayUnresolvedCount === 0 && days[index][kind].runningJpy !== null) return index;
    }
    return null;
  };
  // A ring marks an unresolved day only where the running total is known; before any resolution there is no point to ring.
  const unresolvedIndexes = (kind: Kind) => days.flatMap((day, index) => (
    day[kind].dayUnresolvedCount > 0 && day[kind].runningJpy !== null ? [index] : []
  ));

  const yTicks = [1, 2, 3, 4].map((multiple) => multiple * step);
  // Axis labels are SVG text, so while amounts are hidden they show the mask instead of a figure (or nothing).
  const axisLabel = (value: number) => (amountsHidden ? "••••" : compactYen(value));

  // Pointer and keyboard inspection only reach reported days.
  const indexAt = (clientX: number, left: number) => {
    const ratio = (clientX - left - plotLeft) / (plotRight - plotLeft);
    return Math.min(lastIndex, Math.max(0, Math.round(ratio * axisLast)));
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
  const expenseSegments = segments("expense");
  const incomeSegments = segments("income");

  return (
    <div
      aria-label={`Daily cash flow, ${periodName}. Use arrow keys to inspect days.`}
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
            <line stroke="var(--color-grid)" strokeDasharray="3 5" x1={plotLeft} x2={plotRight} y1={y(value)} y2={y(value)} />
            <text fill="var(--color-muted)" fontSize="12" textAnchor="end" x={plotLeft - 8} y={y(value) + 4}>{axisLabel(value)}</text>
          </g>
        ))}
        <line stroke="var(--color-axis)" x1={plotLeft} x2={plotRight} y1={plotBottom} y2={plotBottom} />
        <text fill="var(--color-muted)" fontSize="12" textAnchor="end" x={plotLeft - 8} y={plotBottom + 4}>{axisLabel(0)}</text>

        {todayIndex !== null && (
          <g>
            <line stroke="var(--color-ash)" strokeDasharray="3 4" x1={x(todayIndex)} x2={x(todayIndex)} y1={plotTop - 6} y2={plotBottom} />
            <text fill="var(--color-mist)" fontSize="12" fontWeight="500" textAnchor={todayIndex >= axisLast - 3 ? "end" : "middle"} x={x(todayIndex)} y={plotTop - 10}>Today</text>
          </g>
        )}

        <path d={expenseSegments.complete} fill="none" stroke={EXPENSE_COLOR} strokeLinecap="round" strokeWidth="2.45" />
        <path d={expenseSegments.incomplete} fill="none" opacity="0.7" stroke={EXPENSE_COLOR} strokeDasharray="5 4" strokeLinecap="round" strokeWidth="2.45" />
        <path d={incomeSegments.complete} fill="none" stroke={INCOME_COLOR} strokeLinecap="round" strokeWidth="2.45" />
        <path d={incomeSegments.incomplete} fill="none" opacity="0.7" stroke={INCOME_COLOR} strokeDasharray="5 4" strokeLinecap="round" strokeWidth="2.45" />

        {(["expense", "income"] as const).flatMap((kind) => unresolvedIndexes(kind).map((index) => (
          <circle
            cx={x(index)}
            cy={y(Number(days[index][kind].runningJpy))}
            fill="var(--color-surface)"
            key={`${kind}-flag-${index}`}
            r="4.5"
            stroke={FLAG_COLOR}
            strokeWidth="1.8"
          />
        )))}

        {lastExpense !== null && <circle cx={x(lastExpense)} cy={y(Number(days[lastExpense].expense.runningJpy))} fill={EXPENSE_COLOR} r="4" stroke="var(--color-surface)" strokeWidth="1.5" />}
        {lastIncome !== null && <circle cx={x(lastIncome)} cy={y(Number(days[lastIncome].income.runningJpy))} fill={INCOME_COLOR} r="4" stroke="var(--color-surface)" strokeWidth="1.5" />}

        {active !== null && (
          <g>
            <line stroke="var(--color-haze)" strokeDasharray="3 4" x1={x(active)} x2={x(active)} y1={plotTop} y2={plotBottom} />
            {days[active].income.dayUnresolvedCount === 0 && days[active].income.runningJpy !== null && <circle cx={x(active)} cy={y(Number(days[active].income.runningJpy))} fill="var(--color-white)" r="4" stroke="var(--color-surface)" strokeWidth="2" />}
            {days[active].expense.dayUnresolvedCount === 0 && days[active].expense.runningJpy !== null && <circle cx={x(active)} cy={y(Number(days[active].expense.runningJpy))} fill="var(--color-white)" r="4" stroke="var(--color-surface)" strokeWidth="2" />}
          </g>
        )}

        {axisTicks.map((tick, position) => (
          <text
            fill="var(--color-muted)"
            fontSize="12"
            key={tick.index}
            textAnchor={position === 0 ? "start" : tick.index === axisLast ? "end" : "middle"}
            x={x(tick.index)}
            y={HEIGHT - 8}
          >
            {tick.label}
          </text>
        ))}
      </svg>

      <div aria-live="polite">
        {inspected !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 w-[240px] max-w-[70%] rounded-[10px] border border-tooltip-border bg-tooltip px-3 py-2 text-[12px] leading-5 text-ink shadow-[0_6px_20px_#0003]"
            style={{ left: inspectedRight ? inspectedLeft - 12 : inspectedLeft + 12, transform: inspectedRight ? "translateX(-100%)" : undefined }}
          >
            <p className="font-medium">{formatShortDate(inspected.date)}{inspected.isToday ? " · today" : ""}</p>
            <p><span className="text-mint">Income to date</span> <ReadoutValue value={inspected.income} /></p>
            <p><span className="text-peach">Expenses to date</span> <ReadoutValue value={inspected.expense} /></p>
          </div>
        )}
      </div>
    </div>
  );
}
