import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell, Icon } from "@/components/app-shell";
import { BudgetToggle } from "@/components/categories/budget-toggle";
import { CategoryDrawer } from "@/components/categories/category-drawer";
import { CategoryIcon } from "@/components/categories/category-icon";
import { CategoryLists, type CategoryRowView } from "@/components/categories/category-lists";
import { BudgetEditor } from "@/components/dashboard/budget-forms";
import { PeriodControl } from "@/components/period-control";
import { Disclosure } from "@/components/ui/disclosure";
import { CategoryCreateForm, CategoryRow } from "@/components/transactions/category-management-forms";
import { formatMoney } from "@/lib/accounts/money";
import { periodLabel } from "@/lib/dashboard/period-label";
import { sumByCurrency, type CurrencyAmount } from "@/lib/dashboard/presentation";
import type { MonthlyBudget, MonthlyCategoryIncome, MonthlyCategorySpending, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { healthCounts, type HealthCounts } from "@/lib/categories/health";
import { categoryIconFor } from "@/lib/categories/icons";
import { categoryTabQuery, type CategoryTab } from "@/lib/categories/tabs";
import { categoryTintFor } from "@/lib/categories/tints";
import {
  budgetSummaryModel,
  budgetTotals,
  expenseFigures,
  incomeFigures,
  incomeSummaryCard,
  monthlyAllocationLine,
  monthlyBudgetSummaryModel,
  MONTHLY_SELECTION,
  sumPeriodSpend,
  type CoverageStatus,
  type BudgetSummaryModel,
  type ExpenseFigures,
  type IncomeInput,
  type IncomeSummaryCard,
  type PeriodSpend,
  type SpendInput,
  type SummaryCard as SummaryCardModel,
  type SummaryEntry,
  type Tone,
} from "@/lib/categories/figures";
import type { TransactionCategory } from "@/lib/transactions/repository";

type CategorySummary = MonthlyCategorySpending & { nativeTotals: CurrencyAmount[] };
type IncomeSummaryRow = MonthlyCategoryIncome & { nativeTotals: CurrencyAmount[] };
type CategoriesWorkspaceProps = {
  email: string | null;
  categories: TransactionCategory[] | null;
  categoryRows: MonthlyCategorySpending[] | null;
  // Each income category's received total for the period (#130). Null when its read failed.
  categoryIncome: MonthlyCategoryIncome[] | null;
  monthlyTotals: MonthlyDashboardTotal[] | null;
  // The reporting period being viewed (#103). Null only when the owner's periods are unavailable.
  period: ReportingPeriod | null;
  // The current period (the "so far" label), the earliest period the control reaches (#196) and the parameters it keeps.
  currentPeriodKey: string | null;
  earliestKey: string | null;
  // The owner's period start day for the control's note (#196); null when unknown.
  periodStartDay: number | null;
  keptParams: Record<string, string>;
  selectedId: string | null;
  creating: boolean;
  notice: "categoryCreated" | "categorySaved" | "categoryArchived" | null;
  // The selected tab (#144), from the URL: Expenses unless ?tab=income.
  tab: CategoryTab;
  // The period's overall monthly budget (#145), null when none is set. Unavailable when its read failed.
  monthlyBudget: MonthlyBudget | null;
  monthlyBudgetUnavailable: boolean;
};

const NOTICE_TEXT = {
  categoryCreated: "Category added.",
  categorySaved: "Category name updated.",
  categoryArchived: "Category archived. Existing transactions keep their history.",
} as const;

// The month parameter is the period key's YYYY-MM, so a period of any start day round-trips through the URL.
// The tab is kept in every link, so a drawer closes back to the tab it was opened from.
function categoriesHref(monthStart: string, tab: CategoryTab, options: { selectedId?: string | null; creating?: boolean } = {}): string {
  const query = new URLSearchParams({ month: monthStart.slice(0, 7) });
  const tabValue = categoryTabQuery(tab);
  if (tabValue) query.set("tab", tabValue);
  if (options.selectedId) query.set("selected", options.selectedId);
  if (options.creating) query.set("create", "category");
  return `/categories?${query.toString()}`;
}

function yen(amount: string | bigint): string {
  return formatMoney(amount.toString(), "JPY");
}

function groupCategoryRows<T extends MonthlyCategoryIncome>(rows: T[]): (T & { nativeTotals: CurrencyAmount[] })[] {
  const grouped = new Map<string, { summary: T; nativeAmounts: CurrencyAmount[] }>();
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

// The reads for one income category (#130), as the figures module takes them. No row means nothing received.
function incomeInput(income: IncomeSummaryRow | undefined): IncomeInput {
  return {
    resolvedJpyTotal: income?.resolvedJpyTotal ?? null,
    resolvedTransactionCount: income?.resolvedTransactionCount ?? 0,
    unresolvedTransactionCount: income?.unresolvedTransactionCount ?? 0,
    includedTransactionCount: income?.includedTransactionCount ?? 0,
    natives: income?.nativeTotals ?? [],
  };
}

// The reads for one category, as the figures module takes them. A category with no spending row has no spend and no budget.
function spendInput(spending: CategorySummary | undefined): SpendInput {
  return {
    budgetLimitJpy: spending?.budgetLimitJpy ?? null,
    resolvedJpyTotal: spending?.resolvedJpyTotal ?? null,
    resolvedTransactionCount: spending?.resolvedTransactionCount ?? 0,
    unresolvedTransactionCount: spending?.unresolvedTransactionCount ?? 0,
    includedTransactionCount: spending?.includedTransactionCount ?? 0,
    natives: spending?.nativeTotals ?? [],
  };
}

// The spent figures for one expense category, or null when the reporting reads are unavailable. The row and the
// drawer both read this, so they cannot disagree. Nothing here is recalculated; see src/lib/categories/figures.ts.
function expenseFiguresFor(spending: CategorySummary | undefined, rowsAvailable: boolean): ExpenseFigures | null {
  if (!rowsAvailable) return null;
  return expenseFigures(spendInput(spending));
}

// The tone of a figure as the drawer and row styles name it (data-band).
function toneBand(tone: Tone): "red" | "amber" | "green" | undefined {
  return tone === "red" || tone === "amber" || tone === "green" ? tone : undefined;
}

function expenseRowView(
  category: TransactionCategory,
  parentName: string | null,
  spending: CategorySummary | undefined,
  rowsAvailable: boolean,
  monthStart: string,
  tab: CategoryTab,
  selected: boolean,
): CategoryRowView {
  const figures = expenseFiguresFor(spending, rowsAvailable);
  return {
    id: category.id,
    name: category.name,
    icon: categoryIconFor(category),
    tint: categoryTintFor(category),
    parentName,
    kind: "expense",
    archived: category.archivedAt !== null,
    selected,
    href: categoriesHref(monthStart, tab, { selectedId: category.id }),
    spentText: figures ? figures.spentText : "Unavailable",
    spentNote: figures?.spentNote ?? null,
    budgetText: !figures ? "Unavailable" : figures.budget === null ? "No budget" : yen(figures.budget),
    usage: figures?.usage ? { band: figures.usage.band, fillHundredths: figures.usage.fillHundredths, percentLabel: figures.usage.percentLabel, valueText: figures.usage.valueText } : null,
    note: figures ? figures.note : "Spending data unavailable",
  };
}

// An income row (#130). The amount column reads the received figure, so it carries spentText and spentNote; no budget
// or usage. A category with no income row this period received nothing, which reads ¥0 (never a missing rate).
function incomeRowView(
  category: TransactionCategory,
  parentName: string | null,
  income: IncomeSummaryRow | undefined,
  available: boolean,
  monthStart: string,
  selected: boolean,
): CategoryRowView {
  const figures = available ? incomeFigures(incomeInput(income)) : null;
  return {
    id: category.id,
    name: category.name,
    icon: categoryIconFor(category),
    tint: categoryTintFor(category),
    parentName,
    kind: "income",
    archived: category.archivedAt !== null,
    selected,
    href: categoriesHref(monthStart, "income", { selectedId: category.id }),
    spentText: figures ? figures.amountText : "Unavailable",
    spentNote: figures?.nativeNote ?? null,
    budgetText: null,
    usage: null,
    note: null,
  };
}

// The expense coverage of the period, from the first expense total row (the same read the old expense summary made).
// Null when the monthly totals are unavailable, so no note is shown.
function expenseCoverage(totals: MonthlyDashboardTotal[] | null): CoverageStatus | null {
  if (totals === null) return null;
  const first = totals.find((row) => row.kind === "expense");
  return first?.coverageStatus ?? "insufficient_history";
}

// Every expense of the period, as the Dashboard's expense total reads it (#145): the first expense row carries the
// period's resolved total and counts, and the native totals are summed by currency. Null when the totals are unavailable.
function periodExpenseSpend(totals: MonthlyDashboardTotal[] | null): PeriodSpend | null {
  if (totals === null) return null;
  const rows = totals.filter((row) => row.kind === "expense");
  const first = rows[0];
  return {
    resolvedJpyTotal: first?.resolvedJpyTotal ?? null,
    resolvedTransactionCount: first?.resolvedTransactionCount ?? 0,
    unresolvedTransactionCount: first?.unresolvedTransactionCount ?? 0,
    includedTransactionCount: first?.includedTransactionCount ?? 0,
    natives: sumByCurrency(rows.flatMap((row) => row.currencyCode !== null && row.totalAmount !== null
      ? [{ currencyCode: row.currencyCode, amount: row.totalAmount }]
      : [])),
  };
}

// The summary reads every expense category, archived ones included, so a budget or spend on an archived category counts.
function summaryEntries(categories: TransactionCategory[] | null, spendingById: Map<string, CategorySummary>): SummaryEntry[] {
  if (categories === null) {
    return [...spendingById.values()].map((spending) => ({ archived: false, ...spendInput(spending) }));
  }
  return categories
    .filter((category) => category.kind === "expense")
    .map((category) => ({ archived: category.archivedAt !== null, ...spendInput(spendingById.get(category.id)) }));
}

// The Remaining card's legend (#155): three counts, each with a coloured dot and its text, so colour is never the only
// signal. A zero count still shows. The dots are decorative; the list reads as text. It is rendered twice: inside the
// Remaining card (desktop) and as a full-width row under both compact cards (phone). CSS shows one copy at each width,
// and a copy that is not shown is left out of the accessibility tree.
function HealthLegend({ counts, className }: { counts: HealthCounts; className: string }) {
  return (
    <ul aria-label="Category health" className={`cat-legend ${className}`}>
      <li><span aria-hidden="true" className="cat-legend-dot" data-band="green" />{counts.healthy} Healthy</li>
      <li><span aria-hidden="true" className="cat-legend-dot" data-band="amber" />{counts.near} Near limit</li>
      <li><span aria-hidden="true" className="cat-legend-dot" data-band="red" />{counts.over} Over</li>
    </ul>
  );
}

// On phone the Remaining line moves out of its narrow column into the group above the legend (#155). The in-card
// copy is marked cat-foot-card so the phone CSS can hide it; without a legend the foot stays in the card.
function SummaryCard({ card, hero = false, action }: { card: SummaryCardModel; hero?: boolean; action?: ReactNode }) {
  return (
    <article className="cat-stat" data-hero={hero ? "true" : undefined}>
      <p className="cat-stat-label">{card.label}</p>
      <p className="cat-stat-value" data-tone={card.tone}>{card.value}</p>
      {card.foot && <p className={card.legend ? "cat-stat-foot cat-foot-card" : "cat-stat-foot"} data-tone={card.footTone}>{card.foot}</p>}
      {card.bar && (
        <span aria-label="Budget used" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, Math.floor(card.bar.fillHundredths / 100))} aria-valuetext={card.bar.valueText} className="cat-bar cat-summary-bar" data-band={card.bar.band} role="progressbar">
          <span style={{ width: `${card.bar.fillHundredths / 100}%` }} />
        </span>
      )}
      {card.note && <p className="cat-stat-note">{card.note}</p>}
      {action && <p className="cat-stat-action">{action}</p>}
      {card.legend && <HealthLegend className="cat-legend-card" counts={card.legend} />}
    </article>
  );
}

