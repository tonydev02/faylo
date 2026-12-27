import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell, Icon } from "@/components/app-shell";
import { BudgetToggle } from "@/components/categories/budget-toggle";
import { CategoryDrawer } from "@/components/categories/category-drawer";
import { DrawerLeadingTile } from "@/components/categories/drawer-preview";
import { CategoryLists, type ListGroupView, type ListRowView, type ListTab } from "@/components/categories/category-lists";
import { BudgetEditor, BudgetReset } from "@/components/dashboard/budget-forms";
import { PeriodControl } from "@/components/period-control";
import { Disclosure } from "@/components/ui/disclosure";
import { CategoryCreateForm, CategoryRow } from "@/components/transactions/category-management-forms";
import { formatMoney } from "@/lib/accounts/money";
import { periodLabel } from "@/lib/dashboard/period-label";
import { sumByCurrency, type CurrencyAmount } from "@/lib/dashboard/presentation";
import type { MonthlyCategoryIncome, MonthlyDashboardTotal } from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { healthCounts, type HealthCounts } from "@/lib/categories/health";
import { CATEGORY_ICON_NEUTRAL, categoryIconFor, type CategoryIconKey } from "@/lib/categories/icons";
import type { MonthlyBudgetInEffect } from "@/lib/categories/budget-in-effect";
import { budgetControls } from "@/lib/categories/budget-controls";
import { DEFAULT_BUDGETS_HREF } from "@/lib/categories/default-budgets-link";
import type { MonthlyCategoryRollupRow } from "@/lib/categories/rollup";
import { categoryTabQuery, type CategoryTab } from "@/lib/categories/tabs";
import { categoryTintFor, type CategoryTint } from "@/lib/categories/tints";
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
  withPendingRates,
} from "@/lib/categories/figures";
import {
  buildExpenseTree,
  buildIncomeTree,
  emptySpend,
  orderParents,
  subcategoryPath,
  subcategorySummary,
  type ExpenseTreeRow,
  type IncomeTreeRow,
  type TreeCategory,
} from "@/lib/categories/tree";
import type { TransactionCategory } from "@/lib/transactions/repository";

export type ListState = { monthStart: string; tab: CategoryTab; open: string[] };

type CategoriesWorkspaceProps = {
  email: string | null;
  categories: TransactionCategory[] | null;
  // One row per category with spend or a budget in the period (monthly_category_rollup, #200). Null when its read failed.
  categoryRows: MonthlyCategoryRollupRow[] | null;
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
  notice: "categoryCreated" | "categorySaved" | "categoryArchived" | "categoryMoved" | "categoriesSetUp" | null;
  // The selected tab (#144), from the URL: Expenses unless ?tab=income.
  tab: CategoryTab;
  // Whether the owner has run the one-time setup (#198). Before it, the list is the flat categories and only a top-level
  // category can be added; the page offers the setup (#202).
  setUp: boolean;
  // The parents that are expanded, from the URL (#200 ?open=id,id). Kept in every link so it survives drawers and periods.
  open: string[];
  // The period's overall monthly budget in effect (#145, #191), null when there is none. Unavailable when its read failed.
  monthlyBudget: MonthlyBudgetInEffect | null;
  monthlyBudgetUnavailable: boolean;
};

const NOTICE_TEXT = {
  categoryCreated: "Category added.",
  categorySaved: "Category name updated.",
  categoryArchived: "Category archived. Existing transactions keep their history.",
  categoryMoved: "Subcategory moved. Past months’ totals for both categories change.",
  categoriesSetUp: "Your categories are set up.",
} as const;

// The month parameter is the period key's YYYY-MM, so a period of any start day round-trips through the URL.
// The tab, the expanded parents and the period are kept in every link, so a drawer closes back to the list it came from.
export function listHref(state: ListState, options: { selectedId?: string | null; creating?: boolean } = {}): string {
  const query = new URLSearchParams({ month: state.monthStart.slice(0, 7) });
  const tabValue = categoryTabQuery(state.tab);
  if (tabValue) query.set("tab", tabValue);
  if (state.open.length > 0) query.set("open", state.open.join(","));
  if (options.selectedId) query.set("selected", options.selectedId);
  if (options.creating) query.set("create", "category");
  return `/categories?${query.toString()}`;
}

function yen(amount: string | bigint): string {
  return formatMoney(amount.toString(), "JPY");
}

