import assert from "node:assert/strict";
import test from "node:test";
import { budgetSummaryModel, expenseFigures, outsideBudgetsFoot, withPendingRates } from "../src/lib/categories/figures.ts";

// #128: the Categories figures that the row, the drawer and the summary all read. These are pure functions over the
// numbers the page already reads from monthly_category_spending. Amounts are whole yen (strings) or minor units for
// other currencies, as formatMoney expects. Every state from the approved mockup has a case here.

function spend(over = {}) {
  return {
    budgetLimitJpy: null,
    resolvedJpyTotal: null,
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 0,
    natives: [],
    ...over,
  };
}

function entry(over = {}) {
  return { archived: false, ...spend(over) };
}

test("an unbudgeted category shows its spend and no usage bar, percentage or row note", () => {
  const figures = expenseFigures(spend({ resolvedJpyTotal: "1200", resolvedTransactionCount: 1, includedTransactionCount: 1 }));
  assert.equal(figures.spentText, "¥1,200");
  assert.equal(figures.budget, null);
  assert.equal(figures.state, "unbudgeted");
  assert.equal(figures.usage, null);
  assert.equal(figures.note, null);
  assert.equal(figures.drawerAmount, "¥1,200");
  assert.equal(figures.drawerNote, "No budget this month");
});

test("a complete budget under 80% is green, with an exact two-decimal percentage and the remaining amount", () => {
  const figures = expenseFigures(spend({
    budgetLimitJpy: "10000", resolvedJpyTotal: "7999", resolvedTransactionCount: 1, includedTransactionCount: 1,
  }));
  assert.equal(figures.state, "within");
  assert.equal(figures.usage.band, "green");
  assert.equal(figures.usage.percentLabel, "79.99");
  assert.equal(figures.usage.valueText, "79.99% used, ¥2,001 remaining");
  assert.equal(figures.drawerLine.left.text, "79.99% used");
  assert.equal(figures.drawerLine.right.text, "¥2,001 remaining");
  assert.equal(figures.note, null);
});

test("missing rate on a partly converted budget: At least the converted yen, no percentage, and the rate note", () => {
  const figures = expenseFigures(spend({
    budgetLimitJpy: "10000",
    resolvedJpyTotal: "3000",
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "JPY", amount: "3000" }, { currencyCode: "USD", amount: "5" }],
  }));
  assert.equal(figures.state, "incomplete");
  assert.equal(figures.spentText, "At least ¥3,000");
  assert.equal(figures.usage, null);
  assert.equal(figures.note, "Rate missing · no %");
  assert.deepEqual(figures.drawerLine, {
    band: null,
    fillHundredths: 0,
    left: { text: "Rate missing", tone: "amber" },
    right: { text: "No % or remaining shown", tone: "muted" },
  });
});

test("nothing converted: the spent amount reads Rate missing and the drawer never reads Rate missing of the budget", () => {
  const figures = expenseFigures(spend({
    budgetLimitJpy: "5000",
    resolvedJpyTotal: "0",
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 1,
    natives: [{ currencyCode: "USD", amount: "45" }],
  }));
  assert.equal(figures.spentText, "Rate missing");
  assert.equal(figures.drawerAmount, "Rate missing / ¥5,000", "the drawer shows the budget after a slash, never of");
  assert.equal(figures.spentNote, "$45.00 not converted");
  assert.equal(figures.usage, null);
});

test("a mixed JPY and USD row keeps the JPY part and says which amount is not converted", () => {
  const converted = expenseFigures(spend({
    resolvedJpyTotal: "1200",
    resolvedTransactionCount: 2,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "JPY", amount: "1200" }, { currencyCode: "USD", amount: "5" }],
  }));
  assert.equal(converted.spentNote, "incl. ¥1,200 · $5.00", "fully converted mixed row: the JPY part stays");

  const oneUnconverted = expenseFigures(spend({
    resolvedJpyTotal: "1200",
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "JPY", amount: "1200" }, { currencyCode: "USD", amount: "5" }],
  }));
  assert.equal(oneUnconverted.spentNote, "¥1,200 · $5.00 not converted", "the USD amount is marked, the JPY part is kept");

  const twoForeign = expenseFigures(spend({
    resolvedJpyTotal: null,
    unresolvedTransactionCount: 2,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "USD", amount: "5" }, { currencyCode: "EUR", amount: "3" }],
  }));
  assert.equal(twoForeign.spentNote, "$5.00 · €3.00 · 2 not converted", "two foreign currencies cannot be told apart, so the count says how many");
});

