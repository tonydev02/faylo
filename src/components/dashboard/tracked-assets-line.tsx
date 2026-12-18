"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Amount } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import { formatTransactionDate } from "@/lib/transactions/presentation";
import { markerDates, type TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";
import { smoothLinePath } from "@/lib/tracked-assets/chart-path.ts";
import type { TrackedAssetsView } from "@/lib/tracked-assets/conversion.ts";

// Tracked assets line (R1.2, #70). The chart is full width and coloured by the direction of the change. The SVG is
// decorative. The focusable group carries the accessible name and keyboard inspection, and the table is the text
// alternative. Two states: `hover` follows the mouse for a visual cursor only, while `cursor` (keyboard, a tap or a
// click, and focus) drives the readout and the live region, so the screen reader is not told every pointer move.
// Every amount renders through <Amount>, including the readout and the table. Aria labels carry currency codes only.

const DEFAULT_WIDTH = 560;
const HEIGHT = 120;
const PAD_X = 6;
const PAD_TOP = 18;
const PAD_BOTTOM = 6;
const UP_COLOR = "#80c7a2";
const DOWN_COLOR = "#dfb49f";
const MARKER_COLOR = "#e2d2a3";
const INSPECT_COLOR = "#adbaaf";

const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function shortDate(date: string): string {
  return SHORT_DATE.format(new Date(`${date}T00:00:00Z`));
}

export function TrackedAssetsLine({ line, exclusions }: { line: TrackedAssetLine; exclusions: TrackedAssetsView["exclusions"] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [cursor, setCursor] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);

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

  const points = line.points;
  if (points.length === 0) {
    return <p className="mt-4 text-[12px] leading-5 text-muted">No balance history in this window.</p>;
  }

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
  const path = smoothLinePath(values.map((value, index) => ({ x: x(index), y: y(value) })));

  const falling = line.change !== null && line.change.jpy.startsWith("-");
  const lineColor = falling ? DOWN_COLOR : UP_COLOR;
  const markerIndexes = markerDates(line).map((date) => points.findIndex((point) => point.date === date)).filter((index) => index >= 0);
  const markerSet = new Set(markerIndexes);
  const visualIndex = hover ?? cursor;
  const midIndex = Math.floor(lastIndex / 2);
  const windowName = `${line.days}D`;
  const excludedCodes = exclusions.map((exclusion) => exclusion.currencyCode).join(", ");
  const label = `Tracked assets balance by day, ${windowName}, at today's rates${excludedCodes ? `, excludes ${excludedCodes} (rate missing)` : ""}. Use arrow keys to inspect days.`;

  const indexFromClientX = (clientX: number, left: number) => {
    const ratio = (clientX - left - plotLeft) / (plotRight - plotLeft);
    return Math.min(lastIndex, Math.max(0, Math.round(ratio * lastIndex)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = cursor ?? lastIndex;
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
    setCursor(next);
  };

  // Mouse movement only moves the visual cursor. A tap or a click is a discrete step and sets the inspected day.
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    setHover(indexFromClientX(event.clientX, event.currentTarget.getBoundingClientRect().left));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    setCursor(indexFromClientX(event.clientX, event.currentTarget.getBoundingClientRect().left));
  };

  const inspected = cursor === null ? null : points[cursor];

  return (
    <div className="mt-4">
      <div
        aria-label={label}
        className="relative w-full min-w-0 touch-pan-y rounded-[8px] outline-none focus-visible:outline-2 focus-visible:outline-mint focus-visible:outline-offset-4"
        onBlur={() => {
          setCursor(null);
          setHover(null);
        }}
        onFocus={() => setCursor((current) => current ?? lastIndex)}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setHover(null);
        }}
        onPointerMove={onPointerMove}
        ref={containerRef}
        role="group"
        tabIndex={0}
      >
        <svg aria-hidden="true" className="block h-auto max-w-full overflow-visible" focusable="false" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} width={width}>
          {markerIndexes.map((index) => (
            <g key={`added-${index}`}>
              <line stroke={MARKER_COLOR} strokeDasharray="3 4" x1={x(index)} x2={x(index)} y1={PAD_TOP - 6} y2={HEIGHT - PAD_BOTTOM} />
              <text fill={MARKER_COLOR} fontSize="11" textAnchor={index > midIndex ? "end" : "start"} x={x(index) + (index > midIndex ? -4 : 4)} y={PAD_TOP - 8}>Account added</text>
            </g>
          ))}
          <path d={path} fill="none" stroke={lineColor} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
          <circle cx={x(lastIndex)} cy={y(values[lastIndex])} fill={lineColor} r="3.5" stroke="#171717" strokeWidth="1.5" />
          {visualIndex !== null && (
            <g>
              <line stroke={INSPECT_COLOR} strokeDasharray="3 4" x1={x(visualIndex)} x2={x(visualIndex)} y1={PAD_TOP} y2={HEIGHT - PAD_BOTTOM} />
              <circle cx={x(visualIndex)} cy={y(values[visualIndex])} fill="#ffffff" r="3.5" stroke="#171717" strokeWidth="2" />
            </g>
          )}
        </svg>
      </div>

      <div aria-hidden="true" className="mt-2 flex justify-between text-[11px] leading-none text-muted">
        <span>{shortDate(points[0].date)}</span>
        <span>{shortDate(points[midIndex].date)}</span>
        <span>{shortDate(points[lastIndex].date)}</span>
      </div>

      {/* The readout and the live region carry the inspected day only while the user is inspecting. */}
      <p aria-live="polite" className="mt-2 min-h-5 text-[12px] leading-5 text-muted">
        {inspected !== null && (
          <>
            <span className="text-ink">{formatTransactionDate(inspected.date)}</span>{" "}
            <Amount>{formatMoney(inspected.jpyValue, "JPY")}</Amount>
            {markerSet.has(cursor ?? -1) && <span className="text-[#e2d2a3]"> · Account added</span>}
          </>
        )}
      </p>

      {exclusions.length > 0 && (
        <p className="mt-2 text-[12px] leading-5 text-[#e2d2a3]">
          Excludes{" "}
          {exclusions.map((exclusion, index) => (
            <span key={exclusion.currencyCode}>
              {index > 0 && ", "}
              <Amount>{formatMoney(exclusion.nativeAmount, exclusion.currencyCode)}</Amount>
            </span>
          ))}
          {" "}· rate missing
        </p>
      )}

      <table className="sr-only">
        <caption>Tracked assets by day, {windowName}, at today&apos;s rates{excludedCodes ? `, excludes ${excludedCodes} (rate missing)` : ""}</caption>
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
              <td>{markerSet.has(index) ? "Account added" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
