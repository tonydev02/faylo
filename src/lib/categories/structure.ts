// Issue #198: the database refusals of the two-layer category rules and of the one-time setup, read from the error the
// Supabase client returns, and the setup mapping and summary shapes. The database decides every rule; this module only
// names the refusals, reads their details and shapes the setup payload. Nothing here decides a rule.

export const HIERARCHY_REFUSAL = "category_hierarchy_refused";
export const MOVE_REFUSAL = "category_move_refused";
export const NAME_TAKEN = "category_name_taken";
export const SETUP_ALREADY_SET_UP = "categories_already_set_up";
export const SETUP_MAPPING_INCOMPLETE = "category_setup_mapping_incomplete";
export const SETUP_REFUSAL = "category_setup_refused";
export const TRANSACTION_CATEGORY_REFUSAL = "transaction_category_refused";
// The budget refusals a move or a restore can raise: the same messages and details as the budget rules (#145, #198).
export const SUBCATEGORY_BUDGET_REFUSAL = "parent_budget_below_subcategory_budgets";
export const MONTHLY_BUDGET_REFUSAL = "category_budgets_exceed_monthly_budget";

export const HIERARCHY_REASONS = ["parent_is_a_subcategory", "subcategory_has_children", "parent_has_transactions", "parent_archived"] as const;
export const MOVE_REASONS = [
  "not_a_subcategory",
  "target_archived",
  "kind_mismatch",
  "target_is_subcategory",
  "same_parent",
  "parent_has_transactions",
] as const;
export const SETUP_REASONS = ["kind_mismatch", "archived_category_with_budget_must_merge", "parent_has_merged_children", "default_budgets_exist"] as const;
export const SETUP_INVALID_FIELDS = ["action", "parent", "subcategory"] as const;
export const TRANSACTION_CATEGORY_REASONS = ["category_has_subcategories", "category_needs_subcategory"] as const;

const SETUP_INVALID_FIELD_BY_MESSAGE: Record<string, SetupInvalidField> = {
  category_setup_action_unknown: "action",
  category_setup_parent_unknown: "parent",
  category_setup_subcategory_unknown: "subcategory",
};

export type HierarchyReason = (typeof HIERARCHY_REASONS)[number];
export type MoveReason = (typeof MOVE_REASONS)[number];
export type SetupReason = (typeof SETUP_REASONS)[number];
export type SetupInvalidField = (typeof SETUP_INVALID_FIELDS)[number];
export type TransactionCategoryReason = (typeof TRANSACTION_CATEGORY_REASONS)[number];

// The words for a refused new subcategory under a parent (#200 B5). The other hierarchy reasons keep the generic message.
export function hierarchyRefusalMessage(reason: HierarchyReason): string | null {
  if (reason === "parent_has_transactions") return "This category has transactions of its own, so it cannot take subcategories.";
  if (reason === "parent_archived") return "This category is archived, so it cannot take a subcategory.";
  return null;
}

// #200 decision 1: a failed read (null) is never treated as "no".
export function topLevelCreateMode(setUp: boolean | null, withSubcategories: boolean | null): "with-other" | "plain" | "unavailable" {
  if (setUp === true || withSubcategories === true) return "with-other";
  if (setUp === null || withSubcategories === null) return "unavailable";
  return "plain";
}

export type StructureRefusal =
  | { kind: "hierarchy"; reason: HierarchyReason }
  | { kind: "move"; reason: MoveReason }
  | { kind: "name_taken" }
  | { kind: "already_set_up" }
  | { kind: "setup_mapping_incomplete"; existingCount: number; mappedCount: number }
  | { kind: "setup_refused"; reason: SetupReason }
  | { kind: "setup_invalid"; field: SetupInvalidField }
  | { kind: "subcategory_budget"; minimumJpy: string; subcategoryBudgetsJpy: string; parentBudgetJpy: string }
  | { kind: "monthly_budget"; overByJpy: string; monthlyBudgetJpy: string; categoryBudgetsJpy: string }
  | { kind: "transaction_category"; reason: TransactionCategoryReason };

