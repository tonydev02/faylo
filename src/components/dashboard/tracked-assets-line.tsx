"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Amount } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import { formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import type { LinePoint, TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";

// Tracked assets line (R1.2, #70). A 7D/30D/90D view of the daily total at today's rates. The SVG is decorative: the
// focusable group carries the accessible name and arrow-key inspection, the live readout announces the inspected day,
// and the visually hidden table is the text alternative. Every amount renders through <Amount> so the eye toggle hides
// the chart readout, the axis labels, the change figure and the table values alike.

const DEFAULT_WIDTH = 480;
const HEIGHT = 120;
const PAD_X = 6;
const PAD_TOP = 16;
const PAD_BOTTOM = 6;
const LINE_COLOR = "#80c7a2";
const MARKER_COLOR = "#e2d2a3";
const INSPECT_COLOR = "#adbaaf";
const WINDOW_LABELS: Record<number, string> = { 7: "7D", 30: "30D", 90: "90D" };

const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function shortDate(date: string): string {
  return SHORT_DATE.format(new Date(`${date}T00:00:00Z`));
}

function signedPercent(percent: string): string {
  return percent.startsWith("-") ? `−${percent.slice(1)}%` : `+${percent}%`;
}

function changeTone(jpy: string): string {
  if (jpy.startsWith("-")) return "text-[#dfb49f]";
  return jpy === "0" ? "text-muted" : "text-mint";
}

