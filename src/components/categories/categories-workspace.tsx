import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell, Icon } from "@/components/app-shell";
import { BudgetToggle } from "@/components/categories/budget-toggle";
import { CategoryDrawer } from "@/components/categories/category-drawer";
import { CategoryLists, type CategoryRowView } from "@/components/categories/category-lists";
import { AddBudgetForm, BudgetEditor } from "@/components/dashboard/budget-forms";
import { MonthSelect } from "@/components/dashboard/month-select";
import { Disclosure } from "@/components/ui/disclosure";
import { CategoryCreateForm, CategoryRow } from "@/components/transactions/category-management-forms";
import { formatMoney } from "@/lib/accounts/money";
import { periodLabel, periodOptions } from "@/lib/dashboard/period-label";
import { calculateBudgetProgress, sumByCurrency, type BudgetProgress, type CurrencyAmount } from "@/lib/dashboard/presentation";
import type { MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { usageBand, usageFillHundredths, usagePercentLabel, type UsageBand } from "@/lib/categories/usage";
import type { TransactionCategory } from "@/lib/transactions/repository";

type CategorySummary = MonthlyCategorySpending & { nativeTotals: CurrencyAmount[] };
type CategoriesWorkspaceProps = {
  email: string | null;
  categories: TransactionCategory[] | null;
  categoryRows: MonthlyCategorySpending[] | null;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  // The reporting period being viewed (#103). Null only when the owner's periods are unavailable.
  period: ReportingPeriod | null;
  // The owner's recent periods and the current one, for the period picker and the "so far" label.
  periods: ReportingPeriod[];
  currentPeriodKey: string | null;
  selectedId: string | null;
  creating: boolean;
  notice: "categoryCreated" | "categorySaved" | "categoryArchived" | null;
};

const NOTICE_TEXT = {
  categoryCreated: "Category added.",
  categorySaved: "Category name updated.",
  categoryArchived: "Category archived. Existing transactions keep their history.",
} as const;

// The month parameter is the period key's YYYY-MM, so a period of any start day round-trips through the URL.
function categoriesHref(monthStart: string, selectedId?: string | null, creating = false): string {
  const query = new URLSearchParams({ month: monthStart.slice(0, 7) });
  if (selectedId) query.set("selected", selectedId);
  if (creating) query.set("create", "category");
  return `/categories?${query.toString()}`;
}

function yen(amount: string | bigint): string {
  return formatMoney(amount.toString(), "JPY");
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

// What one expense category shows: the spent figure, the budget, the usage bar and its note. The row and the drawer
// both read this, so they cannot disagree. Every number is a read the page already made; nothing is recalculated.
type ExpenseFigures = {
  spentText: string;
  spentNote: string | null;
  budget: string | null;
  progress: BudgetProgress | null;
  usage: { band: UsageBand; fillHundredths: number; percentLabel: string | null; spent: bigint; limit: bigint } | null;
  note: string | null;
};

function expenseFigures(spending: CategorySummary | undefined, rowsAvailable: boolean): ExpenseFigures | null {
  if (!rowsAvailable) return null;
  const natives = (spending?.nativeTotals ?? [])
    .filter((total) => total.currencyCode !== "JPY")
    .map((total) => `${total.currencyCode} ${formatMoney(total.amount, total.currencyCode)}`);
  const unresolved = spending?.unresolvedTransactionCount ?? 0;
  const resolved = spending?.resolvedJpyTotal ?? null;
  const spentText = unresolved > 0
    ? resolved === null ? "Rate missing" : `At least ${yen(resolved)}`
    : yen(resolved ?? "0");
  const spentNote = natives.length > 0 ? `${natives.join(" · ")}${unresolved > 0 ? " · not converted" : ""}` : null;
  const budget = spending?.budgetLimitJpy ?? null;
  if (!spending || budget === null) {
    return {
      spentText,
      spentNote,
      budget: null,
      progress: null,
      usage: null,
      note: unresolved > 0 ? `Unbudgeted · ${unresolved} unresolved conversion${unresolved === 1 ? "" : "s"}` : null,
    };
  }
  const progress = categoryBudgetProgress(spending);
  if (progress.status !== "complete" && progress.status !== "zero_limit") {
    return { spentText, spentNote, budget, progress, usage: null, note: "Budget progress incomplete" };
  }
  const spent = BigInt(progress.spentJpy);
  const limit = BigInt(progress.limitJpy);
  const band = usageBand(spent, limit);
  return {
    spentText,
    spentNote,
    budget,
    progress,
    usage: {
      band,
      fillHundredths: usageFillHundredths(spent, limit),
      percentLabel: usagePercentLabel(spent, limit),
      spent,
      limit,
    },
    note: band === "red" ? `Over by ${yen(spent - limit)}` : band === "zero" ? "Zero budget" : null,
  };
}

function expenseRowView(
  category: TransactionCategory,
  parentName: string | null,
  spending: CategorySummary | undefined,
  rowsAvailable: boolean,
  monthStart: string,
  selected: boolean,
): CategoryRowView {
  const figures = expenseFigures(spending, rowsAvailable);
  return {
    id: category.id,
    name: category.name,
    parentName,
    kind: "expense",
    archived: category.archivedAt !== null,
    selected,
    href: categoriesHref(monthStart, category.id),
    spentText: figures ? figures.spentText : "Unavailable",
    spentNote: figures?.spentNote ?? null,
    budgetText: !figures ? "Unavailable" : figures.budget === null ? "No budget" : `of ${yen(figures.budget)}`,
    usage: figures?.usage ? { band: figures.usage.band, fillHundredths: figures.usage.fillHundredths, percentLabel: figures.usage.percentLabel } : null,
    note: figures ? figures.note : "Spending data unavailable",
  };
}

// Spending outside budgets is listed under Remaining: a sum of the resolved yen the page already reads per category.
function outsideBudgetsText(rows: CategorySummary[], expenseIds: Set<string>): string | null {
  const outside = rows.filter((row) => row.budgetLimitJpy === null && expenseIds.has(row.categoryId));
  if (outside.length === 0) return null;
  const resolved = addWholeYen(outside.flatMap((row) => row.resolvedJpyTotal === null ? [] : [row.resolvedJpyTotal]));
  const unresolved = outside.reduce((total, row) => total + row.unresolvedTransactionCount, 0);
  if (unresolved > 0) {
    return resolved === "0"
      ? `Rate missing outside budgets · ${unresolved} unresolved`
      : `At least ${yen(resolved)} outside budgets · ${unresolved} unresolved`;
  }
  return resolved === "0" ? null : `${yen(resolved)} outside budgets`;
}

function SummaryCard({ label, value, tone = "default", foot, footTone = "default", children }: {
  label: string;
  value: string;
  tone?: "default" | "green" | "red" | "muted";
  foot?: string | null;
  footTone?: "default" | "red" | "amber";
  children?: ReactNode;
}) {
  return (
    <article className="cat-stat">
      <p className="cat-stat-label">{label}</p>
      <p className="cat-stat-value" data-tone={tone}>{value}</p>
      {children}
      {foot && <p className="cat-stat-foot" data-tone={footTone}>{foot}</p>}
    </article>
  );
}

function BudgetSummary({ rows, expenseIds }: { rows: CategorySummary[] | null; expenseIds: Set<string> }) {
  if (rows === null) {
    return (
      <section aria-label="Monthly budget summary" className="cat-summary">
        <SummaryCard foot="Budgets could not be loaded." label="Monthly budget" tone="muted" value="Unavailable" />
        <SummaryCard foot="Spending could not be loaded." label="Total spent" tone="muted" value="Unavailable" />
        <SummaryCard foot={null} label="Remaining" tone="muted" value="Unavailable" />
      </section>
    );
  }

  const budgetRows = rows.filter((row) => row.budgetLimitJpy !== null);
  const outside = outsideBudgetsText(rows, expenseIds);
  if (budgetRows.length === 0) {
    return (
      <section aria-label="Monthly budget summary" className="cat-summary">
        <SummaryCard foot="Set a budget on an expense category." label="Monthly budget" tone="muted" value="No budget set" />
        <SummaryCard foot="No budgeted categories yet." label="Total spent" tone="muted" value="—" />
        <SummaryCard foot={outside} label="Remaining" tone="muted" value="—" />
      </section>
    );
  }

  const budgetLimit = addWholeYen(budgetRows.map((row) => row.budgetLimitJpy!));
  const categoryProgress = budgetRows.map(categoryBudgetProgress);
  const complete = categoryProgress.every((progress) => progress.status === "complete" || progress.status === "zero_limit");
  const budgetCount = `${budgetRows.length} budgeted ${budgetRows.length === 1 ? "category" : "categories"}`;
  const totalProgress = complete
    ? calculateBudgetProgress({
      limitJpy: budgetLimit,
      resolvedJpyTotal: addWholeYen(categoryProgress.flatMap((item) =>
        item.status === "complete" || item.status === "zero_limit" ? [item.spentJpy] : [],
      )),
      resolvedTransactionCount: budgetRows.reduce((total, row) => total + row.resolvedTransactionCount, 0),
      unresolvedTransactionCount: budgetRows.reduce((total, row) => total + row.unresolvedTransactionCount, 0),
      includedTransactionCount: budgetRows.reduce((total, row) => total + row.includedTransactionCount, 0),
    })
    : null;

  if (totalProgress === null || totalProgress.status === "incomplete" || totalProgress.status === "unbudgeted") {
    const resolved = addWholeYen(budgetRows.flatMap((row) => row.resolvedJpyTotal === null ? [] : [row.resolvedJpyTotal]));
    const unresolvedCount = budgetRows.reduce((total, row) => total + row.unresolvedTransactionCount, 0);
    const unresolvedNote = unresolvedCount > 0
      ? `${unresolvedCount} unresolved conversion${unresolvedCount === 1 ? "" : "s"}`
      : "Coverage incomplete";
    return (
      <section aria-label="Monthly budget summary" className="cat-summary">
        <SummaryCard foot={budgetCount} label="Monthly budget" value={yen(budgetLimit)} />
        <SummaryCard foot={unresolvedNote} footTone="amber" label="Total spent" value={resolved === "0" ? "—" : `At least ${yen(resolved)}`} />
        <SummaryCard foot="Progress is incomplete; remaining is not shown." footTone="amber" label="Remaining" tone="muted" value="—" />
      </section>
    );
  }

  const spent = BigInt(totalProgress.spentJpy);
  const limit = BigInt(totalProgress.limitJpy);
  const remaining = BigInt(totalProgress.remainingJpy);
  const band = usageBand(spent, limit);
  const fill = usageFillHundredths(spent, limit);
  const spentFoot = limit === BigInt(0) ? "— of ¥0 budget" : `${usagePercentLabel(spent, limit)}% of budget`;
  return (
    <section aria-label="Monthly budget summary" className="cat-summary">
      <SummaryCard foot={budgetCount} label="Monthly budget" value={yen(budgetLimit)} />
      <SummaryCard footTone={band === "red" ? "red" : band === "amber" ? "amber" : "default"} foot={spentFoot} label="Total spent" value={yen(spent)}>
        {limit > BigInt(0) && (
          <span aria-label="Budget used" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, Math.floor(fill / 100))} className="cat-bar cat-summary-bar" data-band={band} role="progressbar">
            <span style={{ width: `${fill / 100}%` }} />
          </span>
        )}
      </SummaryCard>
      {remaining < BigInt(0)
        ? <SummaryCard foot={outside} label="Over budget" tone="red" value={yen(-remaining)} />
        : <SummaryCard foot={outside} label="Remaining" tone="green" value={yen(remaining)} />}
    </section>
  );
}