test("a JPY-only row shows no native note", () => {
  const figures = expenseFigures(spend({ resolvedJpyTotal: "900", resolvedTransactionCount: 1, includedTransactionCount: 1, natives: [{ currencyCode: "JPY", amount: "900" }] }));
  assert.equal(figures.spentNote, null);
});

test("a zero budget with nothing spent shows Zero budget and an empty bar", () => {
  const figures = expenseFigures(spend({ budgetLimitJpy: "0", resolvedJpyTotal: null, includedTransactionCount: 0 }));
  assert.equal(figures.state, "zero_budget");
  assert.equal(figures.usage.band, "zero");
  assert.equal(figures.usage.fillHundredths, 0);
  assert.equal(figures.usage.percentLabel, null);
  assert.equal(figures.note, "Zero budget");
  assert.deepEqual(figures.drawerLine, {
    band: "zero",
    fillHundredths: 0,
    left: { text: "— used", tone: "muted" },
    right: { text: "Zero budget", tone: "muted" },
  });
});

test("a zero budget with spending has a full red bar and says how far over it is", () => {
  const figures = expenseFigures(spend({ budgetLimitJpy: "0", resolvedJpyTotal: "500", resolvedTransactionCount: 1, includedTransactionCount: 1 }));
  assert.equal(figures.state, "zero_budget");
  assert.equal(figures.usage.band, "red");
  assert.equal(figures.usage.fillHundredths, 10000);
  assert.equal(figures.note, "Over by ¥500");
  assert.equal(figures.usage.valueText, "Over by ¥500 on zero budget");
  assert.equal(figures.drawerLine.right.text, "Over by ¥500");
  assert.equal(figures.drawerLine.right.tone, "red");
});

test("over budget: red, a full bar, the exact percentage and the overspend", () => {
  const figures = expenseFigures(spend({ budgetLimitJpy: "10000", resolvedJpyTotal: "14000", resolvedTransactionCount: 1, includedTransactionCount: 1 }));
  assert.equal(figures.state, "over");
  assert.equal(figures.usage.band, "red");
  assert.equal(figures.usage.fillHundredths, 10000);
  assert.equal(figures.usage.percentLabel, "140.00");
  assert.equal(figures.usage.valueText, "140.00% used, over by ¥4,000");
  assert.equal(figures.note, "Over by ¥4,000");
});

test("the usage band boundary stays exact at 80.00 and 100.00 on the row", () => {
  const amber = expenseFigures(spend({ budgetLimitJpy: "10000", resolvedJpyTotal: "8000", resolvedTransactionCount: 1, includedTransactionCount: 1 }));
  assert.equal(amber.usage.band, "amber");
  const full = expenseFigures(spend({ budgetLimitJpy: "10000", resolvedJpyTotal: "10000", resolvedTransactionCount: 1, includedTransactionCount: 1 }));
  assert.equal(full.usage.band, "amber");
  assert.equal(full.note, null);
});

test("the outside-budgets foot: resolved yen, rate missing with nothing resolved, and At least with rate missing", () => {
  assert.equal(outsideBudgetsFoot([]), null, "no unbudgeted category has no foot");
  assert.equal(outsideBudgetsFoot([{ resolvedJpyTotal: "0", unresolvedTransactionCount: 0 }]), null, "nothing outside is not shown");
  assert.deepEqual(outsideBudgetsFoot([{ resolvedJpyTotal: "2000", unresolvedTransactionCount: 0 }]), { text: "¥2,000 outside budgets", tone: "default" });
  assert.deepEqual(outsideBudgetsFoot([{ resolvedJpyTotal: null, unresolvedTransactionCount: 1 }]), { text: "Rate missing outside budgets", tone: "amber" });
  assert.deepEqual(
    outsideBudgetsFoot([{ resolvedJpyTotal: "2000", unresolvedTransactionCount: 1 }, { resolvedJpyTotal: "500", unresolvedTransactionCount: 0 }]),
    { text: "At least ¥2,500 outside budgets · rate missing", tone: "amber" },
  );
});

