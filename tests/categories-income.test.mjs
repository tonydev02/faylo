import assert from "node:assert/strict";
import test from "node:test";
import { incomeFigures, incomeSummaryCard } from "../src/lib/categories/figures.ts";

// #130: the Categories income view. Each income category's amount is the sum of its stored-rate conversions in the
// period, read from monthly_category_income. A category with an unconverted transaction never reads as zero, and the
// period total reads "At least" when any income is unconverted. These are pure functions over those reads.

function income(over = {}) {
  return {
    resolvedJpyTotal: null,
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 0,
    natives: [],
    ...over,
  };
}

test("a fully converted income category shows the sum of its stored conversions in yen, with no note", () => {
  const figures = incomeFigures(income({
    resolvedJpyTotal: "58000",
    resolvedTransactionCount: 2,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "JPY", amount: "58000" }],
  }));
  assert.equal(figures.amountText, "¥58,000");
  assert.equal(figures.rateMissing, false);
  assert.equal(figures.nativeNote, null);
});

test("an income category with nothing received in the period shows ¥0, not a missing rate", () => {
  const figures = incomeFigures(income());
  assert.equal(figures.amountText, "¥0");
  assert.equal(figures.rateMissing, false);
});

test("a category with no converted income and an unconverted foreign amount reads Rate missing, never ¥0", () => {
  const figures = incomeFigures(income({
    unresolvedTransactionCount: 1,
    includedTransactionCount: 1,
    natives: [{ currencyCode: "USD", amount: "120" }],
  }));
  assert.equal(figures.amountText, "Rate missing");
  assert.equal(figures.rateMissing, true);
  assert.equal(figures.nativeNote, "$120.00 not converted");
});

test("a partly converted income category reads At least its converted yen and names the amount not converted", () => {
  const figures = incomeFigures(income({
    resolvedJpyTotal: "20000",
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 2,
    natives: [{ currencyCode: "JPY", amount: "20000" }, { currencyCode: "USD", amount: "120" }],
  }));
  assert.equal(figures.amountText, "At least ¥20,000");
  assert.equal(figures.rateMissing, true);
  assert.equal(figures.nativeNote, "¥20,000 · $120.00 not converted");
});

test("a fully converted foreign income shows the yen total and says it includes the foreign amount", () => {
  const figures = incomeFigures(income({
    resolvedJpyTotal: "15000",
    resolvedTransactionCount: 1,
    includedTransactionCount: 1,
    natives: [{ currencyCode: "USD", amount: "100" }],
  }));
  assert.equal(figures.amountText, "¥15,000");
  assert.equal(figures.rateMissing, false);
  assert.equal(figures.nativeNote, "incl. $100.00");
});

test("the period total reads the converted yen total with its category count and no rate note when nothing is missing", () => {
  const card = incomeSummaryCard({
    resolvedJpyTotal: "491240",
    unresolvedTransactionCount: 0,
    activeCategoryCount: 5,
    rateMissingCategoryCount: 0,
    coverage: "fully_tracked",
  });
  assert.equal(card.label, "Received");
  assert.equal(card.value, "¥491,240");
  assert.equal(card.foot, "5 income categories · not budgeted");
  assert.equal(card.missingFoot, null);
  assert.equal(card.note, null);
});

test("the period total reads At least and N rate missing when any income is unconverted", () => {
  const card = incomeSummaryCard({
    resolvedJpyTotal: "491240",
    unresolvedTransactionCount: 1,
    activeCategoryCount: 5,
    rateMissingCategoryCount: 1,
    coverage: "fully_tracked",
  });
  assert.equal(card.value, "At least ¥491,240");
  assert.equal(card.foot, "5 income categories · not budgeted");
  assert.equal(card.missingFoot, "1 rate missing");
});

test("the period total never reads ¥0 when nothing could be converted", () => {
  const card = incomeSummaryCard({
    resolvedJpyTotal: null,
    unresolvedTransactionCount: 2,
    activeCategoryCount: 2,
    rateMissingCategoryCount: 2,
    coverage: "fully_tracked",
  });
  assert.equal(card.value, "Rate missing");
  assert.equal(card.foot, "2 income categories · not budgeted");
  assert.equal(card.missingFoot, "2 rates missing");
});

test("the period total with no income at all reads ¥0 and singular wording for one category", () => {
  const card = incomeSummaryCard({
    resolvedJpyTotal: null,
    unresolvedTransactionCount: 0,
    activeCategoryCount: 1,
    rateMissingCategoryCount: 0,
    coverage: null,
  });
  assert.equal(card.value, "¥0");
  assert.equal(card.foot, "1 income category · not budgeted");
  assert.equal(card.missingFoot, null);
});

test("a caveat under the Received total: partial coverage and insufficient history show their note, full coverage none", () => {
  const note = (coverage) => incomeSummaryCard({
    resolvedJpyTotal: "1000",
    unresolvedTransactionCount: 0,
    activeCategoryCount: 1,
    rateMissingCategoryCount: 0,
    coverage,
  }).note;
  assert.equal(note("partial_account_coverage"), "Partial account coverage");
  assert.equal(note("insufficient_history"), "Insufficient tracking history");
  assert.equal(note("fully_tracked"), null);
  assert.equal(note(null), null);
});

test("when the period's income totals cannot be read, the Received card says so and shows no figure", () => {
  const card = incomeSummaryCard(null);
  assert.equal(card.label, "Received");
  assert.equal(card.value, "Unavailable");
  assert.equal(card.foot, "Income could not be loaded.");
  assert.equal(card.missingFoot, null);
  assert.equal(card.note, null);
});
