import { formatMoney } from "../accounts/money.ts";
import { comparisonMonthName, latestPeriodKey, monthYearName } from "../dashboard/period-navigation.ts";
import { MONTH_START_PATTERN } from "../validation-patterns.ts";
import { possessive } from "./possessive.ts";

// The refusals of the budget rules: the monthly rule (#145) and the two-layer subcategory rule (#198, #200). The database
// raises them with SQLSTATE 23514, the message names the refusal and the detail is JSON with the amounts. This module reads
// those and writes the texts the owner sees, with the amounts from the database. Nothing here decides a rule.

export const MONTHLY_BELOW_CATEGORIES = "monthly_budget_below_category_budgets";
export const CATEGORIES_EXCEED_MONTHLY = "category_budgets_exceed_monthly_budget";
// A parent's own budget below its subcategories' budgets, and a subcategory budget that takes the sum over its parent's.
export const PARENT_BELOW_SUBCATEGORIES = "parent_budget_below_subcategory_budgets";
export const SUBCATEGORY_OVER_PARENT = "subcategory_budget_exceeds_parent_budget";
// A default change (#192) refused by a month after the change, which holds a custom value that breaks a rule there.
export const DEFAULT_BLOCKED_BY_PERIOD = "default_budget_blocked_by_period";

// A rule's refusal. scope "default" is set only when the database says the refused value was a default (#192).
export type RuleRefusal =
  | { kind: "monthly_below_categories"; minimumJpy: string; scope?: "default" }
  | { kind: "categories_exceed_monthly"; overByJpy: string; monthlyBudgetJpy: string; categoryBudgetsJpy: string; scope?: "default" }
  | { kind: "parent_below_subcategories"; minimumJpy: string; subcategoryBudgetsJpy: string; parentBudgetJpy: string; scope?: "default" }
  | { kind: "subcategory_over_parent"; parentBudgetJpy: string; otherSubcategoryBudgetsJpy: string; subcategoryBudgetJpy: string; overByJpy: string; scope?: "default" };

export type BudgetRefusal =
  | RuleRefusal
  // categoryId is the parent for the parent rule and null for the categories rule.
  | { kind: "blocked_by_period"; periodKey: string; breach: RuleRefusal; categoryId: string | null };

// The names a refusal's texts need: the category the owner is editing, and for a subcategory its parent.
export type BudgetRefusalNames = { categoryName: string; parentName?: string; parentId?: string };

export type BudgetRefusalText = {
  message: string;
  // The follow-up link. "monthly" opens the monthly budget drawer; "subcategories" lists the parent's subcategories;
  // "parent" opens the parent's drawer. periodKey is set only for a blocked month: the month the link opens (#192).
  // "list" opens the month's categories (#231).
  action: { label: string; target: "monthly" | "subcategories" | "parent" | "list"; periodKey?: string } | null;
};

// What the owner was doing (#192): a reset of the month's own value, and for a blocked month the value being edited.
export type RefusalContext = {
  cause?: "reset";
  editing?: { target: "monthly" } | { target: "category"; categoryId: string };
  currentPeriodKey?: string;
};

type DatabaseError = { code?: unknown; message?: unknown; details?: unknown };

function wholeYen(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
}

// The database sends whole yen as a JSON number; a text value of whole yen is read the same way.
function wholeYenText(value: unknown): string | null {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  return wholeYen(value);
}

// Reads one rule's refusal from its message and the detail's amounts. Null when a part is missing.
function parseRule(message: string, fields: Record<string, unknown>): RuleRefusal | null {
  if (message === MONTHLY_BELOW_CATEGORIES) {
    const minimumJpy = wholeYenText(fields.minimum_jpy);
    return minimumJpy === null ? null : { kind: "monthly_below_categories", minimumJpy };
  }
  if (message === CATEGORIES_EXCEED_MONTHLY) {
    const overByJpy = wholeYenText(fields.over_by_jpy);
    const monthlyBudgetJpy = wholeYenText(fields.monthly_budget_jpy);
    const categoryBudgetsJpy = wholeYenText(fields.category_budgets_jpy);
    if (overByJpy === null || monthlyBudgetJpy === null || categoryBudgetsJpy === null) return null;
    return { kind: "categories_exceed_monthly", overByJpy, monthlyBudgetJpy, categoryBudgetsJpy };
  }
  if (message === PARENT_BELOW_SUBCATEGORIES) {
    const minimumJpy = wholeYenText(fields.minimum_jpy);
    const subcategoryBudgetsJpy = wholeYenText(fields.subcategory_budgets_jpy);
    const parentBudgetJpy = wholeYenText(fields.parent_budget_jpy);
    if (minimumJpy === null || subcategoryBudgetsJpy === null || parentBudgetJpy === null) return null;
    return { kind: "parent_below_subcategories", minimumJpy, subcategoryBudgetsJpy, parentBudgetJpy };
  }
  if (message === SUBCATEGORY_OVER_PARENT) {
    const parentBudgetJpy = wholeYenText(fields.parent_budget_jpy);
    const otherSubcategoryBudgetsJpy = wholeYenText(fields.other_subcategory_budgets_jpy);
    const subcategoryBudgetJpy = wholeYenText(fields.subcategory_budget_jpy);
    const overByJpy = wholeYenText(fields.over_by_jpy);
    if (parentBudgetJpy === null || otherSubcategoryBudgetsJpy === null || subcategoryBudgetJpy === null || overByJpy === null) return null;
    return { kind: "subcategory_over_parent", parentBudgetJpy, otherSubcategoryBudgetsJpy, subcategoryBudgetJpy, overByJpy };
  }
  return null;
}