test("the summary counts N of M budgeted, where M is active or budgeted expense categories", () => {
  const model = budgetSummaryModel([
    entry({ budgetLimitJpy: "10000", resolvedJpyTotal: "2000", resolvedTransactionCount: 1, includedTransactionCount: 1 }),
    entry({ archived: true, budgetLimitJpy: "5000" }),
    entry({ archived: true }),
    entry({}),
  ]);
  assert.equal(model.budget.foot, "Sum of category budgets · 2 of 3 budgeted");
  assert.equal(model.budget.value, "¥15,000");
});

test("summary under budget: total spent with its share, and the remaining amount in green", () => {
  const model = budgetSummaryModel([
    entry({ budgetLimitJpy: "10000", resolvedJpyTotal: "2000", resolvedTransactionCount: 1, includedTransactionCount: 1 }),
    entry({ budgetLimitJpy: "5000" }),
  ]);
  assert.equal(model.spent.value, "¥2,000");
  assert.equal(model.spent.foot, "13.33% of budget");
  assert.equal(model.remaining.label, "Remaining");
  assert.equal(model.remaining.value, "¥13,000");
  assert.equal(model.remaining.tone, "green");
  assert.equal(model.spent.bar.fillHundredths, 1333);
  assert.equal(model.spent.bar.valueText, "13.33% used, ¥13,000 remaining");
});

test("summary missing rate: At least the resolved spend, the rate note, no remaining, and the outside foot", () => {
  const model = budgetSummaryModel([
    entry({ budgetLimitJpy: "10000", resolvedJpyTotal: "2000", resolvedTransactionCount: 1, unresolvedTransactionCount: 1, includedTransactionCount: 2 }),
    entry({ resolvedJpyTotal: null, unresolvedTransactionCount: 1, includedTransactionCount: 1 }),
  ]);
  assert.equal(model.spent.value, "At least ¥2,000");
  assert.equal(model.spent.foot, "1 rate missing · no % shown");
  assert.equal(model.spent.footTone, "amber");
  assert.equal(model.spent.bar, null);
  assert.equal(model.remaining.value, "—");
  // #155: the category line comes first, then the outside-budgets figure (the card's foot ends with it).
  assert.equal(model.remaining.foot, "No category known over budget · 1 rate missing · Rate missing outside budgets");
  assert.equal(model.remaining.footTone, "amber");
});

test("summary nothing converted: the total reads Rate missing, not At least zero", () => {
  const model = budgetSummaryModel([
    entry({ budgetLimitJpy: "10000", resolvedJpyTotal: "0", resolvedTransactionCount: 0, unresolvedTransactionCount: 1, includedTransactionCount: 1 }),
  ]);
  assert.equal(model.spent.value, "Rate missing");
  assert.equal(model.spent.foot, "1 rate missing · no % shown");
});

test("summary zero-only: a full red bar and Over by on zero budgets, and zero-budget wording when nothing is spent", () => {
  const spent = budgetSummaryModel([entry({ budgetLimitJpy: "0", resolvedJpyTotal: "300", resolvedTransactionCount: 1, includedTransactionCount: 1 })]);
  assert.equal(spent.budget.value, "¥0");
  assert.equal(spent.spent.value, "¥300");
  assert.equal(spent.spent.foot, "— of ¥0 budget");
  assert.equal(spent.spent.bar.fillHundredths, 10000);
  assert.equal(spent.spent.bar.band, "red");
  assert.equal(spent.remaining.label, "Over budget");
  assert.equal(spent.remaining.value, "¥300");
  // #155: the line replaces the old "Over by" foot; the over amount is the card's rose figure.
  assert.equal(spent.remaining.foot, "1 of 1 category over budget");
  assert.equal(spent.remaining.footTone, "default");

  const none = budgetSummaryModel([entry({ budgetLimitJpy: "0" })]);
  assert.equal(none.remaining.label, "Remaining");
  assert.equal(none.remaining.value, "¥0");
  // #155: a zero budget with nothing spent is Healthy (not over, not near), so the line replaces "Zero budget".
  assert.equal(none.remaining.foot, "All 1 category within budget");
  assert.equal(none.spent.bar.fillHundredths, 0);
});

