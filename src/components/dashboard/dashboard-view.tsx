import Link from "next/link";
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
import type { MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import { MonthlyTrendChart } from "@/components/dashboard/monthly-trend-chart";
import { categoryPath, formatRecordingTime, formatSignedAmount, formatTransactionAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import type { TransactionCategory, TransactionRecord } from "@/lib/transactions/repository";

export type DashboardViewProps = {
  email: string | null;
  ownerId: string;
  monthStart: string;
  currentMonthStart: string;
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
  kind,
  monthStart,
  currentMonthStart,
}: {
  totals: MonthlyDashboardTotal[];
  kind: "income" | "expense";
  monthStart: string;
  currentMonthStart: string;
}) {
  const currentRows = rowsForMonth(totals, monthStart, kind);
  const previousRows = rowsForMonth(totals, previousMonthStart(monthStart), kind);
  const comparison = monthComparison(currentRows, previousRows, monthStart, currentMonthStart);
  if (comparison.status === "current") {
    return <p className="mt-4 text-[12px] leading-5 text-muted">Month to date · full-month comparison is not available.</p>;
  }
  if (comparison.status === "insufficient") {
    return <p className="mt-4 text-[12px] leading-5 text-muted">Insufficient tracking history for a direct comparison with the previous month.</p>;
  }
  if (comparison.status === "coverage") {
    return <p className="mt-4 text-[12px] leading-5 text-muted">Previous month has different account coverage · direct comparison omitted.</p>;
  }
  return (
    <div className="mt-4 border-t border-border pt-3">
      <p className="text-[11px] font-medium text-muted">Change from previous month · same account coverage</p>
      {comparison.changes.length === 0 ? (
        <p className="mt-2 text-[12px] text-muted">No currency-level activity to compare.</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {comparison.changes.map((change) => <li className="text-[12px] tabular-nums text-ink" key={change.currencyCode}>{change.currencyCode} {formatDelta(change.amount, change.currencyCode)}</li>)}
        </ul>
      )}
    </div>
  );
}

function MonthlySummaryCard({
  title,
  kind,
  monthStart,
  currentMonthStart,
  totals,
}: {
  title: string;
  kind: "income" | "expense";
  monthStart: string;
  currentMonthStart: string;
  totals: MonthlyDashboardTotal[];
}) {
  const rows = rowsForMonth(totals, monthStart, kind);
  const summary = summarizeMonth(rows);
  const nativeTotals = sumByCurrency(rows.flatMap((row) =>
    row.currencyCode && row.totalAmount !== null ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }] : [],
  ));
  const isIncome = kind === "income";
  const showJpyReference = nativeTotals.some((row) => row.currencyCode !== "JPY") || (summary?.unresolvedTransactionCount ?? 0) > 0;
  return (
    <section aria-label={`${title} report`} className="flex h-full min-w-0 flex-col rounded-3xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-medium text-ink sm:text-[16px]">{title}</h2>
        <span aria-hidden="true" className={isIncome ? "size-2 shrink-0 rounded-full bg-mint" : "size-2 shrink-0 rounded-full bg-muted/70"} />
      </div>
      <p className="mt-1 text-[12px] leading-5 text-muted">{monthStart === currentMonthStart ? "Current month to date" : "Selected full month"} · original currency</p>
      <section aria-label={`${title} in original currencies`}>
      {nativeTotals.length === 0 ? (
        <p className="mt-3 text-[12px] leading-4 text-muted sm:mt-5 sm:text-[14px]">
          {summary?.includedTransactionCount === 0
            ? kind === "expense" && summary.coverageStatus === "fully_tracked"
              ? "No spending recorded in this completely tracked month."
              : kind === "expense" && summary.coverageStatus === "partial_account_coverage"
                ? "No recorded spending; account coverage was partial."
                : kind === "expense"
                  ? "No recorded spending; tracking history is insufficient to confirm zero activity."
                  : "No income recorded this month."
            : `No ${kind} recorded this month.`}
        </p>
      ) : (
        <ul className="mt-2 space-y-3">
          {nativeTotals.map((row) => {
            const count = rows.find((entry) => entry.currencyCode === row.currencyCode)?.transactionCount ?? 0;
            return <li className="min-w-0" key={row.currencyCode}>
              <span className="block text-[12px] leading-5 text-muted">{row.currencyCode} · {count} {count === 1 ? "event" : "events"}</span>
              <span className={isIncome ? "block break-words text-[clamp(1.125rem,5vw,1.75rem)] font-semibold leading-tight tabular-nums text-mint" : "block break-words text-[clamp(1.125rem,5vw,1.75rem)] font-semibold leading-tight tabular-nums text-ink"}>{formatMoney(row.amount, row.currencyCode)}</span>
            </li>;
          })}
        </ul>
      )}
      </section>
      {showJpyReference && <div className="mt-5 border-t border-border pt-3">
        <p className="text-[12px] font-medium leading-5 text-ink">
          JPY estimate · {summary?.resolvedJpyTotal !== null && summary?.resolvedJpyTotal !== undefined
            ? <span className="text-[16px] font-semibold tabular-nums">{formatMoney(summary.resolvedJpyTotal, "JPY")}</span>
            : summary?.includedTransactionCount === 0 ? "no included transactions" : "not available"}
        </p>
        {summary?.unresolvedTransactionCount ? (
          <p className="mt-1 text-[12px] leading-5 text-[#e6b6a1]">JPY estimate incomplete · {summary.unresolvedTransactionCount} missing {summary.unresolvedTransactionCount === 1 ? "rate" : "rates"} · <Link className="font-medium text-mint underline underline-offset-4" href="#jpy-estimate-details">Details</Link></p>
        ) : summary?.includedTransactionCount ? (
          <p className="mt-1 text-[12px] leading-5 text-muted">Complete · all {summary.includedTransactionCount} included transactions have resolved JPY snapshots.</p>
        ) : null}
      </div>}
      <ComparisonNote totals={totals} kind={kind} monthStart={monthStart} currentMonthStart={currentMonthStart} />
    </section>
  );
}