function incomeTotal(totals: MonthlyDashboardTotal[] | null): { label: string; value: string; note: string | null } {
  if (totals === null) return { label: "Received this period", value: "Unavailable", note: "Income totals could not be loaded." };
  const rows = totals.filter((row) => row.kind === "income");
  const nativeTotals = sumByCurrency(rows.flatMap((row) => row.currencyCode !== null && row.totalAmount !== null
    ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }]
    : []));
  const first = rows[0];
  const value = nativeTotals.length > 0
    ? nativeTotals.map((total) => `${total.currencyCode} ${formatMoney(total.amount, total.currencyCode)}`).join(" · ")
    : first === undefined || first.includedTransactionCount === 0 ? "No income recorded" : "Native totals unavailable";
  const coverage = first?.coverageStatus === "fully_tracked" ? "Full account coverage"
    : first?.coverageStatus === "partial_account_coverage" ? "Partial account coverage"
      : "Insufficient tracking history";
  return {
    label: "Received this period",
    value,
    note: `${coverage}${first?.unresolvedTransactionCount ? ` · ${first.unresolvedTransactionCount} unresolved JPY conversion${first.unresolvedTransactionCount === 1 ? "" : "s"}` : ""}`,
  };
}

// The period picker is the Dashboard's (#99 decision 3): a month input cannot show a period's range.
function CategoryPeriodPicker({ period, periods, currentPeriodKey }: { period: ReportingPeriod; periods: ReportingPeriod[]; currentPeriodKey: string }) {
  return (
    <div className="cat-period">
      <MonthSelect
        action="/categories"
        id="category-period"
        ignoreDraft
        label="Reporting period"
        resetOnCancel
        options={periodOptions(periods, period, currentPeriodKey)}
        value={period.periodKey.slice(0, 7)}
      />
    </div>
  );
}