type DatabaseError = { code?: unknown; message?: unknown; details?: unknown };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function detailOf(details: unknown): Record<string, unknown> | null {
  if (typeof details !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(details);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function whole(value: unknown): string | null {
  const number = wholeCount(value);
  return number === null ? null : String(number);
}

function oneOf<T extends readonly string[]>(values: T, value: unknown): T[number] | null {
  return typeof value === "string" && (values as readonly string[]).includes(value) ? (value as T[number]) : null;
}

export function wholeCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Reads a category refusal from a database error. Returns null for any other error, so the caller keeps its own handling.
export function parseStructureRefusal(error: DatabaseError): StructureRefusal | null {
  const { code, message } = error;
  if (typeof message !== "string") return null;

  if (code === "23505") {
    if (message === NAME_TAKEN) return { kind: "name_taken" };
    if (message === SETUP_ALREADY_SET_UP) return { kind: "already_set_up" };
    return null;
  }

  if (code === "22023") {
    if (message === SETUP_MAPPING_INCOMPLETE) {
      const fields = detailOf(error.details);
      const existingCount = wholeCount(fields?.existing);
      const mappedCount = wholeCount(fields?.mapped);
      return existingCount !== null && mappedCount !== null
        ? { kind: "setup_mapping_incomplete", existingCount, mappedCount }
        : null;
    }
    if (Object.hasOwn(SETUP_INVALID_FIELD_BY_MESSAGE, message)) {
      return { kind: "setup_invalid", field: SETUP_INVALID_FIELD_BY_MESSAGE[message] };
    }
    return null;
  }

  if (code !== "23514") return null;
  const fields = detailOf(error.details);
  if (message === HIERARCHY_REFUSAL) {
    const reason = oneOf(HIERARCHY_REASONS, fields?.reason);
    return reason ? { kind: "hierarchy", reason } : null;
  }
  if (message === MOVE_REFUSAL) {
    const reason = oneOf(MOVE_REASONS, fields?.reason);
    return reason ? { kind: "move", reason } : null;
  }
  if (message === SETUP_REFUSAL) {
    const reason = oneOf(SETUP_REASONS, fields?.reason);
    return reason ? { kind: "setup_refused", reason } : null;
  }
  if (message === TRANSACTION_CATEGORY_REFUSAL) {
    const reason = oneOf(TRANSACTION_CATEGORY_REASONS, fields?.reason);
    return reason ? { kind: "transaction_category", reason } : null;
  }
  if (message === SUBCATEGORY_BUDGET_REFUSAL) {
    const minimumJpy = whole(fields?.minimum_jpy);
    const subcategoryBudgetsJpy = whole(fields?.subcategory_budgets_jpy);
    const parentBudgetJpy = whole(fields?.parent_budget_jpy);
    return minimumJpy !== null && subcategoryBudgetsJpy !== null && parentBudgetJpy !== null
      ? { kind: "subcategory_budget", minimumJpy, subcategoryBudgetsJpy, parentBudgetJpy }
      : null;
  }
  if (message === MONTHLY_BUDGET_REFUSAL) {
    const overByJpy = whole(fields?.over_by_jpy);
    const monthlyBudgetJpy = whole(fields?.monthly_budget_jpy);
    const categoryBudgetsJpy = whole(fields?.category_budgets_jpy);
    return overByJpy !== null && monthlyBudgetJpy !== null && categoryBudgetsJpy !== null
      ? { kind: "monthly_budget", overByJpy, monthlyBudgetJpy, categoryBudgetsJpy }
      : null;
  }
  return null;
}

export type StructureFailure =
  | { ok: false; kind: "unavailable" | "not-found" | "rejected"; refusal?: undefined }
  | { ok: false; kind: "refused"; refusal: StructureRefusal };

// Every failed call goes through here: a refusal of the rules when the database raised one, otherwise a plain failure
// (never a success). P0002 is a missing or archived category, 22023 a malformed input, anything else unavailable.
export function structureFailure(error: DatabaseError): StructureFailure {
  const refusal = parseStructureRefusal(error);
  if (refusal) return { ok: false, kind: "refused", refusal };
  if (error.code === "P0002") return { ok: false, kind: "not-found" };
  if (error.code === "22023") return { ok: false, kind: "rejected" };
  return { ok: false, kind: "unavailable" };
}

// One entry per existing category of the owner (active or archived), as set_up_categories reads it. A move keeps the
// category and puts it under a starting parent; a merge re-points its transactions and budgets to a starting subcategory.
export type CategorySetupEntry =
  | { categoryId: string; action: "move"; parent: string }
  | { categoryId: string; action: "merge"; parent: string; subcategory: string };

export type CategorySetupPayloadEntry = { category_id: string; action: 'move' | 'merge'; parent: string; subcategory?: string };

export function categorySetupPayload(entries: readonly CategorySetupEntry[]): CategorySetupPayloadEntry[] {
  return entries.map((entry) =>
    entry.action === "move"
      ? { category_id: entry.categoryId, action: "move", parent: entry.parent }
      : { category_id: entry.categoryId, action: "merge", parent: entry.parent, subcategory: entry.subcategory },
  );
}

export type CategorySetupSummary = {
  createdParents: number;
  createdSubcategories: number;
  moved: number;
  merged: number;
  transactionsRefiled: number;
  budgetRowsRepointed: number;
  budgetRowsCombined: number;
  budgetTotalBeforeJpy: string;
  budgetTotalAfterJpy: string;
};

export function parseCategorySetupSummary(value: unknown): CategorySetupSummary | null {
  if (!isRecord(value)) return null;
  const createdParents = wholeCount(value.created_parents);
  const createdSubcategories = wholeCount(value.created_subcategories);
  const moved = wholeCount(value.moved);
  const merged = wholeCount(value.merged);
  const transactionsRefiled = wholeCount(value.transactions_refiled);
  const budgetRowsRepointed = wholeCount(value.budget_rows_repointed);
  const budgetRowsCombined = wholeCount(value.budget_rows_combined);
  const budgetTotalBefore = wholeCount(value.budget_total_before_jpy);
  const budgetTotalAfter = wholeCount(value.budget_total_after_jpy);
  if ([createdParents, createdSubcategories, moved, merged, transactionsRefiled, budgetRowsRepointed, budgetRowsCombined,
    budgetTotalBefore, budgetTotalAfter].some((field) => field === null)) return null;
  return {
    createdParents: createdParents as number,
    createdSubcategories: createdSubcategories as number,
    moved: moved as number,
    merged: merged as number,
    transactionsRefiled: transactionsRefiled as number,
    budgetRowsRepointed: budgetRowsRepointed as number,
    budgetRowsCombined: budgetRowsCombined as number,
    budgetTotalBeforeJpy: String(budgetTotalBefore),
    budgetTotalAfterJpy: String(budgetTotalAfter),
  };
}
