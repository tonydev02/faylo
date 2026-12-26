import { sumPeriodSpend, type IncomeInput, type SpendInput } from "./figures.ts";
import type { MonthlyCategoryRollupRow } from "./rollup.ts";

// Issue #200: the two-layer list as pure data. The database decides every amount: monthly_category_rollup already rolls a
// parent's subcategory spend into its own row, and its budget_in_effect is the parent's own budget or the sum of its
// subcategories' budgets (archived ones included, decision 29). Income has no rollup, so a parent's income is the sum of
// its own row and its subcategories' rows. Nothing here recalculates money; it only groups, orders and labels.

export type TreeCategory = {
  id: string;
  name: string;
  kind: "expense" | "income";
  parentId: string | null;
  archived: boolean;
};

// One expense row. For a parent, spend and budget are the database's roll-up. For a subcategory, they are its own.
export type ExpenseTreeRow = {
  id: string;
  name: string;
  archived: boolean;
  // The figures the row and its drawer read (see figures.ts). budgetLimitJpy is the budget in effect.
  spend: SpendInput;
  budgetSource: "own" | "subcategories" | null;
  // Whether the month has its own value (#191). False for a default, for a parent's subcategory sum and for no budget.
  budgetIsCustom: boolean;
  // The default for the month, also beside a custom value. Null when there is none.
  defaultBudgetJpy: string | null;
  // The subcategories (expense rows only). Empty for a subcategory and for a parent with none.
  subcategories: ExpenseTreeRow[];
};

export type IncomeTreeRow = {
  id: string;
  name: string;
  archived: boolean;
  income: IncomeInput;
  subcategories: IncomeTreeRow[];
};

// The label a subcategory shows on its own (decision 8): "Travel › Shopping".
export function subcategoryPath(parentName: string, name: string): string {
  return `${parentName} › ${name}`;
}

// "Other <Parent>" is the catch-all subcategory every parent has (decision 1). It sorts last under its parent. Matched by its
// "Other " prefix, so it stays last after its parent is renamed.
function isOtherSubcategory(name: string): boolean {
  return name.trim().toLowerCase().startsWith("other ");
}

function compareNames(left: string, right: string): number {
  return left.localeCompare(right);
}

// Subcategories under one parent: alphabetical, with the "Other <Parent>" catch-all last.
export function sortSubcategories<T extends { name: string }>(rows: T[]): T[] {
  return [...rows].sort((left, right) => {
    const leftOther = isOtherSubcategory(left.name) ? 1 : 0;
    const rightOther = isOtherSubcategory(right.name) ? 1 : 0;
    return leftOther - rightOther || compareNames(left.name, right.name);
  });
}

// Parents as the mockup orders them: budgeted parents first, most used first (usage in basis points, then name);
// unbudgeted parents after, by spent (then name). Archived parents are listed apart by the caller.
export function orderParents(rows: ExpenseTreeRow[]): ExpenseTreeRow[] {
  const budgeted = (row: ExpenseTreeRow) => row.spend.budgetLimitJpy !== null && BigInt(row.spend.budgetLimitJpy) > BigInt(0);
  const usage = (row: ExpenseTreeRow) => {
    const budget = BigInt(row.spend.budgetLimitJpy ?? "0");
    const spent = BigInt(row.spend.resolvedJpyTotal ?? "0");
    return budget > BigInt(0) ? (spent * BigInt(10000)) / budget : BigInt(0);
  };
  const spent = (row: ExpenseTreeRow) => BigInt(row.spend.resolvedJpyTotal ?? "0");
  return [...rows].sort((left, right) => {
    const tier = Number(!budgeted(left)) - Number(!budgeted(right));
    if (tier !== 0) return tier;
    if (budgeted(left)) {
      const byUsage = usage(right) > usage(left) ? 1 : usage(right) < usage(left) ? -1 : 0;
      return byUsage || compareNames(left.name, right.name);
    }
    const bySpent = spent(right) > spent(left) ? 1 : spent(right) < spent(left) ? -1 : 0;
    return bySpent || compareNames(left.name, right.name);
  });
}