function ExpenseSpendBlock({ figures }: { figures: ExpenseFigures | null }) {
  if (figures === null) return <section className="cat-drawer-section"><p className="cat-drawer-note" role="alert">Spending could not be loaded. Reload before making a change.</p></section>;
  return (
    <section className="cat-drawer-section">
      <p className="cat-drawer-label">Spent this month</p>
      <p className="cat-drawer-amount">{figures.spentText}{figures.budget !== null && <span className="cat-drawer-of"> of {yen(figures.budget)}</span>}</p>
      {figures.spentNote && <p className="cat-drawer-sub">{figures.spentNote}</p>}
      {figures.budget === null && <p className="cat-drawer-note">No budget this month</p>}
      {figures.budget !== null && figures.progress?.status === "incomplete" && (
        <p className="cat-drawer-note" data-tone="amber">Budget progress is incomplete. No percentage or remaining amount is shown.</p>
      )}
      {figures.usage && (
        <>
          <span aria-label="Budget used" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, Math.floor(figures.usage.fillHundredths / 100))} className="cat-bar cat-drawer-bar" data-band={figures.usage.band} role="progressbar">
            <span style={{ width: `${figures.usage.fillHundredths / 100}%` }} />
          </span>
          <p className="cat-drawer-line">
            {figures.usage.percentLabel !== null && <span data-band={figures.usage.band}>{figures.usage.percentLabel}% used</span>}
            {figures.usage.spent > figures.usage.limit
              ? <span data-band="red">Over by {yen(figures.usage.spent - figures.usage.limit)}</span>
              : <span>{yen(figures.usage.limit - figures.usage.spent)} remaining</span>}
          </p>
        </>
      )}
    </section>
  );
}

