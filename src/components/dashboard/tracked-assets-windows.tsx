"use client";

import { useState, type ReactNode } from "react";
import { Amount } from "@/components/dashboard/amount-visibility";
import { TrackedAssetsLine } from "@/components/dashboard/tracked-assets-line";
import { formatSignedAmount } from "@/lib/transactions/presentation";
import type { TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";
import type { TrackedAssetsView } from "@/lib/tracked-assets/conversion.ts";

// The only interactive part of the Tracked assets card (#70): the 7D/30D/90D choice, the change figure and the chart.
// Everything else is rendered on the server and passed in as slots, so TrackedAssetsCard stays a server component.

const WINDOW_DAYS = [7, 30, 90] as const;

function signedPercent(percent: string): string {
  return percent.startsWith("-") ? `−${percent.slice(1)}%` : `+${percent}%`;
}

function ChangeLine({ line }: { line: TrackedAssetLine }) {
  if (line.change === null) return null;
  const { jpy, percent } = line.change;
  const tone = jpy.startsWith("-") ? "text-peach" : jpy === "0" ? "text-muted" : "text-mint";
  return (
    <p className={`mt-1 text-[15px] font-medium tabular-nums ${tone}`}>
      <Amount>{formatSignedAmount(jpy, "JPY")}</Amount>
      {percent !== null && <span> <Amount>{`(${signedPercent(percent)})`}</Amount></span>}
      <span className="ml-2 text-[12px] font-normal text-muted">Past {line.days} days</span>
    </p>
  );
}

export function TrackedAssetsWindows({ title, lines, exclusions, total, notes, allocation }: {
  title: ReactNode;
  lines: TrackedAssetLine[];
  exclusions: TrackedAssetsView["exclusions"];
  total: ReactNode;
  notes: ReactNode;
  allocation: ReactNode;
}) {
  const [windowDays, setWindowDays] = useState<number>(30);
  const line = lines.find((candidate) => candidate.days === windowDays) ?? lines[0];

  return (
    <>
      <div className="relative flex items-start justify-between gap-3">
        {title}
        <div aria-label="Estimated net worth period" className="inline-flex shrink-0 rounded-[10px] bg-raised p-0.5" role="group">
          {WINDOW_DAYS.map((days) => (
            <button
              aria-pressed={line.days === days}
              className={`h-11 min-w-10 rounded-[8px] sm:h-8 px-2 text-[12px] font-medium ${line.days === days ? "bg-surface text-ink" : "text-muted hover:text-ink"}`}
              key={days}
              onClick={() => setWindowDays(days)}
              type="button"
            >
              {days}D
            </button>
          ))}
        </div>
      </div>
      {total}
      <ChangeLine line={line} />
      <p className="mt-1 text-[12px] leading-5 text-muted">Balances at today&apos;s rates</p>
      {notes}
      <TrackedAssetsLine exclusions={exclusions} line={line} />
      {allocation}
    </>
  );
}