export function TrackedAssetsLine({ lines }: { lines: TrackedAssetLine[] }) {
  const [windowDays, setWindowDays] = useState(30);
  const line = lines.find((candidate) => candidate.days === windowDays) ?? lines[0];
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

  if (!line) return null;

  const points: LinePoint[] = line.points;
  const lastIndex = points.length - 1;
  const values = points.map((point) => Number(point.jpyValue));
  const lowValue = Math.min(...values);
  const highValue = Math.max(...values);
  const domainLow = lowValue;
  const domainHigh = highValue === lowValue ? lowValue + 1 : highValue;
  const plotLeft = PAD_X;
  const plotRight = Math.max(plotLeft + 40, width - PAD_X);
  const x = (index: number) => (lastIndex === 0 ? plotLeft : plotLeft + ((plotRight - plotLeft) * index) / lastIndex);
  const y = (value: number) => HEIGHT - PAD_BOTTOM - ((HEIGHT - PAD_TOP - PAD_BOTTOM) * (value - domainLow)) / (domainHigh - domainLow);

  const path = values.map((value, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`).join(" ");
  const addedIndexes = line.added
    .map((entry) => ({ entry, index: points.findIndex((point) => point.date === entry.date) }))
    .filter((item) => item.index > 0);
  const addedNote = (index: number) => addedIndexes.some((item) => item.index === index);
  const inspectedIndex = active ?? lastIndex;
  const inspected = points[inspectedIndex];
  const midIndex = Math.floor(lastIndex / 2);

  const indexFromClientX = (clientX: number, left: number) => {
    const ratio = (clientX - left - plotLeft) / (plotRight - plotLeft);
    return Math.min(lastIndex, Math.max(0, Math.round(ratio * lastIndex)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = inspectedIndex;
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

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setActive(indexFromClientX(event.clientX, rect.left));
  };

  const change = line.change;
  const windowName = WINDOW_LABELS[line.days] ?? `${line.days}D`;

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {change === null ? (
            <p className="text-[12px] text-muted">Change unavailable</p>
          ) : (
            <p className={`text-[13px] font-medium tabular-nums ${changeTone(change.jpy)}`}>
              <Amount>{formatSignedAmount(change.jpy, "JPY")}</Amount>
              {change.percent !== null && <span> <Amount>{`(${signedPercent(change.percent)})`}</Amount></span>}
              <span className="ml-2 font-normal text-muted">Past {line.days} days</span>
            </p>
          )}
          <p className="text-[12px] leading-5 text-muted">Balances at today&apos;s rates</p>
        </div>
        <div aria-label="Tracked assets period" className="inline-flex rounded-[10px] bg-raised p-0.5" role="group">
          {lines.map((candidate) => (
            <button
              aria-pressed={candidate.days === line.days}
              className={`h-8 min-w-11 rounded-[8px] px-2.5 text-[12px] font-medium ${candidate.days === line.days ? "bg-surface text-ink" : "text-muted hover:text-ink"}`}
              key={candidate.days}
              onClick={() => {
                setWindowDays(candidate.days);
                setActive(null);
              }}
              type="button"
            >
              {WINDOW_LABELS[candidate.days] ?? `${candidate.days}D`}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <div aria-hidden="true" className="flex w-[84px] shrink-0 flex-col justify-between text-right text-[11px] leading-none tabular-nums text-muted" style={{ height: HEIGHT }}>
          <span><Amount>{formatMoney(points[values.indexOf(highValue)].jpyValue, "JPY")}</Amount></span>
          <span><Amount>{formatMoney(points[values.indexOf(lowValue)].jpyValue, "JPY")}</Amount></span>
        </div>
        <div className="relative min-w-0 flex-1" ref={containerRef}>
          <div
            aria-label={`Tracked assets balance by day, ${windowName}, at today's rates. Use arrow keys to inspect days.`}
            className="relative min-w-0 rounded-[8px] outline-none focus-visible:outline-2 focus-visible:outline-mint focus-visible:outline-offset-4"
            onBlur={() => setActive(null)}
            onKeyDown={onKeyDown}
            onPointerLeave={(event) => {
              if (event.pointerType === "mouse") setActive(null);
            }}
            onPointerMove={onPointerMove}
            role="group"
            tabIndex={0}
          >
            <svg aria-hidden="true" className="block h-auto max-w-full overflow-visible" focusable="false" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} width={width}>
              {addedIndexes.map(({ index }) => (
                <g key={`added-${index}`}>
                  <line stroke={MARKER_COLOR} strokeDasharray="3 4" x1={x(index)} x2={x(index)} y1={PAD_TOP - 6} y2={HEIGHT - PAD_BOTTOM} />
                  <text fill={MARKER_COLOR} fontSize="11" textAnchor={index > lastIndex / 2 ? "end" : "start"} x={x(index) + (index > lastIndex / 2 ? -4 : 4)} y={PAD_TOP - 8}>Account added</text>
                </g>
              ))}
              <path d={path} fill="none" stroke={LINE_COLOR} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
              <circle cx={x(lastIndex)} cy={y(values[lastIndex])} fill={LINE_COLOR} r="3.5" stroke="#171717" strokeWidth="1.5" />
              {active !== null && (
                <g>
                  <line stroke={INSPECT_COLOR} strokeDasharray="3 4" x1={x(active)} x2={x(active)} y1={PAD_TOP} y2={HEIGHT - PAD_BOTTOM} />
                  <circle cx={x(active)} cy={y(values[active])} fill="#ffffff" r="3.5" stroke="#171717" strokeWidth="2" />
                </g>
              )}
            </svg>
          </div>
          <div aria-hidden="true" className="mt-2 flex justify-between text-[11px] leading-none text-muted">
            <span>{shortDate(points[0].date)}</span>
            <span>{shortDate(points[midIndex].date)}</span>
            <span>{shortDate(points[lastIndex].date)}</span>
          </div>
        </div>
      </div>

      <p aria-live="polite" className="mt-2 min-h-5 text-[12px] leading-5 text-muted">
        <span className="text-ink">{formatTransactionDate(inspected.date)}</span>{" "}
        <Amount>{formatMoney(inspected.jpyValue, "JPY")}</Amount>
        {addedNote(inspectedIndex) && <span className="text-[#e2d2a3]"> · Account added</span>}
      </p>

      <table className="sr-only">
        <caption>Tracked assets by day, {windowName}, at today&apos;s rates</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Total (JPY)</th>
            <th scope="col">Note</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point, index) => (
            <tr key={point.date}>
              <td>{formatTransactionDate(point.date)}</td>
              <td><Amount>{formatMoney(point.jpyValue, "JPY")}</Amount></td>
              <td>{addedNote(index) ? "Account added" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