function BudgetSection({ category, figures, rowsAvailable, monthStart }: {
  category: TransactionCategory;
  figures: ExpenseFigures | null;
  rowsAvailable: boolean;
  monthStart: string;
}) {
  if (!rowsAvailable || figures === null) {
    return (
      <section className="cat-drawer-section">
        <p className="cat-drawer-label">Monthly budget</p>
        <p className="cat-drawer-note" role="alert">Budget details are unavailable. Reload before making a change.</p>
      </section>
    );
  }
  const budget = figures.budget;
  if (category.archivedAt !== null) {
    return (
      <section className="cat-drawer-section">
        <div className="cat-drawer-row">
          <span className="cat-drawer-row-label">Monthly budget</span>
          <span className="cat-drawer-row-value" data-muted={budget === null ? "true" : undefined}>{budget === null ? "No budget" : yen(budget)}</span>
        </div>
        <p className="cat-drawer-note">Archived categories cannot receive a new budget. Existing budgets remain removable.</p>
        {budget !== null && <BudgetEditor categoryId={category.id} categoryName={category.name} editable={false} key={`${category.id}:${monthStart}`} limitJpy={budget} monthStart={monthStart} />}
      </section>
    );
  }
  return (
    <section className="cat-drawer-section">
      <BudgetToggle
        closeLabel="Cancel"
        openLabel={budget === null ? "Set budget" : "Edit budget"}
        valueMuted={budget === null}
        valueText={budget === null ? "No budget" : yen(budget)}
      >
        {budget === null
          ? <AddBudgetForm budgetedCategoryIds={[]} categories={[category]} key={`${category.id}:${monthStart}`} monthStart={monthStart} />
          : <BudgetEditor categoryId={category.id} categoryName={category.name} editable key={`${category.id}:${monthStart}`} limitJpy={budget} monthStart={monthStart} />}
      </BudgetToggle>
    </section>
  );
}

