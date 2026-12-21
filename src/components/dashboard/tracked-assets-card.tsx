import Link from "next/link";
import type { ReactNode } from "react";
import { Amount, AmountVisibilityToggle } from "@/components/dashboard/amount-visibility";
import { NetWorthNotes } from "@/components/dashboard/net-worth-notes";
import { TrackedAssetsWindows } from "@/components/dashboard/tracked-assets-windows";
import { formatMoney } from "@/lib/accounts/money";
import { formatTransactionDate } from "@/lib/transactions/presentation";
import type { TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";
import { allocationBarWidths, type AllocationSegment, type TrackedAssetsView } from "@/lib/tracked-assets/conversion.ts";

const CARD = "flex h-full min-w-0 flex-col rounded-[12px] border border-border bg-surface p-4 sm:p-6";
const TITLE = "text-[19px] font-semibold leading-tight tracking-[-0.025em] text-ink";
// Allocation colours from the Faylo-Polished mockup.
const SEGMENT_COLORS = ["var(--color-mint)", "var(--color-moss)", "var(--color-peach)"];
const OTHER_COLOR = "var(--color-slate)";

function segmentColor(index: number, segment: AllocationSegment): string {
  return segment.kind === "other" ? OTHER_COLOR : SEGMENT_COLORS[index] ?? OTHER_COLOR;
}

function segmentName(segment: AllocationSegment): string {
  return segment.kind === "other" ? `Other (${segment.accountCount} ${segment.accountCount === 1 ? "account" : "accounts"})` : segment.name;
}

function ExclusionLine({ view }: { view: TrackedAssetsView }) {
  return (
    <p className="mt-2 text-[12px] leading-5 text-amber">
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

// Longer explanations sit behind one Details control (design-system.md); the footer and Rate details carry the stale marker.
function NoteDetails({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <details className="mt-2 text-[12px] leading-5 text-muted">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-mint underline underline-offset-4">Details</summary>
      <div className="mt-1 grid gap-1">
        {notes.map((note) => <p key={note}>{note}</p>)}
      </div>
    </details>
  );
}

// lines: the 7D, 30D and 90D views (#70); null when the daily balance history is unavailable.
export function TrackedAssetsCard({ view, lines }: { view: TrackedAssetsView | null; lines: TrackedAssetLine[] | null }) {
  // Bars are normalised over the segments shown; the table shares below stay over the converted total.
  const widths = view ? allocationBarWidths(view.allocation) : [];
  const hasTotal = view !== null && view.total.jpyValue !== null && !view.investmentsUnavailable;
  const title = (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <h2 className={`${TITLE} sm:whitespace-nowrap`} id="tracked-assets-title">Estimated net worth</h2>
      <NetWorthNotes notes={view ? view.notes.map((note) => note.text) : []} />
      <AmountVisibilityToggle />
    </div>
  );

  let body: ReactNode;
  if (view === null) {
    body = (
      <>
        <div className="relative flex items-start justify-between gap-3">{title}</div>
        <p className="account-form-message mt-5" role="alert">Account balances are unavailable. Check the account balance projection migration.</p>
      </>
    );
  } else if (view.total.includedCount === 0) {
    body = (
      <>
        <div className="relative flex items-start justify-between gap-3">{title}</div>
        <p className="mt-4 text-[13px] leading-5 text-muted">
          No accounts are included in net worth. <Link className="font-medium text-mint underline underline-offset-4" href="/accounts/new">Add an account</Link>
        </p>
      </>
    );
  } else {
    // When the investment values cannot be read, no total is shown rather than one that leaves investments out (#108).
    const total = view.investmentsUnavailable ? (
      <p className="account-form-message mt-4" role="alert">Investment values are unavailable, so the total is not shown. Try reloading the Dashboard.</p>
    ) : (
      <p className="mt-4 flex items-baseline gap-2 text-[36px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink sm:text-[52px]">
        {view.total.jpyValue === null
          ? <span><span aria-hidden="true">—</span><span className="sr-only">Total unavailable</span></span>
          : <span data-testid="tracked-assets-total"><Amount>{formatMoney(view.total.jpyValue, "JPY")}</Amount></span>}
        <span className="text-[12px] font-medium text-muted">JPY</span>
      </p>
    );
    const chartAvailable = hasTotal && lines !== null && lines.length > 0;
    const detailNotes = [
      ...(view.unavailableBalanceCount > 0
        ? [`${view.unavailableBalanceCount} included ${view.unavailableBalanceCount === 1 ? "balance is" : "balances are"} unavailable; totals omit ${view.unavailableBalanceCount === 1 ? "it" : "them"}.`]
        : []),
      ...(chartAvailable ? [] : [view.investmentsUnavailable
        ? "The line is not shown while investment values are unavailable."
        : hasTotal ? "Balance history is unavailable." : "Line not shown: no included balance has a rate yet."]),
    ];
    const notes = (
      <>
        {view.isPartial && <ExclusionLine view={view} />}
        <NoteDetails notes={detailNotes} />
      </>
    );
    const allocation = view.allocation.length > 0 ? (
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
              <div className="mt-1 flex items-baseline justify-between gap-2 lg:block">
                <p className="min-w-0 text-[15px] font-medium tabular-nums text-ink"><Amount>{formatMoney(segment.jpyValue, "JPY")}</Amount></p>
                <p className="shrink-0 text-[12px] font-normal tabular-nums text-muted"><Amount>{`${segment.sharePercent}%`}</Amount></p>
              </div>
            </li>
          ))}
        </ul>
      </>
    ) : null;

    body = chartAvailable
      ? <TrackedAssetsWindows allocation={allocation} exclusions={view.exclusions} lines={lines} notes={notes} title={title} total={total} />
      : (
        <>
          <div className="relative flex items-start justify-between gap-3">{title}</div>
          {total}
          {notes}
          {allocation}
        </>
      );
  }

  return (
    <section aria-labelledby="tracked-assets-title" className={CARD}>
      {body}
      <p className="mt-auto border-t border-border pt-3 text-[12px] leading-5 text-muted">
        {view && view.rates.length > 0 ? (
          <>
            Latest daily rates to JPY
            {view.rates.map((rate) => (
              <span className="whitespace-nowrap" key={rate.currencyCode}>
                {" · "}{rate.currencyCode} {formatTransactionDate(rate.effectiveOn)}{rate.stale ? " (stale rate)" : ""}
              </span>
            ))}
          </>
        ) : "Latest balances"}
      </p>
    </section>
  );
}