// The expense tree. Every expense category is a node; a top-level category's row comes from the roll-up when it has one,
// and is zero otherwise. A subcategory with no roll-up row is zero too.
export function buildExpenseTree(categories: TreeCategory[], rollup: MonthlyCategoryRollupRow[] | null): ExpenseTreeRow[] {
  const rowById = new Map((rollup ?? []).map((row) => [row.categoryId, row]));
  const expense = categories.filter((category) => category.kind === "expense");
  const subsByParent = new Map<string, TreeCategory[]>();
  for (const category of expense) {
    if (category.parentId === null) continue;
    const list = subsByParent.get(category.parentId) ?? [];
    list.push(category);
    subsByParent.set(category.parentId, list);
  }
  const toRow = (category: TreeCategory, subcategories: ExpenseTreeRow[]): ExpenseTreeRow => {
    const row = rowById.get(category.id);
    return {
      id: category.id,
      name: category.name,
      archived: category.archived,
      spend: row ? spendFromRollup(row) : emptySpend(),
      budgetSource: row?.budgetSource ?? null,
      budgetIsCustom: row?.budgetIsCustom ?? false,
      defaultBudgetJpy: row?.defaultBudgetJpy ?? null,
      subcategories,
    };
  };
  const parents = expense.filter((category) => category.parentId === null);
  return parents.map((parent) => {
    // An archived subcategory shows only in a period where the roll-up has a row for it (a budget in effect or spending), #200 decision 16.
    const shown = (subsByParent.get(parent.id) ?? []).filter((sub) => !sub.archived || rowById.has(sub.id));
    const subs = sortSubcategories(shown.map((sub) => toRow(sub, [])));
    return toRow(parent, subs);
  });
}

// The income tree (#130): the parent's received is its own row plus its subcategories' rows.
export function buildIncomeTree(categories: TreeCategory[], income: Map<string, IncomeInput>): IncomeTreeRow[] {
  const incomeCategories = categories.filter((category) => category.kind === "income");
  const subsByParent = new Map<string, TreeCategory[]>();
  for (const category of incomeCategories) {
    if (category.parentId === null) continue;
    const list = subsByParent.get(category.parentId) ?? [];
    list.push(category);
    subsByParent.set(category.parentId, list);
  }
  const inputOf = (category: TreeCategory): IncomeInput => income.get(category.id) ?? emptyIncome();
  return incomeCategories.filter((category) => category.parentId === null).map((parent) => {
    // An archived subcategory shows only in a period where it has income (#200 decision 16); a hidden one adds nothing to the total.
    const visible = (subsByParent.get(parent.id) ?? []).filter((sub) => !sub.archived || (income.get(sub.id)?.includedTransactionCount ?? 0) > 0);
    const subs = sortSubcategories(visible.map((sub) => ({
      id: sub.id,
      name: sub.name,
      archived: sub.archived,
      income: inputOf(sub),
      subcategories: [] as IncomeTreeRow[],
    })));
    const own = inputOf(parent);
    return {
      id: parent.id,
      name: parent.name,
      archived: parent.archived,
      income: subs.length === 0 ? own : sumPeriodSpend([own, ...subs.map((sub) => sub.income)]),
      subcategories: subs,
    };
  });
}

// The subcategories a parent counts as active, and the budgets the parent's line sums (archived ones included, decision 29).
export function subcategorySummary(parent: ExpenseTreeRow): { activeCount: number; budgetedJpy: string | null } {
  const activeCount = parent.subcategories.filter((sub) => !sub.archived).length;
  const budgeted = parent.subcategories.filter((sub) => sub.spend.budgetLimitJpy !== null);
  const budgetedJpy = budgeted.length === 0
    ? null
    : budgeted.reduce((sum, sub) => sum + BigInt(sub.spend.budgetLimitJpy ?? "0"), BigInt(0)).toString();
  return { activeCount, budgetedJpy };
}

export function spendFromRollup(row: MonthlyCategoryRollupRow): SpendInput {
  return {
    budgetLimitJpy: row.budgetInEffectJpy,
    resolvedJpyTotal: row.resolvedTotalJpy,
    resolvedTransactionCount: row.resolvedTransactionCount,
    unresolvedTransactionCount: row.unresolvedTransactionCount,
    includedTransactionCount: row.includedTransactionCount,
    natives: row.nativeTotals.map((total) => ({ currencyCode: total.currencyCode, amount: total.nativeTotal })),
  };
}

export function emptySpend(): SpendInput {
  return {
    budgetLimitJpy: null,
    resolvedJpyTotal: null,
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 0,
    natives: [],
  };
}

function emptyIncome(): IncomeInput {
  const { budgetLimitJpy: _budget, ...rest } = emptySpend();
  void _budget;
  return rest;
}