// The phone copy of the Remaining line keeps "outside budgets" together, so a wrap cannot leave one word on its own (#155).
function keepOutsideBudgetsTogether(text: string): string {
  return text.replace("outside budgets", "outside\u00a0budgets");
}

function BudgetSummary({ model, monthlyAction }: { model: BudgetSummaryModel | null; monthlyAction: ReactNode }) {
  if (model === null) {
    return (
      <section aria-label="Monthly budget summary" className="cat-summary">
        <SummaryCard card={{ label: "Monthly budget", value: "Unavailable", tone: "muted", foot: "Budgets could not be loaded.", footTone: "default", bar: null, note: null, legend: null }} />
        <SummaryCard card={{ label: "Total spent", value: "Unavailable", tone: "muted", foot: "Spending could not be loaded.", footTone: "default", bar: null, note: null, legend: null }} hero />
        <SummaryCard card={{ label: "Remaining", value: "Unavailable", tone: "muted", foot: null, footTone: "default", bar: null, note: null, legend: null }} />
      </section>
    );
  }
  return (
    <section aria-label="Monthly budget summary" className="cat-summary">
      <SummaryCard action={monthlyAction} card={model.budget} />
      <SummaryCard card={model.spent} hero />
      <SummaryCard card={model.remaining} />
      {model.remaining.legend && (
        <div className="cat-health-row">
          {model.remaining.foot && <p className="cat-foot-row" data-tone={model.remaining.footTone}>{keepOutsideBudgetsTogether(model.remaining.foot)}</p>}
          <HealthLegend className="cat-legend-row" counts={model.remaining.legend} />
        </div>
      )}
    </section>
  );
}

