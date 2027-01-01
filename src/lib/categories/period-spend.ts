import type { MonthlyDashboardTotal } from "../dashboard/repository.ts";
import { sumByCurrency } from "../dashboard/presentation.ts";
import { rowsForMonth } from "../dashboard/period-totals.ts";
import type { PeriodSpend, SummaryEntry } from "./figures.ts";
import type { MonthlyCategoryRollupRow } from "./rollup.ts";
import { buildExpenseTree, type ExpenseTreeRow, type TreeCategory } from "./tree.ts";

// What the budget is compared with in one period, from the monthly reads. The Categories page and the Dashboard's Daily
// allowance card (#279) both read it here, so their budget left cannot drift apart. Pure: no I/O.

export function treeCategoriesOf(categories: readonly { id: string; name: string; kind: "expense" | "income"; parentId: string | null; archivedAt: string | null }[]): TreeCategory[] {
  return categories.map((category) => ({
    id: category.id,
    name: category.name,
    kind: category.kind,
    parentId: category.parentId,
    archived: category.archivedAt !== null,
  }));
}

// Every expense of the period, as the Dashboard's expense total reads it (#145): the first expense row carries the
// period's resolved total and counts, and the native totals are summed by currency. Null when the totals are unavailable.
// The Dashboard reads several periods at once, so only the rows of the named period count.
export function periodExpenseSpend(totals: MonthlyDashboardTotal[] | null, periodKey: string): PeriodSpend | null {
  if (totals === null) return null;
  const rows = rowsForMonth(totals, periodKey, "expense");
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
export function summaryEntries(active: ExpenseTreeRow[], archived: ExpenseTreeRow[]): SummaryEntry[] {
  return [...active.map((row) => ({ archived: false, ...row.spend })), ...archived.map((row) => ({ archived: true, ...row.spend }))];
}

export function periodSummaryEntries(categories: TreeCategory[], rollup: MonthlyCategoryRollupRow[]): SummaryEntry[] {
  const tree = buildExpenseTree(categories, rollup);
  return summaryEntries(tree.filter((row) => !row.archived), tree.filter((row) => row.archived));
}

// Whether an expense in a category lowers the budget left (#296), by the rule of periodBudgetLeft: an overall budget covers
// every expense, without one only the categories with a budget in effect, a parent's covering its subcategories.
export function budgetCoverage(input: { monthlyLimitJpy: string | null; categories: TreeCategory[]; rollup: MonthlyCategoryRollupRow[] }): (categoryId: string | null) => boolean {
  if (input.monthlyLimitJpy !== null) return () => true;
  const byId = new Map(input.categories.map((category) => [category.id, category]));
  const budgeted = new Map(input.rollup.map((row) => [row.categoryId, row.budgetInEffectJpy !== null]));
  return (categoryId) => {
    const category = categoryId === null ? undefined : byId.get(categoryId);
    if (category === undefined || category.kind !== "expense") return false;
    const top = category.parentId ?? category.id;
    return byId.get(top)?.kind === "expense" && budgeted.get(top) === true;
  };
}
