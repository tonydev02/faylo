import { formatMoney } from "../accounts/money.ts";
import { comparisonMonthName, latestPeriodKey, monthYearName } from "../dashboard/period-navigation.ts";
import type { BudgetRefusal } from "./budget-refusal.ts";
import { possessive } from "./possessive.ts";

// What the owner tried on the Default budgets page (#193). amountJpy null: the default is being removed. "month": the
// current month's budgets are being copied.
export type DefaultChange =
  | { target: "monthly"; amountJpy: string | null }
  | { target: "category"; categoryId: string; parentId: string | null; amountJpy: string | null }
  | { target: "month" };

// The part of Categories a link opens, always in the blocking month.
export type MonthTarget = "list" | "monthly" | "parent" | "subcategories";
export type DefaultRefusalText = { message: string; link: { label: string; target: MonthTarget } | null };

const STUCK = "No default can change until this is fixed.";

const yen = (amount: string) => formatMoney(amount, "JPY");

// The month that blocks a default change. parentName is the parent named by the parent rule. A later month opens on
// Categories (#231), so it has a link, unless it is more than 12 months ahead: then it has none, because Categories does not
// open it. When this change cannot be the cause, the text says that every change is blocked.
export function blockedDefaultText(
  refusal: Extract<BudgetRefusal, { kind: "blocked_by_period" }>,
  change: DefaultChange,
  parentName: string,
  currentPeriodKey: string,
): DefaultRefusalText {
  const { periodKey, breach } = refusal;
  const monthYear = monthYearName(periodKey);
  const month = comparisonMonthName(periodKey);
  const later = periodKey > currentPeriodKey;
  const outOfReach = periodKey > latestPeriodKey(currentPeriodKey);
  const link = (target: MonthTarget) => (outOfReach ? null : { label: `Open ${monthYear}`, target });
  const amount = change.target === "month" ? null : change.amountJpy;
  const copying = change.target === "month";
  const removing = !copying && amount === null;
  const wait = `You can fix it once ${month} starts.`;
  const instead = copying ? "Set each value below instead" : "Enter a lower amount";

  if (breach.kind === "categories_exceed_monthly") {
    const categories = yen(breach.categoryBudgetsJpy);
    const monthly = yen(breach.monthlyBudgetJpy);
    // The month shows exactly the amount typed, so the amount is the cause.
    if (change.target === "monthly" && amount === breach.monthlyBudgetJpy) {
      return {
        message: `${monthYear} has ${categories} in category budgets, more than this ${monthly} monthly budget. Set at least ${categories}${outOfReach ? "." : `, or lower a category budget in ${month} first.`}`,
        link: link("list"),
      };
    }
    if (change.target === "monthly" || removing || (copying && !later)) {
      return {
        message: `${monthYear} has a monthly budget of ${monthly}, lower than its category budgets (${categories}). ${STUCK} ${outOfReach ? wait : `Raise ${possessive(month)} budget first.`}`,
        link: link("monthly"),
      };
    }
    return {
      message: `${monthYear} has a monthly budget of ${monthly}, lower than these category budgets (${categories}). ${outOfReach ? `${instead}, or raise ${possessive(month)} budget once ${month} starts.` : later ? `${instead}, or raise ${possessive(month)} budget first.` : `Raise ${possessive(month)} budget first.`}`,
      link: link("monthly"),
    };
  }

  if (breach.kind === "parent_below_subcategories") {
    const subcategories = yen(breach.subcategoryBudgetsJpy);
    const parentBudget = yen(breach.parentBudgetJpy);
    const parent = possessive(parentName);
    if (change.target === "category" && change.categoryId === refusal.categoryId && amount === breach.parentBudgetJpy) {
      return {
        message: `${monthYear} has ${subcategories} in ${parent} subcategory budgets, more than its ${parentBudget} budget. Set at least ${subcategories}${outOfReach ? "." : `, or lower a subcategory in ${month} first.`}`,
        link: link("subcategories"),
      };
    }
    if ((change.target === "category" && amount !== null && change.parentId !== null && change.parentId === refusal.categoryId) || (copying && later)) {
      return {
        message: `In ${monthYear}, ${parent} subcategory budgets would add up to ${subcategories}, more than its ${parentBudget} budget. ${outOfReach ? `${instead}, or raise ${parent} budget once ${month} starts.` : later ? `${instead}, or raise ${parent} budget in ${month} first.` : `Raise ${parent} budget in ${month} first.`}`,
        link: link("parent"),
      };
    }
    return {
      message: `In ${monthYear}, ${parent} subcategory budgets add up to ${subcategories}, more than its ${parentBudget} budget. ${STUCK} ${outOfReach ? wait : `Raise ${parent} budget in ${month} first.`}`,
      link: link("parent"),
    };
  }

  return { message: `${monthYear} breaks a budget rule. ${STUCK}`, link: link("list") };
}

// Copying the month was refused by the rules on the defaults alone. The database does not name the parent in this case.
export function copyRefusalText(refusal: Exclude<BudgetRefusal, { kind: "blocked_by_period" }>, periodKey: string): DefaultRefusalText {
  const month = comparisonMonthName(periodKey);
  const label = `Open ${monthYearName(periodKey)}`;
  if (refusal.kind === "categories_exceed_monthly") {
    return {
      message: `${possessive(month)} category budgets (${yen(refusal.categoryBudgetsJpy)}) are more than its ${yen(refusal.monthlyBudgetJpy)} monthly budget. Raise ${possessive(month)} budget first.`,
      link: { label, target: "monthly" },
    };
  }
  if (refusal.kind === "parent_below_subcategories") {
    return {
      message: `One category in ${month} has ${yen(refusal.subcategoryBudgetsJpy)} in subcategory budgets, more than its ${yen(refusal.parentBudgetJpy)} budget. Fix it in ${month} first.`,
      link: { label, target: "list" },
    };
  }
  return { message: `${possessive(month)} budgets break a budget rule. Fix them in ${month} first.`, link: { label, target: "list" } };
}