// The Income tab's one card (#130, the mockup's Received card). The period's total comes from the dashboard's income
// row; the rate-missing count comes from the income categories. Null totals show Unavailable.
function incomeSummary(totals: MonthlyDashboardTotal[] | null, activeCategoryCount: number, rateMissingCategoryCount: number): IncomeSummaryCard {
  if (totals === null) return incomeSummaryCard(null);
  const first = totals.find((row) => row.kind === "income");
  return incomeSummaryCard({
    resolvedJpyTotal: first?.resolvedJpyTotal ?? null,
    unresolvedTransactionCount: first?.unresolvedTransactionCount ?? 0,
    activeCategoryCount,
    rateMissingCategoryCount,
    coverage: first?.coverageStatus ?? null,
  });
}

function IncomeSummaryCardView({ card }: { card: IncomeSummaryCard }) {
  return (
    <section aria-label="Income summary" className="cat-summary" data-mode="income">
      <article className="cat-stat">
        <p className="cat-stat-label">{card.label}</p>
        <p className="cat-stat-value">{card.value}</p>
        <p className="cat-stat-foot">
          {card.foot}
          {card.missingFoot && <>{" · "}<span data-tone="amber">{card.missingFoot}</span></>}
        </p>
        {card.note && <p className="cat-stat-note">{card.note}</p>}
      </article>
    </section>
  );
}

