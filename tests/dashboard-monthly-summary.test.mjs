import assert from "node:assert/strict";
import test from "node:test";
import { monthDateRange, summarizeMonthlyCashFlow } from "../src/lib/dashboard/monthly-summary.ts";

// Per-kind totals as returned by monthly_dashboard_totals (posted income/expense only; settlements and transfers never reach it).
const complete = (resolvedJpyTotal, includedCount) => ({ resolvedJpyTotal, includedCount, unresolvedCount: 0 });

test("a complete month gives net cash flow and income spent % from resolved JPY totals", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 3), complete("563460", 12));

  assert.equal(summary.isEmpty, false);
  assert.equal(summary.missingRateCount, 0);
  assert.deepEqual(summary.income, { amount: "425000", complete: true });
  assert.deepEqual(summary.expense, { amount: "563460", complete: true });
  assert.equal(summary.net, "-138460");
  assert.deepEqual(summary.incomeSpent, { kind: "percent", label: "132.6%" });
});

test("income spent % rounds half up to one decimal", () => {
  assert.deepEqual(summarizeMonthlyCashFlow(complete("3", 1), complete("1", 1)).incomeSpent, { kind: "percent", label: "33.3%" });
  assert.deepEqual(summarizeMonthlyCashFlow(complete("3", 1), complete("2", 1)).incomeSpent, { kind: "percent", label: "66.7%" });
});

test("income spent % is hidden when income is zero, including zero-yen income transactions", () => {
  const noIncome = summarizeMonthlyCashFlow(complete(null, 0), complete("1200", 1));
  assert.equal(noIncome.incomeSpent.kind, "hidden");
  assert.equal(noIncome.income.amount, "0");
  assert.equal(noIncome.net, "-1200");

  const zeroYenIncome = summarizeMonthlyCashFlow(complete("0", 1), complete("1200", 1));
  assert.equal(zeroYenIncome.incomeSpent.kind, "hidden");
});

test("a missing rate is marked and never counted as zero", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), {
    resolvedJpyTotal: "1000",
    includedCount: 3,
    unresolvedCount: 2,
  });

  assert.equal(summary.missingRateCount, 2);
  assert.deepEqual(summary.expense, { amount: "1000", complete: false });
  assert.equal(summary.net, null, "net must not treat the unresolved expenses as zero");
  assert.deepEqual(summary.incomeSpent, { kind: "unavailable" });
});

test("a kind whose every conversion is missing has no resolved amount", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), {
    resolvedJpyTotal: null,
    includedCount: 1,
    unresolvedCount: 1,
  });

  assert.deepEqual(summary.expense, { amount: null, complete: false });
  assert.equal(summary.net, null);
  assert.equal(summary.isEmpty, false);
});

test("a month without included transactions is empty and reports zero totals", () => {
  const summary = summarizeMonthlyCashFlow(complete(null, 0), complete(null, 0));

  assert.equal(summary.isEmpty, true);
  assert.deepEqual(summary.income, { amount: "0", complete: true });
  assert.deepEqual(summary.expense, { amount: "0", complete: true });
  assert.equal(summary.net, "0");
  assert.equal(summary.incomeSpent.kind, "hidden");
});

test("month range runs from day 1 to today for the current month and to month end for past months", () => {
  assert.equal(monthDateRange("2026-12-01", "2026-12-17"), "Dec 1–17");
  assert.equal(monthDateRange("2026-12-01", "2026-12-01"), "Dec 1–1");
  assert.equal(monthDateRange("2026-11-01", "2026-12-17"), "Nov 1–30");
  assert.equal(monthDateRange("2026-10-01", "2026-12-17"), "Oct 1–31");
  assert.equal(monthDateRange("2028-02-01", "2028-06-02"), "Feb 1–29");
});

test("month range rejects malformed month starts and dates", () => {
  assert.throws(() => monthDateRange("2026-12-17", "2026-12-17"));
  assert.throws(() => monthDateRange("2026-12-01", "17/12/2026"));
});
