import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell, Icon } from "@/components/app-shell";
import { formatEffectiveBalance } from "@/lib/accounts/presentation";
import { formatMoney } from "@/lib/accounts/money";
import type { TrackedAccount } from "@/lib/accounts/repository";
import {
  calculateBudgetProgress,
  compareNativeTotals,
  previousMonthStart,
  sumByCurrency,
  type CurrencyAmount,
} from "@/lib/dashboard/presentation";
import { monthDateRange, summarizeMonthlyCashFlow, type MonthlyKindJpyTotals } from "@/lib/dashboard/monthly-summary";
import type { MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import { MonthlyTrendChart } from "@/components/dashboard/monthly-trend-chart";
import { categoryPath, formatRecordingTime, formatSignedAmount, formatTransactionAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import type { TransactionCategory, TransactionRecord } from "@/lib/transactions/repository";

export type DashboardViewProps = {
  email: string | null;
  monthStart: string;
  currentMonthStart: string;
  today: string;
  timezone: string;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  categoryRows: MonthlyCategorySpending[] | null;
  accounts: TrackedAccount[] | null;
  categories: TransactionCategory[];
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

type CategorySummary = Omit<MonthlyCategorySpending, "currencyCode" | "nativeTotal" | "transactionCount"> & {
  nativeTotals: CurrencyAmount[];
};

const CARD = "min-w-0 rounded-3xl border border-border bg-surface p-4 sm:p-6";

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

function groupCategoryRows(rows: MonthlyCategorySpending[]): CategorySummary[] {
  const grouped = new Map<string, { summary: MonthlyCategorySpending; nativeAmounts: CurrencyAmount[] }>();
  for (const row of rows) {
    let group = grouped.get(row.categoryId);
    if (!group) {
      group = { summary: row, nativeAmounts: [] };
      grouped.set(row.categoryId, group);
    }
    if (row.currencyCode !== null && row.nativeTotal !== null) {
      group.nativeAmounts.push({ currencyCode: row.currencyCode, amount: row.nativeTotal });
    }
  }
  return [...grouped.values()].map(({ summary, nativeAmounts }) => ({
    ...summary,
    nativeTotals: sumByCurrency(nativeAmounts),
  }));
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

function ComparisonNote({
  totals,
  monthStart,
  currentMonthStart,
}: {
  totals: MonthlyDashboardTotal[];
  monthStart: string;
  currentMonthStart: string;
}) {
  const kinds = [
    { kind: "income", label: "Income" },
    { kind: "expense", label: "Spending" },
  ] as const;
  const comparisons = kinds.map(({ kind, label }) => {
    const currentRows = rowsForMonth(totals, monthStart, kind);
    const previousRows = rowsForMonth(totals, previousMonthStart(monthStart), kind);
    return { label, comparison: monthComparison(currentRows, previousRows, monthStart, currentMonthStart) };
  });
  if (comparisons[0]?.comparison.status === "current") {
    return <p className="text-[12px] leading-5 text-muted">Month to date · full-month comparison is not available.</p>;
  }
  if (comparisons.some(({ comparison }) => comparison.status === "insufficient")) {
    return <p className="text-[12px] leading-5 text-muted">No direct comparison · insufficient tracking history.</p>;
  }
  if (comparisons.some(({ comparison }) => comparison.status === "coverage")) {
    return <p className="text-[12px] leading-5 text-muted">No direct comparison · account coverage differs from last month.</p>;
  }
  const changes = comparisons.flatMap(({ label, comparison }) => comparison.changes.map((change) => ({ ...change, label })));
  if (changes.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] tabular-nums text-muted">
      {changes.map((change) => <li className="text-ink" key={`${change.label}-${change.currencyCode}`}>vs last month · {change.label} {change.currencyCode} {formatDelta(change.amount, change.currencyCode)}</li>)}
    </ul>
  );
}

function MetricRow({
  label,
  value,
  tone,
  width,
  barClassName,
  showBar = true,
}: {
  label: string;
  value: string;
  tone?: string;
  width: number;
  barClassName: string;
  showBar?: boolean;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-[15px] text-[#d5d9d6]">{label}</dt>
        <dd className={`whitespace-nowrap text-[20px] font-medium tabular-nums sm:text-[22px] ${tone ?? "text-ink"}`}>{value}</dd>
      </div>
      {showBar && <div aria-hidden="true" className="mt-2 h-[7px] overflow-hidden rounded-full bg-[#303230]"><div className={`h-full rounded-full ${barClassName}`} style={{ width: `${width}%` }} /></div>}
    </div>
  );
}

function figureText(amount: string | null): string {
  return amount === null ? "—" : formatMoney(amount, "JPY");
}

function nativeLines(incomeRows: MonthlyDashboardTotal[], expenseRows: MonthlyDashboardTotal[]): string[] {
  const income = sumByCurrency(incomeRows.flatMap((row) => row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : []));
  const expense = sumByCurrency(expenseRows.flatMap((row) => row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : []));
  const currencies = [...new Set([...income, ...expense].map((entry) => entry.currencyCode))].filter((code) => code !== "JPY").sort();
  return currencies.map((code) => {
    const incomeAmount = income.find((entry) => entry.currencyCode === code)?.amount;
    const expenseAmount = expense.find((entry) => entry.currencyCode === code)?.amount;
    return `${code} · income ${incomeAmount ? formatMoney(incomeAmount, code) : "—"} · spending ${expenseAmount ? formatMoney(expenseAmount, code) : "—"}`;
  });
}

function percentTone(percent: number): string {
  if (percent > 100) return "bg-[#df8580]";
  if (percent > 80) return "bg-[#dfaa71]";
  return "bg-mint";
}

function barWidth(amount: string | null, maximum: number): number {
  if (amount === null || maximum <= 0) return 0;
  return Math.min(100, (Number(amount) / maximum) * 100);
}

function MonthlySummaryCard({
  currentMonthStart,
  monthStart,
  timezone,
  today,
  totals,
}: {
  currentMonthStart: string;
  monthStart: string;
  timezone: string;
  today: string;
  totals: MonthlyDashboardTotal[];
}) {
  const incomeRows = rowsForMonth(totals, monthStart, "income");
  const expenseRows = rowsForMonth(totals, monthStart, "expense");
  const summary = summarizeMonthlyCashFlow(kindJpyTotals(summarizeMonth(incomeRows)), kindJpyTotals(summarizeMonth(expenseRows)));
  const scale = Math.max(Number(summary.income.amount ?? 0), Number(summary.expense.amount ?? 0));
  const netTone = summary.net === null ? "text-muted" : summary.net.startsWith("-") ? "text-[#e6b6a1]" : "text-mint";
  const percent = summary.incomeSpent.kind === "percent" ? Number.parseFloat(summary.incomeSpent.label) : 0;
  const native = nativeLines(incomeRows, expenseRows);

  return (
    <section aria-labelledby="monthly-summary-title" className={`${CARD} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[17px] font-medium tracking-[-0.03em] text-ink sm:text-[18px]" id="monthly-summary-title">Monthly summary</h2>
        <MonthControls currentMonthStart={currentMonthStart} monthStart={monthStart} />
      </div>
      {summary.isEmpty ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border px-4 py-8 text-center">
          <p className="text-[13px] text-muted">No posted income or spending this month.</p>
          <Link className="inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4" href="/transactions/new">Add transaction</Link>
        </div>
      ) : (
        <>
          <div>
            <p className="text-[13px] text-muted">Net cash flow</p>
            <p className={`mt-1 text-[clamp(32px,9vw,46px)] font-semibold leading-tight tracking-[-0.045em] tabular-nums ${netTone}`}>
              {summary.net === null ? "—" : formatSignedAmount(summary.net, "JPY")}
            </p>
            {summary.missingRateCount > 0 && (
              <details className="mt-2 text-[12px] leading-5 text-muted">
                <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1 font-medium text-[#e2d2a3]"><span>{summary.missingRateCount} {summary.missingRateCount === 1 ? "rate" : "rates"} missing</span><span className="font-normal text-muted">· Details</span></summary>
                <p className="mt-1">Incomplete reference · {summary.missingRateCount} included {summary.missingRateCount === 1 ? "transaction has" : "transactions have"} no resolved JPY conversion. Unknown conversions are not treated as zero.</p>
              </details>
            )}
          </div>
          <dl className="grid gap-4">
            <MetricRow barClassName="bg-mint" label="Income" value={figureText(summary.income.amount)} width={barWidth(summary.income.amount, scale)} />
            <MetricRow barClassName="bg-[#dfb49f]" label="Expenses" value={figureText(summary.expense.amount)} width={barWidth(summary.expense.amount, scale)} />
            {summary.incomeSpent.kind !== "hidden" && (
              <MetricRow
                barClassName={percentTone(percent)}
                label="Income spent"
                showBar={summary.incomeSpent.kind === "percent"}
                value={summary.incomeSpent.kind === "percent" ? summary.incomeSpent.label : "—"}
                width={Math.min(100, percent)}
              />
            )}
          </dl>
          {native.length > 0 && (
            <ul className="text-[12px] leading-5 tabular-nums text-muted">
              {native.map((line) => <li key={line}>{line}</li>)}
            </ul>
          )}
          <ComparisonNote currentMonthStart={currentMonthStart} monthStart={monthStart} totals={totals} />
        </>
      )}
      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-[13px] text-muted">
        <span>{monthDateRange(monthStart, today)}</span>
        <span>JPY · {timezone}</span>
      </div>
    </section>
  );
}

function CoverageBanner({ totals, monthStart }: { totals: MonthlyDashboardTotal[]; monthStart: string }) {
  const expense = summarizeMonth(rowsForMonth(totals, monthStart, "expense"));
  if (!expense) return null;
  const coverage = expense.coverageStatus;
  if (coverage === "fully_tracked") {
    return <div className="rounded-2xl border border-[#315c48] bg-[#14231b] px-4 py-3 text-[13px] leading-5 text-[#c2e4cf]"><strong className="font-semibold">Fully tracked month.</strong> Account opening history covers this entire period{expense.includedTransactionCount === 0 ? "; zero posted spending is complete, not missing data." : "."}</div>;
  }
  if (coverage === "partial_account_coverage") {
    return <div className="rounded-2xl border border-[#5a4a2b] bg-[#211e15] px-4 py-3 text-[13px] leading-5 text-[#e2d2a3]"><strong className="font-semibold">Partial account coverage.</strong> Valid historical transactions remain included; not every tracked account was open for the full month. Month-over-month comparisons are shown only when account coverage matches.</div>;
  }
  return <div className="rounded-2xl border border-border bg-surface px-4 py-3 text-[13px] leading-5 text-muted"><strong className="font-medium text-ink">Insufficient tracking history.</strong> This period cannot be treated as a complete zero-activity month.</div>;
}

function CategoryList({
  rows,
  categories,
  monthStart,
}: {
  rows: MonthlyCategorySpending[];
  categories: TransactionCategory[];
  monthStart: string;
}) {
  const grouped = groupCategoryRows(rows);
  return (
    <>
      <ul className="mt-2 divide-y divide-border">
        {grouped.slice(0, 5).map((category) => {
          const title = categoryPath(category.categoryName, category.parentCategoryName);
          const progress = calculateBudgetProgress({
            limitJpy: category.budgetLimitJpy,
            resolvedJpyTotal: category.resolvedJpyTotal,
            resolvedTransactionCount: category.resolvedTransactionCount,
            unresolvedTransactionCount: category.unresolvedTransactionCount,
            includedTransactionCount: category.includedTransactionCount,
          });
          const sourceCategory = categories.find((item) => item.id === category.categoryId);
          const remainingText = progress.status === "complete" || progress.status === "zero_limit"
            ? BigInt(progress.remainingJpy) < BigInt(0)
              ? `Over by ${formatMoney((BigInt(progress.remainingJpy) * BigInt(-1)).toString(), "JPY")}`
              : `${formatMoney(progress.remainingJpy, "JPY")} remaining`
            : "";
          const progressText = progress.status === "complete"
            ? `${formatMoney(progress.spentJpy, "JPY")} of ${formatMoney(progress.limitJpy, "JPY")} · ${progress.percentageLabel} · ${remainingText}`
            : progress.status === "zero_limit"
              ? `${formatMoney(progress.spentJpy, "JPY")} of ${formatMoney(progress.limitJpy, "JPY")} · zero limit · ${remainingText}`
              : progress.status === "incomplete"
                ? `${progress.resolvedJpyTotal !== null ? `At least ${formatMoney(progress.resolvedJpyTotal, "JPY")} · ` : ""}Budget progress incomplete · remaining balance unavailable · ${progress.unresolvedCount} unresolved`
                : category.unresolvedTransactionCount > 0
                  ? `No budget · ${category.unresolvedTransactionCount} unresolved conversion${category.unresolvedTransactionCount === 1 ? "" : "s"}`
                  : category.includedTransactionCount === 0
                    ? "No spending recorded · no budget"
                    : category.resolvedJpyTotal !== null
                      ? `No budget · ${formatMoney(category.resolvedJpyTotal, "JPY")} resolved`
                      : "No budget";
          return (
            <li key={category.categoryId}>
              <Link className="category-list-row" href={`/categories?month=${monthStart.slice(0, 7)}&selected=${category.categoryId}`}>
                <span aria-hidden="true" className="category-row-mark" />
                <span className="min-w-0">
                  <span className="block break-words text-[13px] font-medium leading-4 text-ink">{title}{sourceCategory?.archivedAt ? " · archived" : ""}</span>
                  <span className="mt-1 block text-[10px] leading-4 text-muted">{category.includedTransactionCount} directly assigned {category.includedTransactionCount === 1 ? "expense" : "expenses"}</span>
                  <span className={progress.status === "incomplete" ? "mt-1 block break-words text-[10px] leading-4 text-[#e6b6a1]" : "mt-1 block break-words text-[10px] leading-4 text-muted"}>{progressText}</span>
                  {progress.status === "complete" && <span aria-label={`${title} budget progress`} aria-valuemax={100} aria-valuemin={0} aria-valuenow={progress.fillPercent} className="category-row-progress" role="progressbar"><span style={{ width: `${progress.fillPercent}%` }} /></span>}
                </span>
                <span className="max-w-[145px] self-start break-words pt-1 text-right text-[10px] leading-4 tabular-nums text-ink sm:text-[11px]">
                  {category.nativeTotals.length
                    ? category.nativeTotals.map((total) => <span className="block" key={total.currencyCode}>{total.currencyCode} {formatMoney(total.amount, total.currencyCode)}</span>)
                    : <span className="text-muted">—</span>}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {grouped.length > 5 && <p className="mt-2 text-[11px] text-muted">Showing up to 5 categories.</p>}
    </>
  );
}

function SpendingByCategoryCard({
  categories,
  categoryRows,
  monthStart,
}: {
  categories: TransactionCategory[];
  categoryRows: MonthlyCategorySpending[] | null;
  monthStart: string;
}) {
  return (
    <section aria-labelledby="category-spending-title" className={`${CARD} flex flex-col`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 className="text-[17px] font-medium tracking-[-0.03em] text-ink sm:text-[18px]" id="category-spending-title">Spending by category</h2>
        <Link className="inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4" href={`/categories?month=${monthStart.slice(0, 7)}`}>Manage categories</Link>
      </div>
      {categoryRows === null ? (
        <p className="account-form-message mt-5" role="alert">Category spending is unavailable. Check the dashboard reporting migration.</p>
      ) : categoryRows.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted">
          No category spending this month. <Link className="font-medium text-mint underline underline-offset-4" href="/transactions/new">Add transaction</Link>
        </div>
      ) : (
        <CategoryList categories={categories} monthStart={monthStart} rows={categoryRows} />
      )}
    </section>
  );
}

function BudgetProgressCard({
  categories,
  categoryRows,
  monthStart,
}: {
  categories: TransactionCategory[];
  categoryRows: MonthlyCategorySpending[] | null;
  monthStart: string;
}) {
  const budgetRows = categoryRows?.filter((row) => row.budgetLimitJpy !== null) ?? null;
  return (
    <section aria-labelledby="budget-progress-title" className={`${CARD} flex flex-col`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 className="text-[17px] font-medium tracking-[-0.03em] text-ink sm:text-[18px]" id="budget-progress-title">Budget progress</h2>
        <Link className="inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4" href={`/categories?month=${monthStart.slice(0, 7)}`}>Set budgets</Link>
      </div>
      {budgetRows === null ? (
        <p className="account-form-message mt-5" role="alert">Budget progress is unavailable. Check the dashboard reporting migration.</p>
      ) : budgetRows.length === 0 ? (
        <div className="mt-4 rounded-2xl border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted">
          No budgets set for this month. <Link className="font-medium text-mint underline underline-offset-4" href={`/categories?month=${monthStart.slice(0, 7)}`}>Set a budget</Link>
        </div>
      ) : (
        <CategoryList categories={categories} monthStart={monthStart} rows={budgetRows} />
      )}
    </section>
  );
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
    <section aria-labelledby="tracked-assets-title" className={`${CARD} flex flex-col`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-[17px] font-medium tracking-[-0.03em] text-ink sm:text-[18px]" id="tracked-assets-title">Tracked assets</h2>
        <Link className="inline-flex min-h-11 items-center text-[12px] font-medium text-mint underline underline-offset-4 sm:text-[13px]" href="/accounts">Manage accounts</Link>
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
    <section aria-labelledby="accounts-title" className={`${CARD} flex flex-col`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="text-[17px] font-medium tracking-[-0.03em] text-ink sm:text-[18px]" id="accounts-title">Accounts</h2>
        <Link className="inline-flex min-h-11 items-center text-[12px] font-medium text-mint underline underline-offset-4 sm:text-[13px]" href="/accounts">Manage accounts</Link>
      </div>
      {investments.length === 0 && excludedNonInvestments.length === 0 && (
        <div className="mt-4 rounded-2xl border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted">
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

function recentTitle(record: TransactionRecord): string {
  if (record.kind === "transfer") {
    const [source, destination] = record.accountMovements;
    return source && destination ? `${source.accountName} → ${destination.accountName}` : "Own-account transfer";
  }
  if (record.kind === "balance_adjustment") return "Balance adjustment";
  return record.merchant ?? record.categoryName;
}

function recentSubtitle(record: TransactionRecord): string {
  if (record.kind === "transfer") return `${formatTransactionDate(record.occurredOn)} · excluded from income and spending`;
  if (record.kind === "balance_adjustment") {
    const account = record.accountMovements[0]?.accountName ?? "Tracked account";
    return `${formatTransactionDate(record.occurredOn)} · ${account} · ${record.adjustmentReason ?? "Reason not available"}`;
  }
  return `${formatTransactionDate(record.occurredOn)} · ${record.categoryName}`;
}

function recentAmounts(record: TransactionRecord): string[] {
  if (record.kind === "transfer") return record.accountMovements.map((movement) => formatSignedAmount(movement.amount, movement.currencyCode));
  if (record.amount === null || record.currencyCode === null) return ["Account movement"];
  return [formatTransactionAmount(record.amount, record.currencyCode, record.kind)];
}

function recentReportingFx(record: TransactionRecord, today: string): string | null {
  if ((record.kind !== "income" && record.kind !== "expense") || !record.currencyCode || record.currencyCode === "JPY") return null;
  if (record.reportingFx?.status === "resolved" && record.reportingFx.convertedAmountJpy !== null) {
    return `JPY reference · ${formatMoney(record.reportingFx.convertedAmountJpy, "JPY")}`;
  }
  if (record.occurredOn > today) return "JPY conversion pending until its economic date";
  if (record.reportingFx?.status === "unavailable") return "JPY conversion unavailable · no eligible historical rate";
  return "JPY conversion unresolved · open transaction for details";
}

function RecentActivityCard({
  recentFxToday,
  recentTransactions,
}: {
  recentFxToday: string;
  recentTransactions: TransactionRecord[] | null;
}) {
  const recent = recentTransactions?.slice(0, 5) ?? [];
  return (
    <section aria-labelledby="recent-activity-title" className={CARD}>
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-[18px] font-medium tracking-[-0.03em] text-ink" id="recent-activity-title">Recent activity</h2>
        <Link className="inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4" href="/transactions">View all</Link>
      </div>
      {recentTransactions === null ? (
        <p className="account-form-message mt-5" role="alert">Recent activity is unavailable. Try reloading the transaction history.</p>
      ) : recent.length === 0 ? (
        <div className="mt-5 rounded-2xl border border-dashed border-border px-5 py-8 text-center">
          <span className="mx-auto flex size-10 items-center justify-center rounded-full border border-border bg-canvas text-muted"><Icon className="size-[18px]" name="activity" /></span>
          <p className="mt-3 text-[13px] text-muted">No posted activity yet. <Link className="font-medium text-mint underline underline-offset-4" href="/transactions/new">Add transaction</Link></p>
        </div>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {recent.map((record) => {
            const amounts = recentAmounts(record);
            const reportingFx = recentReportingFx(record, recentFxToday);
            return <li key={record.id}>
              <Link className="transaction-row-link flex min-h-[66px] items-center justify-between gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-canvas/70" href={`/transactions/${record.id}`}>
                <span className="min-w-0"><span className="block break-words text-[13px] leading-4 font-medium text-ink">{recentTitle(record)}</span><span className="mt-1 block break-words text-[11px] leading-4 text-muted">{recentSubtitle(record)}</span></span>
                <span aria-label="Native amount, account movements, and JPY reference" className={record.kind === "income" ? "shrink-0 text-right text-[14px] font-semibold tabular-nums text-mint" : "shrink-0 text-right text-[12px] font-medium tabular-nums text-ink"}>
                  {amounts.map((amount, index) => <span className="block whitespace-nowrap" key={`${record.id}-${index}`}>{amount}</span>)}
                  {reportingFx && <span className="mt-1 block max-w-[190px] text-[10px] font-normal leading-4 text-muted">{reportingFx}</span>}
                </span>
              </Link>
            </li>;
          })}
        </ul>
      )}
    </section>
  );
}

function MonthControls({ monthStart, currentMonthStart }: { monthStart: string; currentMonthStart: string }) {
  const previous = previousMonthStart(monthStart);
  const next = new Date(`${monthStart}T00:00:00.000Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const nextStart = next.toISOString().slice(0, 10);
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-2xl border border-border bg-canvas p-1">
      <Link aria-label="Previous month" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted transition-colors hover:bg-raised hover:text-ink" href={`/?month=${previous.slice(0, 7)}`}>←</Link>
      <form action="/" className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-1" method="get">
        <label className="sr-only" htmlFor="dashboard-month">Choose month</label>
        <input className="account-field-control min-h-11 min-w-0 w-full px-2 text-[12px] sm:text-[13px]" id="dashboard-month" max={currentMonthStart.slice(0, 7)} name="month" type="month" defaultValue={monthStart.slice(0, 7)} />
        <button className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-raised px-2 text-[12px] font-medium text-ink transition-colors hover:bg-[#292929]" type="submit">View</button>
      </form>
      {monthStart < currentMonthStart ? <Link aria-label="Next month" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted transition-colors hover:bg-raised hover:text-ink" href={`/?month=${nextStart.slice(0, 7)}`}>→</Link> : <button aria-label="Next month" className="inline-flex min-h-11 min-w-11 shrink-0 cursor-not-allowed items-center justify-center rounded-xl border border-border text-muted opacity-40" disabled type="button">→</button>}
    </div>
  );
}

function GridCell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={`min-w-0 ${wide ? "lg:col-span-7" : "lg:col-span-5"}`}>{children}</div>;
}

export function DashboardView(props: DashboardViewProps) {
  const {
    monthStart,
    currentMonthStart,
    today,
    timezone,
    monthlyTotals,
    categoryRows,
    accounts,
    categories,
    recentTransactions,
    recentFxToday,
  } = props;
  const totals = monthlyTotals ?? [];

  return (
    <AppShell>
      <div className="mx-auto max-w-[1240px] space-y-4 sm:space-y-6">
        <h1 className="sr-only">Dashboard</h1>
        {monthlyTotals === null ? (
          <p className="account-form-message" role="alert">Monthly income and spending are unavailable. Check the dashboard reporting migration.</p>
        ) : <CoverageBanner monthStart={monthStart} totals={totals} />}

        <div className="grid items-stretch gap-4 lg:grid-cols-12">
          <GridCell wide><TrackedAssetsCard accounts={accounts} /></GridCell>
          <GridCell>
            {monthlyTotals === null ? (
              <section className={CARD} role="alert"><p className="text-[13px] text-muted">Monthly totals could not be loaded.</p></section>
            ) : (
              <MonthlySummaryCard currentMonthStart={currentMonthStart} monthStart={monthStart} timezone={timezone} today={today} totals={totals} />
            )}
          </GridCell>

          <GridCell wide><MonthlyTrendChart currentMonthStart={currentMonthStart} monthlyTotals={monthlyTotals} /></GridCell>
          <GridCell><SpendingByCategoryCard categories={categories} categoryRows={categoryRows} monthStart={monthStart} /></GridCell>

          <GridCell wide><RecentActivityCard recentFxToday={recentFxToday} recentTransactions={recentTransactions} /></GridCell>
          <GridCell><BudgetProgressCard categories={categories} categoryRows={categoryRows} monthStart={monthStart} /></GridCell>

          <div className="min-w-0 lg:col-span-12"><AccountsCard accounts={accounts} timezone={timezone} /></div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-border pt-5 text-[11px] leading-5 text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>Faylo private workspace</span>
          <span>Card settlements reduce cash, not spending. Outstanding card balances are not tracked; tracked assets can overstate net worth.</span>
        </footer>
      </div>
    </AppShell>
  );
}
