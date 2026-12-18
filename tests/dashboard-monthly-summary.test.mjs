import assert from "node:assert/strict";
import test from "node:test";
import {
  monthDateRange,
  monthEndDate,
  monthOptions,
  summarizeMonthlyCashFlow,
  unresolvedCurrencyCodes,
} from "../src/lib/dashboard/monthly-summary.ts";

// Per-kind totals as returned by monthly_dashboard_totals (posted income/expense only; settlements and transfers never reach it).
const complete = (resolvedJpyTotal, includedCount) => ({ resolvedJpyTotal, includedCount, unresolvedCount: 0 });

test("a complete month gives net cash flow and income spent % from resolved JPY totals", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 3), complete("563460", 12));

  assert.equal(summary.isEmpty, false);
  assert.equal(summary.missingRateCount, 0);
  assert.deepEqual(summary.income, { amount: "425000", complete: true });
  assert.deepEqual(summary.expense, { amount: "563460", complete: true });
  assert.deepEqual(summary.net, { amount: "-138460", complete: true });
  assert.deepEqual(summary.incomeSpent, { kind: "percent", label: "132.57%", complete: true });
});

test("income spent % shows two decimals, truncated (owner decision: no rounding)", () => {
  assert.deepEqual(summarizeMonthlyCashFlow(complete("3", 1), complete("1", 1)).incomeSpent, { kind: "percent", label: "33.33%", complete: true });
  assert.deepEqual(summarizeMonthlyCashFlow(complete("3", 1), complete("2", 1)).incomeSpent, { kind: "percent", label: "66.66%", complete: true });
});

test("income spent % is hidden only when income is complete and zero, including zero-yen income", () => {
  const noIncome = summarizeMonthlyCashFlow(complete(null, 0), complete("1200", 1));
  assert.equal(noIncome.incomeSpent.kind, "hidden");
  assert.equal(noIncome.income.amount, "0");
  assert.deepEqual(noIncome.net, { amount: "-1200", complete: true });

  const zeroYenIncome = summarizeMonthlyCashFlow(complete("0", 1), complete("1200", 1));
  assert.equal(zeroYenIncome.incomeSpent.kind, "hidden");
});

test("a missing expense conversion keeps resolved subtotals, flags net and income spent incomplete, and counts the rates", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), {
    resolvedJpyTotal: "1000",
    includedCount: 3,
    unresolvedCount: 2,
  });

  assert.equal(summary.missingRateCount, 2);
  assert.deepEqual(summary.expense, { amount: "1000", complete: false });
  assert.deepEqual(summary.net, { amount: "424000", complete: false });
  assert.deepEqual(summary.incomeSpent, { kind: "percent", label: "0.23%", complete: false });
});

test("a missing income conversion shows no income spent % until some income resolves", () => {
  const nothingResolved = summarizeMonthlyCashFlow({ resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 }, complete("1200", 1));
  assert.deepEqual(nothingResolved.income, { amount: null, complete: false });
  assert.equal(nothingResolved.incomeSpent.kind, "unavailable");
  assert.deepEqual(nothingResolved.net, { amount: null, complete: false }, "net is unknown when the income side is fully unknown, never the bare expense");

  const resolvedZero = summarizeMonthlyCashFlow({ resolvedJpyTotal: "0", includedCount: 2, unresolvedCount: 1 }, complete("1200", 1));
  assert.equal(resolvedZero.incomeSpent.kind, "unavailable");
});

test("with zero complete income, a missing expense conversion hides income spent % and leaves net unknown", () => {
  const summary = summarizeMonthlyCashFlow(complete(null, 0), { resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 });
  assert.equal(summary.incomeSpent.kind, "hidden");
  assert.deepEqual(summary.expense, { amount: null, complete: false });
  assert.deepEqual(summary.net, { amount: null, complete: false }, "net is unknown, not zero, when the only expense is unresolved");
});

