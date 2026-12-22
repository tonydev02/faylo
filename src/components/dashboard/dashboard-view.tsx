import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { Amount, AmountVisibilityRoot } from "@/components/dashboard/amount-visibility";
import { MonthSelect } from "@/components/dashboard/month-select";
import { TrackedAssetsCard } from "@/components/dashboard/tracked-assets-card";
import { AccountShareBar } from "@/components/dashboard/account-share-bar";
import { formatEffectiveBalance, formatOpeningDate } from "@/lib/accounts/presentation";
import { formatMoney } from "@/lib/accounts/money";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { InvestmentAccountState } from "@/lib/investments/repository";
import { investmentGroupGainFor, type AccountGain, type GainAmount } from "@/lib/investments/gain";
import { goldAddPriceHref, goldGramsLabel } from "@/lib/gold/summary";
import { AddPriceGainLine, DashboardGainLine } from "@/components/investments/gain-text";
import {
  compareNativeTotals,
  previousMonthStart,
  sumByCurrency,
  type CurrencyAmount,
} from "@/lib/dashboard/presentation";
import { periodCashFlow, rowsForMonth, summarizeMonth } from "@/lib/dashboard/period-totals";
import { periodOptions, periodRangeText } from "@/lib/dashboard/period-label";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import type { MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import { CashFlowCard } from "@/components/dashboard/cash-flow-card";
import type { DailyCashFlowRow } from "@/lib/dashboard/cash-flow";
import { formatRecordingTime, formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import type { TransactionRecord } from "@/lib/transactions/repository";
import type { TrackedAssetsView } from "@/lib/tracked-assets/conversion.ts";
import type { TrackedAssetLine } from "@/lib/tracked-assets/balance-line.ts";
import { buildAccountTableGroups, formatRateDecimal, type AccountTableGroup, type AccountTableRow } from "@/lib/tracked-assets/account-table.ts";
import { BudgetProgressCard } from "@/components/dashboard/budget-progress-card";
import { CARD, EMPTY_BOX, LINK_ACTION, TITLE, percentTextTone, percentTone } from "@/components/dashboard/card-chrome";
import { RecentActivityCard } from "@/components/dashboard/recent-activity-card";
import { SpendingByCategoryCard } from "@/components/dashboard/spending-by-category-card";

export type DashboardViewProps = {
  // The per-device amount preference, read from its cookie on the server so the first paint is already hidden.
  amountsHidden: boolean;
  email: string | null;
  // The selected reporting period (#101) and the owner's recent periods for the picker; null when unavailable.
  period: ReportingPeriod | null;
  periods: ReportingPeriod[];
  currentPeriodKey: string | null;
  today: string;
  timezone: string;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  dailyCashFlow: DailyCashFlowRow[] | null;
  // Currencies with an unresolved conversion this month: [] when none (or not needed), null when unavailable.
  unresolvedCurrencies: string[] | null;
  categoryRows: MonthlyCategorySpending[] | null;
  accounts: TrackedAccount[] | null;
  // Estimated net worth view (#68, investments #108); null when account balances are unavailable.
  trackedAssets: TrackedAssetsView | null;
  // Investment values (#107): null when the value read failed. Used for the excluded investment accounts only.
  investments: InvestmentAccountState[] | null;
  // Investment gain (#109) per investment account; null when the cost entries could not be read, so no gain is shown.
  investmentGains: Map<string, AccountGain> | null;
  // Tracked Assets line for 7D, 30D and 90D (#70); null when the daily history is unavailable.
  trackedLines: TrackedAssetLine[] | null;
  recentTransactions: TransactionRecord[] | null;
  recentFxToday: string;
};

function monthComparison(
  currentRows: MonthlyDashboardTotal[],
  previousRows: MonthlyDashboardTotal[],
): { status: "insufficient" | "coverage" | "ready"; changes: CurrencyAmount[] } {
  const current = summarizeMonth(currentRows);
  const previous = summarizeMonth(previousRows);
  if (!current || !previous || current.coverageStatus === "insufficient_history" || previous.coverageStatus === "insufficient_history") {
    return { status: "insufficient", changes: [] };
  }
  if (!current.comparableToPrevious) return { status: "coverage", changes: [] };
  return { status: "ready", changes: compareNativeTotals(currentRows, previousRows) };
}

function formatDelta(amount: string, currencyCode: string): string {
  const formatted = formatMoney(amount, currencyCode);
  return amount.startsWith("-") ? formatted : `+${formatted}`;
}

type DetailLine = { key: string; content: ReactNode };

// Change against the previous month, one line per kind and currency. Lives inside the Monthly summary Details.
// Only a completed period (its end is before today) is compared; a period still open is not.
function comparisonLines(totals: MonthlyDashboardTotal[], periodKey: string, completed: boolean): DetailLine[] {
  if (!completed) return [];
  const kinds = [{ kind: "income", label: "Income" }, { kind: "expense", label: "Spending" }] as const;
  const lines: DetailLine[] = [];
  for (const { kind, label } of kinds) {
    const comparison = monthComparison(
      rowsForMonth(totals, periodKey, kind),
      rowsForMonth(totals, previousMonthStart(periodKey), kind),
    );
    if (comparison.status === "insufficient") return [{ key: "insufficient", content: "No direct comparison with last period · insufficient tracking history." }];
    if (comparison.status === "coverage") return [{ key: "coverage", content: "No direct comparison with last period · account coverage differs." }];
    for (const change of comparison.changes) {
      lines.push({
        key: `${kind}-${change.currencyCode}`,
        content: <>vs last period · {label} {change.currencyCode} <Amount>{formatDelta(change.amount, change.currencyCode)}</Amount></>,
      });
    }
  }
  return lines;
}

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

function TrendIcon({ name, className }: { name: "down-left" | "up-right" | "percent"; className: string }) {
  const paths = {
    "down-left": <path d="M17 7 7 17M7 9v8h8" />,
    "up-right": <path d="M7 17 17 7M9 7h8v8" />,
    percent: <path d="M19 5 5 19M6.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM17.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />,
  } as const;
  return (
    <svg aria-hidden="true" className={`size-4 shrink-0 ${className}`} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
      {paths[name]}
    </svg>
  );
}

function MetricRow({
  icon,
  iconClassName,
  label,
  value,
  tone,
  width,
  barClassName,
  showBar = true,
}: {
  icon: "down-left" | "up-right" | "percent";
  iconClassName: string;
  label: string;
  value: string;
  tone?: string;
  width: number;
  barClassName: string;
  showBar?: boolean;
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <dt className="flex items-center gap-2 text-[15px] text-fog"><TrendIcon className={iconClassName} name={icon} />{label}</dt>
        <dd className={`whitespace-nowrap text-[20px] font-medium tabular-nums sm:text-[22px] ${tone ?? "text-ink"}`}>{value === "—" ? value : <Amount>{value}</Amount>}</dd>
      </div>
      {showBar && <div aria-hidden="true" className="mt-2 h-[7px] overflow-hidden rounded-full bg-meter"><div className={`h-full rounded-full ${barClassName}`} style={{ width: `${width}%` }} /></div>}
    </div>
  );
}

function figureText(amount: string | null): string {
  return amount === null ? "—" : formatMoney(amount, "JPY");
}

function barWidth(amount: string | null, maximum: number): number {
  if (amount === null || maximum <= 0) return 0;
  return Math.min(100, (Number(amount) / maximum) * 100);
}

function currencyList(codes: string[]): string {
  return codes.length === 0 ? "" : codes.join(", ");
}

// Picker options: each recent period with its name and range, plus the selected period when it is older than the list.
function MonthlySummaryCard({
  currentPeriodKey,
  period,
  periods,
  timezone,
  today,
  totals,
  unresolvedCurrencies,
}: {
  currentPeriodKey: string | null;
  period: ReportingPeriod | null;
  periods: ReportingPeriod[];
  timezone: string;
  today: string;
  totals: MonthlyDashboardTotal[] | null;
  unresolvedCurrencies: string[] | null;
}) {
  const picker = period !== null && currentPeriodKey !== null
    ? <MonthSelect options={periodOptions(periods, period, currentPeriodKey)} value={period.periodKey.slice(0, 7)} />
    : null;
  const heading = <h2 className={TITLE} id="monthly-summary-title">Monthly summary</h2>;
  if (period === null || totals === null || currentPeriodKey === null) {
    return (
      <section aria-labelledby="monthly-summary-title" className={`${CARD} gap-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">{heading}{picker}</div>
        <p className="text-[13px] text-muted" role="alert">Monthly totals could not be loaded. Try reloading the Dashboard.</p>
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
  const scale = Math.max(Number(summary.income.amount ?? 0), Number(summary.expense.amount ?? 0));
  const percent = summary.incomeSpent.kind === "percent" ? Number.parseFloat(summary.incomeSpent.label) : 0;
  const netTone = summary.net.amount === null ? "text-muted" : summary.net.amount.startsWith("-") ? "text-clay" : "text-mint";
  const missing = summary.missingRateCount;
  const currencies = unresolvedCurrencies === null ? null : currencyList(unresolvedCurrencies);
  const netNote = [isCurrent ? "so far" : null, summary.net.complete ? null : "incomplete"].filter((note): note is string => note !== null);

  const comparison = comparisonLines(totals, periodKey, completed);
  const native = originalCurrencyLines(incomeRows, expenseRows);
  // Details only when it has something to say; a fully tracked JPY-only month shows none.
  const hasDetails = missing > 0 || coverage !== "fully_tracked" || native.length > 0 || comparison.length > 0;
  // The range runs to today for the current period, so the footer never names a day that has not happened.
  const reportedEnd = today < period.endOn ? today : period.endOn;

  return (
    <section aria-labelledby="monthly-summary-title" className={`${CARD} gap-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {heading}
        {picker}
      </div>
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
          <dl className="grid gap-4">
            <MetricRow barClassName="bg-mint" icon="down-left" iconClassName="text-mint" label="Income" value={figureText(summary.income.amount)} width={barWidth(summary.income.amount, scale)} />
            <MetricRow barClassName="bg-peach" icon="up-right" iconClassName="text-peach" label="Expenses" value={figureText(summary.expense.amount)} width={barWidth(summary.expense.amount, scale)} />
            {summary.incomeSpent.kind !== "hidden" && (
              <MetricRow
                barClassName={percentTone(percent)}
                icon="percent"
                iconClassName={percentTextTone(percent)}
                label="Income spent"
                showBar={summary.incomeSpent.kind === "percent"}
                value={summary.incomeSpent.kind === "percent" ? summary.incomeSpent.label : "—"}
                width={Math.min(100, percent)}
              />
            )}
          </dl>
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
              {comparison.map((line) => <p className="text-ink" key={line.key}>{line.content}</p>)}
            </div>
          </details>}
        </>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-[13px] text-muted">
        <span>{periodRangeText(period.startOn, reportedEnd)}</span>
        <span>JPY · {timezone}</span>
      </div>
    </section>
  );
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
  if (accounts === null || trackedAssets === null) return <section className={CARD}><p className="account-form-message" role="alert">Accounts are unavailable. Check the account balance projection migration.</p></section>;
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

function GridCell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={`h-full min-w-0 ${wide ? "lg:col-span-7" : "lg:col-span-5"}`}>{children}</div>;
}

export function DashboardView(props: DashboardViewProps) {
  const {
    amountsHidden,
    period,
    periods,
    currentPeriodKey,
    today,
    timezone,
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
    recentFxToday,
  } = props;

  return (
    <AmountVisibilityRoot initialHidden={amountsHidden}>
    <AppShell>
      <div className="mx-auto max-w-[1500px] space-y-4 sm:space-y-6">
        <h1 className="sr-only">Dashboard</h1>
        <div className="grid gap-4 lg:grid-cols-12">
          <GridCell wide><TrackedAssetsCard lines={trackedLines} view={trackedAssets} /></GridCell>
          <GridCell>
            <MonthlySummaryCard
              currentPeriodKey={currentPeriodKey}
              period={period}
              periods={periods}
              timezone={timezone}
              today={today}
              totals={monthlyTotals}
              unresolvedCurrencies={unresolvedCurrencies}
            />
          </GridCell>

          <GridCell wide><CashFlowCard currentPeriodKey={currentPeriodKey} dailyRows={dailyCashFlow} period={period} today={today} /></GridCell>
          <GridCell><SpendingByCategoryCard categoryRows={categoryRows} /></GridCell>

          <GridCell wide><RecentActivityCard recentFxToday={recentFxToday} recentTransactions={recentTransactions} /></GridCell>
          <GridCell><BudgetProgressCard categoryRows={categoryRows} periodKey={period?.periodKey ?? null} /></GridCell>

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
