import { isRecord } from "./structure.ts";
import { sortSubcategories } from "./tree.ts";

// Issue #193: the Default budgets page as pure data. The amounts come from budgets_in_effect for the current period; the
// database enforces every rule. This module only groups them and adds whole yen (BigInt).

const WHOLE_YEN_PATTERN = /^(0|[1-9]\d*)$/;

// One row of budgets_in_effect. categoryId null is the overall budget.
export type DefaultBudgetSource = { categoryId: string | null; archived: boolean; customJpy: string | null; defaultJpy: string | null };
// An active expense category.
export type DefaultCategory = { id: string; name: string; parentId: string | null };

export type DefaultRow = {
  id: string;
  name: string;
  // The category's own default. Null when it has none.
  ownJpy: string | null;
  // What the row shows: its own default, else for a parent the sum of its subcategories' defaults, else null.
  shownJpy: string | null;
  fromSubcategories: boolean;
};
export type DefaultGroup = DefaultRow & { subcategories: DefaultRow[] };

export type DefaultBudgetsModel = {
  overallJpy: string | null;
  groups: DefaultGroup[];
  // The top-level total, as the database adds it.
  categoryTotalJpy: string;
  // Null without an overall default: there is nothing to compare with.
  assigned: { remainingJpy: string; overJpy: string | null; fillHundredths: number } | null;
  // No overall default and no category default.
  empty: boolean;
  // The current month has at least one budget that could become the default.
  monthHasBudgets: boolean;
};

function wholeYenOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && WHOLE_YEN_PATTERN.test(value));
}

// Null when the answer is not readable, so the page says "unavailable" and never "No default".
export function parseDefaultBudgetRows(rows: unknown): DefaultBudgetSource[] | null {
  if (!Array.isArray(rows)) return null;
  const parsed: DefaultBudgetSource[] = [];
  for (const row of rows) {
    if (!isRecord(row)) return null;
    const { category_id: categoryId, is_archived: archived, custom_jpy: customJpy, default_jpy: defaultJpy } = row;
    if (categoryId !== null && typeof categoryId !== "string") return null;
    if (typeof archived !== "boolean" || !wholeYenOrNull(customJpy) || !wholeYenOrNull(defaultJpy)) return null;
    parsed.push({ categoryId, archived, customJpy, defaultJpy });
  }
  return parsed.filter((row) => row.categoryId === null).length === 1 ? parsed : null;
}

function sum(values: readonly (string | null)[]): string | null {
  const known = values.filter((value): value is string => value !== null);
  return known.length === 0 ? null : known.reduce((total, value) => total + BigInt(value), BigInt(0)).toString();
}

export function buildDefaultBudgets(categories: readonly DefaultCategory[], sources: readonly DefaultBudgetSource[]): DefaultBudgetsModel {
  const defaults = new Map(sources.map((source) => [source.categoryId, source.defaultJpy]));
  const overallJpy = defaults.get(null) ?? null;
  const rowOf = (category: DefaultCategory): DefaultRow => {
    const ownJpy = defaults.get(category.id) ?? null;
    return { id: category.id, name: category.name, ownJpy, shownJpy: ownJpy, fromSubcategories: false };
  };
  const groups = categories
    .filter((category) => category.parentId === null)
    .map((parent): DefaultGroup => {
      const own = rowOf(parent);
      const subcategories = sortSubcategories(categories.filter((category) => category.parentId === parent.id).map(rowOf));
      const subcategorySum = sum(subcategories.map((row) => row.ownJpy));
      return { ...own, shownJpy: own.ownJpy ?? subcategorySum, fromSubcategories: own.ownJpy === null && subcategorySum !== null, subcategories };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
  const categoryTotalJpy = sum(groups.map((group) => group.shownJpy)) ?? "0";
  const total = BigInt(categoryTotalJpy);
  const overall = overallJpy === null ? null : BigInt(overallJpy);
  return {
    overallJpy,
    groups,
    categoryTotalJpy,
    assigned: overall === null ? null : {
      remainingJpy: (total > overall ? BigInt(0) : overall - total).toString(),
      overJpy: total > overall ? (total - overall).toString() : null,
      fillHundredths: overall === BigInt(0) ? 0 : total >= overall ? 10000 : Number((total * BigInt(10000)) / overall),
    },
    empty: overallJpy === null && groups.every((group) => group.shownJpy === null),
    monthHasBudgets: sources.some((source) => !source.archived && (source.customJpy ?? source.defaultJpy) !== null),
  };
}