// The period control is the Dashboard's (#99 decision 3, #196): a month input cannot show a period's range.
function CategoryPeriodPicker({ period, currentPeriodKey, earliestKey, keptParams, periodStartDay }: { period: ReportingPeriod; currentPeriodKey: string; earliestKey: string | null; keptParams: Record<string, string>; periodStartDay: number | null }) {
  return (
    <div className="cat-period">
      <PeriodControl align="end" currentKey={currentPeriodKey} earliestKey={earliestKey ?? currentPeriodKey} keptParams={keptParams} param="month" pathname="/categories" periodStartDay={periodStartDay} selectedBounds={period} selectedKey={period.periodKey} />
    </div>
  );
}

// The spent figure is large; the budget after it is small and muted (#144, the mockup's drawer amount).
function ExpenseSpendBlock({ figures, budget }: { figures: ExpenseFigures | null; budget: string | null }) {
  if (figures === null) return <section className="cat-drawer-section"><p className="cat-drawer-note" role="alert">Spending could not be loaded. Reload before making a change.</p></section>;
  const line = figures.drawerLine;
  return (
    <section className="cat-drawer-section">
      <p className="cat-drawer-label">Spent this month</p>
      <p className="cat-drawer-amount">
        {figures.spentText}
        {budget !== null && <span className="cat-drawer-of"> / {yen(budget)}</span>}
      </p>
      {figures.spentNote && <p className="cat-drawer-sub">{figures.spentNote}</p>}
      {figures.drawerNote && <p className="cat-drawer-note">{figures.drawerNote}</p>}
      {line && (
        <>
          {figures.usage
            ? (
              <span aria-label="Budget used" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, Math.floor(line.fillHundredths / 100))} aria-valuetext={figures.usage.valueText} className="cat-bar cat-drawer-bar" data-band={line.band ?? undefined} role="progressbar">
                <span style={{ width: `${line.fillHundredths / 100}%` }} />
              </span>
            )
            : (
              <span aria-hidden="true" className="cat-bar cat-drawer-bar">
                <span style={{ width: "0%" }} />
              </span>
            )}
          <p className="cat-drawer-line">
            <span data-band={toneBand(line.left.tone)}>{line.left.text}</span>
            <span data-band={toneBand(line.right.tone)}>{line.right.text}</span>
          </p>
        </>
      )}
    </section>
  );
}

