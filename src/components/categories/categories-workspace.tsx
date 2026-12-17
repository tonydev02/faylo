import Link from "next/link";
import { AppShell, Icon } from "@/components/app-shell";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import { AddBudgetForm, BudgetEditor } from "@/components/dashboard/budget-forms";
import { CategoryCreateForm, CategoryRow } from "@/components/transactions/category-management-forms";
import { formatMoney } from "@/lib/accounts/money";
import { calculateBudgetProgress, monthLabel, sumByCurrency, type BudgetProgress, type CurrencyAmount } from "@/lib/dashboard/presentation";
import type { MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import { categoryPath } from "@/lib/transactions/presentation";
import type { TransactionCategory } from "@/lib/transactions/repository";

type CategorySummary = MonthlyCategorySpending & { nativeTotals: CurrencyAmount[] };
type CategoriesWorkspaceProps = {
  email: string | null;
  ownerId: string;
  accounts: Parameters<typeof AppShell>[0]["accountShortcuts"];
  categories: TransactionCategory[] | null;
  categoryRows: MonthlyCategorySpending[] | null;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  monthStart: string;
  currentMonthStart: string;
  selectedId: string | null;
  creating: boolean;
  notice: "categoryCreated" | "categorySaved" | "categoryArchived" | null;
};

const NOTICE_TEXT = {
  categoryCreated: "Category added.",
  categorySaved: "Category name updated.",
  categoryArchived: "Category archived. Existing transactions keep their history.",
} as const;

function categoriesHref(monthStart: string, selectedId?: string | null, creating = false): string {
  const query = new URLSearchParams({ month: monthStart.slice(0, 7) });
  if (selectedId) query.set("selected", selectedId);
  if (creating) query.set("create", "category");
  return `/categories?${query.toString()}`;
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

function addWholeYen(amounts: string[]): string {
  return amounts.reduce((total, amount) => total + BigInt(amount), BigInt(0)).toString();
}

function categoryBudgetProgress(row: MonthlyCategorySpending): BudgetProgress {
  return calculateBudgetProgress({
    limitJpy: row.budgetLimitJpy,
    resolvedJpyTotal: row.resolvedJpyTotal,
    resolvedTransactionCount: row.resolvedTransactionCount,
    unresolvedTransactionCount: row.unresolvedTransactionCount,
    includedTransactionCount: row.includedTransactionCount,
  });
}

function DirectBudgetSummary({ rows }: { rows: CategorySummary[] | null }) {
  if (rows === null) {
    return <div className="category-summary-card"><p className="category-summary-label">Direct-category budgets</p><p className="category-summary-value text-muted">Unavailable</p><p className="category-summary-note">Budget reporting could not be loaded.</p></div>;
  }

  const budgetRows = rows.filter((row) => row.budgetLimitJpy !== null);
  const budgetLimit = addWholeYen(budgetRows.map((row) => row.budgetLimitJpy!));
  const categoryProgress = budgetRows.map(categoryBudgetProgress);
  const complete = categoryProgress.every((progress) => progress.status === "complete" || progress.status === "zero_limit");
  const resolvedSpend = addWholeYen(budgetRows.flatMap((row) => row.resolvedJpyTotal === null ? [] : [row.resolvedJpyTotal]));
  const unresolvedCount = budgetRows.reduce((total, row) => total + row.unresolvedTransactionCount, 0);
  const progress = budgetRows.length === 0
    ? null
    : complete
      ? calculateBudgetProgress({
        limitJpy: budgetLimit,
        resolvedJpyTotal: addWholeYen(categoryProgress.flatMap((item) =>
          item.status === "complete" || item.status === "zero_limit" ? [item.spentJpy] : [],
        )),
        resolvedTransactionCount: budgetRows.reduce((total, row) => total + row.resolvedTransactionCount, 0),
        unresolvedTransactionCount: unresolvedCount,
        includedTransactionCount: budgetRows.reduce((total, row) => total + row.includedTransactionCount, 0),
      })
      : { status: "incomplete" as const, resolvedJpyTotal: resolvedSpend === "0" ? null : resolvedSpend, unresolvedCount };

  return (
    <div className="category-summary-card category-summary-budget">
      <p className="category-summary-label" style={{ fontSize: "var(--text-sm)", fontWeight: 500, letterSpacing: "normal", textTransform: "none" }}>Direct-category budgets</p>
      <p className="category-summary-value" style={{ lineHeight: 1.3, overflowWrap: "anywhere" }}>{budgetRows.length === 0 ? "No budget set" : formatMoney(budgetLimit, "JPY")}</p>
      {progress === null ? (
        <p className="category-summary-note" style={{ fontSize: "var(--text-sm)" }}>No expense budgets for this month.</p>
      ) : progress.status === "incomplete" ? (
        <p className="category-summary-note category-budget-summary-warning" style={{ fontSize: "var(--text-sm)" }}>
          {progress.resolvedJpyTotal !== null ? `At least ${formatMoney(progress.resolvedJpyTotal, "JPY")} resolved · ` : ""}
          {progress.unresolvedCount > 0 ? `${progress.unresolvedCount} unresolved conversion${progress.unresolvedCount === 1 ? "" : "s"}. ` : "Coverage incomplete. "}
          Progress is incomplete; remaining amount is not shown.
        </p>
      ) : progress.status === "complete" || progress.status === "zero_limit" ? (
        <>
          <div className="category-budget-summary-copy" style={{ fontSize: "var(--text-sm)" }}>
            <span style={{ overflowWrap: "anywhere" }}>{formatMoney(progress.spentJpy, "JPY")} spent of {formatMoney(progress.limitJpy, "JPY")}{progress.status === "complete" ? ` · ${progress.percentageLabel}` : " · zero limit"}</span>
            {progress.status === "complete"
              ? <strong style={{ overflowWrap: "anywhere" }}>{BigInt(progress.remainingJpy) < BigInt(0) ? `Over by ${formatMoney((-BigInt(progress.remainingJpy)).toString(), "JPY")}` : `${formatMoney(progress.remainingJpy, "JPY")} remaining`}</strong>
              : BigInt(progress.remainingJpy) < BigInt(0) ? <strong>Over by {formatMoney((-BigInt(progress.remainingJpy)).toString(), "JPY")}</strong> : null}
          </div>
          {progress.status === "complete" && <div aria-label="Direct-category budget progress" aria-valuemax={100} aria-valuemin={0} aria-valuenow={progress.fillPercent} className="category-budget-summary-progress" role="progressbar"><span style={{ width: `${progress.fillPercent}%` }} /></div>}
        </>
      ) : (
        <p className="category-summary-note" style={{ fontSize: "var(--text-sm)" }}>No expense budgets for this month.</p>
      )}
    </div>
  );
}

function ExpenseSummary({ totals }: { totals: MonthlyDashboardTotal[] | null }) {
  if (totals === null) {
    return <div className="category-summary-card"><p className="category-summary-label">All expenses · native amounts</p><p className="category-summary-value text-muted">Unavailable</p><p className="category-summary-note">Monthly reporting could not be loaded.</p></div>;
  }

  const rows = totals.filter((row) => row.kind === "expense");
  const nativeTotals = sumByCurrency(rows.flatMap((row) => row.currencyCode !== null && row.totalAmount !== null
    ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }]
    : []));
  const first = rows[0];
  const coverageLabel = first?.coverageStatus === "fully_tracked" ? "Full account coverage"
    : first?.coverageStatus === "partial_account_coverage" ? "Partial account coverage"
      : "Insufficient tracking history";
  const nativeLabel = nativeTotals.length > 0
    ? nativeTotals.map((total) => `${total.currencyCode} ${formatMoney(total.amount, total.currencyCode)}`).join(" · ")
    : first?.includedTransactionCount === 0 ? "No recorded expenses" : "Native totals unavailable";

  return (
    <div className="category-summary-card">
      <p className="category-summary-label" style={{ fontSize: "var(--text-sm)", fontWeight: 500, letterSpacing: "normal", textTransform: "none" }}>All expenses · native amounts</p>
      <p className="category-summary-value category-native-summary" style={{ fontSize: "var(--text-base)", lineHeight: 1.5, overflowWrap: "anywhere" }}>{nativeLabel}</p>
      <p className="category-summary-note" style={{ fontSize: "var(--text-sm)", overflowWrap: "anywhere" }}>{coverageLabel}{first?.unresolvedTransactionCount ? ` · ${first.unresolvedTransactionCount} unresolved JPY conversion${first.unresolvedTransactionCount === 1 ? "" : "s"}` : ""}</p>
    </div>
  );
}

