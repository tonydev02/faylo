import { formatMoney } from "../accounts/money.ts";
import { categoryPath } from "../transactions/presentation.ts";
import type { MonthlyCategorySpending } from "./repository.ts";
import { calculateBudgetProgress, type BudgetProgress } from "./presentation.ts";

// Pure selection, ranking and grouping for the Dashboard's month cards.
// Figures are the existing category calculations; this module only chooses and orders them.
// A null resolved JPY total means no included transaction could be converted: it is unknown, never zero.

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
  largest: { label: string; jpy: string; percent: number; incomplete: boolean } | null;
};

export function buildSpendingBreakdown(rows: readonly MonthlyCategorySpending[]): SpendingBreakdown {
  const categories = groupCategoryFigures(rows)
    .filter((figures) => figures.includedTransactionCount > 0)
    .sort((left, right) => compareKnownDescending(knownJpy(left), knownJpy(right)) || left.label.localeCompare(right.label));
  const total = categories.reduce((sum, figures) => sum + (knownJpy(figures) ?? BigInt(0)), BigInt(0));
  const totalIncomplete = categories.some(isIncomplete);

  const top = categories.slice(0, SPENDING_SLICE_LIMIT);
  const rest = categories.slice(SPENDING_SLICE_LIMIT);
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
        percent: Number(firstValue * BigInt(10_000) / total) / 100,
        incomplete: isIncomplete(first),
      }
    : null;

  return { totalJpy: total.toString(), incomplete: totalIncomplete, slices, largest };
}

// Compact centre total: thousands below one million, millions from 999,500 up (never "1000k").
export function compactJpy(amount: string): string {
  const value = Number(amount);
  if (value < 1000) return formatMoney(amount, "JPY");
  const thousands = Math.round(value / 1000);
  if (thousands < 1000) return `¥${thousands}k`;
  return `¥${(value / 1_000_000).toFixed(1)}M`;
}

// Activity date as in the mockup: "Dec 15", with the year only when it is not the current year.
export function activityDateLabel(occurredOn: string, today: string): string {
  const sameYear = occurredOn.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(new Date(`${occurredOn}T00:00:00Z`));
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

// One-decimal share used, truncated (not rounded) from the hundredths that calculateBudgetProgress reports:
// 98.57% becomes "98.5", 99.96% becomes "99.9". Null when there is no definitive share.
export function budgetShareText(progress: BudgetProgress): string | null {
  if (progress.status !== "complete" || progress.percentageLabel === null) return null;
  const [whole, fraction = ""] = progress.percentageLabel.replace("%", "").split(".");
  return `${whole}.${(fraction + "0").slice(0, 1)}`;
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
    items: ranked.slice(0, BUDGET_RANKING_LIMIT).map(({ figures, progress, limitJpy }) => ({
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
