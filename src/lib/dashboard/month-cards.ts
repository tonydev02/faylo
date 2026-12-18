import { categoryPath } from "../transactions/presentation.ts";
import type { MonthlyCategorySpending } from "./repository.ts";
import { calculateBudgetProgress, type BudgetProgress } from "./presentation.ts";

// Pure selection, ranking and grouping for the Dashboard's month cards.
// Figures are the existing category calculations; this module only chooses and orders them.

export const SPENDING_SLICE_LIMIT = 5;
export const BUDGET_RANKING_LIMIT = 3;

export type CategoryFigures = {
  categoryId: string;
  label: string;
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  budgetLimitJpy: string | null;
};

// monthly_category_spending returns one row per category and native currency; the JPY and count
// fields repeat on every row of a category, so the first row carries the category figures.
export function groupCategoryFigures(rows: readonly MonthlyCategorySpending[]): CategoryFigures[] {
  const grouped = new Map<string, CategoryFigures>();
  for (const row of rows) {
    if (grouped.has(row.categoryId)) continue;
    grouped.set(row.categoryId, {
      categoryId: row.categoryId,
      label: categoryPath(row.categoryName, row.parentCategoryName),
      resolvedJpyTotal: row.resolvedJpyTotal,
      resolvedTransactionCount: row.resolvedTransactionCount,
      unresolvedTransactionCount: row.unresolvedTransactionCount,
      includedTransactionCount: row.includedTransactionCount,
      budgetLimitJpy: row.budgetLimitJpy,
    });
  }
  return [...grouped.values()];
}

export type SpendingSlice = {
  key: string;
  label: string;
  jpy: string;
  incomplete: boolean;
  categoryCount: number;
};

export type SpendingBreakdown = {
  totalJpy: string;
  incomplete: boolean;
  slices: SpendingSlice[];
  largest: { label: string; jpy: string; percent: number; incomplete: boolean } | null;
};

function jpyValue(figures: CategoryFigures): bigint {
  return BigInt(figures.resolvedJpyTotal ?? "0");
}

function byJpyDescending(left: CategoryFigures, right: CategoryFigures): number {
  const difference = jpyValue(right) - jpyValue(left);
  if (difference !== BigInt(0)) return difference > BigInt(0) ? 1 : -1;
  return left.label.localeCompare(right.label);
}

export function buildSpendingBreakdown(rows: readonly MonthlyCategorySpending[]): SpendingBreakdown {
  const categories = groupCategoryFigures(rows)
    .filter((figures) => figures.includedTransactionCount > 0)
    .sort(byJpyDescending);
  const total = categories.reduce((sum, figures) => sum + jpyValue(figures), BigInt(0));
  const totalIncomplete = categories.some((figures) => figures.unresolvedTransactionCount > 0);

  const top = categories.slice(0, SPENDING_SLICE_LIMIT);
  const rest = categories.slice(SPENDING_SLICE_LIMIT);
  const slices: SpendingSlice[] = top.map((figures) => ({
    key: figures.categoryId,
    label: figures.label,
    jpy: jpyValue(figures).toString(),
    incomplete: figures.unresolvedTransactionCount > 0,
    categoryCount: 1,
  }));
  if (rest.length > 0) {
    slices.push({
      key: "other",
      label: "Other",
      jpy: rest.reduce((sum, figures) => sum + jpyValue(figures), BigInt(0)).toString(),
      incomplete: rest.some((figures) => figures.unresolvedTransactionCount > 0),
      categoryCount: rest.length,
    });
  }

  const first = categories[0];
  const largest = first && total > BigInt(0)
    ? {
        label: first.label,
        jpy: jpyValue(first).toString(),
        percent: Number(jpyValue(first) * BigInt(10_000) / total) / 100,
        incomplete: first.unresolvedTransactionCount > 0,
      }
    : null;

  return { totalJpy: total.toString(), incomplete: totalIncomplete, slices, largest };
}

export type BudgetRankItem = {
  categoryId: string;
  label: string;
  limitJpy: string;
  progress: BudgetProgress;
};

export type BudgetRanking = {
  items: BudgetRankItem[];
  budgetedCount: number;
  incompleteCount: number;
  unresolvedTransactionCount: number;
};

// Share used as an exact fraction. A zero limit with spending is an unbounded share (1/0), above any finite share.
type ShareUsed = { num: bigint; den: bigint };

function shareUsed(spent: bigint, limit: bigint): ShareUsed {
  if (limit > BigInt(0)) return { num: spent, den: limit };
  return spent > BigInt(0) ? { num: BigInt(1), den: BigInt(0) } : { num: BigInt(0), den: BigInt(1) };
}

// Positive when left uses a larger share than right.
function compareShareUsed(left: ShareUsed, right: ShareUsed): number {
  const difference = left.num * right.den - right.num * left.den;
  return difference === BigInt(0) ? 0 : difference > BigInt(0) ? 1 : -1;
}

export function buildBudgetRanking(rows: readonly MonthlyCategorySpending[]): BudgetRanking {
  const budgeted = groupCategoryFigures(rows).filter((figures) => figures.budgetLimitJpy !== null);
  const entries = budgeted.map((figures) => {
    const progress = calculateBudgetProgress({
      limitJpy: figures.budgetLimitJpy,
      resolvedJpyTotal: figures.resolvedJpyTotal,
      resolvedTransactionCount: figures.resolvedTransactionCount,
      unresolvedTransactionCount: figures.unresolvedTransactionCount,
      includedTransactionCount: figures.includedTransactionCount,
    });
    return { figures, progress, limitJpy: figures.budgetLimitJpy ?? "0" };
  });

  // Definitive budgets rank by share used; incomplete ones follow, by their resolved lower bound.
  const definitive = entries.filter((entry) => entry.progress.status === "complete" || entry.progress.status === "zero_limit");
  const incomplete = entries.filter((entry) => entry.progress.status === "incomplete");
  definitive.sort((left, right) => {
    const leftProgress = left.progress as { spentJpy: string; limitJpy: string };
    const rightProgress = right.progress as { spentJpy: string; limitJpy: string };
    const order = compareShareUsed(
      shareUsed(BigInt(rightProgress.spentJpy), BigInt(rightProgress.limitJpy)),
      shareUsed(BigInt(leftProgress.spentJpy), BigInt(leftProgress.limitJpy)),
    );
    return order !== 0 ? order : left.figures.label.localeCompare(right.figures.label);
  });
  incomplete.sort((left, right) => {
    const difference = jpyValue(right.figures) - jpyValue(left.figures);
    if (difference !== BigInt(0)) return difference > BigInt(0) ? 1 : -1;
    return left.figures.label.localeCompare(right.figures.label);
  });

  const ordered = [...definitive, ...incomplete];
  return {
    items: ordered.slice(0, BUDGET_RANKING_LIMIT).map(({ figures, progress, limitJpy }) => ({
      categoryId: figures.categoryId,
      label: figures.label,
      limitJpy,
      progress,
    })),
    budgetedCount: budgeted.length,
    incompleteCount: incomplete.length,
    unresolvedTransactionCount: budgeted.reduce((sum, figures) => sum + figures.unresolvedTransactionCount, 0),
  };
}
