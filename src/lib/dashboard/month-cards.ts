import type { MonthlyCategoryRollupRow } from "../categories/rollup.ts";
import { percentOf } from "../percent.ts";
import { calculateBudgetProgress, type BudgetProgress } from "./presentation.ts";

// Display formatting moved to presentation.ts; re-exported for existing callers.
export { activityDateLabel, compactJpy } from "./presentation.ts";

// Pure selection, ranking and grouping for the Dashboard's month cards.
// Figures are the existing category calculations; this module only chooses and orders them.
// A null resolved JPY total means no included transaction could be converted: it is unknown, never zero.

export const SPENDING_SLICE_LIMIT = 5;
export const BUDGET_RANKING_LIMIT = 3;
// After the category setup both cards show six parents (#201).
export const PARENT_ROW_LIMIT = 6;

export type CategoryFigures = {
  categoryId: string;
  label: string;
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  budgetLimitJpy: string | null;
};

// Parents only (#194 decision 14). A top-level row of the roll-up already holds its subcategories' spending and its budget
// in effect, as on Categories; a parent without subcategories is itself. Each category counts once.
export function groupCategoryFigures(rows: readonly MonthlyCategoryRollupRow[]): CategoryFigures[] {
  const grouped = new Map<string, CategoryFigures>();
  for (const row of rows) {
    if (row.parentCategoryId !== null || grouped.has(row.categoryId)) continue;
    grouped.set(row.categoryId, {
      categoryId: row.categoryId,
      label: row.categoryName,
      resolvedJpyTotal: row.resolvedTotalJpy,
      resolvedTransactionCount: row.resolvedTransactionCount,
      unresolvedTransactionCount: row.unresolvedTransactionCount,
      includedTransactionCount: row.includedTransactionCount,
      budgetLimitJpy: row.budgetInEffectJpy,
    });
  }
  return [...grouped.values()];
}

// A row's share of all spending. It needs the whole total, so there is none while any conversion is missing.
export function sliceShare(slice: SpendingSlice, breakdown: SpendingBreakdown): string | null {
  return breakdown.incomplete || slice.jpy === null ? null : percentOf(BigInt(slice.jpy), BigInt(breakdown.totalJpy));
}

// Categories for the period, with one parent expanded when given.
export function categoriesHref(periodKey: string | null, openId?: string): string {
  const query = new URLSearchParams();
  if (periodKey !== null) query.set("month", periodKey.slice(0, 7));
  if (openId) query.set("open", openId);
  return query.size > 0 ? `/categories?${query.toString()}` : "/categories";
}

function knownJpy(figures: CategoryFigures): bigint | null {
  return figures.resolvedJpyTotal === null ? null : BigInt(figures.resolvedJpyTotal);
}

function isIncomplete(figures: CategoryFigures): boolean {
  return figures.unresolvedTransactionCount > 0 || figures.resolvedJpyTotal === null;
}

// Known values first, largest first; unknown values follow; ties by label.
function compareKnownDescending(left: bigint | null, right: bigint | null): number {
  if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
  const difference = right - left;
  return difference === BigInt(0) ? 0 : difference > BigInt(0) ? 1 : -1;
}

export type SpendingSlice = {
  key: string;
  label: string;
  jpy: string | null;
  incomplete: boolean;
  categoryCount: number;
};

export type SpendingBreakdown = {
  totalJpy: string;
  incomplete: boolean;
  slices: SpendingSlice[];
  largest: { label: string; jpy: string; percent: string; incomplete: boolean } | null;
};

export function buildSpendingBreakdown(rows: readonly MonthlyCategoryRollupRow[], limit = SPENDING_SLICE_LIMIT): SpendingBreakdown {
  const categories = groupCategoryFigures(rows)
    .filter((figures) => figures.includedTransactionCount > 0)
    .sort((left, right) => compareKnownDescending(knownJpy(left), knownJpy(right)) || left.label.localeCompare(right.label));
  const total = categories.reduce((sum, figures) => sum + (knownJpy(figures) ?? BigInt(0)), BigInt(0));
  const totalIncomplete = categories.some(isIncomplete);

  const top = categories.slice(0, limit);
  const rest = categories.slice(limit);
  const slices: SpendingSlice[] = top.map((figures) => {
    const value = knownJpy(figures);
    return {
      key: figures.categoryId,
      label: figures.label,
      jpy: value === null ? null : value.toString(),
      incomplete: isIncomplete(figures),
      categoryCount: 1,
    };
  });
  if (rest.length > 0) {
    const restKnown = rest.flatMap((figures) => {
      const value = knownJpy(figures);
      return value === null ? [] : [value];
    });
    slices.push({
      key: "other",
      label: "Other",
      jpy: restKnown.length === 0 ? null : restKnown.reduce((sum, value) => sum + value, BigInt(0)).toString(),
      incomplete: rest.some(isIncomplete),
      categoryCount: rest.length,
    });
  }

  const first = categories[0];
  const firstValue = first ? knownJpy(first) : null;
  const largest = first && firstValue !== null && total > BigInt(0)
    ? {
        label: first.label,
        jpy: firstValue.toString(),
        percent: percentOf(firstValue, total) ?? "0.00",
        incomplete: isIncomplete(first),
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

// Two-decimal share used, from the label calculateBudgetProgress reports (truncated, see percentOf). Null when there
// is no definitive share.
export function budgetShareText(progress: BudgetProgress): string | null {
  if (progress.status !== "complete" || progress.percentageLabel === null) return null;
  return progress.percentageLabel.replace("%", "");
}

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

// Spending the share is measured on: exact for a definitive budget, the resolved part for an incomplete one. Null when
// no conversion has resolved yet, so the share is unknown.
function lowerBoundSpentJpy(progress: BudgetProgress): string | null {
  if (progress.status === "incomplete") return progress.resolvedJpyTotal;
  if (progress.status === "complete" || progress.status === "zero_limit") return progress.spentJpy;
  return null;
}

export function buildBudgetRanking(rows: readonly MonthlyCategoryRollupRow[], limit = BUDGET_RANKING_LIMIT): BudgetRanking {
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

  // Every budget ranks by share used on its converted spending. An incomplete budget ranks by its resolved lower
  // bound and keeps its incomplete marking; one with no resolved spending is unknown and ranks last.
  const ranked = [...entries].sort((left, right) => {
    const leftSpent = lowerBoundSpentJpy(left.progress);
    const rightSpent = lowerBoundSpentJpy(right.progress);
    if (leftSpent === null || rightSpent === null) {
      if (leftSpent === rightSpent) return left.figures.label.localeCompare(right.figures.label);
      return leftSpent === null ? 1 : -1;
    }
    const order = compareShareUsed(
      shareUsed(BigInt(rightSpent), BigInt(right.limitJpy)),
      shareUsed(BigInt(leftSpent), BigInt(left.limitJpy)),
    );
    return order !== 0 ? order : left.figures.label.localeCompare(right.figures.label);
  });

  return {
    items: ranked.slice(0, limit).map(({ figures, progress, limitJpy }) => ({
      categoryId: figures.categoryId,
      label: figures.label,
      limitJpy,
      progress,
    })),
    budgetedCount: budgeted.length,
    incompleteCount: entries.filter((entry) => entry.progress.status === "incomplete").length,
    unresolvedTransactionCount: budgeted.reduce((sum, figures) => sum + figures.unresolvedTransactionCount, 0),
  };
}
