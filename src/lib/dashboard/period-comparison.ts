// The Monthly summary comparison with the previous period (#196, decisions 6 and 9): the JPY difference of income and
// expenses for a finished period. The figures come from periodCashFlow, the same function the card's figures use, so
// the difference is always the difference of the shown figures. Pure: the rows come from monthly_dashboard_totals.
import { subtractMoney } from "./presentation.ts";
import { periodCashFlow, rowsForMonth, summarizeMonth } from "./period-totals.ts";
import type { MonthlyDashboardTotal } from "./repository.ts";
import { comparisonMonthName } from "./period-navigation.ts";

export type ComparisonLine = {
  key: "income" | "expense";
  // "Income vs December" or "Expenses vs December".
  label: string;
  // The signed JPY difference (current minus previous), or null when a rate is missing and the difference is unknown.
  difference: string | null;
};

export type MonthlyCardComparison =
  // The current period has not ended, so there is nothing to compare yet ("Compared when this period ends").
  | { kind: "pending" }
  // The earliest transaction period has no earlier period.
  | { kind: "earliest" }
  // One of the two periods has insufficient tracking history.
  | { kind: "insufficient" }
  // Account coverage differs between the periods, so a direct comparison is not made.
  | { kind: "coverage" }
  | { kind: "ready"; lines: ComparisonLine[] };

export function monthlyCardComparison(input: {
  totals: MonthlyDashboardTotal[];
  periodKey: string;
  previousKey: string;
  // The period's end is before today.
  completed: boolean;
  earliest: boolean;
}): MonthlyCardComparison {
  const { totals, periodKey, previousKey, completed, earliest } = input;
  if (!completed) return { kind: "pending" };
  if (earliest) return { kind: "earliest" };

  const currentIncome = summarizeMonth(rowsForMonth(totals, periodKey, "income"));
  const currentExpense = summarizeMonth(rowsForMonth(totals, periodKey, "expense"));
  const previousIncome = summarizeMonth(rowsForMonth(totals, previousKey, "income"));
  const previousExpense = summarizeMonth(rowsForMonth(totals, previousKey, "expense"));
  const sides = [currentIncome, currentExpense, previousIncome, previousExpense];
  if (sides.some((side) => side === null || side.coverageStatus === "insufficient_history")) return { kind: "insufficient" };
  if (!currentIncome?.comparableToPrevious || !currentExpense?.comparableToPrevious) return { kind: "coverage" };

  const current = periodCashFlow(totals, periodKey).summary;
  const previous = periodCashFlow(totals, previousKey).summary;
  const previousName = comparisonMonthName(previousKey);
  const difference = (side: "income" | "expense"): string | null => {
    const now = current[side];
    const before = previous[side];
    if (!now.complete || !before.complete || now.amount === null || before.amount === null) return null;
    return subtractMoney(now.amount, before.amount, "JPY");
  };
  return {
    kind: "ready",
    lines: [
      { key: "income", label: `Income vs ${previousName}`, difference: difference("income") },
      { key: "expense", label: `Expenses vs ${previousName}`, difference: difference("expense") },
    ],
  };
}