function CategoryMonthPicker({ monthStart, currentMonthStart }: { monthStart: string; currentMonthStart: string }) {
  return (
    <form action="/categories" className="category-month-picker" data-draft-guard="true" data-draft-ignore="true" method="get">
      <label htmlFor="category-month">Month</label>
      <input id="category-month" max={currentMonthStart.slice(0, 7)} name="month" type="month" defaultValue={monthStart.slice(0, 7)} />
      <button type="submit">Go</button>
    </form>
  );
}

function CategoryListRow({
  category,
  parentName,
  spending,
  spendingAvailable,
  monthStart,
  selected,
}: {
  category: TransactionCategory;
  parentName: string | null;
  spending: CategorySummary | undefined;
  spendingAvailable: boolean;
  monthStart: string;
  selected: boolean;
}) {
  const path = categoryPath(category.name, parentName);
  const progress = category.kind === "expense" && spending && spending.budgetLimitJpy !== null
    ? categoryBudgetProgress(spending)
    : null;
  const primaryAmount = spending?.nativeTotals[0];
  const detail = category.kind === "income" ? "Income · no expense budgets"
    : !spendingAvailable ? "Spending data unavailable"
      : !spending ? "No spending or direct budget"
      : progress?.status === "incomplete" ? "Budget progress incomplete"
        : progress?.status === "complete" || progress?.status === "zero_limit"
          ? `${formatMoney(progress.spentJpy, "JPY")} of ${formatMoney(progress.limitJpy, "JPY")}${progress.status === "complete" ? ` · ${progress.percentageLabel}` : " · zero limit"}`
          : spending.unresolvedTransactionCount > 0 ? `Unbudgeted · ${spending.unresolvedTransactionCount} unresolved conversion${spending.unresolvedTransactionCount === 1 ? "" : "s"}`
            : spending.resolvedJpyTotal !== null ? `Unbudgeted · ${formatMoney(spending.resolvedJpyTotal, "JPY")} resolved JPY` : "Unbudgeted";
  const amount = primaryAmount ? formatMoney(primaryAmount.amount, primaryAmount.currencyCode) : category.kind === "income" ? "Income" : spendingAvailable ? "—" : "Unavailable";

  return (
    <li>
      <Link
        aria-current={selected ? "true" : undefined}
        className={`category-list-row${selected ? " is-selected" : ""}${category.archivedAt ? " is-archived" : ""}`}
        data-confirm-discard="true"
        style={{ alignItems: "start", gap: "8px", gridTemplateColumns: "8px minmax(0, 1fr) minmax(72px, 34%)", padding: "8px" }}
        data-master-item-id={category.id}
        href={categoriesHref(monthStart, category.id)}
        scroll={false}
      >
      <span aria-hidden="true" className={`category-row-mark${category.kind === "income" ? " is-income" : ""}`} style={{ alignSelf: "center" }} />
      <span className="min-w-0 flex-1">
        <span className="category-row-name" style={{ fontSize: "var(--text-sm)", lineHeight: 1.35, overflow: "visible", overflowWrap: "anywhere", textOverflow: "clip", whiteSpace: "normal" }}>{category.name}</span>
        <span className="category-row-context" style={{ fontSize: "var(--text-xs)", lineHeight: 1.45, overflow: "visible", overflowWrap: "anywhere", textOverflow: "clip", whiteSpace: "normal" }}>{parentName ? `${parentName} · ` : ""}{category.archivedAt ? "Archived" : detail}</span>
        {progress?.status === "complete" && <span aria-label={`${path} budget progress`} aria-valuemax={100} aria-valuemin={0} aria-valuenow={progress.fillPercent} className="category-row-progress" role="progressbar"><span style={{ width: `${progress.fillPercent}%` }} /></span>}
      </span>
      <span className="category-row-amount" style={{ maxWidth: "none", fontSize: "var(--text-sm)", lineHeight: 1.4, overflowWrap: "anywhere", whiteSpace: "normal" }}>
        {spending?.nativeTotals.length
          ? spending.nativeTotals.map((total) => <span className="category-row-native-total" key={total.currencyCode} style={{ display: "block", overflowWrap: "anywhere" }}><span className="category-row-more" style={{ fontSize: "var(--text-xs)", fontWeight: 500 }}>{total.currencyCode}</span> {formatMoney(total.amount, total.currencyCode)}</span>)
          : <span>{amount}</span>}
      </span>
      </Link>
    </li>
  );
}