// The Monthly budget row of the drawer's list (#144): the value, then the button that opens the budget form below it.
function BudgetItem({ category, figures, rowsAvailable, monthStart }: {
  category: TransactionCategory;
  figures: ExpenseFigures | null;
  rowsAvailable: boolean;
  monthStart: string;
}) {
  if (!rowsAvailable || figures === null) {
    return (
      <li className="cat-drawer-item">
        <p className="cat-drawer-note" role="alert">Budget details are unavailable. Reload before making a change.</p>
      </li>
    );
  }
  const budget = figures.budget;
  if (category.archivedAt !== null) {
    return (
      <li className="cat-drawer-item">
        <div className="cat-drawer-row">
          <span className="cat-drawer-row-label">Monthly budget</span>
          <span className="cat-drawer-row-value" data-muted={budget === null ? "true" : undefined}>{budget === null ? "No budget" : yen(budget)}</span>
        </div>
        <p className="cat-drawer-note">Archived categories cannot receive a new budget. Existing budgets remain removable.</p>
        {budget !== null && <BudgetEditor categoryId={category.id} categoryName={category.name} editable={false} key={`${category.id}:${monthStart}`} limitJpy={budget} monthStart={monthStart} />}
      </li>
    );
  }
  return (
    <li className="cat-drawer-item">
      <BudgetToggle
        openLabel={budget === null ? "Set budget" : "Edit budget"}
        valueMuted={budget === null}
        valueText={budget === null ? "No budget" : yen(budget)}
      >
        <BudgetEditor categoryId={category.id} categoryName={category.name} editable key={`${category.id}:${monthStart}`} limitJpy={budget ?? ""} monthStart={monthStart} />
      </BudgetToggle>
    </li>
  );
}

// Category settings (#144): a section of the drawer with its heading, collapsed by default as in the mockup.
function SettingsItem({ category, returnTo }: { category: TransactionCategory; returnTo: string }) {
  return (
    <li className="cat-drawer-item">
      <Disclosure className="cat-settings-disclosure" headingLevel={3} title="Category settings">
        <ul className="cat-settings-list">
          <CategoryRow category={category} key={returnTo} returnTo={returnTo} />
        </ul>
      </Disclosure>
    </li>
  );
}