function groupIncome(rows: MonthlyCategoryIncome[]): Map<string, IncomeInput> {
  const grouped = new Map<string, { resolvedJpyTotal: string | null; resolvedTransactionCount: number; unresolvedTransactionCount: number; includedTransactionCount: number; natives: CurrencyAmount[] }>();
  for (const row of rows) {
    let group = grouped.get(row.categoryId);
    if (!group) {
      group = { resolvedJpyTotal: row.resolvedJpyTotal, resolvedTransactionCount: row.resolvedTransactionCount, unresolvedTransactionCount: row.unresolvedTransactionCount, includedTransactionCount: row.includedTransactionCount, natives: [] };
      grouped.set(row.categoryId, group);
    }
    if (row.currencyCode !== null && row.nativeTotal !== null) group.natives.push({ currencyCode: row.currencyCode, amount: row.nativeTotal });
  }
  return new Map([...grouped].map(([id, group]) => [id, { ...group, natives: sumByCurrency(group.natives) }]));
}

// The tone of a figure as the drawer and row styles name it (data-band).
function toneBand(tone: Tone): "red" | "amber" | "green" | undefined {
  return tone === "red" || tone === "amber" || tone === "green" ? tone : undefined;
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

// The summary cards read the top-level expense categories, archived ones included (#200): a parent's spend already includes
// its subcategories and its budget is the one in effect, so nothing is counted twice. Without subcategories this is the
// same list of categories, spend and budgets as before.
function summaryEntries(active: ExpenseTreeRow[], archived: ExpenseTreeRow[]): SummaryEntry[] {
  return [...active.map((row) => ({ archived: false, ...row.spend })), ...archived.map((row) => ({ archived: true, ...row.spend }))];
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
// The Monthly budget card (#192) takes the Edit or Set link on its label line, the custom marker under the value, and the
// link to the defaults under the note. Other cards pass none of them and render as before.
function SummaryCard({ card, hero = false, edit, marker = false, links }: { card: SummaryCardModel; hero?: boolean; edit?: ReactNode; marker?: boolean; links?: ReactNode }) {
  const foot = card.foot && <p className={card.legend ? "cat-stat-foot cat-foot-card" : "cat-stat-foot"} data-tone={card.footTone}>{card.foot}</p>;
  return (
    <article className="cat-stat" data-hero={hero ? "true" : undefined}>
      {edit
        ? <div className="cat-stat-head"><p className="cat-stat-label">{card.label}</p>{edit}</div>
        : <p className="cat-stat-label">{card.label}</p>}
      <p className="cat-stat-value" data-tone={card.tone}>{card.value}</p>
      {marker
        ? (
          <div className="cat-stat-footline">
            <p className="cat-stat-marker"><span className="cat-custom-tag">Custom for this month</span></p>
            {foot}
          </div>
        )
        : foot}
      {card.bar && (
        <span aria-label="Budget used" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.min(100, Math.floor(card.bar.fillHundredths / 100))} aria-valuetext={card.bar.valueText} className="cat-bar cat-summary-bar" data-band={card.bar.band} role="progressbar">
          <span style={{ width: `${card.bar.fillHundredths / 100}%` }} />
        </span>
      )}
      {card.note && <p className="cat-stat-note">{card.note}</p>}
      {links}
      {card.legend && <HealthLegend className="cat-legend-card" counts={card.legend} />}
    </article>
  );
}

// The phone copy of the Remaining line keeps "outside budgets" together, so a wrap cannot leave one word on its own (#155).
function keepOutsideBudgetsTogether(text: string): string {
  return text.replace("outside budgets", "outside\u00a0budgets");
}

// The link to the default budgets (#193).
function DefaultsLink({ href }: { href: string }) {
  return <Link className="cat-link" data-confirm-discard="true" href={href}>Edit default budgets <Icon className="size-3.5" name="arrow" /></Link>;
}

// Where the shown amount comes from (#192): the month's own value, and the default beside it. Nothing without a default.
function BudgetMeta({ marker, defaultJpy }: { marker: boolean; defaultJpy: string | null }) {
  if (defaultJpy === null) return null;
  return (
    <p className="cat-budget-meta">
      {marker && <span className="cat-custom-tag">Custom for this month</span>}
      <span>Default {yen(defaultJpy)}</span>
    </p>
  );
}

function BudgetSummary({ model, edit, marker, defaultsHref }: { model: BudgetSummaryModel | null; edit: ReactNode; marker: boolean; defaultsHref: string | null }) {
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
      <SummaryCard card={model.budget} edit={edit} links={defaultsHref ? <p className="cat-stat-links cat-stat-links-card"><DefaultsLink href={defaultsHref} /></p> : undefined} marker={marker} />
      <SummaryCard card={model.spent} hero />
      <SummaryCard card={model.remaining} />
      {model.remaining.legend && (
        <div className="cat-health-row">
          {model.remaining.foot && <p className="cat-foot-row" data-tone={model.remaining.footTone}>{keepOutsideBudgetsTogether(model.remaining.foot)}</p>}
          <HealthLegend className="cat-legend-row" counts={model.remaining.legend} />
        </div>
      )}
      {defaultsHref && <p className="cat-stat-links cat-stat-links-row"><DefaultsLink href={defaultsHref} /></p>}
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
      <PeriodControl align="end" currentKey={currentPeriodKey} futureMonths="open" earliestKey={earliestKey ?? currentPeriodKey} keptParams={keptParams} param="month" pathname="/categories" periodStartDay={periodStartDay} selectedBounds={period} selectedKey={period.periodKey} />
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

// The Monthly budget row of a category drawer: the value, then the button that opens the budget form below it (#152).
// Only the month's own (custom) value has a row to remove; a default has none (#191).
function BudgetItem({ id, name, archived, figures, rowsAvailable, monthStart, fromSubcategories, isCustom, defaultJpy, currentPeriodKey, setUp }: {
  id: string;
  name: string;
  archived: boolean;
  figures: ExpenseFigures | null;
  rowsAvailable: boolean;
  monthStart: string;
  fromSubcategories: boolean;
  isCustom: boolean;
  // The default in effect for this month (#192), null when there is none; the current period; and whether the one-time setup ran.
  defaultJpy: string | null;
  currentPeriodKey: string;
  setUp: boolean;
}) {
  if (!rowsAvailable || figures === null) {
    return (
      <li className="cat-drawer-item">
        <p className="cat-drawer-note" role="alert">Budget details are unavailable. Reload before making a change.</p>
      </li>
    );
  }
  const budget = figures.budget;
  const controls = budgetControls({ isCustom, defaultJpy, monthStart, currentPeriodKey, defaultsAllowed: setUp });
  if (archived) {
    // A1 (a custom value with a default), A3 (showing a default), otherwise A2 as before (#192).
    const sentence = controls.canReset
      ? "Archived categories cannot receive a new budget."
      : budget !== null && !isCustom && defaultJpy !== null
        ? "Archived categories cannot receive a new budget. This month keeps its default."
        : "Archived categories cannot receive a new budget. Existing budgets remain removable.";
    return (
      <li className="cat-drawer-item">
        <div className="cat-drawer-row">
          <span className="cat-drawer-row-label">Monthly budget</span>
          <span className="cat-drawer-row-value" data-muted={budget === null ? "true" : undefined}>{budget === null ? "No budget" : yen(budget)}</span>
        </div>
        <BudgetMeta defaultJpy={defaultJpy} marker={controls.marker} />
        <p className="cat-drawer-note">{sentence}</p>
        {budget !== null && controls.canRemove && <BudgetEditor categoryId={id} categoryName={name} editable={false} key={`${id}:${monthStart}`} limitJpy={budget} monthStart={monthStart} />}
        <BudgetReset available={controls.canReset} categoryId={id} categoryName={name} key={`reset:${id}:${monthStart}`} monthStart={monthStart} />
      </li>
    );
  }
  return (
    <li className="cat-drawer-item">
      <BudgetToggle
        hideButtonWhileOpen
        meta={<BudgetMeta defaultJpy={defaultJpy} marker={controls.marker} />}
        openLabel={budget === null ? "Set budget" : "Edit budget"}
        reset={<BudgetReset available={controls.canReset} categoryId={id} categoryName={name} key={`reset:${id}:${monthStart}`} monthStart={monthStart} />}
        valueMuted={budget === null}
        valueText={budget === null ? "No budget" : yen(budget)}
      >
        <BudgetEditor apply={controls.apply} categoryId={id} categoryName={name} custom={isCustom} editable key={`${id}:${monthStart}`} limitJpy={budget ?? ""} monthStart={monthStart} removable={controls.canRemove} />
      </BudgetToggle>
      {fromSubcategories && <p className="cat-drawer-note">From subcategories: the sum of their budgets, until this category gets its own.</p>}
    </li>
  );
}

// Category settings (#144): a section of the drawer with its heading, collapsed by default as in the mockup.
function SettingsItem({ category, returnTo, parent, subcategoryCount, moveTargets }: {
  category: TransactionCategory;
  returnTo: string;
  parent: TransactionCategory | null;
  subcategoryCount: number;
  moveTargets: TransactionCategory[];
}) {
  return (
    <li className="cat-drawer-item">
      <Disclosure className="cat-settings-disclosure" headingLevel={3} title="Category settings">
        <ul className="cat-settings-list">
          <CategoryRow category={category} key={returnTo} moveTargets={moveTargets} parent={parent} returnTo={returnTo} subcategoryCount={subcategoryCount} />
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
  monthlyIsCustom,
  monthlyDefaultJpy,
  currentPeriodKey,
  categoryBudgetsJpy,
  figures,
  unavailable,
  notice,
}: {
  monthStart: string;
  monthlyLimit: string | null;
  // Whether the month has its own overall budget; a default has no row to remove (#191).
  monthlyIsCustom: boolean;
  // The overall default in effect for the month (#192), and the current period.
  monthlyDefaultJpy: string | null;
  currentPeriodKey: string;
  categoryBudgetsJpy: string;
  figures: ExpenseFigures | null;
  unavailable: boolean;
  notice: CategoriesWorkspaceProps["notice"];
}) {
  const controls = budgetControls({ isCustom: monthlyIsCustom, defaultJpy: monthlyDefaultJpy, monthStart, currentPeriodKey, defaultsAllowed: true });
  if (unavailable) {
    return <p className="tx-notice" role="alert">Monthly budget could not be loaded. Reload before making a change.</p>;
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
            meta={<BudgetMeta defaultJpy={monthlyDefaultJpy} marker={controls.marker} />}
            openLabel={monthlyLimit === null ? "Set budget" : "Edit budget"}
            reset={<BudgetReset available={controls.canReset} categoryName="Monthly budget" key={`reset:monthly:${monthStart}`} monthStart={monthStart} monthly />}
            valueMuted={monthlyLimit === null}
            valueText={monthlyLimit === null ? "No budget" : yen(monthlyLimit)}
          >
            <BudgetEditor apply={controls.apply} categoryName="Monthly budget" custom={monthlyIsCustom} editable key={`monthly:${monthStart}`} limitJpy={monthlyLimit ?? ""} monthStart={monthStart} monthly removable={controls.canRemove} />
          </BudgetToggle>
          <p className="cat-drawer-note">{monthlyAllocationLine(monthlyLimit, categoryBudgetsJpy)}</p>
          {monthlyLimit === null && <p className="cat-drawer-note">No monthly budget is set, so the budget above is the sum of the category budgets.</p>}
        </li>
      </ul>
    </>
  );
}

// The drawer of one parent or subcategory (#200, mockup parentDrawer and subDrawer): spent and budget, the subcategory line
// for a parent, the budget row, "Category transactions" and the collapsed settings. Light, not dense (decision 23).
function CategoryDrawerBody({
  category,
  row,
  parent,
  monthStart,
  returnTo,
  notice,
  rowsAvailable,
  transactionsHref,
  moveTargets,
  activeSubcategoryCount,
  currentPeriodKey,
  setUp,
}: {
  category: TransactionCategory;
  row: ExpenseTreeRow | null;
  parent: TransactionCategory | null;
  monthStart: string;
  returnTo: string;
  notice: CategoriesWorkspaceProps["notice"];
  rowsAvailable: boolean;
  transactionsHref: string;
  moveTargets: TransactionCategory[];
  // The active subcategories of this category, counted from the category records (income rows have none in the expense tree).
  activeSubcategoryCount: number;
  currentPeriodKey: string;
  setUp: boolean;
}) {
  const figures = category.kind === "expense" ? expenseFiguresFor(row ? row.spend : emptySpend(), rowsAvailable, monthStart > currentPeriodKey) : null;
  const summary = row ? subcategorySummary(row) : null;
  return (
    <>
      {notice && <p className="cat-notice" role="status">{NOTICE_TEXT[notice]}</p>}
      {category.kind === "expense"
        ? (
          <>
            <div className="cat-drawer-block">
              <ExpenseSpendBlock budget={figures?.budget ?? null} figures={figures} />
            </div>
            <div className="cat-drawer-block">
              {summary !== null && category.parentId === null && (
                <p className="cat-drawer-quiet">
                  {summary.activeCount} {summary.activeCount === 1 ? "subcategory" : "subcategories"}
                  {" · "}
                  {summary.budgetedJpy !== null ? `${yen(summary.budgetedJpy)} budgeted across them` : "no subcategory budgets"}
                </p>
              )}
              <ul className="cat-drawer-list">
                <BudgetItem archived={category.archivedAt !== null} currentPeriodKey={currentPeriodKey} defaultJpy={row?.defaultBudgetJpy ?? null} figures={figures} fromSubcategories={row?.budgetSource === "subcategories"} id={category.id} isCustom={row?.budgetIsCustom ?? false} monthStart={monthStart} name={category.name} rowsAvailable={rowsAvailable} setUp={setUp} />
              </ul>
            </div>
            <div className="cat-drawer-block">
              <ul className="cat-drawer-list">
                <li className="cat-drawer-item">
                  <Link className="cat-drawer-link" href={transactionsHref}>
                    <span>Category transactions</span>
                    <svg aria-hidden="true" className="cat-drawer-chevron" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
                  </Link>
                </li>
              </ul>
            </div>
          </>
        )
        : (
          <>
            <div className="cat-drawer-block">
              <section className="cat-drawer-section"><p className="cat-drawer-note">Income categories are not budgeted.</p></section>
            </div>
            <div className="cat-drawer-block">
              <ul className="cat-drawer-list">
                <li className="cat-drawer-item">
                  <Link className="cat-drawer-link" href={transactionsHref}>
                    <span>Category transactions</span>
                    <svg aria-hidden="true" className="cat-drawer-chevron" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
                  </Link>
                </li>
              </ul>
            </div>
          </>
        )}
      <div className="cat-drawer-block">
        <ul className="cat-drawer-list">
          <SettingsItem category={category} moveTargets={moveTargets} parent={parent} returnTo={returnTo} subcategoryCount={activeSubcategoryCount} />
        </ul>
      </div>
    </>
  );
}

function expenseFiguresFor(spend: SpendInput | null, rowsAvailable: boolean, futureMonth: boolean): ExpenseFigures | null {
  if (!rowsAvailable || spend === null) return null;
  const figures = expenseFigures(spend);
  return futureMonth ? withPendingRates(figures) : figures;
}

// The Transactions link of a row: the category (a parent includes its subcategories, list_transactions does that) and the
// period, through the period control's own parameter (period=YYYY-MM, #196). It is not a From/To range, so Transactions
// shows no date chip (#196 decision 14).
function transactionsHrefFor(categoryId: string, period: ReportingPeriod): string {
  const query = new URLSearchParams({ category: categoryId, period: period.periodKey.slice(0, 7) });
  return `/transactions?${query.toString()}`;
}

// The open list with one parent added or removed (the expander's link).
export function toggled(open: string[], id: string): string[] {
  return open.includes(id) ? open.filter((value) => value !== id) : [...open, id];
}

// What the list needs about each category: its stored icon and tint (a subcategory with no tint of its own takes its
// parent's colour, decision 24), read from the category record, not from its name.
type Appearance = { icon: CategoryIconKey; tint: CategoryTint };
export type Appearances = Map<string, Appearance>;

export function appearancesOf(categories: TransactionCategory[]): Appearances {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const appearances: Appearances = new Map();
  for (const category of categories) {
    const parent = category.parentId ? byId.get(category.parentId) ?? null : null;
    const tint = category.parentId === null || category.tint !== null
      ? categoryTintFor(category)
      : parent ? categoryTintFor(parent) : categoryTintFor(category);
    appearances.set(category.id, { icon: categoryIconFor(category), tint });
  }
  return appearances;
}

export function appearanceOf(appearances: Appearances, id: string): Appearance {
  return appearances.get(id) ?? { icon: CATEGORY_ICON_NEUTRAL, tint: "neutral" };
}

// The line under a parent's name: "Archived" only. The subcategory count lives in the parent drawer (not in the list, #200).
function contextLine(archived: boolean): string | null {
  return archived ? "Archived" : null;
}

// The list rows of a tab, grouped by parent. A parent's expander appears only when it has subcategories (decision 22).
function expenseGroups(parents: ExpenseTreeRow[], state: ListState, selectedId: string | null, rowsAvailable: boolean, appearances: Appearances, pastMonth: boolean, futureMonth: boolean): ListGroupView[] {
  return parents.map((parent) => {
    const parentView = expenseRowView({
      row: parent,
      depth: 0,
      state,
      selectedId,
      rowsAvailable,
      pastMonth,
      futureMonth,
      appearance: appearanceOf(appearances, parent.id),
      expander: parent.subcategories.length > 0 ? { expanded: state.open.includes(parent.id), href: listHref({ ...state, open: toggled(state.open, parent.id) }), controls: `cat-subs-${parent.id}` } : null,
    });
    return {
      parent: parentView,
      subcategories: parent.subcategories.map((sub) => expenseRowView({
        row: sub,
        depth: 1,
        state,
        selectedId,
        rowsAvailable,
        pastMonth,
        futureMonth,
        appearance: appearanceOf(appearances, sub.id),
        expander: null,
      })),
    };
  });
}

function incomeGroups(parents: IncomeTreeRow[], state: ListState, selectedId: string | null, appearances: Appearances, futureMonth: boolean): ListGroupView[] {
  return parents.map((parent) => {
    const parentView = incomeRowView(parent, 0, state, selectedId, appearanceOf(appearances, parent.id), parent.subcategories.length > 0
      ? { expanded: state.open.includes(parent.id), href: listHref({ ...state, open: toggled(state.open, parent.id) }), controls: `cat-subs-${parent.id}` }
      : null, futureMonth);
    return {
      parent: parentView,
      subcategories: parent.subcategories.map((sub) => incomeRowView(sub, 1, state, selectedId, appearanceOf(appearances, sub.id), null, futureMonth)),
    };
  });
}

function incomeRowView(
  row: IncomeTreeRow,
  depth: 0 | 1,
  state: ListState,
  selectedId: string | null,
  appearance: Appearance,
  expander: ListRowView["expander"],
  futureMonth: boolean,
): ListRowView {
  const base = incomeFigures(row.income);
  const figures = futureMonth ? withPendingRates(base) : base;
  return {
    id: row.id,
    name: row.name,
    icon: appearance.icon,
    tint: appearance.tint,
    kind: "income",
    depth,
    archived: row.archived,
    selected: selectedId === row.id,
    openHref: listHref(state, { selectedId: row.id }),
    expander,
    spentText: figures.amountText,
    spentNote: figures.nativeNote,
    budgetText: null,
    budgetFromSubcategories: false,
    customTag: false,
    usage: null,
    note: null,
    context: contextLine(row.archived),
  };
}

type ExpenseRowInput = {
  row: ExpenseTreeRow;
  depth: 0 | 1;
  state: ListState;
  selectedId: string | null;
  rowsAvailable: boolean;
  // A past month shows no custom tag (#192, the approved mockup).
  pastMonth: boolean;
  futureMonth: boolean;
  appearance: Appearance;
  expander: ListRowView["expander"];
};

function expenseRowView({ row, depth, state, selectedId, rowsAvailable, pastMonth, futureMonth, appearance, expander }: ExpenseRowInput): ListRowView {
  const figures = expenseFiguresFor(row.spend, rowsAvailable, futureMonth);
  return {
    id: row.id,
    name: row.name,
    icon: appearance.icon,
    tint: appearance.tint,
    kind: "expense",
    depth,
    archived: row.archived,
    selected: selectedId === row.id,
    openHref: listHref(state, { selectedId: row.id }),
    expander,
    spentText: figures ? figures.spentText : "Unavailable",
    spentNote: figures?.spentNote ?? null,
    budgetText: !figures ? "Unavailable" : figures.budget === null ? "No budget" : yen(figures.budget),
    budgetFromSubcategories: depth === 0 && row.budgetSource === "subcategories",
    // Only a month's own value that has a default is custom (#192, Owner decisions 1 to 3).
    customTag: figures !== null && figures.budget !== null && row.budgetIsCustom && row.defaultBudgetJpy !== null && !pastMonth,
    usage: figures?.usage ? { band: figures.usage.band, fillHundredths: figures.usage.fillHundredths, percentLabel: figures.usage.percentLabel, valueText: figures.usage.valueText } : null,
    note: figures ? figures.note : "Spending data unavailable",
    context: contextLine(row.archived),
  };
}

export function CategoriesWorkspace(props: CategoriesWorkspaceProps) {
  const { categories, categoryIncome, categoryRows, creating, selectedId, tab } = props;
  const monthStart = props.period?.periodKey ?? "";
  // A past month shows no marker or tag on the card and rows; its drawer still does (#192, D6).
  const pastMonth = props.currentPeriodKey !== null && monthStart !== "" && monthStart < props.currentPeriodKey;
  // One of the next 12 months (#231): the same layout, with rates that are pending rather than missing.
  const futureMonth = props.currentPeriodKey !== null && monthStart > props.currentPeriodKey;
  const worded = <T,>(figures: T): T => (futureMonth ? withPendingRates(figures) : figures);
  const periodText = props.period && props.currentPeriodKey ? periodLabel(props.period, props.currentPeriodKey) : "Unavailable";
  const state: ListState = { monthStart, tab, open: props.open };
  const closeHref = listHref(state);
  const rowsAvailable = categoryRows !== null;
  const drawerOpen = Boolean(selectedId || creating);
  const monthlySelected = selectedId === MONTHLY_SELECTION;
  const selected = selectedId && categories ? categories.find((category) => category.id === selectedId) ?? null : null;
  const treeCategories: TreeCategory[] = (categories ?? []).map((category) => ({
    id: category.id,
    name: category.name,
    kind: category.kind,
    parentId: category.parentId,
    archived: category.archivedAt !== null,
  }));
  const expenseTree = buildExpenseTree(treeCategories, categoryRows);
  const expenseActive = orderParents(expenseTree.filter((row) => !row.archived));
  const expenseArchived = expenseTree.filter((row) => row.archived);
  const incomeTree = buildIncomeTree(treeCategories, categoryIncome === null ? new Map() : groupIncome(categoryIncome));
  const incomeActive = incomeTree.filter((row) => !row.archived);
  const incomeArchived = incomeTree.filter((row) => row.archived);
  const appearances = appearancesOf(categories ?? []);
  const rowByCategoryId = new Map<string, ExpenseTreeRow>();
  for (const parent of expenseTree) {
    rowByCategoryId.set(parent.id, parent);
    for (const sub of parent.subcategories) rowByCategoryId.set(sub.id, sub);
  }

  const entries = summaryEntries(expenseActive, expenseArchived);
  const totals = budgetTotals(entries);
  const monthlyLimit = props.monthlyBudget?.limitJpy ?? null;
  const expenseSpend = periodExpenseSpend(props.monthlyTotals);
  const coverage = expenseCoverage(props.monthlyTotals);
  // With a monthly budget (#145) the card and Remaining come from it; without one the card is the sum of category budgets.
  const summary: BudgetSummaryModel | null = worded(categoryRows === null || props.monthlyBudgetUnavailable ? null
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
      : budgetSummaryModel(entries, coverage));
  // The drawer's figures for the monthly budget: the monthly budget against every expense, or the budgeted categories against their sum.
  const budgetedSpends = [...expenseActive, ...expenseArchived].filter((row) => row.spend.budgetLimitJpy !== null).map((row) => row.spend);
  const monthlyFigures: ExpenseFigures | null = worded(monthlyLimit !== null
    ? (expenseSpend === null ? null : expenseFigures({ ...expenseSpend, budgetLimitJpy: monthlyLimit }))
    : totals.budgetedCount === 0 ? null
      : expenseFigures({ ...sumPeriodSpend(budgetedSpends), budgetLimitJpy: totals.sumJpy }));

  let drawerTitle = "Category unavailable";
  let drawerSize: "default" | "form" = "default";
  let drawerBody: ReactNode = null;
  let drawerLeading: ReactNode = undefined;
  let drawerSubtitle: ReactNode = undefined;
  if (creating) {
    drawerTitle = "Add category";
    drawerSize = "form";
    drawerSubtitle = <span className="cat-drawer-meta">{props.tab === "income" ? "Income" : "Expense"}</span>;
    drawerBody = categories === null
      ? <p className="tx-notice" role="alert">Categories are unavailable. Reload before creating a category.</p>
      : <>
        {props.notice && <p className="cat-notice" role="status">{NOTICE_TEXT[props.notice]}</p>}
        <CategoryCreateForm categories={categories} key={monthStart} kind={props.tab === "income" ? "income" : "expense"} returnTo={closeHref} subcategories={props.setUp} />
      </>;
  } else if (monthlySelected) {
    drawerTitle = "Monthly budget";
    drawerSubtitle = <span className="cat-drawer-meta">All expenses · {periodText}</span>;
    drawerBody = <MonthlyBudgetDrawerBody
      categoryBudgetsJpy={totals.sumJpy}
      figures={monthlyFigures}
      currentPeriodKey={props.currentPeriodKey ?? ""}
      monthStart={monthStart}
      monthlyDefaultJpy={props.monthlyBudget?.defaultJpy ?? null}
      monthlyIsCustom={props.monthlyBudget?.isCustom ?? false}
      monthlyLimit={monthlyLimit}
      notice={props.notice}
      unavailable={props.monthlyBudgetUnavailable || categoryRows === null}
    />;
  } else if (selected) {
    const parent = selected.parentId ? categories?.find((category) => category.id === selected.parentId) ?? null : null;
    const row = rowByCategoryId.get(selected.id) ?? null;
    drawerTitle = selected.name;
    const look = appearanceOf(appearances, selected.id);
    drawerLeading = <DrawerLeadingTile icon={look.icon} kind={selected.kind} tint={look.tint} />;
    // The period stays on one line, so it never breaks between "December" and "so far" (#200 round 4 B).
    const drawerKindMeta = parent
      ? `${subcategoryPath(parent.name, selected.name)} · ${selected.kind === "expense" ? "Expense" : "Income"} · `
      : `${selected.kind === "expense" ? "Expense" : "Income"} · `;
    drawerSubtitle = (
      <span className="cat-drawer-meta">
        {drawerKindMeta}
        <span style={{ whiteSpace: "nowrap" }}>{periodText}</span>
        {selected.archivedAt ? " · Archived" : ""}
      </span>
    );
    // Counted from the category records, so an income parent's subcategories are counted too (#200 W7).
    const activeSubcategoryCount = (categories ?? []).filter((item) => item.parentId === selected.id && item.archivedAt === null).length;
    drawerBody = <CategoryDrawerBody
      activeSubcategoryCount={activeSubcategoryCount}
      category={selected}
      currentPeriodKey={props.currentPeriodKey ?? ""}
      setUp={props.setUp}
      monthStart={monthStart}
      notice={props.notice}
      returnTo={listHref(state, { selectedId: selected.id })}
      rowsAvailable={rowsAvailable}
      row={row}
      parent={parent}
      moveTargets={(categories ?? []).filter((candidate) => candidate.kind === selected.kind && candidate.parentId === null && candidate.archivedAt === null)}
      transactionsHref={props.period ? transactionsHrefFor(selected.id, props.period) : "/transactions"}
    />;
  } else if (drawerOpen) {
    drawerBody = <>
      <p className="tx-notice" role="alert">Faylo could not load this category. Your existing categories, budgets, and transaction history have not changed.</p>
      <Link className="cat-link" data-confirm-discard="true" href={closeHref} scroll={false}>Back to categories</Link>
    </>;
  }

  // The Received card counts every income category, archived ones included, as the mockup does.
  const incomeMissingCount = categoryIncome === null ? 0
    : (categories ?? []).filter((category) => category.kind === "income" && (groupIncome(categoryIncome).get(category.id)?.unresolvedTransactionCount ?? 0) > 0).length;
  const expenseGroupsActive = expenseGroups(expenseActive, state, selectedId, rowsAvailable, appearances, pastMonth, futureMonth);
  const expenseGroupsArchived = expenseGroups(expenseArchived, state, selectedId, rowsAvailable, appearances, pastMonth, futureMonth);
  const incomeGroupsActive = incomeGroups(incomeActive, state, selectedId, appearances, futureMonth);
  const incomeGroupsArchived = incomeGroups(incomeArchived, state, selectedId, appearances, futureMonth);
  // Expand all covers the tab's own parents: the expense parents, or the income parents (W15).
  const listedParents = tab === "income" ? [...incomeActive, ...incomeArchived] : [...expenseActive, ...expenseArchived];
  const parentsWithSubs = listedParents.filter((row) => row.subcategories.length > 0).map((row) => row.id);
  const allOpen = parentsWithSubs.length > 0 && parentsWithSubs.every((id) => props.open.includes(id));
  const expandAllHref = listHref({ ...state, open: allOpen ? [] : parentsWithSubs });

  const expenseList: ListTab = { active: expenseGroupsActive, archived: expenseGroupsArchived };
  const incomeList: ListTab = { active: incomeGroupsActive, archived: incomeGroupsArchived };

  return (
    <AppShell activeSection="categories" addTransactionHref={futureMonth ? `/transactions?period=${monthStart.slice(0, 7)}&create=expense` : undefined} wide>
      <div className="cat-page">
        <header className="cat-header">
          <h1>Categories</h1>
          <div className="cat-header-tools">
            {props.period && props.currentPeriodKey && <CategoryPeriodPicker currentPeriodKey={props.currentPeriodKey} earliestKey={props.earliestKey} keptParams={props.keptParams} period={props.period} periodStartDay={props.periodStartDay} />}
            <Link className="page-add-button page-add-button--filled" data-confirm-discard="true" href={listHref(state, { creating: true })} scroll={false}>
              <Icon className="size-4" name="plus" />
              <span>Add category</span>
            </Link>
          </div>
        </header>
        {pastMonth && tab === "expense" && <p className="cat-past-note">Past month. Budgets are shown as they were for this month.</p>}

        {tab === "income"
          ? <IncomeSummaryCardView card={worded(incomeSummary(categories === null ? null : props.monthlyTotals, incomeActive.length, incomeMissingCount))} />
          : <BudgetSummary
            defaultsHref={DEFAULT_BUDGETS_HREF}
            edit={summary !== null && props.period
              ? <Link className="cat-stat-edit" data-confirm-discard="true" href={listHref({ ...state, open: props.open }, { selectedId: MONTHLY_SELECTION })} scroll={false}>{monthlyLimit === null ? "Set" : "Edit"}<span className="sr-only"> monthly budget</span></Link>
              : undefined}
            marker={!pastMonth && props.monthlyBudget !== null && props.monthlyBudget.isCustom && props.monthlyBudget.defaultJpy !== null}
            model={summary}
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
            {!props.setUp && (
              <div className="cat-setup-offer">
                <p className="cat-setup-note">Subcategories are available once your categories are set up.</p>
                <Link className="cat-link" data-confirm-discard="true" href="/categories/setup">Set up categories</Link>
              </div>
            )}
            <CategoryLists
              addHref={listHref(state, { creating: true })}
              expandAll={parentsWithSubs.length > 0 ? { href: expandAllHref, allOpen } : null}
              expense={expenseList}
              expenseUnavailable={!rowsAvailable}
              income={incomeList}
              tab={tab}
              tabHrefs={{ expense: listHref({ ...state, tab: "expense" }), income: listHref({ ...state, tab: "income" }) }}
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