function CategoryDrawerBody({
  category,
  parentName,
  spending,
  rowsAvailable,
  monthStart,
  periodText,
  closeHref,
  notice,
}: {
  category: TransactionCategory;
  parentName: string | null;
  spending: CategorySummary | undefined;
  rowsAvailable: boolean;
  monthStart: string;
  periodText: string;
  closeHref: string;
  notice: CategoriesWorkspaceProps["notice"];
}) {
  const figures = category.kind === "expense" ? expenseFigures(spending, rowsAvailable) : null;
  return (
    <>
      {notice && <p className="cat-notice" role="status">{NOTICE_TEXT[notice]}</p>}
      <p className="cat-drawer-meta">
        {category.kind === "expense" ? "Expense" : "Income"} · {periodText}{category.archivedAt ? " · Archived" : ""}
        {parentName && <span className="cat-drawer-parent"> · Under {parentName}</span>}
      </p>
      {category.kind === "expense"
        ? (
          <>
            <ExpenseSpendBlock figures={figures} />
            <BudgetSection category={category} figures={figures} monthStart={monthStart} rowsAvailable={rowsAvailable} />
          </>
        )
        : <section className="cat-drawer-section"><p className="cat-drawer-note">Income categories are not budgeted. Income is shown as a total on the list.</p></section>}
      <Disclosure headingLevel={3} title="Category settings">
        <ul className="cat-settings-list">
          <CategoryRow category={category} key={`${category.id}:${monthStart}`} parentName={parentName} returnTo={categoriesHref(monthStart, category.id)} />
        </ul>
      </Disclosure>
      <p className="cat-drawer-foot"><Link className="cat-link" data-confirm-discard="true" href={closeHref} scroll={false}>Back to categories</Link></p>
    </>
  );
}