test("nothing resolved on either side leaves net unknown rather than zero", () => {
  const summary = summarizeMonthlyCashFlow(
    { resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 },
    { resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 },
  );
  assert.equal(summary.net.amount, null);
  assert.equal(summary.net.complete, false);
  assert.equal(summary.incomeSpent.kind, "unavailable");
});

test("a month without included transactions is empty and reports complete zero totals", () => {
  const summary = summarizeMonthlyCashFlow(complete(null, 0), complete(null, 0));

  assert.equal(summary.isEmpty, true);
  assert.deepEqual(summary.income, { amount: "0", complete: true });
  assert.deepEqual(summary.expense, { amount: "0", complete: true });
  assert.deepEqual(summary.net, { amount: "0", complete: true });
  assert.equal(summary.incomeSpent.kind, "hidden");
});

test("unresolved currencies are named once each, sorted, and only for income and expense rows", () => {
  const asOf = "2026-12-18T03:00:00.000Z";
  const past = "2026-12-10T03:00:00.000Z";
  assert.deepEqual(unresolvedCurrencyCodes([
    { kind: "expense", currencyCode: "USD", resolved: false, occurredAt: past },
    { kind: "expense", currencyCode: "VND", resolved: true, occurredAt: past },
    { kind: "income", currencyCode: "VND", resolved: false, occurredAt: past },
    { kind: "expense", currencyCode: "USD", resolved: false, occurredAt: past },
    { kind: "transfer", currencyCode: "EUR", resolved: false, occurredAt: past },
    { kind: "expense", currencyCode: null, resolved: false, occurredAt: past },
  ], asOf), ["USD", "VND"]);
  assert.deepEqual(unresolvedCurrencyCodes([{ kind: "expense", currencyCode: "JPY", resolved: true, occurredAt: past }], asOf), []);
});

test("pending future-dated foreign transactions are not named, matching the totals' economic cutoff", () => {
  const asOf = "2026-12-18T03:00:00.000Z";
  assert.deepEqual(unresolvedCurrencyCodes([
    { kind: "expense", currencyCode: "EUR", resolved: false, occurredAt: "2026-12-18T03:00:01.000Z" },
    { kind: "expense", currencyCode: "GBP", resolved: false, occurredAt: "2026-12-31T00:00:00.000Z" },
    { kind: "expense", currencyCode: "USD", resolved: false, occurredAt: "2026-12-18T03:00:00.000Z" },
  ], asOf), ["USD"], "a row at exactly the cutoff counts; later rows do not");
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

test("month end is the last calendar day of the month", () => {
  assert.equal(monthEndDate("2026-12-01"), "2026-12-31");
  assert.equal(monthEndDate("2028-02-01"), "2028-02-29");
  assert.throws(() => monthEndDate("2026-12-17"));
});

test("month options run newest first for twelve months and always include the selected month", () => {
  const options = monthOptions("2026-12-01", "2026-12-01");
  assert.equal(options.length, 12);
  assert.equal(options[0], "2026-12-01");
  assert.equal(options[11], "2026-01-01");
  assert.deepEqual(monthOptions("2026-12-01", "2010-01-01").slice(-1), ["2010-01-01"]);
  assert.equal(monthOptions("2026-12-01", "2010-01-01").length, 13);
});

test("net is unknown whenever either side is fully unknown, and a partial side keeps a partial net", () => {
  const unknownExpense = summarizeMonthlyCashFlow(complete("425000", 1), { resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 });
  assert.deepEqual(unknownExpense.net, { amount: null, complete: false });

  const partialExpense = summarizeMonthlyCashFlow(complete("425000", 1), { resolvedJpyTotal: "1000", includedCount: 2, unresolvedCount: 1 });
  assert.deepEqual(partialExpense.net, { amount: "424000", complete: false });
});

test("income spent is unavailable when no expense has converted, never 0.00%", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), { resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 });
  assert.deepEqual(summary.expense, { amount: null, complete: false });
  assert.deepEqual(summary.incomeSpent, { kind: "unavailable" }, "a fully unknown expense side is unknown, not a zero share");
});