function CategorySection({
  kind,
  categories,
  categoryById,
  spendingById,
  spendingAvailable,
  monthStart,
  selectedId,
}: {
  kind: "expense" | "income";
  categories: TransactionCategory[];
  categoryById: Map<string, TransactionCategory>;
  spendingById: Map<string, CategorySummary>;
  spendingAvailable: boolean;
  monthStart: string;
  selectedId: string | null;
}) {
  const items = categories.filter((category) => category.kind === kind).sort((left, right) => {
    const leftParent = left.parentId ? categoryById.get(left.parentId)?.name ?? "" : "";
    const rightParent = right.parentId ? categoryById.get(right.parentId)?.name ?? "" : "";
    return leftParent.localeCompare(rightParent) || left.name.localeCompare(right.name);
  });
  const label = kind === "expense" ? "Expenses" : "Income";

  return (
    <section aria-labelledby={`category-${kind}-heading`} className="category-section">
      <h2 id={`category-${kind}-heading`}>{label}<span>{items.length}</span></h2>
      {items.length === 0
        ? <p className="category-section-empty">No {kind} categories yet.</p>
        : <ul>{items.map((category) => <CategoryListRow category={category} key={category.id} monthStart={monthStart} parentName={category.parentId ? categoryById.get(category.parentId)?.name ?? null : null} selected={selectedId === category.id} spending={spendingById.get(category.id)} spendingAvailable={spendingAvailable} />)}</ul>}
    </section>
  );
}