test("summary over total: Over budget in red, the percentage in red, and the full bar", () => {
  const model = budgetSummaryModel([
    entry({ budgetLimitJpy: "10000", resolvedJpyTotal: "14000", resolvedTransactionCount: 1, includedTransactionCount: 1 }),
  ]);
  assert.equal(model.remaining.label, "Over budget");
  assert.equal(model.remaining.value, "¥4,000");
  assert.equal(model.remaining.tone, "red");
  assert.equal(model.spent.foot, "140.00% of budget");
  assert.equal(model.spent.footTone, "red");
  assert.equal(model.spent.bar.fillHundredths, 10000);
  assert.equal(model.spent.bar.band, "red");
});

test("summary large amounts: the whole-yen totals are exact and carry no separator that could break the line", () => {
  const model = budgetSummaryModel([
    entry({ budgetLimitJpy: "120000000", resolvedJpyTotal: "98989352", resolvedTransactionCount: 1, includedTransactionCount: 1 }),
    entry({ budgetLimitJpy: "210920" }),
  ]);
  assert.equal(model.budget.value, "¥120,210,920");
  assert.equal(model.spent.value, "¥98,989,352");
  assert.equal(model.remaining.value, "¥21,221,568");
  assert.doesNotMatch(model.budget.value, /\s/, "a value is one unbroken token");
});

test("summary with no budgets: the budget reads zero of the count, spend is not defined, the outside foot stays", () => {
  const model = budgetSummaryModel([entry({}), entry({ resolvedJpyTotal: "700", resolvedTransactionCount: 1, includedTransactionCount: 1 })]);
  assert.equal(model.budget.value, "¥0");
  assert.equal(model.budget.foot, "Sum of category budgets · 0 of 2 budgeted");
  assert.equal(model.spent.value, "—");
  assert.equal(model.spent.foot, "No budgeted categories yet.");
  assert.equal(model.remaining.value, "—");
  assert.equal(model.remaining.foot, "¥700 outside budgets");
});

test("summary with no expense categories at all keeps the set-a-budget prompt", () => {
  const model = budgetSummaryModel([]);
  assert.equal(model.budget.value, "No budget set");
  assert.equal(model.budget.foot, "Set a budget on an expense category.");
});

// #128 (D1): the expense coverage note under Total spent. It shows only when coverage is not full, with the labels the
// old expense summary used. Requirements M2: monthly spending shows its coverage.
test("the expense coverage note under Total spent appears only when coverage is not full", () => {
  const rows = [entry({ budgetLimitJpy: "10000", resolvedJpyTotal: "2000", resolvedTransactionCount: 1, includedTransactionCount: 1 })];
  assert.equal(budgetSummaryModel(rows, "fully_tracked").spent.note, null, "full coverage shows no note");
  assert.equal(budgetSummaryModel(rows, "partial_account_coverage").spent.note, "Partial account coverage");
  assert.equal(budgetSummaryModel(rows, "insufficient_history").spent.note, "Insufficient tracking history");
  assert.equal(budgetSummaryModel(rows, null).spent.note, null, "no reporting read means no note");
});

test("the coverage note is on Total spent in every summary state, including no budgets", () => {
  const none = budgetSummaryModel([entry({})], "insufficient_history");
  assert.equal(none.spent.value, "—");
  assert.equal(none.spent.note, "Insufficient tracking history");
  assert.equal(none.budget.note, null, "only Total spent carries the note");
  assert.equal(none.remaining.note, null);
});

test("a future month reads every missing rate as pending, and keeps the numbers, booleans and nulls (#231)", () => {
  const nothing = expenseFigures(spend({
    budgetLimitJpy: "5000",
    resolvedJpyTotal: "0",
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 1,
    natives: [{ currencyCode: "USD", amount: "45" }],
  }));
  const pending = withPendingRates(nothing);
  assert.equal(pending.spentText, "Rate pending");
  assert.equal(pending.drawerAmount, "Rate pending / ¥5,000");
  assert.equal(pending.spentNote, "$45.00 not converted");
  assert.equal(pending.usage, null);
  const partly = expenseFigures(spend({
    budgetLimitJpy: "10000",
    resolvedJpyTotal: "3000",
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "JPY", amount: "3000" }, { currencyCode: "USD", amount: "5" }],
  }));
  assert.equal(withPendingRates(partly).note, "Rate pending · no %");
  assert.equal(withPendingRates("2 rates missing · no % shown"), "2 rates pending · no % shown");
  assert.deepEqual(withPendingRates({ count: 2, flag: true, none: null }), { count: 2, flag: true, none: null });
});