function JpyDetails({ totals, monthStart }: { totals: MonthlyDashboardTotal[]; monthStart: string }) {
  const unresolved = (["expense", "income"] as const).flatMap((kind) => rowsForMonth(totals, monthStart, kind))
    .reduce((count, row) => Math.max(count, row.unresolvedTransactionCount), 0);
  if (unresolved === 0) return null;
  return (
    <details className="rounded-2xl border border-border bg-surface px-4" id="jpy-estimate-details">
      <summary className="flex min-h-11 cursor-pointer items-center text-[12px] font-medium text-ink underline decoration-border underline-offset-4">JPY estimate details</summary>
      <div className="pb-4 text-[13px] leading-5 text-muted">
        <p>JPY estimates use stored per-transaction snapshots; original-currency income and spending remain authoritative. Unavailable or not-yet-eligible exchange rates are excluded from the resolved JPY subtotal. Missing conversions are not treated as zero. Future-effective transactions become eligible on their economic date; open transaction history and retry eligible lookups from each transaction detail.</p>
        <Link className="mt-2 inline-flex min-h-11 items-center font-medium text-mint underline underline-offset-4" href="/transactions">Open transaction history</Link>
      </div>
    </details>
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


function CategorySpending({
  monthStart,
  rows,
  categories,
  available,
}: {
  monthStart: string;
  rows: MonthlyCategorySpending[] | null;
  categories: TransactionCategory[];
  available: boolean;
}) {
  if (!available || rows === null) {
    return <p className="account-form-message mt-5" role="alert">Category spending and budgets are unavailable. Check the dashboard reporting migration.</p>;
  }
  const grouped = groupCategoryRows(rows).filter((category) =>
    category.includedTransactionCount > 0 || category.unresolvedTransactionCount > 0,
  );
  const progressFor = (category: CategorySummary) => calculateBudgetProgress({
    limitJpy: category.budgetLimitJpy,
    resolvedJpyTotal: category.resolvedJpyTotal,
    resolvedTransactionCount: category.resolvedTransactionCount,
    unresolvedTransactionCount: category.unresolvedTransactionCount,
    includedTransactionCount: category.includedTransactionCount,
  });
  const rank = (category: CategorySummary) => {
    const progress = progressFor(category);
    if (progress.status === "incomplete" || category.unresolvedTransactionCount > 0) return [2, BigInt(0)] as const;
    if (progress.status === "complete" || progress.status === "zero_limit") {
      const spent = BigInt(progress.spentJpy);
      const limit = BigInt(progress.limitJpy);
      if (spent >= limit) return [0, limit === BigInt(0) ? BigInt(0) : spent * BigInt(100_000) / limit] as const;
      if (spent > BigInt(0)) return [1, limit === BigInt(0) ? BigInt(0) : spent * BigInt(100_000) / limit] as const;
    }
    return [3, BigInt(0)] as const;
  };
  grouped.sort((left, right) => {
    const a = rank(left);
    const b = rank(right);
    return a[0] - b[0] || (a[1] > b[1] ? -1 : a[1] < b[1] ? 1 : 0);
  });

  const renderBudgetRows = (categoriesToRender: CategorySummary[]) => categoriesToRender.slice(0, 5).map((category) => {
    const title = categoryPath(category.categoryName, category.parentCategoryName);
    const progress = progressFor(category);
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
  });
  const renderSpendingRows = (categoriesToRender: CategorySummary[]) => categoriesToRender.slice(0, 7).map((category) => (
    <li className="flex min-h-14 items-center justify-between gap-3 py-3" key={category.categoryId}>
      <Link className="min-w-0 break-words text-[13px] font-medium text-ink underline decoration-border underline-offset-4" href={`/categories?month=${monthStart.slice(0, 7)}&selected=${category.categoryId}`}>
        {categoryPath(category.categoryName, category.parentCategoryName)}
      </Link>
      <span className="shrink-0 text-right text-[12px] tabular-nums text-ink">
        {category.nativeTotals.length
          ? category.nativeTotals.map((total) => <span className="block" key={total.currencyCode}>{total.currencyCode} {formatMoney(total.amount, total.currencyCode)}</span>)
          : <span className="text-muted">—</span>}
      </span>
    </li>
  ));
  const indeterminate = grouped.filter((category) =>
    progressFor(category).status === "incomplete" || category.unresolvedTransactionCount > 0,
  );
  const definitive = grouped.filter((category) => !indeterminate.includes(category));

  return (
    <div className="mt-5 grid gap-6 lg:grid-cols-12">
      <section aria-label="Spending by category" className="min-w-0 lg:col-span-7">
        {grouped.length === 0
          ? <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted">No category spending recorded this month.</p>
          : <ul className="divide-y divide-border">{renderSpendingRows(grouped)}</ul>}
        {grouped.length > 5 && <p className="mt-2 text-[11px] text-muted">Showing up to 5 categories.</p>}
      </section>
      <section aria-label="Budget attention" className="min-w-0 lg:col-span-5">
        <h3 className="text-[13px] font-medium text-ink">Budget attention</h3>
        <p className="mt-1 text-[11px] leading-4 text-muted">Definitive budget pressure first; incomplete FX is separate.</p>
        {definitive.length === 0 && indeterminate.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted">No category spending or budgets for this month.</p>
        ) : (
          <>
            {definitive.length > 0 && <ul className="mt-2 divide-y divide-border">{renderBudgetRows(definitive)}</ul>}
            {indeterminate.length > 0 && <div className="mt-4 border-t border-border pt-3"><h4 className="text-[12px] font-medium text-[#e6b6a1]">Indeterminate · incomplete FX</h4><ul className="divide-y divide-border">{renderBudgetRows(indeterminate)}</ul></div>}
          </>
        )}
        {definitive.length + indeterminate.length > 5 && <p className="mt-2 text-[11px] text-muted">Showing up to 5 categories per group.</p>}
      </section>
    </div>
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

function TrackedAssets({ accounts }: { accounts: TrackedAccount[] | null }) {
  if (accounts === null) return <p className="account-form-message mt-5" role="alert">Account balances are unavailable. Check the account balance projection migration.</p>;
  const active = accounts.filter((account) => account.status === "active");
  const includedCashAndBank = active.filter((account) => account.accountKind !== "investment" && account.includeInAssets);
  const availableBalances = includedCashAndBank.flatMap((account) => account.balance === null ? [] : [{ currencyCode: account.currencyCode, amount: account.balance }]);
  const missingBalances = includedCashAndBank.filter((account) => account.balance === null).length;
  const totals = sumByCurrency(availableBalances);
  return (
    <>
      {totals.length === 0 ? (
        <p className="mt-3 text-[13px] leading-5 text-muted">No included bank or cash balances are available.</p>
      ) : (
        <ul className="mt-2 space-y-3">
          {totals.map((total) => <li className="min-w-0 border-b border-border pb-2" key={total.currencyCode}><span className="block text-[12px] font-medium leading-5 text-muted">{total.currencyCode} · current balance</span><span className="block break-words text-[22px] font-semibold leading-tight tabular-nums text-ink sm:text-[26px]">{formatMoney(total.amount, total.currencyCode)}</span></li>)}
        </ul>
      )}
      {missingBalances > 0 && <p className="mt-3 text-[12px] text-[#e2d2a3]">{missingBalances} included account {missingBalances === 1 ? "balance is" : "balances are"} unavailable; totals omit them.</p>}
      {active.length === 0 && <div className="mt-5 border-t border-border pt-4"><Link className="inline-flex min-h-10 items-center text-[12px] font-medium text-mint underline underline-offset-4" href="/accounts/new">Add an account</Link></div>}
    </>
  );
}

function AccountLedgerDetails({ accounts, timezone }: { accounts: TrackedAccount[] | null; timezone: string }) {
  if (accounts === null) return null;
  const active = accounts.filter((account) => account.status === "active");
  const investments = active.filter((account) => account.accountKind === "investment");
  const excludedNonInvestments = active.filter((account) => account.accountKind !== "investment" && !account.includeInAssets);
  if (investments.length === 0 && excludedNonInvestments.length === 0) return null;
  return (
    <details className="rounded-2xl border border-border bg-surface px-4">
      <summary className="flex min-h-11 cursor-pointer items-center text-[12px] font-medium text-ink underline decoration-border underline-offset-4">Investment and excluded account details</summary>
      <div className="space-y-4 border-t border-border pb-4">
        {investments.length > 0 && <section aria-label="Investment ledger balances" className="pt-4">
          <h3 className="text-[13px] font-medium text-ink">Investment ledger balances</h3>
          <NativeAccountRows accounts={investments} timezone={timezone} />
          <p className="mt-2 text-[11px] leading-4 text-muted">Ledger balances are not investment market valuations.</p>
        </section>}
        {excludedNonInvestments.length > 0 && <section aria-label="Excluded bank and cash accounts" className="border-t border-border pt-4">
          <h3 className="text-[13px] font-medium text-ink">Bank and cash accounts · excluded from tracked balances</h3>
          <NativeAccountRows accounts={excludedNonInvestments} timezone={timezone} />
        </section>}
        <p className="text-[11px] leading-4 text-muted">Current balances are independent of the selected month. Currency totals remain separate; Faylo does not calculate a cross-currency total or net worth.</p>
      </div>
    </details>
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
  if (record.kind === "card_settlement") return `${formatTransactionDate(record.occurredOn)} · card payment · cash movement, not spending`;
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

function MonthControls({ monthStart, currentMonthStart }: { monthStart: string; currentMonthStart: string }) {
  const previous = previousMonthStart(monthStart);
  const next = new Date(`${monthStart}T00:00:00.000Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const nextStart = next.toISOString().slice(0, 10);
  return (
    <div className="flex min-w-0 items-center gap-1 rounded-2xl border border-border bg-surface p-1">
      <Link aria-label="Previous month" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted transition-colors hover:bg-raised hover:text-ink" href={`/?month=${previous.slice(0, 7)}`}>←</Link>
      <form action="/" className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-1" method="get">
        <label className="sr-only" htmlFor="dashboard-month">Choose month</label>
        <input className="account-field-control min-h-11 min-w-0 w-full px-2 text-[12px] sm:text-[13px]" id="dashboard-month" max={currentMonthStart.slice(0, 7)} name="month" type="month" defaultValue={monthStart.slice(0, 7)} />
        <button className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border bg-raised px-2 text-[12px] font-medium text-ink transition-colors hover:bg-[#292929]" type="submit">View</button>
      </form>
      {monthStart < currentMonthStart ? <Link aria-label="Next month" className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-border text-muted transition-colors hover:bg-raised hover:text-ink" href={`/?month=${nextStart.slice(0, 7)}`}>→</Link> : <button aria-label="Next month" className="inline-flex min-h-11 min-w-11 shrink-0 cursor-not-allowed items-center justify-center rounded-xl border border-border text-muted opacity-40" disabled type="button">→</button>}
    </div>
  );
}

export function DashboardView(props: DashboardViewProps) {
  const {
    ownerId,
    monthStart,
    currentMonthStart,
    timezone,
    monthlyTotals,
    categoryRows,
    accounts,
    categories,
    recentTransactions,
    recentFxToday,
  } = props;
  const totals = monthlyTotals ?? [];
  const expenseSummary = summarizeMonth(rowsForMonth(totals, monthStart, "expense"));
  const incomeSummary = summarizeMonth(rowsForMonth(totals, monthStart, "income"));
  const recent = recentTransactions?.slice(0, 5) ?? [];
  const asOf = expenseSummary?.asOf ?? incomeSummary?.asOf;

  return (
    <AppShell accountShortcuts={accounts} ownerId={ownerId}>
      <div className="mx-auto max-w-[1240px] space-y-4 sm:space-y-6">
        <header className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <h1 className="text-[28px] font-medium leading-tight tracking-[-0.045em] text-ink sm:text-[38px]">Dashboard</h1>
          <div className="flex flex-wrap items-center gap-2"><MonthControls currentMonthStart={currentMonthStart} monthStart={monthStart} /><Link className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-mint px-4 text-[13px] font-medium text-[#10231a] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint" href="/transactions?create=expense">Add transaction <span aria-hidden="true">+</span></Link></div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] text-muted">
          <span>Reporting timezone · {timezone}</span>
          {asOf && <span>Snapshot · {formatRecordingTime(asOf, timezone)}</span>}
        </div>
        {monthlyTotals === null && <p className="account-form-message" role="alert">Monthly income and spending are unavailable. Check the dashboard reporting migration.</p>}


        <div className="grid min-w-0 gap-4 lg:grid-cols-3 lg:items-stretch">
          {monthlyTotals === null ? (
            <div className="rounded-3xl border border-border bg-surface p-5 text-[13px] text-muted" role="alert">Monthly totals could not be loaded.</div>
          ) : (
            <>
              <MonthlySummaryCard currentMonthStart={currentMonthStart} kind="expense" title="Spending" monthStart={monthStart} totals={totals} />
              <MonthlySummaryCard currentMonthStart={currentMonthStart} kind="income" title="Income" monthStart={monthStart} totals={totals} />
            </>
          )}
          <section aria-labelledby="tracked-assets-title" className="flex min-w-0 flex-col rounded-3xl border border-border bg-surface p-4 sm:p-5">
            <div>
              <h2 className="text-[15px] font-medium text-ink sm:text-[16px]" id="tracked-assets-title">Cash balances now</h2>
              <p className="mt-1 text-[12px] leading-5 text-muted">Native currency · current, not month-filtered</p>
            </div>
            <TrackedAssets accounts={accounts} />
            <Link className="mt-auto inline-flex min-h-11 items-center self-start pt-4 text-[12px] font-medium text-mint underline underline-offset-4 sm:text-[13px]" href="/accounts">Manage accounts</Link>
          </section>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-12">
          <MonthlyTrendChart currentMonthStart={currentMonthStart} monthlyTotals={monthlyTotals} />
          <section aria-labelledby="recent-activity-title" className="min-w-0 rounded-3xl border border-border bg-surface p-5 lg:col-span-5 sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div><p className="text-[12px] text-muted">Latest posted activity · all months</p><h2 className="mt-1 text-[18px] font-medium tracking-[-0.03em] text-ink" id="recent-activity-title">Recent activity</h2></div>
              <Link className="inline-flex min-h-11 items-center text-[12px] font-medium text-mint underline underline-offset-4" href="/transactions">See history</Link>
            </div>
            {recentTransactions === null ? (
              <p className="account-form-message mt-5" role="alert">Recent activity is unavailable. Try reloading the transaction history.</p>
            ) : recent.length === 0 ? (
              <div className="mt-5 rounded-2xl border border-dashed border-border px-5 py-8 text-center"><span className="mx-auto flex size-10 items-center justify-center rounded-full border border-border bg-canvas text-muted"><Icon className="size-[18px]" name="activity" /></span><h3 className="mt-3 text-[13px] font-medium text-ink">No transactions yet</h3><p className="mt-1.5 text-[12px] leading-5 text-muted">Opening balances stay separate. Add income or spending to begin transaction history.</p></div>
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
        </div>
        {monthlyTotals !== null && <JpyDetails monthStart={monthStart} totals={totals} />}
        <AccountLedgerDetails accounts={accounts} timezone={timezone} />
        {monthlyTotals !== null && <CoverageBanner monthStart={monthStart} totals={totals} />}

        <section aria-labelledby="category-spending-title" className="min-w-0 rounded-3xl border border-border bg-surface p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div><p className="text-[12px] text-muted">Selected month · native currency and JPY limits</p><h2 className="mt-1 text-[18px] font-medium tracking-[-0.03em] text-ink" id="category-spending-title">Spending categories</h2></div>
            <Link className="inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4" href={`/categories?month=${monthStart.slice(0, 7)}`}>Manage categories</Link>
          </div>
          <CategorySpending available={categoryRows !== null} categories={categories} monthStart={monthStart} rows={categoryRows} />
        </section>

        <footer className="flex flex-col gap-2 border-t border-border pt-5 text-[11px] leading-5 text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>Faylo private workspace</span>
          <span>Card settlements reduce cash, not spending. Outstanding card balances are not tracked; tracked assets can overstate net worth.</span>
        </footer>
      </div>
    </AppShell>
  );
}