function BudgetDetail({
  category,
  spending,
  rowsAvailable,
  monthStart,
}: {
  category: TransactionCategory;
  spending: CategorySummary | undefined;
  rowsAvailable: boolean;
  monthStart: string;
}) {
  const period = <p className="category-budget-period">Reporting month · {monthLabel(monthStart)}</p>;
  if (category.kind === "income") {
    return (
      <section className="category-inspector-budget category-inspector-budget-primary">
        <div className="category-inspector-section-heading"><div>{period}<h3>Monthly budget</h3></div><span className="category-status-chip">Income</span></div>
        <p>Income categories are not budgeted.</p>
      </section>
    );
  }

  if (!rowsAvailable) {
    return (
      <section className="category-inspector-budget category-inspector-budget-primary">
        <div className="category-inspector-section-heading"><div>{period}<h3>Monthly budget</h3></div></div>
        <p className="category-budget-incomplete" role="alert">Budget details are unavailable. Reload before making a change.</p>
      </section>
    );
  }

  const active = category.archivedAt === null;
  if (!spending || spending.budgetLimitJpy === null) {
    return (
      <section className="category-inspector-budget category-inspector-budget-primary">
        <div className="category-inspector-section-heading"><div>{period}<h3>Monthly budget</h3></div><span className="category-status-chip">{active ? "Not set" : "Archived"}</span></div>
        {active
          ? <AddBudgetForm key={`${category.id}:${monthStart}`} budgetedCategoryIds={[]} categories={[category]} monthStart={monthStart} />
          : <p>Archived categories cannot receive a new budget. Existing budgets remain removable.</p>}
        <p className="category-inspector-note">Whole JPY · this category only.</p>
      </section>
    );
  }

  const progress = categoryBudgetProgress(spending);
  if (progress.status === "unbudgeted") return null;
  const incompleteMessage = progress.status === "incomplete"
    ? `${progress.resolvedJpyTotal !== null ? `At least ${formatMoney(progress.resolvedJpyTotal, "JPY")} resolved · ` : ""}${progress.unresolvedCount > 0 ? `${progress.unresolvedCount} unresolved conversion${progress.unresolvedCount === 1 ? "" : "s"}. ` : "Coverage incomplete. "}Budget progress is incomplete; remaining amount is not shown.`
    : "";

  return (
    <section className="category-inspector-budget category-inspector-budget-primary">
      <div className="category-inspector-section-heading"><div>{period}<h3>Monthly budget</h3></div><span className="category-status-chip">{category.archivedAt ? "Archived" : "Set"}</span></div>
      {progress.status === "incomplete" ? (
        <p className="category-budget-incomplete">{incompleteMessage}</p>
      ) : (
        <>
          <div className="category-budget-progress-copy">
            <span>{formatMoney(progress.spentJpy, "JPY")} of {formatMoney(progress.limitJpy, "JPY")}{progress.status === "complete" ? ` · ${progress.percentageLabel}` : " · zero limit"}</span>
            {progress.status === "complete" && <span>{BigInt(progress.remainingJpy) < BigInt(0) ? `Over by ${formatMoney((-BigInt(progress.remainingJpy)).toString(), "JPY")}` : `${formatMoney(progress.remainingJpy, "JPY")} remaining`}</span>}
          </div>
          {progress.status === "complete" && <div aria-label={`${category.name} budget progress`} aria-valuemax={100} aria-valuemin={0} aria-valuenow={progress.fillPercent} className="category-inspector-progress" role="progressbar"><span style={{ width: `${progress.fillPercent}%` }} /></div>}
        </>
      )}
      <BudgetEditor key={`${category.id}:${monthStart}`} categoryId={category.id} categoryName={category.name} editable={active} limitJpy={spending.budgetLimitJpy} monthStart={monthStart} />
      {!active && <p className="category-inspector-note">Archived budgets can be removed but not edited.</p>}
    </section>
  );
}