export function CategoriesWorkspace(props: CategoriesWorkspaceProps) {
  const { categories, categoryRows, creating, selectedId } = props;
  const spendingById = new Map(categoryRows === null ? [] : groupCategoryRows(categoryRows).map((row) => [row.categoryId, row]));
  const monthStart = props.period?.periodKey ?? "";
  const periodText = props.period && props.currentPeriodKey ? periodLabel(props.period, props.currentPeriodKey) : "Unavailable";
  const closeHref = categoriesHref(monthStart);
  const rowsAvailable = categoryRows !== null;
  const drawerOpen = Boolean(selectedId || creating);
  const categoryById = new Map((categories ?? []).map((category) => [category.id, category]));
  const expenseIds = new Set((categories ?? []).filter((category) => category.kind === "expense").map((category) => category.id));
  const selected = selectedId && categories ? categories.find((category) => category.id === selectedId) ?? null : null;

  let drawerTitle = "Category unavailable";
  let drawerSize: "default" | "form" = "default";
  let drawerBody: ReactNode = null;
  if (creating) {
    drawerTitle = "Add category";
    drawerSize = "form";
    drawerBody = categories === null
      ? <p className="cat-unavailable-note" role="alert">Categories are unavailable. Reload before creating a category.</p>
      : <>
        {props.notice && <p className="cat-notice" role="status">{NOTICE_TEXT[props.notice]}</p>}
        <CategoryCreateForm categories={categories} key={monthStart} returnTo={closeHref} />
      </>;
  } else if (selected) {
    drawerTitle = selected.name;
    drawerBody = <CategoryDrawerBody
      category={selected}
      closeHref={closeHref}
      monthStart={monthStart}
      notice={props.notice}
      parentName={selected.parentId ? categoryById.get(selected.parentId)?.name ?? null : null}
      periodText={periodText}
      rowsAvailable={rowsAvailable}
      spending={spendingById.get(selected.id)}
    />;
  } else if (drawerOpen) {
    drawerBody = <>
      <p className="cat-unavailable-note" role="alert">Faylo could not load this category. Your existing categories, budgets, and transaction history have not changed.</p>
      <Link className="cat-link" data-confirm-discard="true" href={closeHref} scroll={false}>Back to categories</Link>
    </>;
  }

  const expenseRows: CategoryRowView[] = [];
  const incomeRows: CategoryRowView[] = [];
  const archivedRows: CategoryRowView[] = [];
  for (const category of categories ?? []) {
    const parentName = category.parentId ? categoryById.get(category.parentId)?.name ?? null : null;
    if (category.kind === "income") {
      const row: CategoryRowView = {
        id: category.id,
        name: category.name,
        parentName,
        kind: "income",
        archived: category.archivedAt !== null,
        selected: selectedId === category.id,
        href: categoriesHref(monthStart, category.id),
        spentText: null,
        spentNote: null,
        budgetText: null,
        usage: null,
        note: null,
      };
      (row.archived ? archivedRows : incomeRows).push(row);
      continue;
    }
    const row = expenseRowView(category, parentName, spendingById.get(category.id), rowsAvailable, monthStart, selectedId === category.id);
    (row.archived ? archivedRows : expenseRows).push(row);
  }
  const byName = (left: CategoryRowView, right: CategoryRowView) =>
    (left.parentName ?? "").localeCompare(right.parentName ?? "") || left.name.localeCompare(right.name);
  expenseRows.sort(byName);
  incomeRows.sort(byName);
  archivedRows.sort(byName);

  return (
    <AppShell activeSection="categories">
      <div className="cat-page">
        <header className="cat-header">
          <h1>Categories</h1>
          <div className="cat-header-tools">
            {props.period && props.currentPeriodKey && <CategoryPeriodPicker currentPeriodKey={props.currentPeriodKey} period={props.period} periods={props.periods} />}
            <Link className="page-add-button" data-confirm-discard="true" href={categoriesHref(monthStart, null, true)} scroll={false}>
              <Icon className="size-4" name="plus" />
              <span>Add category</span>
            </Link>
          </div>
        </header>

        <BudgetSummary expenseIds={expenseIds} rows={categoryRows === null ? null : [...spendingById.values()]} />

        {props.notice && !drawerOpen && <p className="cat-notice" role="status">{NOTICE_TEXT[props.notice]}</p>}

        {categories === null ? (
          <div className="cat-empty-state" role="alert">
            <h2>Categories unavailable</h2>
            <p>Faylo could not load your category library. Existing categories, budgets, and transaction history have not changed.</p>
            <Link className="cat-link" data-confirm-discard="true" href={closeHref} scroll={false}>Try again</Link>
          </div>
        ) : categories.length === 0 ? (
          <div className="cat-empty-state">
            <span aria-hidden="true" className="cat-empty-mark">C</span>
            <h2>No categories yet</h2>
            <p>Create an expense or income category to begin classifying transactions. Budgets can be added to active expense categories.</p>
            <Link className="cat-link" data-confirm-discard="true" href={categoriesHref(monthStart, null, true)} scroll={false}>Create first category</Link>
          </div>
        ) : (
          <>
            {!rowsAvailable && <p className="cat-reporting-alert" role="alert">Monthly category spending and budgets are unavailable. Category management remains available.</p>}
            <CategoryLists
              archived={archivedRows}
              expense={expenseRows}
              expenseUnavailable={!rowsAvailable}
              income={incomeRows}
              incomeTotal={incomeTotal(props.monthlyTotals)}
            />
          </>
        )}

        <p className="cat-page-foot">
          <Link className="cat-link" data-confirm-discard="true" href="/settings">Payment methods <Icon className="size-3.5" name="arrow" /></Link>
        </p>
      </div>

      <CategoryDrawer closeHref={closeHref} open={drawerOpen} size={drawerSize} title={drawerTitle}>
        {drawerBody}
      </CategoryDrawer>
    </AppShell>
  );
}
