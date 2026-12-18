"use client";

import Link from "next/link";
import { useState } from "react";
import { Amount, AmountVisibilityToggle } from "@/components/dashboard/amount-visibility";
import { TrackedAssetsLine } from "@/components/dashboard/tracked-assets-line";
import { formatMoney } from "@/lib/accounts/money";
import { formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import type { TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";
import { allocationBarWidths, type AllocationSegment, type TrackedAssetsView } from "@/lib/tracked-assets/conversion.ts";

const CARD = "flex h-full min-w-0 flex-col rounded-[12px] border border-border bg-surface p-4 sm:p-6";
const TITLE = "text-[19px] font-semibold leading-tight tracking-[-0.025em] text-ink";
// Allocation colours from the Faylo-Polished mockup.
const SEGMENT_COLORS = ["#81c6a3", "#448669", "#dfb49f"];
const OTHER_COLOR = "#909e98";
const WINDOW_DAYS = [7, 30, 90] as const;

function segmentColor(index: number, segment: AllocationSegment): string {
  return segment.kind === "other" ? OTHER_COLOR : SEGMENT_COLORS[index] ?? OTHER_COLOR;
}

function segmentName(segment: AllocationSegment): string {
  return segment.kind === "other" ? `Other (${segment.accountCount} ${segment.accountCount === 1 ? "account" : "accounts"})` : segment.name;
}

function signedPercent(percent: string): string {
  return percent.startsWith("-") ? `−${percent.slice(1)}%` : `+${percent}%`;
}

function ExclusionLine({ view }: { view: TrackedAssetsView }) {
  return (
    <p className="mt-2 text-[12px] leading-5 text-[#e2d2a3]">
      Excludes{" "}
      {view.exclusions.map((exclusion, index) => (
        <span key={exclusion.currencyCode}>
          {index > 0 && ", "}
          <Amount>{formatMoney(exclusion.nativeAmount, exclusion.currencyCode)}</Amount>
        </span>
      ))}
      {" "}· rate missing
    </p>
  );
}

function RateNotes({ view }: { view: TrackedAssetsView }) {
  const stale = view.rates.filter((rate) => rate.stale);
  if (stale.length === 0) return null;
  return (
    <p className="mt-2 text-[12px] leading-5 text-[#e2d2a3]">
      Stale rate: {stale.map((rate) => `${rate.currencyCode} from ${formatTransactionDate(rate.effectiveOn)}`).join(", ")}. Still used; more than 7 days old.
    </p>
  );
}

// The change figure sits directly under the total, with the period it covers.
function ChangeLine({ line }: { line: TrackedAssetLine }) {
  if (line.change === null) return null;
  const { jpy, percent } = line.change;
  const tone = jpy.startsWith("-") ? "text-[#dfb49f]" : jpy === "0" ? "text-muted" : "text-mint";
  return (
    <p className={`mt-1 text-[15px] font-medium tabular-nums ${tone}`}>
      <Amount>{formatSignedAmount(jpy, "JPY")}</Amount>
      {percent !== null && <span> <Amount>{`(${signedPercent(percent)})`}</Amount></span>}
      <span className="ml-2 text-[12px] font-normal text-muted">Past {line.days} days</span>
    </p>
  );
}

function PeriodTabs({ selected, onSelect }: { selected: number; onSelect: (days: number) => void }) {
  return (
    <div aria-label="Tracked assets period" className="inline-flex shrink-0 rounded-[10px] bg-raised p-0.5" role="group">
      {WINDOW_DAYS.map((days) => (
        <button
          aria-pressed={selected === days}
          className={`h-8 min-w-11 rounded-[8px] px-2.5 text-[12px] font-medium ${selected === days ? "bg-surface text-ink" : "text-muted hover:text-ink"}`}
          key={days}
          onClick={() => onSelect(days)}
          type="button"
        >
          {days}D
        </button>
      ))}
    </div>
  );
}

// lines: the 7D, 30D and 90D views (#70); null when the daily balance history is unavailable.
export function TrackedAssetsCard({ view, lines }: { view: TrackedAssetsView | null; lines: TrackedAssetLine[] | null }) {
  const [windowDays, setWindowDays] = useState<number>(30);
  const line = lines?.find((candidate) => candidate.days === windowDays) ?? lines?.[0] ?? null;
  // Bars are normalised over the segments shown; the table shares below stay over the converted total.
  const widths = view ? allocationBarWidths(view.allocation) : [];
  const hasTotal = view !== null && view.total.jpyValue !== null;

  return (
    <section aria-labelledby="tracked-assets-title" className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1">
          <h2 className={TITLE} id="tracked-assets-title">Tracked assets</h2>
          <AmountVisibilityToggle />
        </div>
        {lines !== null && hasTotal && <PeriodTabs onSelect={setWindowDays} selected={line?.days ?? 30} />}
      </div>
      {view === null ? (
        <p className="account-form-message mt-5" role="alert">Account balances are unavailable. Check the account balance projection migration.</p>
      ) : view.total.includedCount === 0 ? (
        <p className="mt-4 text-[13px] leading-5 text-muted">
          No included bank or cash accounts. <Link className="font-medium text-mint underline underline-offset-4" href="/accounts/new">Add an account</Link>
        </p>
      ) : (
        <>
          <p className="mt-4 flex items-baseline gap-2 text-[36px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink sm:text-[52px]">
            {view.total.jpyValue === null
              ? <span><span aria-hidden="true">—</span><span className="sr-only">Total unavailable</span></span>
              : <span data-testid="tracked-assets-total"><Amount>{formatMoney(view.total.jpyValue, "JPY")}</Amount></span>}
            <span className="text-[12px] font-medium text-muted">JPY</span>
          </p>
          {line !== null && <ChangeLine line={line} />}
          {view.isPartial && <ExclusionLine view={view} />}
          <RateNotes view={view} />
          {view.unavailableBalanceCount > 0 && (
            <p className="mt-2 text-[12px] leading-5 text-muted">
              {view.unavailableBalanceCount} included {view.unavailableBalanceCount === 1 ? "balance is" : "balances are"} unavailable; totals omit {view.unavailableBalanceCount === 1 ? "it" : "them"}.
            </p>
          )}
          {!hasTotal
            ? <p className="mt-4 text-[12px] leading-5 text-muted">Line not shown: no included balance has a rate yet.</p>
            : lines === null || line === null
              ? <p className="mt-4 text-[12px] leading-5 text-muted">Balance history is unavailable.</p>
              : <TrackedAssetsLine exclusions={view.exclusions} line={line} />}
          {view.allocation.length > 0 && (
            <>
              <div aria-hidden="true" className="mt-5 flex h-2 overflow-hidden rounded-full bg-raised">
                {view.allocation.map((segment, index) => (
                  <span
                    key={segment.kind === "account" ? segment.id : "other"}
                    style={{ width: `${widths[index]}%`, backgroundColor: segmentColor(index, segment) }}
                  />
                ))}
              </div>
              <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
                {view.allocation.map((segment, index) => (
                  <li className="min-w-0" key={segment.kind === "account" ? segment.id : "other"}>
                    <p className="flex min-w-0 items-center gap-2 text-[12px] text-muted">
                      <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: segmentColor(index, segment) }} />
                      <span className="truncate">{segmentName(segment)}</span>
                    </p>
                    <p className="mt-1 flex items-baseline justify-between gap-2 text-[15px] font-medium tabular-nums text-ink">
                      <Amount>{formatMoney(segment.jpyValue, "JPY")}</Amount>
                      <span className="text-[12px] font-normal text-muted"><Amount>{`${segment.sharePercent}%`}</Amount></span>
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <p className="mt-auto border-t border-border pt-3 text-[12px] leading-5 text-muted">
        {view && view.rates.length > 0 ? (
          <>
            Latest daily rates to JPY
            {view.rates.map((rate) => (
              <span className="whitespace-nowrap" key={rate.currencyCode}>
                {" · "}{rate.currencyCode} {formatTransactionDate(rate.effectiveOn)}{rate.stale ? " (stale)" : ""}
              </span>
            ))}
          </>
        ) : "Latest balances"}
      </p>
    </section>
  );
}
