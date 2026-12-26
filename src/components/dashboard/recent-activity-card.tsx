import Link from "next/link";
import { Icon } from "@/components/shell/icons";
import { formatMoney } from "@/lib/accounts/money";
import { Amount } from "@/components/dashboard/amount-visibility";
import { activityDateLabel } from "@/lib/dashboard/presentation";
import { NO_RATE_AVAILABLE, RATE_MISSING, RATE_PENDING } from "@/lib/missing-rate-labels";
import { formatSignedAmount, formatTransactionAmount } from "@/lib/transactions/presentation";
import type { TransactionRecord } from "@/lib/transactions/repository";
import { CARD, EMPTY_BOX, TITLE } from "@/components/dashboard/card-chrome";

const RECENT_LIMIT = 5;

function recentTitle(record: TransactionRecord): string {
  if (record.kind === "transfer") {
    const [source, destination] = record.accountMovements;
    return source && destination ? `${source.accountName} → ${destination.accountName}` : "Own-account transfer";
  }
  if (record.kind === "balance_adjustment") return "Balance adjustment";
  return record.merchant ?? record.categoryName;
}

// Second label in the "date · category" line. Transfers and adjustments have no category, so they name their kind or account.
function recentCategory(record: TransactionRecord): string {
  if (record.kind === "transfer") return "Transfer";
  if (record.kind === "balance_adjustment") return record.accountMovements[0]?.accountName ?? "Tracked account";
  return record.categoryName;
}

function recentAmounts(record: TransactionRecord): string[] {
  if (record.kind === "transfer") return record.accountMovements.map((movement) => formatSignedAmount(movement.amount, movement.currencyCode));
  if (record.amount === null || record.currencyCode === null) return ["Account movement"];
  return [formatTransactionAmount(record.amount, record.currencyCode, record.kind)];
}

type FxState = "resolved" | "pending" | "missing";

// JPY reference state for income and expenses in a foreign currency; null for everything else.
function recentFxState(record: TransactionRecord, today: string): FxState | null {
  if ((record.kind !== "income" && record.kind !== "expense") || !record.currencyCode || record.currencyCode === "JPY") return null;
  if (record.reportingFx?.status === "resolved" && record.reportingFx.convertedAmountJpy !== null) return "resolved";
  if (record.occurredOn > today) return "pending";
  return "missing";
}

function recentReportingFx(record: TransactionRecord, today: string): string | null {
  const state = recentFxState(record, today);
  if (state === "resolved" && record.reportingFx?.convertedAmountJpy) return `JPY reference · ${formatMoney(record.reportingFx.convertedAmountJpy, "JPY")}`;
  if (state === "pending") return `${RATE_PENDING} until its economic date`;
  if (state === "missing" && record.reportingFx?.status === "unavailable") return `${NO_RATE_AVAILABLE} · no eligible historical rate`;
  if (state === "missing") return `${RATE_MISSING} · open transaction for details`;
  return null;
}

// Short marker for phones, where the full note is hidden. Resolved amounts get no marker.
function recentFxMarker(record: TransactionRecord, today: string): string | null {
  const state = recentFxState(record, today);
  if (state === "pending") return RATE_PENDING;
  if (state === "missing" && record.reportingFx?.status === "unavailable") return NO_RATE_AVAILABLE;
  if (state === "missing") return RATE_MISSING;
  return null;
}

// No category icon exists in the data model yet, so the icon follows the transaction kind.
function ActivityTile({ record }: { record: TransactionRecord }) {
  if (record.kind === "income") {
    return (
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[11px] bg-chip-mint text-mint">
        <svg className="size-[18px]" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24"><path d="M17 7 7 17M7 9v8h8" /></svg>
      </span>
    );
  }
  // Transfers, adjustments and card settlements move money between tracked accounts; they are not spending.
  const isMove = record.kind === "transfer" || record.kind === "balance_adjustment" || record.kind === "card_settlement";
  return (
    <span aria-hidden="true" className={`flex size-10 shrink-0 items-center justify-center rounded-[11px] ${isMove ? "bg-chip-neutral text-chip-neutral-ink" : "bg-chip-sage text-chip-sage-ink"}`}>
      <Icon className="size-[18px]" name={isMove ? "transfer" : "categories"} />
    </span>
  );
}

export function RecentActivityCard({
  recentFxToday,
  recentTransactions,
}: {
  recentFxToday: string;
  recentTransactions: TransactionRecord[] | null;
}) {
  const recent = recentTransactions?.slice(0, RECENT_LIMIT) ?? [];
  return (
    <section aria-labelledby="recent-activity-title" className={CARD}>
      <div className="flex items-start justify-between gap-4">
        <h2 className={TITLE} id="recent-activity-title">Recent activity</h2>
        <Link className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-mint" href="/transactions">View all<Icon className="size-4" name="arrow" /></Link>
      </div>
      {recentTransactions === null ? (
        <p className="account-form-message mt-5" role="alert">Recent activity is unavailable. Try reloading the transaction history.</p>
      ) : recent.length === 0 ? (
        <div className={`mt-5 ${EMPTY_BOX} py-8 text-center`}>
          <p className="text-[13px] text-muted">No posted activity yet. <Link className="font-medium text-mint underline underline-offset-4" href="/transactions/new">Add transaction</Link></p>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {recent.map((record) => {
            const amounts = recentAmounts(record);
            const reportingFx = recentReportingFx(record, recentFxToday);
            const fxMarker = recentFxMarker(record, recentFxToday);
            const fxState = recentFxState(record, recentFxToday);
            // Account movements and resolved JPY references are money; the "Account movement" placeholder is not.
            const hasMoney = record.kind === "transfer" || (record.amount !== null && record.currencyCode !== null);
            return (
              <li key={record.id}>
                <Link className="flex min-h-[66px] items-center justify-between gap-3 rounded-xl py-3 transition-colors hover:bg-canvas/70" href={`/transactions/${record.id}`}>
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <ActivityTile record={record} />
                    <span className="min-w-0">
                      <span className="block break-words text-[14px] font-medium leading-5 text-ink">{recentTitle(record)}</span>
                      <span className="mt-0.5 block break-words text-[12px] leading-4 text-muted">{activityDateLabel(record.occurredOn, recentFxToday)} · {recentCategory(record)}{fxMarker && <span className="text-amber sm:hidden"> · {fxMarker}</span>}</span>
                      {reportingFx && (fxState === "resolved"
                        ? <Amount className="mt-1 hidden break-words text-[10px] leading-4 text-muted sm:block">{reportingFx}</Amount>
                        : <span className="mt-1 hidden break-words text-[10px] leading-4 text-amber sm:block">{reportingFx}</span>)}
                    </span>
                  </span>
                  <span className={record.kind === "income" ? "shrink-0 text-right text-[15px] font-semibold tabular-nums text-mint" : "shrink-0 text-right text-[15px] font-semibold tabular-nums text-ink"}>
                    {amounts.map((amount, index) => hasMoney
                      ? <Amount className="block whitespace-nowrap" key={`${record.id}-${index}`}>{amount}</Amount>
                      : <span className="block whitespace-nowrap" key={`${record.id}-${index}`}>{amount}</span>)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