function CategoryInspector({
  category,
  categories,
  spendingById,
  categoryRows,
  monthStart,
  creating,
  selectionRequested,
  notice,
}: {
  category: TransactionCategory | null;
  categories: TransactionCategory[] | null;
  spendingById: Map<string, CategorySummary>;
  categoryRows: MonthlyCategorySpending[] | null;
  monthStart: string;
  creating: boolean;
  selectionRequested: boolean;
  notice: CategoriesWorkspaceProps["notice"];
}) {
  const closeHref = categoriesHref(monthStart);
  const status = notice ? <p className="category-notice" role="status">{NOTICE_TEXT[notice]}</p> : null;

  if (creating) {
    return (
      <div className="category-inspector-scroll">
        <header className="category-inspector-header"><div><p>Category library</p><h2 data-inspector-heading tabIndex={-1}>Add a category</h2></div><Link aria-label="Close category inspector" className="category-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
        {status}
        {categories === null
          ? <p className="category-unavailable-note" role="alert">Categories are unavailable. Reload before creating a category.</p>
          : <section className="category-inspector-section"><CategoryCreateForm categories={categories} key={monthStart} returnTo={closeHref} /></section>}
      </div>
    );
  }

  if (!category && !selectionRequested) {
    return (
      <div className="category-inspector-empty">
        <span aria-hidden="true" className="category-empty-mark">C</span>
        <p>Category inspector</p>
        <h2 data-inspector-heading tabIndex={-1}>{categories ? "Select a category" : "Category library unavailable"}</h2>
        <span>{categories ? "Choose an expense or income row to review its details and direct budget." : "Category details will appear here when the library is available."}</span>
      </div>
    );
  }

  if (!category || !categories) {
    return (
      <div className="category-inspector-scroll">
        <header className="category-inspector-header"><div><p>Category library</p><h2 data-inspector-heading tabIndex={-1}>Category unavailable</h2></div><Link aria-label="Back to categories" className="category-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
        <p className="category-unavailable-note" role="alert">Faylo could not load this category. Your existing categories, budgets, and transaction history have not changed.</p>
        <Link className="category-inspector-back" data-confirm-discard="true" href={closeHref} scroll={false}>Back to categories</Link>
      </div>
    );
  }

  const parentName = category.parentId ? categories.find((parent) => parent.id === category.parentId)?.name ?? null : null;
  const returnTo = categoriesHref(monthStart, category.id);
  return (
    <div className="category-inspector-scroll">
      <header className="category-inspector-header"><div><p>{category.kind === "expense" ? "Expense category" : "Income category"}{category.archivedAt ? " · archived" : ""}</p><h2 data-inspector-heading tabIndex={-1}>{category.name}</h2></div><Link aria-label="Close category inspector" className="category-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
      {status}
      <BudgetDetail category={category} monthStart={monthStart} rowsAvailable={categoryRows !== null} spending={spendingById.get(category.id)} />
      <details className="category-inspector-section category-settings" key={`${category.id}:${monthStart}`}>
        <summary><span>Category settings</span><span className="category-settings-hint">Rename or archive</span></summary>
        <ul><CategoryRow category={category} key={`${category.id}:${monthStart}`} parentName={parentName} returnTo={returnTo} /></ul>
      </details>
    </div>
  );
}

