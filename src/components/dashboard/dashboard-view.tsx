import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { MonthSelect } from "@/components/dashboard/month-select";
import { formatEffectiveBalance } from "@/lib/accounts/presentation";
import { formatMoney } from "@/lib/accounts/money";
import type { TrackedAccount } from "@/lib/accounts/repository";
import {
  compareNativeTotals,
  previousMonthStart,
  sumByCurrency,
  type CurrencyAmount,
} from "@/lib/dashboard/presentation";
import {
  monthDateRange,
  monthOptions,
  summarizeMonthlyCashFlow,
  type MonthlyKindJpyTotals,
} from "@/lib/dashboard/monthly-summary";
import type { MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import { MonthlyTrendChart } from "@/components/dashboard/monthly-trend-chart";
import { formatRecordingTime, formatSignedAmount } from "@/lib/transactions/presentation";
import type { TransactionRecord } from "@/lib/transactions/repository";
import { BudgetProgressCard } from "@/components/dashboard/budget-progress-card";
import { CARD, EMPTY_BOX, LINK_ACTION, TITLE, percentTone } from "@/components/dashboard/card-chrome";
import { RecentActivityCard } from "@/components/dashboard/recent-activity-card";
import { SpendingByCategoryCard } from "@/components/dashboard/spending-by-category-card";

export type DashboardViewProps = {
  email: string | null;
  monthStart: string;
  currentMonthStart: string;
  today: string;
  timezone: string;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  // Currencies with an unresolved conversion this month: [] when none (or not needed), null when unavailable.
  unresolvedCurrencies: string[] | null;
  categoryRows: MonthlyCategorySpending[] | null;
  accounts: TrackedAccount[] | null;
  recentTransactions: TransactionRecord[] | null;
  recentFxToday: string;
};

type MonthSummary = {
  coverageStatus: MonthlyDashboardTotal["coverageStatus"];
  comparableToPrevious: boolean;
  resolvedJpyTotal: string | null;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  asOf: string;
};

function rowsForMonth(totals: MonthlyDashboardTotal[], monthStart: string, kind: "income" | "expense"): MonthlyDashboardTotal[] {
  return totals.filter((row) => row.monthStart === monthStart && row.kind === kind);
}

function summarizeMonth(rows: MonthlyDashboardTotal[]): MonthSummary | null {
  const first = rows[0];
  if (!first) return null;
  return {
    coverageStatus: first.coverageStatus,
    comparableToPrevious: rows.every((row) => row.comparableToPrevious),
    resolvedJpyTotal: first.resolvedJpyTotal,
    unresolvedTransactionCount: first.unresolvedTransactionCount,
    includedTransactionCount: first.includedTransactionCount,
    asOf: first.asOf,
  };
}

function kindJpyTotals(summary: MonthSummary | null): MonthlyKindJpyTotals {
  return {
    resolvedJpyTotal: summary?.resolvedJpyTotal ?? null,
    includedCount: summary?.includedTransactionCount ?? 0,
    unresolvedCount: summary?.unresolvedTransactionCount ?? 0,
  };
}

function monthComparison(
  currentRows: MonthlyDashboardTotal[],
  previousRows: MonthlyDashboardTotal[],
  monthStart: string,
  currentMonthStart: string,
): { status: "current" | "insufficient" | "coverage" | "ready"; changes: CurrencyAmount[] } {
  if (monthStart >= currentMonthStart) return { status: "current", changes: [] };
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

// Change against the previous month, one line per kind and currency. Lives inside the Monthly summary Details.
function comparisonLines(totals: MonthlyDashboardTotal[], monthStart: string, currentMonthStart: string): string[] {
  const kinds = [{ kind: "income", label: "Income" }, { kind: "expense", label: "Spending" }] as const;
  const lines: string[] = [];
  for (const { kind, label } of kinds) {
    const comparison = monthComparison(
      rowsForMonth(totals, monthStart, kind),
      rowsForMonth(totals, previousMonthStart(monthStart), kind),
      monthStart,
      currentMonthStart,
    );
    if (comparison.status === "current") return [];
    if (comparison.status === "insufficient") return ["No direct comparison with last month · insufficient tracking history."];
    if (comparison.status === "coverage") return ["No direct comparison with last month · account coverage differs."];
    for (const change of comparison.changes) lines.push(`vs last month · ${label} ${change.currencyCode} ${formatDelta(change.amount, change.currencyCode)}`);
  }
  return lines;
}

// Posted income and spending in original currencies, for the Details note. JPY is already the card's basis.
function originalCurrencyLines(incomeRows: MonthlyDashboardTotal[], expenseRows: MonthlyDashboardTotal[]): string[] {
  const income = sumByCurrency(incomeRows.flatMap((row) => row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : []));
  const expense = sumByCurrency(expenseRows.flatMap((row) => row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : []));
  const currencies = [...new Set([...income, ...expense].map((entry) => entry.currencyCode))].filter((code) => code !== "JPY").sort();
  return currencies.map((code) => {
    const incomeAmount = income.find((entry) => entry.currencyCode === code)?.amount;
    const expenseAmount = expense.find((entry) => entry.currencyCode === code)?.amount;
    return `${code} · income ${incomeAmount ? formatMoney(incomeAmount, code) : "—"} · spending ${expenseAmount ? formatMoney(expenseAmount, code) : "—"}`;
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
        <dt className="flex items-center gap-2 text-[15px] text-[#d5d9d6]"><TrendIcon className={iconClassName} name={icon} />{label}</dt>
        <dd className={`whitespace-nowrap text-[20px] font-medium tabular-nums sm:text-[22px] ${tone ?? "text-ink"}`}>{value}</dd>
      </div>
      {showBar && <div aria-hidden="true" className="mt-2 h-[7px] overflow-hidden rounded-full bg-[#303230]"><div className={`h-full rounded-full ${barClassName}`} style={{ width: `${width}%` }} /></div>}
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

function MonthlySummaryCard({
  currentMonthStart,
  monthStart,
  timezone,
  today,
  totals,
  unresolvedCurrencies,
}: {
  currentMonthStart: string;
  monthStart: string;
  timezone: string;
  today: string;
  totals: MonthlyDashboardTotal[] | null;
  unresolvedCurrencies: string[] | null;
}) {
  const picker = (
    <MonthSelect
      options={monthOptions(currentMonthStart, monthStart).map((value) => ({ value: value.slice(0, 7), label: monthShortLabel(value) }))}
      value={monthStart.slice(0, 7)}
    />
  );
  const heading = <h2 className={TITLE} id="monthly-summary-title">Monthly summary</h2>;
  if (totals === null) {
    return (
      <section aria-labelledby="monthly-summary-title" className={`${CARD} gap-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">{heading}{picker}</div>
        <p className="text-[13px] text-muted" role="alert">Monthly totals could not be loaded. Try reloading the Dashboard.</p>
      </section>
    );
  }

  const incomeRows = rowsForMonth(totals, monthStart, "income");
  const expenseRows = rowsForMonth(totals, monthStart, "expense");
  const incomeSummary = summarizeMonth(incomeRows);
  const expenseSummary = summarizeMonth(expenseRows);
  const summary = summarizeMonthlyCashFlow(kindJpyTotals(incomeSummary), kindJpyTotals(expenseSummary));
  const coverage = (expenseSummary ?? incomeSummary)?.coverageStatus ?? "fully_tracked";
  const scale = Math.max(Number(summary.income.amount ?? 0), Number(summary.expense.amount ?? 0));
  const percent = summary.incomeSpent.kind === "percent" ? Number.parseFloat(summary.incomeSpent.label) : 0;
  const netTone = summary.net.amount === null ? "text-muted" : summary.net.amount.startsWith("-") ? "text-[#e6b6a1]" : "text-mint";
  const missing = summary.missingRateCount;
  const currencies = unresolvedCurrencies === null ? null : currencyList(unresolvedCurrencies);
  const comparison = comparisonLines(totals, monthStart, currentMonthStart);
  const native = originalCurrencyLines(incomeRows, expenseRows);
  // Details only when it has something to say; a fully tracked JPY-only month shows none.
  const hasDetails = missing > 0 || coverage !== "fully_tracked" || native.length > 0 || comparison.length > 0;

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
            <p className="text-[13px] text-muted">No posted income or spending this month.</p>
          )}
          {coverage === "insufficient_history"
            ? <Link className={LINK_ACTION} href="/accounts">Manage accounts</Link>
            : <Link className={LINK_ACTION} href="/transactions/new">Add transaction</Link>}
        </div>
      ) : (
        <>
          {(coverage !== "fully_tracked" || missing > 0) && (
            <div className="-mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-medium text-[#e2d2a3]">
              {coverage === "partial_account_coverage" && <p>Partial account coverage.</p>}
              {coverage === "insufficient_history" && <p>Insufficient tracking history.</p>}
              {missing > 0 && <p>{missing} {missing === 1 ? "rate" : "rates"} missing</p>}
            </div>
          )}
          <div>
            <p className="text-[13px] text-muted">Net cash flow{summary.net.complete ? "" : " · incomplete"}</p>
            <p className={`mt-1 text-[clamp(32px,9vw,46px)] font-semibold leading-tight tracking-[-0.045em] tabular-nums ${netTone}`}>
              {summary.net.amount === null ? "—" : formatSignedAmount(summary.net.amount, "JPY")}
            </p>
          </div>
          <dl className="grid gap-4">
            <MetricRow barClassName="bg-mint" icon="down-left" iconClassName="text-mint" label="Income" value={figureText(summary.income.amount)} width={barWidth(summary.income.amount, scale)} />
            <MetricRow barClassName="bg-[#dfb49f]" icon="up-right" iconClassName="text-[#dfb49f]" label="Expenses" value={figureText(summary.expense.amount)} width={barWidth(summary.expense.amount, scale)} />
            {summary.incomeSpent.kind !== "hidden" && (
              <MetricRow
                barClassName={percentTone(percent)}
                icon="percent"
                iconClassName={percent > 100 ? "text-[#df8580]" : percent > 80 ? "text-[#dfaa71]" : "text-mint"}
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
              {coverage === "partial_account_coverage" && <p>Not every tracked account was open for the full month. Valid historical transactions remain included.</p>}
              {coverage === "insufficient_history" && <p>Tracking history is insufficient to treat this month as a complete zero-activity month.</p>}
              {native.map((line) => <p key={line}>{line}</p>)}
              {comparison.map((line) => <p className="text-ink" key={line}>{line}</p>)}
            </div>
          </details>}
        </>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-[13px] text-muted">
        <span>{monthDateRange(monthStart, today)}</span>
        <span>JPY · {timezone}</span>
      </div>
    </section>
  );
}

function monthShortLabel(monthStart: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${monthStart}T00:00:00.000Z`));
}

function NativeAccountRows({ accounts, timezone }: { accounts: TrackedAccount[]; timezone: string }) {
  return (
      <ul className="mt-3 divide-y divide-border">
      {accounts.map((account) => <li className="flex min-h-[64px] items-center justify-between gap-4 py-3" key={account.id}>
        <div className="min-w-0"><Link className="break-words text-[13px] font-medium leading-4 text-ink underline decoration-border underline-offset-4 hover:text-mint" href={`/accounts/${account.id}`}>{account.name}</Link><p className="mt-1 text-[11px] capitalize leading-4 text-muted">{account.accountKind} · {account.currencyCode} · as of {formatRecordingTime(account.asOf, timezone)}</p></div>
        <p className="shrink-0 text-right text-[15px] font-medium tabular-nums text-ink">{formatEffectiveBalance(account.balance, account.currencyCode)}</p>
      </li>)}
    </ul>
  );
}

function TrackedAssetsCard({ accounts }: { accounts: TrackedAccount[] | null }) {
  return (
    <section aria-labelledby="tracked-assets-title" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className={TITLE} id="tracked-assets-title">Tracked assets</h2>
        <Link className={LINK_ACTION} href="/accounts">Manage accounts</Link>
      </div>
      <TrackedAssetTotals accounts={accounts} />
      <p className="mt-auto border-t border-border pt-3 text-[12px] text-muted">Latest balances · grouped by native currency</p>
    </section>
  );
}

function TrackedAssetTotals({ accounts }: { accounts: TrackedAccount[] | null }) {
  if (accounts === null) return <p className="account-form-message mt-5" role="alert">Account balances are unavailable. Check the account balance projection migration.</p>;
  const active = accounts.filter((account) => account.status === "active");
  const includedCashAndBank = active.filter((account) => account.accountKind !== "investment" && account.includeInAssets);
  const availableBalances = includedCashAndBank.flatMap((account) => account.balance === null ? [] : [{ currencyCode: account.currencyCode, amount: account.balance }]);
  const missingBalances = includedCashAndBank.filter((account) => account.balance === null).length;
  const totals = sumByCurrency(availableBalances);
  return (
    <>
      {totals.length === 0 ? (
        <p className="mt-4 text-[13px] leading-5 text-muted">No included bank or cash balances are available. <Link className="font-medium text-mint underline underline-offset-4" href="/accounts/new">Add an account</Link></p>
      ) : (
        <ul className="mt-4 space-y-2">
          {totals.map((total) => <li className="flex min-h-12 items-baseline justify-between gap-3 border-b border-border pb-2" key={total.currencyCode}><span className="text-[12px] font-medium text-muted">{total.currencyCode}</span><span className="text-[22px] font-semibold tabular-nums text-ink sm:text-[26px]">{formatMoney(total.amount, total.currencyCode)}</span></li>)}
        </ul>
      )}
      {missingBalances > 0 && <p className="mt-3 text-[12px] text-[#e2d2a3]">{missingBalances} included account {missingBalances === 1 ? "balance is" : "balances are"} unavailable; totals omit them.</p>}
    </>
  );
}

function AccountsCard({ accounts, timezone }: { accounts: TrackedAccount[] | null; timezone: string }) {
  if (accounts === null) return <section className={CARD}><p className="account-form-message" role="alert">Accounts are unavailable. Check the account balance projection migration.</p></section>;
  const active = accounts.filter((account) => account.status === "active");
  const investments = active.filter((account) => account.accountKind === "investment");
  const excludedNonInvestments = active.filter((account) => account.accountKind !== "investment" && !account.includeInAssets);
  return (
    <section aria-labelledby="accounts-title" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className={TITLE} id="accounts-title">Accounts</h2>
        <Link className={LINK_ACTION} href="/accounts">Manage accounts</Link>
      </div>
      {investments.length === 0 && excludedNonInvestments.length === 0 && (
        <div className={`mt-4 ${EMPTY_BOX}`}>
          {active.length === 0
            ? <>No accounts yet. <Link className="font-medium text-mint underline underline-offset-4" href="/accounts/new">Add an account</Link></>
            : <>No investment or excluded accounts. <Link className="font-medium text-mint underline underline-offset-4" href="/accounts">Manage accounts</Link></>}
        </div>
      )}
      {investments.length > 0 && (
        <div className="mt-2">
          <p className="text-[12px] font-medium text-ink">Investment account ledgers</p>
          <NativeAccountRows accounts={investments} timezone={timezone} />
          <p className="mt-2 text-[11px] leading-4 text-muted">Contributions, not market value.</p>
        </div>
      )}
      {excludedNonInvestments.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <p className="text-[12px] font-medium text-ink">Other bank and cash accounts · excluded from tracked assets</p>
          <NativeAccountRows accounts={excludedNonInvestments} timezone={timezone} />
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
    monthStart,
    currentMonthStart,
    today,
    timezone,
    monthlyTotals,
    unresolvedCurrencies,
    categoryRows,
    accounts,
    recentTransactions,
    recentFxToday,
  } = props;

  return (
    <AppShell>
      <div className="mx-auto max-w-[1500px] space-y-4 sm:space-y-6">
        <h1 className="sr-only">Dashboard</h1>
        <div className="grid gap-4 lg:grid-cols-12">
          <GridCell wide><TrackedAssetsCard accounts={accounts} /></GridCell>
          <GridCell>
            <MonthlySummaryCard
              currentMonthStart={currentMonthStart}
              monthStart={monthStart}
              timezone={timezone}
              today={today}
              totals={monthlyTotals}
              unresolvedCurrencies={unresolvedCurrencies}
            />
          </GridCell>

          <GridCell wide><MonthlyTrendChart currentMonthStart={currentMonthStart} monthlyTotals={monthlyTotals} /></GridCell>
          <GridCell><SpendingByCategoryCard categoryRows={categoryRows} monthStart={monthStart} /></GridCell>

          <GridCell wide><RecentActivityCard recentFxToday={recentFxToday} recentTransactions={recentTransactions} /></GridCell>
          <GridCell><BudgetProgressCard categoryRows={categoryRows} monthStart={monthStart} /></GridCell>

          <div className="h-full min-w-0 lg:col-span-12"><AccountsCard accounts={accounts} timezone={timezone} /></div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-border pt-5 text-[11px] leading-5 text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>Faylo private workspace</span>
          <span>Card settlements reduce cash, not spending. Outstanding card balances are not tracked; tracked assets can overstate net worth.</span>
        </footer>
      </div>
    </AppShell>
  );
}