// A blocked month (#192): the rule that the month breaks, the month, and the parent for the parent rule. Only the two
// rules a default change can break are accepted.
function parseBlockedByPeriod(fields: Record<string, unknown>): BudgetRefusal | null {
  const periodKey = fields.period_key;
  if (typeof periodKey !== "string" || !MONTH_START_PATTERN.test(periodKey)) return null;
  if (fields.rule === PARENT_BELOW_SUBCATEGORIES) {
    if (typeof fields.category_id !== "string") return null;
    const breach = parseRule(PARENT_BELOW_SUBCATEGORIES, fields);
    return breach === null ? null : { kind: "blocked_by_period", periodKey, breach, categoryId: fields.category_id };
  }
  if (fields.rule === CATEGORIES_EXCEED_MONTHLY) {
    const breach = parseRule(CATEGORIES_EXCEED_MONTHLY, fields);
    return breach === null ? null : { kind: "blocked_by_period", periodKey, breach, categoryId: null };
  }
  return null;
}

export function parseBudgetRefusal(error: DatabaseError): BudgetRefusal | null {
  if (error.code !== "23514" || typeof error.message !== "string" || typeof error.details !== "string") return null;
  let detail: unknown;
  try {
    detail = JSON.parse(error.details);
  } catch {
    return null;
  }
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) return null;
  const fields = detail as Record<string, unknown>;
  if (error.message === DEFAULT_BLOCKED_BY_PERIOD) return parseBlockedByPeriod(fields);
  const rule = parseRule(error.message, fields);
  if (rule === null) return null;
  return fields.scope === "default" ? { ...rule, scope: "default" } : rule;
}

function yen(amount: string): string {
  return formatMoney(amount, "JPY");
}

// The texts the approved mockup shows (edit-parent-budget error and error-sub-over-parent), with the database's numbers.
// The default and reset wordings (#192) are chosen by the refusal's scope and the context's cause; the default's scope wins.
function ruleText(refusal: RuleRefusal, names: BudgetRefusalNames, context: RefusalContext): BudgetRefusalText {
  const isDefault = refusal.scope === "default";
  const reset = !isDefault && context.cause === "reset";
  if (refusal.kind === "monthly_below_categories") {
    if (isDefault) return { message: `At least ${yen(refusal.minimumJpy)}, the sum of your category defaults.`, action: null };
    if (reset) return { message: `The default is below ${yen(refusal.minimumJpy)}, the sum of this period’s category budgets. Lower a category budget first, or keep the custom value.`, action: null };
    return { message: `At least ${yen(refusal.minimumJpy)}, the sum of this period's category budgets.`, action: null };
  }
  if (refusal.kind === "categories_exceed_monthly") {
    if (isDefault) {
      return {
        message: `This puts category defaults ${yen(refusal.overByJpy)} over your ${yen(refusal.monthlyBudgetJpy)} default monthly budget.`,
        action: { label: "Raise the default monthly budget first.", target: "monthly" },
      };
    }
    const monthlyLink = { label: "Raise the monthly budget first.", target: "monthly" as const };
    if (reset) {
      return { message: `With the default, category budgets would be ${yen(refusal.overByJpy)} over your ${yen(refusal.monthlyBudgetJpy)} monthly budget.`, action: monthlyLink };
    }
    return {
      message: `This puts category budgets ${yen(refusal.overByJpy)} over your ${yen(refusal.monthlyBudgetJpy)} monthly budget.`,
      action: monthlyLink,
    };
  }
  if (refusal.kind === "parent_below_subcategories") {
    const subcategoriesLink = { label: "Review subcategory budgets", target: "subcategories" as const };
    if (isDefault) {
      return {
        message: `${names.categoryName} has ${yen(refusal.subcategoryBudgetsJpy)} in subcategory defaults. Set at least ${yen(refusal.minimumJpy)}, or lower a subcategory default first.`,
        action: subcategoriesLink,
      };
    }
    if (reset) {
      return {
        message: `${possessive(names.categoryName)} default is ${yen(refusal.parentBudgetJpy)}, less than its ${yen(refusal.subcategoryBudgetsJpy)} in subcategory budgets. Lower a subcategory first, or keep the custom value.`,
        action: subcategoriesLink,
      };
    }
    return {
      message: `${names.categoryName} has ${yen(refusal.subcategoryBudgetsJpy)} in subcategory budgets. Set at least ${yen(refusal.minimumJpy)}, or lower a subcategory first.`,
      action: subcategoriesLink,
    };
  }
  const parent = names.parentName ?? "The parent";
  const parentPossessive = possessive(parent);
  const total = (BigInt(refusal.otherSubcategoryBudgetsJpy) + BigInt(refusal.subcategoryBudgetJpy)).toString();
  const parentLink = { label: `Open ${parent}`, target: "parent" as const };
  if (isDefault) {
    return {
      message: `${parentPossessive} subcategory defaults would add up to ${yen(total)}, more than its ${yen(refusal.parentBudgetJpy)} default. Lower another subcategory default by ${yen(refusal.overByJpy)}, or raise ${parentPossessive} default to ${yen(total)} first.`,
      action: parentLink,
    };
  }
  if (reset) {
    return {
      message: `With the default, ${parentPossessive} subcategory budgets would add up to ${yen(total)}, more than its ${yen(refusal.parentBudgetJpy)} budget. Lower another subcategory by ${yen(refusal.overByJpy)}, or raise ${parentPossessive} budget to ${yen(total)} first.`,
      action: parentLink,
    };
  }
  return {
    message: `${parentPossessive} subcategory budgets would add up to ${yen(total)}, more than its ${yen(refusal.parentBudgetJpy)} budget. Lower another subcategory by ${yen(refusal.overByJpy)}, or raise ${parentPossessive} budget to ${yen(total)} first.`,
    action: parentLink,
  };
}

