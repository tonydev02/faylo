import assert from "node:assert/strict";
import test from "node:test";
import { budgetTotals, expenseFigures, monthlyAllocationLine, monthlyBudgetSummaryModel, sumPeriodSpend } from "../src/lib/categories/figures.ts";

// #145: the overall monthly budget. With a monthly budget set, Total spent counts every expense of the period (the
// Dashboard's expense total) and Remaining is the monthly budget minus that. The figures are pure over the reads the
// page already makes; missing rates, zero budgets and coverage follow the same rules as the category figures.

function expense(over = {}) {
  return {
    resolvedJpyTotal: null,
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 0,
    natives: [],
    ...over,
  };
}

function model(over = {}) {
  return monthlyBudgetSummaryModel({
    monthlyLimitJpy: "20000",
    categoryBudgetsJpy: "11000",
    budgetedCount: 2,
    budgetableCount: 3,
    expense: expense({ resolvedJpyTotal: "11000", resolvedTransactionCount: 3, includedTransactionCount: 3 }),
    coverage: null,
    // No budgeted category health is given here, so the card has no #155 legend and keeps its foot.
    health: { budgeted: 0, healthy: 0, near: 0, over: 0, rateMissing: 0 },
    ...over,
  });
}

test("with a monthly budget, the card shows that amount and the spent figure counts every expense of the period", () => {
  const summary = model({
    expense: expense({ resolvedJpyTotal: "15500", resolvedTransactionCount: 4, includedTransactionCount: 4 }),
  });
  assert.equal(summary.budget.label, "Monthly budget");
  assert.equal(summary.budget.value, "¥20,000", "the monthly budget, not the ¥11,000 of category budgets");
  assert.equal(summary.budget.foot, "2 of 3 budgeted");
  assert.equal(summary.spent.value, "¥15,500", "the total of all expenses, including unbudgeted categories");
  assert.equal(summary.spent.foot, "77.50% of budget");
  assert.equal(summary.spent.footTone, "default");
  assert.deepEqual(summary.spent.bar, {
    fillHundredths: 7750,
    band: "green",
    valueText: "77.50% used, ¥4,500 remaining",
  });
});

test("within the monthly budget, Remaining is the monthly budget minus all spending, with no outside-budgets foot", () => {
  const summary = model({
    expense: expense({ resolvedJpyTotal: "15500", resolvedTransactionCount: 4, includedTransactionCount: 4 }),
  });
  assert.equal(summary.remaining.label, "Remaining");
  assert.equal(summary.remaining.value, "¥4,500");
  assert.equal(summary.remaining.tone, "green");
  assert.equal(summary.remaining.foot, null, "the outside-budgets line goes away in this mode");
});

test("over the monthly budget, Remaining becomes Over budget by the excess, in red", () => {
  const summary = model({
    expense: expense({ resolvedJpyTotal: "23000", resolvedTransactionCount: 5, includedTransactionCount: 5 }),
  });
  assert.equal(summary.spent.value, "¥23,000");
  assert.equal(summary.spent.footTone, "red");
  assert.equal(summary.remaining.label, "Over budget");
  assert.equal(summary.remaining.value, "¥3,000");
  assert.equal(summary.remaining.tone, "red");
});

test("exactly at the monthly budget, Remaining is ¥0 and shows Remaining, not over", () => {
  const summary = model({
    expense: expense({ resolvedJpyTotal: "20000", resolvedTransactionCount: 5, includedTransactionCount: 5 }),
  });
  assert.equal(summary.spent.foot, "100.00% of budget");
  assert.equal(summary.remaining.label, "Remaining");
  assert.equal(summary.remaining.value, "¥0");
});

test("a missing rate with some converted spend reads At least, with no percentage and no remaining amount", () => {
  const summary = model({
    expense: expense({
      resolvedJpyTotal: "9000",
      resolvedTransactionCount: 2,
      unresolvedTransactionCount: 1,
      includedTransactionCount: 3,
      natives: [{ currencyCode: "JPY", amount: "9000" }, { currencyCode: "USD", amount: "12" }],
    }),
  });
  assert.equal(summary.spent.value, "At least ¥9,000");
  assert.equal(summary.spent.foot, "Rate missing · no % shown");
  assert.equal(summary.spent.footTone, "amber");
  assert.equal(summary.spent.bar, null);
  assert.equal(summary.remaining.value, "—");
  assert.equal(summary.remaining.tone, "muted");
  assert.equal(summary.remaining.foot, null);
});

test("nothing converted reads Rate missing, never At least ¥0", () => {
  const summary = model({
    expense: expense({
      resolvedJpyTotal: "0",
      unresolvedTransactionCount: 2,
      includedTransactionCount: 2,
      natives: [{ currencyCode: "USD", amount: "40" }],
    }),
  });
  assert.equal(summary.spent.value, "Rate missing");
  assert.equal(summary.remaining.value, "—");
});

