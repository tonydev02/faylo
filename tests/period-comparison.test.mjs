import assert from "node:assert/strict";
import test from "node:test";
import { monthlyCardComparison } from "../src/lib/dashboard/period-comparison.ts";
import { periodCashFlow } from "../src/lib/dashboard/period-totals.ts";

// Hand-written rows in the shape monthly_dashboard_totals returns. Expected values below are written out by hand.
function row(monthStart, kind, resolvedJpyTotal, overrides = {}) {
  return {
    monthStart,
    kind,
    currencyCode: "JPY",
    totalAmount: resolvedJpyTotal,
    transactionCount: 1,
    resolvedJpyTotal,
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 1,
    coverageStatus: "fully_tracked",
    comparableToPrevious: true,
    asOf: "2027-01-10T00:00:00.000Z",
    ...overrides,
  };
}

const CURRENT = "2027-01-01";
const PREVIOUS = "2026-12-01";

const rows = [
  row(PREVIOUS, "income", "284000"),
  row(PREVIOUS, "expense", "40740"),
  row(CURRENT, "income", "312000"),
  row(CURRENT, "expense", "44860"),
];

test("a finished period compares each kind with the previous period, as a signed JPY difference", () => {
  const result = monthlyCardComparison({ totals: rows, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: false });
  assert.deepEqual(result, {
    kind: "ready",
    lines: [
      { key: "income", label: "Income vs December", difference: "28000" },
      { key: "expense", label: "Expenses vs December", difference: "4120" },
    ],
  });
});

test("a difference that is negative keeps its minus sign", () => {
  const lower = [row(PREVIOUS, "income", "300000"), row(PREVIOUS, "expense", "40000"), row(CURRENT, "income", "250000"), row(CURRENT, "expense", "50000")];
  const result = monthlyCardComparison({ totals: lower, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: false });
  assert.equal(result.lines[0].difference, "-50000");
  assert.equal(result.lines[1].difference, "10000");
});

test("the current period is compared only when it ends", () => {
  const result = monthlyCardComparison({ totals: rows, periodKey: CURRENT, previousKey: PREVIOUS, completed: false, earliest: false });
  assert.deepEqual(result, { kind: "pending" });
});

test("the earliest period has no earlier period to compare", () => {
  const result = monthlyCardComparison({ totals: rows, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: true });
  assert.deepEqual(result, { kind: "earliest" });
});

test("a period whose coverage differs from the previous one is not compared", () => {
  const changed = rows.map((item) => (item.monthStart === CURRENT ? { ...item, comparableToPrevious: false, coverageStatus: "partial_account_coverage" } : item));
  const result = monthlyCardComparison({ totals: changed, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: false });
  assert.deepEqual(result, { kind: "coverage" });
});

test("a previous period with insufficient tracking history is not compared", () => {
  const thin = rows.map((item) => (item.monthStart === PREVIOUS ? { ...item, coverageStatus: "insufficient_history", comparableToPrevious: false } : item));
  const result = monthlyCardComparison({ totals: thin, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: false });
  assert.deepEqual(result, { kind: "insufficient" });
});

test("a difference with a missing rate is shown as unknown, never as zero", () => {
  const missing = rows.map((item) => (item.monthStart === CURRENT && item.kind === "income"
    ? { ...item, resolvedJpyTotal: "250000", resolvedTransactionCount: 0, unresolvedTransactionCount: 1, includedTransactionCount: 2 }
    : item));
  const result = monthlyCardComparison({ totals: missing, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: false });
  assert.equal(result.kind, "ready");
  assert.equal(result.lines[0].difference, null);
  assert.equal(result.lines[1].difference, "4120");
});

test("the comparison uses the same totals as the card figures for each period", () => {
  const current = periodCashFlow(rows, CURRENT);
  const previous = periodCashFlow(rows, PREVIOUS);
  assert.equal(current.summary.income.amount, "312000");
  assert.equal(previous.summary.expense.amount, "40740");
  const result = monthlyCardComparison({ totals: rows, periodKey: CURRENT, previousKey: PREVIOUS, completed: true, earliest: false });
  assert.equal(result.lines[0].difference, "28000");
});
