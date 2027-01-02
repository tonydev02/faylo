import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { Amount, AmountVisibilityRoot } from "@/components/dashboard/amount-visibility";
import { PeriodControl } from "@/components/period-control";
import { TrackedAssetsCard } from "@/components/dashboard/tracked-assets-card";
import { AccountShareBar } from "@/components/dashboard/account-share-bar";
import { formatEffectiveBalance, formatOpeningDate } from "@/lib/accounts/presentation";
import { formatMoney } from "@/lib/accounts/money";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { InvestmentAccountState } from "@/lib/investments/repository";
import { investmentGroupGainFor, type AccountGain, type GainAmount } from "@/lib/investments/gain";
import { goldAddPriceHref, goldGramsLabel } from "@/lib/gold/summary";
import { AddPriceGainLine, DashboardGainLine } from "@/components/investments/gain-text";
import { previousMonthStart, sumByCurrency } from "@/lib/dashboard/presentation";
import { periodCashFlow, rowsForMonth } from "@/lib/dashboard/period-totals";
import { periodLabel, periodRangeText } from "@/lib/dashboard/period-label";
import { monthlyCardComparison, type ComparisonLine, type MonthlyCardComparison } from "@/lib/dashboard/period-comparison";
import type { DailyAllowance } from "@/lib/dashboard/daily-allowance";
import type { AllowanceAccountsView } from "@/lib/dashboard/allowance-accounts";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import type { MonthlyCategoryRollupRow } from "@/lib/categories/rollup";
import type { MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import { CashFlowCard } from "@/components/dashboard/cash-flow-card";
import type { DailyCashFlowRow } from "@/lib/dashboard/cash-flow";
import { formatRecordingTime, formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import type { ListCategory } from "@/lib/transactions/list-rows";
import type { TransactionRecord } from "@/lib/transactions/repository";
import type { TrackedAssetsView } from "@/lib/tracked-assets/conversion.ts";
import type { TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";
import { buildAccountTableGroups, formatRateDecimal, type AccountTableGroup, type AccountTableRow } from "@/lib/tracked-assets/account-table.ts";
import type { MarketStripView } from "@/lib/market/strip-view.ts";
import { BudgetProgressCard } from "@/components/dashboard/budget-progress-card";
import { DailyAllowanceCard } from "@/components/dashboard/daily-allowance-card";
import { CARD, EMPTY_BOX, LINK_ACTION, TITLE } from "@/components/dashboard/card-chrome";
import { MarketStripSlot } from "@/components/dashboard/market-strip";
import { RecentActivityCard } from "@/components/dashboard/recent-activity-card";
import { SpendingByCategoryCard } from "@/components/dashboard/spending-by-category-card";

export type DashboardViewProps = {
  // The per-device amount preference, read from its cookie on the server so the first paint is already hidden.
  amountsHidden: boolean;
  email: string | null;
  // The selected reporting period (#101); null when unavailable.
  period: ReportingPeriod | null;
  // The earliest period the period control reaches (#196); null when the owner's history could not be read.
  earliestKey: string | null;
  // The owner's period start day (#196 note); null when the settings could not be read.
  periodStartDay: number | null;
  // The query parameters the period control keeps when the period changes.
  keptParams: Record<string, string>;
  currentPeriodKey: string | null;
  today: string;
  timezone: string;
  // The market strip (#272), or its promise while the prices are still on their way.
  marketStrip: MarketStripView | Promise<MarketStripView>;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  dailyCashFlow: DailyCashFlowRow[] | null;
  // Currencies with an unresolved conversion this month: [] when none (or not needed), null when unavailable.
  unresolvedCurrencies: string[] | null;
  categoryRows: MonthlyCategoryRollupRow[] | null;
  // Whether the category setup has run (#201): parents with links, else the flat cards.
  twoLayer: boolean;
  accounts: TrackedAccount[] | null;
  // The Daily allowance card (#279); null when a past period is shown, which has no such card.
  dailyAllowance: DailyAllowance | null;
  // The accounts the card's Edit panel lists (#296); null unless the card is ready and both reads worked.
  allowanceAccounts: AllowanceAccountsView | null;
  // Estimated net worth view (#68, investments #108); null when account balances are unavailable.
  trackedAssets: TrackedAssetsView | null;
  // Investment values (#107): null when the value read failed. Used for the excluded investment accounts only.
  investments: InvestmentAccountState[] | null;
  // Investment gain (#109) per investment account; null when the cost entries could not be read, so no gain is shown.
  investmentGains: Map<string, AccountGain> | null;
  // Tracked Assets line for 7D, 30D and 90D (#70); null when the daily history is unavailable.
  trackedLines: TrackedAssetLine[] | null;
  recentTransactions: TransactionRecord[] | null;
  // The owner's categories for the Recent activity tiles (#195, P-016); empty when the read failed.
  recentCategories: Map<string, ListCategory>;
  recentFxToday: string;
};

type DetailLine = { key: string; content: ReactNode };

// Posted income and spending in original currencies, for the Details note. JPY is already the card's basis.
function originalCurrencyLines(incomeRows: MonthlyDashboardTotal[], expenseRows: MonthlyDashboardTotal[]): DetailLine[] {
  const income = sumByCurrency(incomeRows.flatMap((row) => row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : []));
  const expense = sumByCurrency(expenseRows.flatMap((row) => row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : []));
  const currencies = [...new Set([...income, ...expense].map((entry) => entry.currencyCode))].filter((code) => code !== "JPY").sort();
  return currencies.map((code) => {
    const incomeAmount = income.find((entry) => entry.currencyCode === code)?.amount;
    const expenseAmount = expense.find((entry) => entry.currencyCode === code)?.amount;
    return {
      key: code,
      content: <>
        {code} · income {incomeAmount ? <Amount>{formatMoney(incomeAmount, code)}</Amount> : "—"} · spending {expenseAmount ? <Amount>{formatMoney(expenseAmount, code)}</Amount> : "—"}
      </>,
    };
  });
}

// The Monthly summary (#196): the period control, the exact range under the title, Income and Expenses as plain rows,
// one Income spent bar and the change against the previous period in the free space. Every figure comes from
// periodCashFlow, the same function the Transactions totals read.
function MonthlySummaryCard({
  currentPeriodKey,
  earliestKey,
  keptParams,
  periodStartDay,
  period,
  timezone,
  today,
  totals,
  unresolvedCurrencies,
}: {
  currentPeriodKey: string | null;
  earliestKey: string | null;
  keptParams: Record<string, string>;
  periodStartDay: number | null;
  period: ReportingPeriod | null;
  timezone: string;
  today: string;
  totals: MonthlyDashboardTotal[] | null;
  unresolvedCurrencies: string[] | null;
}) {
  const picker = period !== null && currentPeriodKey !== null
    ? <PeriodControl align="end" currentKey={currentPeriodKey} futureMonths="closed" earliestKey={earliestKey ?? currentPeriodKey} keptParams={keptParams} param="month" pathname="/" periodStartDay={periodStartDay} selectedBounds={period} selectedKey={period.periodKey} />
    : null;
  const heading = <h2 className={TITLE} id="monthly-summary-title">Monthly summary</h2>;
  if (period === null || totals === null || currentPeriodKey === null) {
    return (
      <section aria-labelledby="monthly-summary-title" className={`${CARD} gap-4`}>
        <div className="period-row flex flex-wrap items-center justify-between gap-3">{heading}{picker}</div>
        <p className="account-form-message" role="alert">Monthly totals could not be loaded. Try reloading the Dashboard.</p>
      </section>
    );
  }

  const periodKey = period.periodKey;
  const isCurrent = periodKey === currentPeriodKey;
  // A period is completed the day after its end date.
  const completed = period.endOn < today;
  const incomeRows = rowsForMonth(totals, periodKey, "income");
  const expenseRows = rowsForMonth(totals, periodKey, "expense");
  const { income: incomeSummary, expense: expenseSummary, summary } = periodCashFlow(totals, periodKey);
  const coverage = (expenseSummary ?? incomeSummary)?.coverageStatus ?? "fully_tracked";
  const missing = summary.missingRateCount;
  const currencies = unresolvedCurrencies === null ? null : currencyList(unresolvedCurrencies);
  const netNote = [isCurrent ? "so far" : null, summary.net.complete ? null : "incomplete"].filter((note): note is string => note !== null);
  const netTone = summary.net.amount === null ? "text-muted" : summary.net.amount.startsWith("-") ? "text-clay" : "text-mint";
  const percent = summary.incomeSpent.kind === "percent" ? summary.incomeSpent.label : null;
  const comparison = monthlyCardComparison({
    totals,
    periodKey,
    previousKey: previousMonthStart(periodKey),
    completed,
    earliest: periodKey === (earliestKey ?? currentPeriodKey),
  });
  const native = originalCurrencyLines(incomeRows, expenseRows);
  const hasDetails = missing > 0 || coverage !== "fully_tracked" || native.length > 0;

  return (
    <section aria-labelledby="monthly-summary-title" className={`${CARD} gap-4`}>
      <div className="period-row flex flex-wrap items-center justify-between gap-3">
        {heading}
        {picker}
      </div>
      <p className="-mt-2 text-[13px] tabular-nums text-muted">{periodRangeText(period.startOn, period.endOn)}</p>
      {summary.isEmpty ? (
        <div className={`flex flex-1 flex-col items-center justify-center gap-3 ${EMPTY_BOX} py-8 text-center`}>
          {coverage === "insufficient_history" ? (
            <p className="text-[14px] font-medium text-ink">Insufficient tracking history.</p>
          ) : (
            <p className="text-[13px] text-muted">No posted income or spending this period.</p>
          )}
          {coverage === "insufficient_history"
            ? <Link className={LINK_ACTION} href="/accounts">Manage accounts</Link>
            : <Link className={LINK_ACTION} href="/transactions/new">Add transaction</Link>}
        </div>
      ) : (
        <>
          {(coverage !== "fully_tracked" || missing > 0) && (
            <div className="-mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-medium text-amber">
              {coverage === "partial_account_coverage" && <p>Partial account coverage.</p>}
              {coverage === "insufficient_history" && <p>Insufficient tracking history.</p>}
              {missing > 0 && (
                <Link
                  aria-label={`${missing} ${missing === 1 ? "rate" : "rates"} missing; view matching Transactions`}
                  className="inline-flex min-h-11 items-center underline decoration-amber/60 underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint focus-visible:outline-offset-2"
                  href={`/transactions?missingJpy=1&from=${period.startOn}&to=${period.endOn}`}
                >
                  {missing} {missing === 1 ? "rate" : "rates"} missing
                </Link>
              )}
            </div>
          )}
          <div>
            <p className="text-[13px] text-muted">Net cash flow{netNote.map((note) => ` · ${note}`).join("")}</p>
            <p className={`mt-1 text-[clamp(32px,9vw,46px)] font-semibold leading-tight tracking-[-0.045em] tabular-nums ${netTone}`}>
              {summary.net.amount === null ? "—" : <Amount>{formatSignedAmount(summary.net.amount, "JPY")}</Amount>}
            </p>
          </div>
          <div className="grid gap-1">
            <dl className="grid">
              <PlainRow label="Income" value={figureText(summary.income.amount)} />
              <PlainRow label="Expenses" value={figureText(summary.expense.amount)} />
            </dl>
            <div className="border-t border-border pt-2">
              <dl>
                <SpentRow value={percent ?? "—"} fillPercent={percent === null ? null : Math.min(100, Number.parseFloat(percent))} />
              </dl>
              {summary.incomeSpent.kind === "hidden" && (
                <p className="mt-2 text-[13px] text-muted">{isCurrent ? "No income yet this period" : "No income in this period"}</p>
              )}
            </div>
          </div>
          <div className="mt-auto border-t border-border pt-3">
            <ComparisonBlock comparison={comparison} />
          </div>
          {hasDetails && <details className="text-[12px] leading-5 text-muted">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-mint underline underline-offset-4">Details</summary>
            <div className="mt-2 grid gap-2">
              {missing > 0 && (
                <p>
                  Incomplete · {missing} included {missing === 1 ? "transaction has" : "transactions have"} no resolved JPY conversion
                  {currencies === null ? "" : currencies ? ` in ${currencies}` : ""}. Figures use resolved amounts only; unknown conversions are not treated as zero.
                </p>
              )}
              {coverage === "partial_account_coverage" && <p>Not every tracked account was open for the full period. Valid historical transactions remain included.</p>}
              {coverage === "insufficient_history" && <p>Tracking history is insufficient to treat this period as a complete zero-activity period.</p>}
              {native.map((line) => <p key={line.key}>{line.content}</p>)}
            </div>
          </details>}
        </>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-[13px] text-muted">
        <span>JPY · {timezone}</span>
      </div>
    </section>
  );
}

// Income spent (#195, P-037): one row, its value and bar in the one dd, the bar aria-hidden, so the list is a plain definition list.
function SpentRow({ value, fillPercent }: { value: string; fillPercent: number | null }) {
  return (
    // The bar sits 4px under the 44px label row, across the full row width: it is absolute to this row, so the dd is not positioned.
    <div className={`relative grid grid-cols-[1fr_auto] grid-rows-[44px] items-center gap-x-3 ${fillPercent === null ? "min-h-11" : "h-[55px]"}`}>
      <dt className="text-[15px] text-fog">Income spent</dt>
      <dd className="whitespace-nowrap text-[17px] font-semibold tabular-nums text-ink">
        {value === "—" ? value : <Amount>{value}</Amount>}
        {fillPercent !== null && (
          <span aria-hidden="true" className="absolute inset-x-0 bottom-0 block h-[7px] overflow-hidden rounded-full bg-meter">
            <span className="block h-full rounded-full bg-mint" style={{ width: `${fillPercent}%` }} />
          </span>
        )}
      </dd>
    </div>
  );
}

function PlainRow({ label, value }: { label: string; value: string }) {
  const amount = value === "—" ? value : <Amount>{value}</Amount>;
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <dt className="text-[15px] text-fog">{label}</dt>
      <dd className="whitespace-nowrap text-[17px] font-semibold tabular-nums text-ink">{amount}</dd>
    </div>
  );
}

// The comparison with the previous period. Only a finished, comparable period shows the difference; each difference
// carries its sign, an arrow and a spoken direction, so the colour is never the only signal.
function ComparisonBlock({ comparison }: { comparison: MonthlyCardComparison }) {
  if (comparison.kind === "pending") return <p className="text-[14px] text-muted">Compared when this period ends</p>;
  if (comparison.kind === "earliest") return <p className="text-[14px] text-muted">No earlier period to compare</p>;
  if (comparison.kind === "insufficient") return <p className="text-[14px] text-muted">No direct comparison with last period · insufficient tracking history.</p>;
  if (comparison.kind === "coverage") return <p className="text-[14px] text-muted">No direct comparison with last period · account coverage differs.</p>;
  return (
    <dl className="grid gap-1">
      {comparison.lines.map((line) => <ComparisonRow key={line.key} line={line} />)}
    </dl>
  );
}

function ComparisonRow({ line }: { line: ComparisonLine }) {
  if (line.difference === null) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-3">
        <dt className="text-[15px] text-fog">{line.label}</dt>
        <dd className="whitespace-nowrap text-[17px] font-medium text-muted"><span className="sr-only">Not compared: </span>—</dd>
      </div>
    );
  }
  const up = line.difference !== "0" && !line.difference.startsWith("-");
  const zero = /^0+$/.test(line.difference);
  // Income going up is good (mint); spending going up is the warning colour (peach); down is neutral.
  const tone = zero ? "text-ink" : up ? (line.key === "income" ? "text-mint" : "text-peach") : "text-fog";
  const formatted = zero ? formatMoney("0", "JPY") : formatSignedAmount(line.difference, "JPY");
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <dt className="text-[15px] text-fog">{line.label}</dt>
      <dd className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[17px] font-semibold tabular-nums ${tone}`}>
        {!zero && <DirectionIcon up={up} />}
        <span className="sr-only">{zero ? "No change, " : up ? "Up " : "Down "}</span>
        <Amount>{formatted}</Amount>
      </dd>
    </div>
  );
}

function DirectionIcon({ up }: { up: boolean }) {
  return (
    <svg aria-hidden="true" className="size-3.5 shrink-0" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" viewBox="0 0 24 24">
      <path d={up ? "M12 19V5M5 12l7-7 7 7" : "M12 5v14M5 12l7 7 7-7"} />
    </svg>
  );
}

function figureText(amount: string | null): string {
  return amount === null ? "—" : formatMoney(amount, "JPY");
}

function currencyList(codes: string[]): string {
  return codes.length === 0 ? "" : codes.join(", ");
}

const ACCOUNT_GRID = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-6";
const ACCOUNT_ROW = `${ACCOUNT_GRID} min-h-[60px] py-3 sm:min-h-[64px]`;
const GROUP_LABEL: Record<"bank" | "cash" | "investment", string> = { bank: "Bank", cash: "Cash", investment: "Investments" };

// A dash for a value that is not available. The reason is read by screen readers only.
function Unavailable({ reason }: { reason: string }) {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{reason}</span>
    </>
  );
}

function reasonFor(status: AccountTableRow["status"]): string {
  if (status === "rate-missing") return "rate missing";
  if (status === "balance-unavailable") return "balance unavailable";
  if (status === "no-value") return "no value yet";
  if (status === "value-unavailable") return "value unavailable";
  return "unavailable";
}

// emptyText is shown in place of a dash when the account has a known state with no amount (an investment with no value).
// gain (#109) sits under the value, in the same cell, and is hidden with the amounts it sits beside. gainLink (#111) is the
// gold row's link to add the price that the gain needs.
function ValueCell({ jpyValue, reason, emptyText, gain, gainLink }: { jpyValue: string | null; reason: string; emptyText?: string; gain?: GainAmount | null; gainLink?: string | null }) {
  return (
    <span className="block min-w-0 text-right">
      <span className="sr-only">Value in JPY: </span>
      <span className="block text-[15px] font-medium tabular-nums text-ink sm:text-[17px]">
        {jpyValue !== null
          ? <Amount>{formatMoney(jpyValue, "JPY")}</Amount>
          : emptyText ? <span className="text-[13px] font-normal text-muted">{emptyText}</span> : <Unavailable reason={reason} />}
      </span>
      {gain && <DashboardGainLine gain={gain} />}
      {gainLink && <AddPriceGainLine href={gainLink} />}
    </span>
  );
}

function HoldingsCell({ children }: { children: ReactNode }) {
  return (
    <span className="hidden text-right text-[15px] tabular-nums text-ink sm:block">
      <span className="sr-only">Holdings: </span>
      {children}
    </span>
  );
}

function ShareCell({ sharePercent, reason }: { sharePercent: string | null; reason: string }) {
  return (
    <span className="hidden min-w-0 items-center gap-3 sm:flex">
      <span className="sr-only">Asset share: </span>
      <AccountShareBar percent={sharePercent} />
      <span className="w-14 shrink-0 text-right text-[13px] tabular-nums text-muted">
        {sharePercent === null ? <Unavailable reason={reason} /> : <Amount>{`${sharePercent}%`}</Amount>}
      </span>
    </span>
  );
}

// A stale value still counts; the chip says so, and is distinct from a stale exchange rate (footer and Rate details).
function AccountTableRowItem({ row, gain, gainLink }: { row: AccountTableRow; gain: GainAmount | null; gainLink: string | null }) {
  const reason = reasonFor(row.status);
  const noValue = row.status === "no-value";
  // The value cell carries the visible "No value yet"; the holdings cell only says there is nothing to show. A gold row's
  // holdings are its grams held (#110 review item 5), never its yen value.
  const holdings = row.isGold
    ? (row.grams !== null ? <Amount>{goldGramsLabel(row.grams)}</Amount> : <Unavailable reason={reason} />)
    : row.nativeBalance !== null
      ? <Amount>{formatMoney(row.nativeBalance, row.currencyCode)}</Amount>
      : <Unavailable reason={reason} />;
  return (
    <li className={ACCOUNT_ROW}>
      <span className="block min-w-0">
        <Link className="break-words text-[14px] font-medium leading-5 text-ink underline decoration-border underline-offset-4 hover:text-mint sm:text-[15px]" href={`/accounts/${row.id}`}>{row.name}</Link>
        {row.stale && <span className="investment-stale-chip ml-2">Stale value</span>}
        <span className="mt-0.5 block text-[12px] leading-4 text-muted sm:hidden">{holdings}</span>
      </span>
      <HoldingsCell>{holdings}</HoldingsCell>
      <ValueCell emptyText={noValue ? "No value yet" : undefined} gain={gain} gainLink={gainLink} jpyValue={row.jpyValue} reason={reason} />
      <ShareCell sharePercent={row.sharePercent} reason={reason} />
    </li>
  );
}

function AccountTableGroupItem({ group, gains, groupGainAmount }: { group: AccountTableGroup; gains: Map<string, AccountGain> | null; groupGainAmount: GainAmount | null }) {
  const count = `${group.accountCount} ${group.accountCount === 1 ? "account" : "accounts"}`;
  const noValue = group.noValueCount > 0 ? ` · ${group.noValueCount} no value` : "";
  const otherExcluded = group.excludedCount - group.noValueCount;
  const excluded = otherExcluded > 0 ? ` · ${otherExcluded} excluded` : "";
  const reason = group.rows.every((row) => row.status === "rate-missing") ? "rate missing" : "unavailable";
  return (
    // Investments opens by default, as in the approved Net-Worth mockup; Bank and Cash stay closed.
    <details className="group border-t border-border" open={group.kind === "investment"}>
      <summary className="block cursor-pointer list-none rounded-[8px] text-ink hover:text-mint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint [&::-webkit-details-marker]:hidden">
        <span className={ACCOUNT_ROW}>
          <span className="flex min-w-0 items-center gap-2">
            <span className="text-[15px] font-medium sm:text-[16px]">{`${GROUP_LABEL[group.kind]} · ${count}${noValue}${excluded}`}</span>
            <svg aria-hidden="true" className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </span>
          <HoldingsCell>{group.currencies.join(" / ")}</HoldingsCell>
          <ValueCell gain={groupGainAmount} jpyValue={group.jpyValue} reason={reason} />
          <ShareCell sharePercent={group.sharePercent} reason={reason} />
        </span>
      </summary>
      <ul className="pb-1 pl-3">
        {group.rows.map((row) => <AccountTableRowItem gain={gains?.get(row.id)?.gain ?? null} gainLink={row.isGold ? goldAddPriceLink(row.id, gains) : null} key={row.id} row={row} />)}
      </ul>
    </details>
  );
}

// The gold row's add-price link (#111): shown only when a value is in and its cost is unknown. It goes to the earliest entry
// without a total paid, the same target as the inspector's link.
function goldAddPriceLink(accountId: string, gains: Map<string, AccountGain> | null): string | null {
  const gain = gains?.get(accountId);
  if (!gain || !gain.needsInvestedSoFar || gain.unknownEntry === null) return null;
  return goldAddPriceHref(accountId, gain.unknownEntry.id);
}

// The Investments group gain (#109, #110, #111): every Investments row counts, gold included. A valued gold account with an
// unknown cost hides it, and a known cost joins it.
function investmentGroupGain(group: AccountTableGroup, gains: Map<string, AccountGain> | null): GainAmount | null {
  if (group.kind !== "investment") return null;
  return investmentGroupGainFor(group.rows, gains);
}

// Rate details under the grand row: each rate with its date (stale marked), and currencies left out for a missing rate.
function RateDetails({ view }: { view: TrackedAssetsView }) {
  if (view.rates.length === 0 && view.exclusions.length === 0) return null;
  return (
    <details className="mt-2 text-[12px] leading-5 text-muted">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-mint underline underline-offset-4">Rate details</summary>
      <ul className="mt-1 grid gap-1">
        {view.rates.map((rate) => (
          <li key={rate.currencyCode}>
            {rate.currencyCode} · 1 {rate.currencyCode} = <Amount>{`¥${formatRateDecimal(rate.rate)}`}</Amount> · {formatTransactionDate(rate.effectiveOn)}{rate.stale ? " · stale rate, more than 7 days old" : ""}
          </li>
        ))}
        {view.exclusions.map((exclusion) => (
          <li key={`missing-${exclusion.currencyCode}`}>{exclusion.currencyCode} · rate missing</li>
        ))}
      </ul>
    </details>
  );
}

// Excluded accounts (include in net worth off), listed under the card. A bank or cash row shows its ledger balance; an
// investment row shows its typed value or "No value yet", never its contributions (#108).
type ExcludedRow = {
  id: string;
  name: string;
  currencyCode: string;
  kind: TrackedAccount["accountKind"];
  amount: string | null;
  meta: string;
  noValue: boolean;
  gain: GainAmount | null;
  // Gold rows (#111): the link that adds the price the gain needs, when the cost is unknown.
  gainLink: string | null;
};

function excludedRows(
  accounts: TrackedAccount[],
  investments: InvestmentAccountState[] | null,
  timezone: string,
  gains: Map<string, AccountGain> | null,
): ExcludedRow[] {
  const stateById = new Map((investments ?? []).map((state) => [state.accountId, state]));
  return accounts.map((account): ExcludedRow => {
    // Gold accounts are valued like investments (#110): their own meta says whether a price is in.
    if (account.accountKind === "gold") {
      if (investments === null) return { id: account.id, name: account.name, currencyCode: account.currencyCode, kind: "investment", amount: null, meta: "gold · value unavailable", noValue: false, gain: null, gainLink: null };
      const state = stateById.get(account.id);
      const hasValue = state !== undefined && state.hasValue && state.balance !== null;
      return {
        id: account.id,
        name: account.name,
        currencyCode: account.currencyCode,
        kind: "investment",
        amount: hasValue ? state.balance : null,
        meta: hasValue && state.valuedOn !== null
          ? `gold · ${account.currencyCode} · price ${formatOpeningDate(state.valuedOn)}`
          : `gold · ${account.currencyCode} · no price yet`,
        noValue: !hasValue,
        gain: hasValue ? gains?.get(account.id)?.gain ?? null : null,
        gainLink: hasValue ? goldAddPriceLink(account.id, gains) : null,
      };
    }
    if (account.accountKind !== "investment") {
      return {
        id: account.id,
        name: account.name,
        currencyCode: account.currencyCode,
        kind: account.accountKind,
        amount: account.balance,
        meta: `${account.accountKind} · ${account.currencyCode} · as of ${formatRecordingTime(account.asOf, timezone)}`,
        noValue: false,
        gain: null,
        gainLink: null,
      };
    }
    if (investments === null) {
      return { id: account.id, name: account.name, currencyCode: account.currencyCode, kind: "investment", amount: null, meta: "investment · value unavailable", noValue: false, gain: null, gainLink: null };
    }
    const state = stateById.get(account.id);
    const hasValue = state !== undefined && state.hasValue && state.balance !== null;
    return {
      id: account.id,
      name: account.name,
      currencyCode: account.currencyCode,
      kind: "investment",
      amount: hasValue ? state.balance : null,
      meta: hasValue && state.valuedOn !== null
        ? `investment · ${account.currencyCode} · value ${formatOpeningDate(state.valuedOn)}`
        : `investment · ${account.currencyCode} · no value yet`,
      noValue: !hasValue,
      gain: hasValue ? gains?.get(account.id)?.gain ?? null : null,
      gainLink: null,
    };
  });
}

function ExcludedAccountRows({ rows }: { rows: ExcludedRow[] }) {
  return (
    <ul className="mt-3 divide-y divide-border">
      {rows.map((row) => <li className="flex min-h-[64px] items-center justify-between gap-4 py-3" key={row.id}>
        <div className="min-w-0"><Link className="break-words text-[13px] font-medium leading-4 text-ink underline decoration-border underline-offset-4 hover:text-mint" href={`/accounts/${row.id}`}>{row.name}</Link><p className="mt-1 text-[11px] capitalize leading-4 text-muted">{row.meta}</p></div>
        <p className="shrink-0 text-right text-[15px] font-medium tabular-nums text-ink">
          {row.amount === null
            ? <span className="text-[13px] font-normal text-muted">{row.kind === "investment" ? (row.noValue ? "No value yet" : "Value unavailable") : formatEffectiveBalance(null, row.currencyCode)}</span>
            : <Amount>{formatEffectiveBalance(row.amount, row.currencyCode)}</Amount>}
          {row.gain && <DashboardGainLine gain={row.gain} />}
          {row.gainLink && <AddPriceGainLine href={row.gainLink} />}
        </p>
      </li>)}
    </ul>
  );
}

function AccountsCard({ accounts, timezone, trackedAssets, investments, investmentGains }: {
  accounts: TrackedAccount[] | null;
  timezone: string;
  trackedAssets: TrackedAssetsView | null;
  investments: InvestmentAccountState[] | null;
  investmentGains: Map<string, AccountGain> | null;
}) {
  if (accounts === null || trackedAssets === null) return <section className={CARD}><p className="account-form-message" role="alert">Accounts are unavailable. Try reloading the Dashboard.</p></section>;
  const active = accounts.filter((account) => account.status === "active");
  const excluded = excludedRows(active.filter((account) => !account.includeInAssets), investments, timezone, investmentGains);
  // Bank, Cash and Investments rows come only from the Estimated net worth view, so totals and shares match its card.
  const groups = buildAccountTableGroups(trackedAssets);
  return (
    <section aria-labelledby="accounts-title" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className={TITLE} id="accounts-title">Accounts</h2>
        <Link className={LINK_ACTION} href="/accounts/new">Add account</Link>
      </div>
      {active.length === 0 ? (
        <div className={`mt-4 ${EMPTY_BOX}`}>
          No accounts yet. <Link className="font-medium text-mint underline underline-offset-4" href="/accounts/new">Add an account</Link>
        </div>
      ) : (
        <>
          {groups.length > 0 ? (
            <div className="mt-3">
              <div className={`${ACCOUNT_GRID} py-2 text-[12px] font-medium text-muted`}>
                <span>Account</span>
                <span className="hidden text-right sm:block">Holdings</span>
                <span className="text-right">Value in JPY</span>
                <span className="hidden text-right sm:block">Asset share</span>
              </div>
              {groups.map((group) => <AccountTableGroupItem gains={investmentGains} group={group} groupGainAmount={investmentGroupGain(group, investmentGains)} key={group.kind} />)}
              <div className="border-t border-border pt-3">
                <div className={`${ACCOUNT_GRID} py-1`}>
                  <span className="text-[14px] font-medium text-ink">Estimated net worth</span>
                  <span className="hidden sm:block" />
                  <span className="block text-right text-[20px] font-semibold tabular-nums text-ink">
                    <span className="sr-only">Value in JPY: </span>
                    {trackedAssets.total.jpyValue === null || trackedAssets.investmentsUnavailable
                      ? <Unavailable reason="unavailable" />
                      : <Amount>{formatMoney(trackedAssets.total.jpyValue, "JPY")}</Amount>}
                  </span>
                  <span className="hidden sm:block" />
                </div>
                <RateDetails view={trackedAssets} />
              </div>
            </div>
          ) : (
            <p className={`mt-4 ${EMPTY_BOX}`}>No accounts are included in net worth.</p>
          )}
        </>
      )}
      {excluded.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <p className="text-[12px] font-medium text-ink">Other accounts · excluded from net worth</p>
          <ExcludedAccountRows rows={excluded} />
        </div>
      )}
    </section>
  );
}

// tall: beside two cards, one above the other.
function GridCell({ children, wide = false, tall = false }: { children: ReactNode; wide?: boolean; tall?: boolean }) {
  return <div className={`h-full min-w-0 ${wide ? "lg:col-span-7" : "lg:col-span-5"} ${tall ? "lg:row-span-2" : ""}`}>{children}</div>;
}

export function DashboardView(props: DashboardViewProps) {
  const {
    amountsHidden,
    period,
    earliestKey,
    periodStartDay,
    keptParams,
    currentPeriodKey,
    today,
    timezone,
    marketStrip,
    monthlyTotals,
    dailyCashFlow,
    unresolvedCurrencies,
    categoryRows,
    accounts,
    investments,
    investmentGains,
    trackedAssets,
    trackedLines,
    recentTransactions,
    recentCategories,
    recentFxToday,
    twoLayer,
    dailyAllowance,
    allowanceAccounts,
  } = props;
  // The period the two-layer cards name in their titles (#201).
  const cardPeriod = period !== null && currentPeriodKey !== null ? periodLabel(period, currentPeriodKey) : null;

  return (
    <AmountVisibilityRoot initialHidden={amountsHidden}>
    <AppShell>
      <div className="mx-auto max-w-[1500px] space-y-4 sm:space-y-6">
        <h1 className="sr-only">Dashboard</h1>
        {/* With the Daily allowance card (#279) net worth spans two rows from 1024px; Monthly summary takes the spare height. */}
        <div className={`grid gap-4 lg:grid-cols-12 ${dailyAllowance === null ? "" : "lg:grid-rows-[auto_auto_1fr]"}`}>
          <GridCell tall={dailyAllowance !== null} wide><TrackedAssetsCard lines={trackedLines} view={trackedAssets} /></GridCell>
          {dailyAllowance !== null && <GridCell><DailyAllowanceCard accounts={allowanceAccounts} allowance={dailyAllowance} periodKey={period?.periodKey ?? null} /></GridCell>}
          {/* Below the cards above on phone and tablet, above the cards from 1024px. It holds nothing focusable, so the order is visual only. */}
          <div className="min-w-0 lg:order-first lg:col-span-12"><MarketStripSlot strip={marketStrip} /></div>
          <GridCell>
            <MonthlySummaryCard
              currentPeriodKey={currentPeriodKey}
              earliestKey={earliestKey}
              keptParams={keptParams}
              periodStartDay={periodStartDay}
              period={period}
              timezone={timezone}
              today={today}
              totals={monthlyTotals}
              unresolvedCurrencies={unresolvedCurrencies}
            />
          </GridCell>

          <GridCell wide><CashFlowCard currentPeriodKey={currentPeriodKey} dailyRows={dailyCashFlow} period={period} today={today} /></GridCell>
          <GridCell><SpendingByCategoryCard categories={recentCategories} categoryRows={categoryRows} periodKey={period?.periodKey ?? null} periodName={cardPeriod} twoLayer={twoLayer} /></GridCell>

          <GridCell wide><RecentActivityCard recentCategories={recentCategories} recentFxToday={recentFxToday} recentTransactions={recentTransactions} /></GridCell>
          <GridCell><BudgetProgressCard categoryRows={categoryRows} periodKey={period?.periodKey ?? null} periodName={cardPeriod} twoLayer={twoLayer} /></GridCell>

          <div className="h-full min-w-0 lg:col-span-12"><AccountsCard accounts={accounts} investmentGains={investmentGains} investments={investments} timezone={timezone} trackedAssets={trackedAssets} /></div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-border pt-5 text-[11px] leading-5 text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>Faylo private workspace</span>
          <span>Card settlements reduce cash, not spending.</span>
        </footer>
      </div>
    </AppShell>
    </AmountVisibilityRoot>
  );
}