// A blocked month (#192, K1 to K4): the month's own breach in its words, with a link to that month. A later month opens too (#231),
// unless it is more than 12 months ahead; the owner can also keep the change to this month.
function blockedText(refusal: Extract<BudgetRefusal, { kind: "blocked_by_period" }>, names: BudgetRefusalNames, context: RefusalContext): BudgetRefusalText {
  const monthYear = monthYearName(refusal.periodKey);
  const month = comparisonMonthName(refusal.periodKey);
  const later = context.currentPeriodKey !== undefined && refusal.periodKey > context.currentPeriodKey;
  const linkLabel = `Open ${monthYear}`;
  const breach = refusal.breach;
  let head: string;
  let last: string;
  let target: "monthly" | "subcategories" | "parent" | "list" | null;
  if (breach.kind === "categories_exceed_monthly") {
    if (context.editing?.target === "monthly") {
      head = `${monthYear} has ${yen(breach.categoryBudgetsJpy)} in category budgets, more than this ${yen(breach.monthlyBudgetJpy)} monthly budget.`;
      last = `Set at least ${yen(breach.categoryBudgetsJpy)}, or lower a category budget in ${month} first.`;
      target = null;
    } else {
      head = `${monthYear} has a monthly budget of ${yen(breach.monthlyBudgetJpy)}, lower than these category budgets (${yen(breach.categoryBudgetsJpy)}).`;
      last = `Raise ${possessive(month)} budget first.`;
      target = "monthly";
    }
  } else if (breach.kind === "parent_below_subcategories" && refusal.categoryId !== null && context.editing?.target === "category" && refusal.categoryId === context.editing.categoryId) {
    head = `${monthYear} has ${yen(breach.subcategoryBudgetsJpy)} in ${possessive(names.categoryName)} subcategory budgets, more than its ${yen(breach.parentBudgetJpy)} budget.`;
    last = `Set at least ${yen(breach.subcategoryBudgetsJpy)}, or lower a subcategory in ${month} first.`;
    target = "subcategories";
  } else if (breach.kind === "parent_below_subcategories") {
    const parent = names.parentName ?? "The parent";
    head = `In ${monthYear}, ${possessive(parent)} subcategory budgets would add up to ${yen(breach.subcategoryBudgetsJpy)}, more than its ${yen(breach.parentBudgetJpy)} budget.`;
    last = `Raise ${possessive(parent)} budget in ${month} first.`;
    target = "parent";
  } else {
    return { message: "", action: null };
  }
  if (later && context.currentPeriodKey !== undefined) {
    if (refusal.periodKey > latestPeriodKey(context.currentPeriodKey)) {
      return { message: `${head} Choose “This month only”, or enter another amount.`, action: null };
    }
    return {
      message: `${head} ${last} You can also choose “This month only”.`,
      action: { label: linkLabel, target: target ?? "list", periodKey: refusal.periodKey },
    };
  }
  return {
    message: `${head} ${last}`,
    action: target === null ? null : { label: linkLabel, target, periodKey: refusal.periodKey },
  };
}

// The text of a refusal, with the amounts from the database. The names are the category the owner is editing, and for
// a subcategory its parent (for a blocked month's parent rule, the parent the breach names).
export function budgetRefusalText(refusal: BudgetRefusal, names: BudgetRefusalNames, context: RefusalContext = {}): BudgetRefusalText {
  if (refusal.kind === "blocked_by_period") return blockedText(refusal, names, context);
  return ruleText(refusal, names, context);
}

// The drawer that sets the monthly budget for a period (#145), as a link the refusal message carries.
export function monthlyBudgetHref(periodKey: string): string {
  return `/categories?month=${periodKey.slice(0, 7)}&selected=monthly`;
}