test("incomplete coverage without a missing rate still gives no percentage", () => {
  const summary = model({
    expense: expense({ resolvedJpyTotal: "5000", resolvedTransactionCount: 1, includedTransactionCount: 3 }),
  });
  assert.equal(summary.spent.foot, "Coverage incomplete · no % shown");
  assert.equal(summary.spent.bar, null);
  assert.equal(summary.remaining.value, "—");
});

test("a zero monthly budget has no percentage: spending is over by that amount, with a full bar", () => {
  const summary = model({
    monthlyLimitJpy: "0",
    expense: expense({ resolvedJpyTotal: "700", resolvedTransactionCount: 1, includedTransactionCount: 1 }),
  });
  assert.equal(summary.spent.foot, "— of ¥0 budget");
  assert.equal(summary.spent.bar.fillHundredths, 10000);
  assert.equal(summary.remaining.label, "Over budget");
  assert.equal(summary.remaining.value, "¥700");
  assert.equal(summary.remaining.foot, "Over by ¥700 on ¥0 budget");
});

test("a zero monthly budget with no spending reads Remaining ¥0 and a zero budget", () => {
  const summary = model({
    monthlyLimitJpy: "0",
    expense: expense({ resolvedJpyTotal: "0", includedTransactionCount: 0 }),
  });
  assert.equal(summary.remaining.label, "Remaining");
  assert.equal(summary.remaining.value, "¥0");
  assert.equal(summary.remaining.foot, "Zero budget");
});

test("the coverage note sits under Total spent only, as in the category summary", () => {
  const summary = model({ coverage: "partial_account_coverage" });
  assert.equal(summary.spent.note, "Partial account coverage");
  assert.equal(summary.budget.note, null);
  assert.equal(summary.remaining.note, null);
});

test("when the period's expense total could not be read, the spent and remaining figures are unavailable", () => {
  const summary = model({ expense: null });
  assert.equal(summary.budget.value, "¥20,000", "the monthly budget is a stored value and still shows");
  assert.equal(summary.spent.value, "Unavailable");
  assert.equal(summary.remaining.value, "Unavailable");
});

test("the monthly drawer reads the same expense figures: the amount with the monthly budget after it, and the bar line", () => {
  const figures = expenseFigures({
    budgetLimitJpy: "20000",
    resolvedJpyTotal: "15500",
    resolvedTransactionCount: 4,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 4,
    natives: [{ currencyCode: "JPY", amount: "15500" }],
  });
  assert.equal(figures.drawerAmount, "¥15,500 / ¥20,000");
  assert.equal(figures.drawerLine.left.text, "77.50% used");
  assert.equal(figures.drawerLine.right.text, "¥4,500 remaining");
  assert.equal(figures.drawerNote, null);
});

test("the allocation line says what the categories set and what is not allocated", () => {
  assert.equal(monthlyAllocationLine("20000", "11000"), "¥11,000 set on categories · ¥9,000 not allocated");
  assert.equal(monthlyAllocationLine("11000", "11000"), "¥11,000 set on categories · ¥0 not allocated", "equal is allowed and shows ¥0");
  assert.equal(monthlyAllocationLine(null, "11000"), "¥11,000 set on categories", "without a monthly budget there is nothing to allocate");
});

test("the budget totals count budgeted categories and the active ones, and sum the budgets", () => {
  const entries = [
    { archived: false, budgetLimitJpy: "6000" },
    { archived: false, budgetLimitJpy: null },
    { archived: true, budgetLimitJpy: "5000" },
    { archived: true, budgetLimitJpy: null },
  ];
  assert.deepEqual(budgetTotals(entries), { budgetedCount: 2, budgetableCount: 3, sumJpy: "11000" });
});

test("spend for the budgeted categories adds up resolved yen, counts and native totals", () => {
  const total = sumPeriodSpend([
    expense({ resolvedJpyTotal: "3000", resolvedTransactionCount: 1, includedTransactionCount: 1, natives: [{ currencyCode: "JPY", amount: "3000" }] }),
    expense({ resolvedJpyTotal: null, unresolvedTransactionCount: 1, includedTransactionCount: 1, natives: [{ currencyCode: "USD", amount: "5" }] }),
  ]);
  assert.equal(total.resolvedJpyTotal, "3000");
  assert.equal(total.resolvedTransactionCount, 1);
  assert.equal(total.unresolvedTransactionCount, 1);
  assert.equal(total.includedTransactionCount, 2);
  assert.deepEqual(total.natives.map((native) => native.currencyCode).sort(), ["JPY", "USD"]);
});