// The Monthly budget drawer (#145): the period's spend against the monthly budget (or the sum of category budgets when none is
// set), the budget row with its edit form, and the allocation line. There is no Category settings section.
function MonthlyBudgetDrawerBody({
  monthStart,
  monthlyLimit,
  categoryBudgetsJpy,
  figures,
  unavailable,
  notice,
}: {
  monthStart: string;
  monthlyLimit: string | null;
  categoryBudgetsJpy: string;
  figures: ExpenseFigures | null;
  unavailable: boolean;
  notice: CategoriesWorkspaceProps["notice"];
}) {
  if (unavailable) {
    return <p className="cat-unavailable-note" role="alert">Monthly budget could not be loaded. Reload before making a change.</p>;
  }
  return (
    <>
      {notice && <p className="cat-notice" role="status">{NOTICE_TEXT[notice]}</p>}
      {monthlyLimit === null && figures === null
        ? (
          <section className="cat-drawer-section">
            <p className="cat-drawer-label">Spent this month</p>
            <p className="cat-drawer-amount">—</p>
            <p className="cat-drawer-note">No category budgets this month yet.</p>
          </section>
        )
        : <ExpenseSpendBlock budget={figures?.budget ?? null} figures={figures} />}
      <ul className="cat-drawer-list">
        <li className="cat-drawer-item">
          <BudgetToggle
            openLabel={monthlyLimit === null ? "Set budget" : "Edit budget"}
            valueMuted={monthlyLimit === null}
            valueText={monthlyLimit === null ? "No budget" : yen(monthlyLimit)}
          >
            <BudgetEditor categoryName="Monthly budget" editable key={`monthly:${monthStart}`} limitJpy={monthlyLimit ?? ""} monthStart={monthStart} monthly />
          </BudgetToggle>
          <p className="cat-drawer-note">{monthlyAllocationLine(monthlyLimit, categoryBudgetsJpy)}</p>
          {monthlyLimit === null && <p className="cat-drawer-note">No monthly budget is set, so the budget above is the sum of the category budgets.</p>}
        </li>
      </ul>
    </>
  );
}

function CategoryDrawerBody({
  category,
  spending,
  rowsAvailable,
  monthStart,
  returnTo,
  notice,
}: {
  category: TransactionCategory;
  spending: CategorySummary | undefined;
  rowsAvailable: boolean;
  monthStart: string;
  returnTo: string;
  notice: CategoriesWorkspaceProps["notice"];
}) {
  const figures = category.kind === "expense" ? expenseFiguresFor(spending, rowsAvailable) : null;
  return (
    <>
      {notice && <p className="cat-notice" role="status">{NOTICE_TEXT[notice]}</p>}
      {category.kind === "expense"
        ? (
          <>
            <ExpenseSpendBlock budget={figures?.budget ?? null} figures={figures} />
            <ul className="cat-drawer-list">
              <BudgetItem category={category} figures={figures} monthStart={monthStart} rowsAvailable={rowsAvailable} />
              <SettingsItem category={category} returnTo={returnTo} />
            </ul>
          </>
        )
        : (
          <>
            <section className="cat-drawer-section"><p className="cat-drawer-note">Income categories are not budgeted.</p></section>
            <ul className="cat-drawer-list">
              <SettingsItem category={category} returnTo={returnTo} />
            </ul>
          </>
        )}
    </>
  );
}