function CategoriesList({
  categories,
  categoryRows,
  monthlyTotals,
  spendingById,
  monthStart,
  currentMonthStart,
  selectedId,
  creating,
  notice,
}: Omit<CategoriesWorkspaceProps, "email" | "ownerId" | "accounts"> & { spendingById: Map<string, CategorySummary> }) {
  const spending = [...spendingById.values()];
  const categoryById = new Map((categories ?? []).map((category) => [category.id, category]));
  const activeInspector = Boolean(selectedId || creating);

  return (
    <div className="category-list-pane">
      <header className="category-list-header">
        <div className="category-list-heading-row"><div><p>Monthly workspace</p><h1>Categories</h1></div><Link aria-label="Add category" className="category-add-link" data-confirm-discard="true" href={categoriesHref(monthStart, null, true)} scroll={false}><Icon className="size-4" name="plus" /><span>Add category</span></Link></div>
        <div className="category-list-controls"><CategoryMonthPicker currentMonthStart={currentMonthStart} monthStart={monthStart} /><Link className="category-payment-method-link" data-confirm-discard="true" href="/settings">Payment methods <Icon className="size-3.5" name="arrow" /></Link></div>
      </header>
      <section aria-label="Monthly expense and budget summary" className="category-summary-grid">
        <div className="category-summary-month"><span style={{ fontSize: "var(--text-sm)", fontWeight: 500, letterSpacing: "normal", textTransform: "none" }}>Reporting month</span><strong style={{ fontSize: "var(--text-base)", lineHeight: 1.35, overflowWrap: "anywhere" }}>{monthLabel(monthStart)}</strong></div>
        <ExpenseSummary totals={monthlyTotals} />
        <DirectBudgetSummary rows={categoryRows === null ? null : spending} />
      </section>
      <div className="category-list-scroll" data-master-list-scroll tabIndex={0}>
        {notice && !activeInspector && <p className="category-notice" role="status">{NOTICE_TEXT[notice]}</p>}
        {categories === null ? (
          <div className="category-empty-state" role="alert"><h2>Categories unavailable</h2><p>Faylo could not load your category library. Existing categories, budgets, and transaction history have not changed.</p><Link data-confirm-discard="true" href={categoriesHref(monthStart)} scroll={false}>Try again</Link></div>
        ) : categories.length === 0 ? (
          <div className="category-empty-state"><span aria-hidden="true" className="category-empty-mark">C</span><h2>No categories yet</h2><p>Create an expense or income category to begin classifying transactions. Budgets can be added to active expense categories.</p><Link data-confirm-discard="true" href={categoriesHref(monthStart, null, true)} scroll={false}>Create first category</Link></div>
        ) : (
          <>
            {categoryRows === null && <p className="category-reporting-alert" role="alert">Monthly category spending and budgets are unavailable. Category management remains available.</p>}
            <CategorySection categoryById={categoryById} categories={categories} kind="expense" monthStart={monthStart} selectedId={selectedId} spendingAvailable={categoryRows !== null} spendingById={spendingById} />
<CategorySection categoryById={categoryById} categories={categories} kind="income" monthStart={monthStart} selectedId={selectedId} spendingAvailable={categoryRows !== null} spendingById={spendingById} />
            <p className="category-list-footnote">Budgets use direct expense assignment. Income categories are not budgeted.</p>
          </>
        )}
      </div>
    </div>
  );
}

export function CategoriesWorkspace(props: CategoriesWorkspaceProps) {
  const category = props.categories?.find((item) => item.id === props.selectedId) ?? null;
  const spendingById = new Map(props.categoryRows === null ? [] : groupCategoryRows(props.categoryRows).map((row) => [row.categoryId, row]));
  const inspector = <CategoryInspector category={category} categories={props.categories} categoryRows={props.categoryRows} creating={props.creating} monthStart={props.monthStart} notice={props.notice} selectionRequested={Boolean(props.selectedId)} spendingById={spendingById} />;
  const list = <CategoriesList {...props} spendingById={spendingById} />;
  return (
    <AppShell activeSection="categories" accountShortcuts={props.accounts} ownerId={props.ownerId}>
      <MasterDetailFrame inspector={inspector} inspectorLabel="Category inspector" inspectorOpen={Boolean(props.selectedId || props.creating)} list={list} listLabel="Category list" />
    </AppShell>
  );
}
