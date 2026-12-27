// Issue #192: which budget controls a drawer shows for one value in one month. "Reset to default" and "Remove budget" both
// delete the month's own value; which one is offered depends on what takes its place.
export type ApplyMode =
  // The choice between this month and this month and later months.
  | "choice"
  // Any month but the current one, past or future: the save is for that month only (#231).
  | "past"
  // Category defaults would block the one-time setup (#202), so they start after it.
  | "not-set-up";

export type BudgetControls = { marker: boolean; canReset: boolean; canRemove: boolean; apply: ApplyMode };

export function budgetControls(input: {
  isCustom: boolean;
  defaultJpy: string | null;
  monthStart: string;
  currentPeriodKey: string;
  // False only for a category while the one-time setup has not run.
  defaultsAllowed: boolean;
}): BudgetControls {
  return {
    // Owner decision: no default, no marker. The amounts are not compared.
    marker: input.isCustom && input.defaultJpy !== null,
    canReset: input.isCustom && input.defaultJpy !== null,
    canRemove: input.isCustom && input.defaultJpy === null,
    apply: input.monthStart !== input.currentPeriodKey ? "past" : input.defaultsAllowed ? "choice" : "not-set-up",
  };
}