export function CategoriesWorkspace(props: CategoriesWorkspaceProps) {
  const { categories, categoryIncome, categoryRows, creating, selectedId, tab } = props;
  const spendingById = new Map(categoryRows === null ? [] : groupCategoryRows(categoryRows).map((row) => [row.categoryId, row]));
  const incomeById = new Map(categoryIncome === null ? [] : groupCategoryRows(categoryIncome).map((row) => [row.categoryId, row]));
  const monthStart = props.period?.periodKey ?? "";
  const periodText = props.period && props.currentPeriodKey ? periodLabel(props.period, props.currentPeriodKey) : "Unavailable";
  const closeHref = categoriesHref(monthStart, tab);
  const rowsAvailable = categoryRows !== null;
  const drawerOpen = Boolean(selectedId || creating);
  const categoryById = new Map((categories ?? []).map((category) => [category.id, category]));
  const selected = selectedId && categories ? categories.find((category) => category.id === selectedId) ?? null : null;
  const monthlySelected = selectedId === MONTHLY_SELECTION;
  const entries = summaryEntries(categories, spendingById);
  const totals = budgetTotals(entries);
  const monthlyLimit = props.monthlyBudget?.limitJpy ?? null;
  const expenseSpend = periodExpenseSpend(props.monthlyTotals);
  const coverage = expenseCoverage(props.monthlyTotals);
  // With a monthly budget (#145) the card and Remaining come from it; without one the card is the sum of category budgets.
  const summary: BudgetSummaryModel | null = categoryRows === null || props.monthlyBudgetUnavailable ? null
    : monthlyLimit !== null
      ? monthlyBudgetSummaryModel({
        monthlyLimitJpy: monthlyLimit,
        categoryBudgetsJpy: totals.sumJpy,
        budgetedCount: totals.budgetedCount,
        budgetableCount: totals.budgetableCount,
        expense: expenseSpend,
        coverage,
        health: healthCounts(entries),
      })
      : budgetSummaryModel(entries, coverage);
  // The drawer's figures: the monthly budget against every expense, or the budgeted categories against their sum.
  const budgetedSpends = [...spendingById.values()].filter((spending) => spending.budgetLimitJpy !== null).map(spendInput);
  const monthlyFigures: ExpenseFigures | null = monthlyLimit !== null
    ? (expenseSpend === null ? null : expenseFigures({ ...expenseSpend, budgetLimitJpy: monthlyLimit }))
    : totals.budgetedCount === 0 ? null
      : expenseFigures({ ...sumPeriodSpend(budgetedSpends), budgetLimitJpy: totals.sumJpy });

  let drawerTitle = "Category unavailable";
  let drawerSize: "default" | "form" = "default";
  let drawerBody: ReactNode = null;
  let drawerLeading: ReactNode = undefined;
  let drawerSubtitle: ReactNode = undefined;
  if (creating) {
    drawerTitle = "Add category";
    drawerSize = "form";
    drawerBody = categories === null
      ? <p className="cat-unavailable-note" role="alert">Categories are unavailable. Reload before creating a category.</p>
      : <>
        {props.notice && <p className="cat-notice" role="status">{NOTICE_TEXT[props.notice]}</p>}
        <CategoryCreateForm categories={categories} key={monthStart} returnTo={closeHref} />
      </>;
  } else if (monthlySelected) {
    drawerTitle = "Monthly budget";
    drawerSubtitle = <span className="cat-drawer-meta">All expenses · {periodText}</span>;
    drawerBody = <MonthlyBudgetDrawerBody
      categoryBudgetsJpy={totals.sumJpy}
      figures={monthlyFigures}
      monthStart={monthStart}
      monthlyLimit={monthlyLimit}
      notice={props.notice}
      unavailable={props.monthlyBudgetUnavailable || categoryRows === null}
    />;
  } else if (selected) {
    const parentName = selected.parentId ? categoryById.get(selected.parentId)?.name ?? null : null;
    drawerTitle = selected.name;
    drawerLeading = <span className="cat-tile cat-tile-lg" data-kind={selected.kind} data-tint={categoryTintFor(selected)}><CategoryIcon className="cat-tile-icon" icon={categoryIconFor(selected)} /></span>;
    drawerSubtitle = <>
      <span className="cat-drawer-meta">{selected.kind === "expense" ? "Expense" : "Income"} · {periodText}{selected.archivedAt ? " · Archived" : ""}</span>
      {parentName && <span className="cat-drawer-parent">Under {parentName}</span>}
    </>;
    drawerBody = <CategoryDrawerBody
      category={selected}
      monthStart={monthStart}
      notice={props.notice}
      returnTo={categoriesHref(monthStart, tab, { selectedId: selected.id })}
      rowsAvailable={rowsAvailable}
      spending={spendingById.get(selected.id)}
    />;
  } else if (drawerOpen) {
    drawerBody = <>
      <p className="cat-unavailable-note" role="alert">Faylo could not load this category. Your existing categories, budgets, and transaction history have not changed.</p>
      <Link className="cat-link" data-confirm-discard="true" href={closeHref} scroll={false}>Back to categories</Link>
    </>;
  }

  // The Received card counts every income category, archived ones included, as the mockup does.
  const incomeMissingCount = categoryIncome === null ? 0
    : (categories ?? []).filter((category) => category.kind === "income" && (incomeById.get(category.id)?.unresolvedTransactionCount ?? 0) > 0).length;
  const expenseActive: CategoryRowView[] = [];
  const expenseArchived: CategoryRowView[] = [];
  const incomeActive: CategoryRowView[] = [];
  const incomeArchived: CategoryRowView[] = [];
  for (const category of categories ?? []) {
    const parentName = category.parentId ? categoryById.get(category.parentId)?.name ?? null : null;
    const isSelected = selectedId === category.id;
    const archived = category.archivedAt !== null;
    if (category.kind === "income") {
      const row = incomeRowView(category, parentName, incomeById.get(category.id), categoryIncome !== null, monthStart, isSelected);
      (archived ? incomeArchived : incomeActive).push(row);
      continue;
    }
    const row = expenseRowView(category, parentName, spendingById.get(category.id), rowsAvailable, monthStart, "expense", isSelected);
    (archived ? expenseArchived : expenseActive).push(row);
  }
  const byName = (left: CategoryRowView, right: CategoryRowView) =>
    (left.parentName ?? "").localeCompare(right.parentName ?? "") || left.name.localeCompare(right.name);
  expenseActive.sort(byName);
  expenseArchived.sort(byName);
  incomeActive.sort(byName);
  incomeArchived.sort(byName);

  return (
    <AppShell activeSection="categories" wide>
      <div className="cat-page">
        <header className="cat-header">
          <h1>Categories</h1>
          <div className="cat-header-tools">
            {props.period && props.currentPeriodKey && <CategoryPeriodPicker currentPeriodKey={props.currentPeriodKey} earliestKey={props.earliestKey} keptParams={props.keptParams} period={props.period} periodStartDay={props.periodStartDay} />}
            <Link className="page-add-button page-add-button--filled" data-confirm-discard="true" href={categoriesHref(monthStart, tab, { creating: true })} scroll={false}>
              <Icon className="size-4" name="plus" />
              <span>Add category</span>
            </Link>
          </div>
        </header>

        {tab === "income"
          ? <IncomeSummaryCardView card={incomeSummary(categories === null ? null : props.monthlyTotals, incomeActive.length, incomeMissingCount)} />
          : <BudgetSummary
            model={summary}
            monthlyAction={summary !== null && props.period
              ? <Link className="cat-link" data-confirm-discard="true" href={categoriesHref(monthStart, tab, { selectedId: MONTHLY_SELECTION })} scroll={false}>{monthlyLimit === null ? "Set monthly budget" : "Edit monthly budget"}</Link>
              : undefined}
          />}

        {props.notice && !drawerOpen && <p className="cat-notice" role="status">{NOTICE_TEXT[props.notice]}</p>}

        {categories === null ? (
          <div className="cat-empty-state" role="alert">
            <h2>Categories unavailable</h2>
            <p>Faylo could not load your category library. Existing categories, budgets, and transaction history have not changed.</p>
            <Link className="cat-link" data-confirm-discard="true" href={closeHref} scroll={false}>Try again</Link>
          </div>
        ) : (
          <>
            {!rowsAvailable && <p className="cat-reporting-alert" role="alert">Monthly category spending and budgets are unavailable. Category management remains available.</p>}
            <CategoryLists
              addHref={categoriesHref(monthStart, tab, { creating: true })}
              expense={{ active: expenseActive, archived: expenseArchived }}
              expenseUnavailable={!rowsAvailable}
              income={{ active: incomeActive, archived: incomeArchived }}
              tab={tab}
              tabHrefs={{ expense: categoriesHref(monthStart, "expense"), income: categoriesHref(monthStart, "income") }}
            />
          </>
        )}

        <p className="cat-page-foot">
          <Link className="cat-link" data-confirm-discard="true" href="/settings#transactions">Payment methods <Icon className="size-3.5" name="arrow" /></Link>
        </p>
      </div>

      <CategoryDrawer closeHref={closeHref} leading={drawerLeading} open={drawerOpen} size={drawerSize} subtitle={drawerSubtitle} title={drawerTitle}>
        {drawerBody}
      </CategoryDrawer>
    </AppShell>
  );
}
