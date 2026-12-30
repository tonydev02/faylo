import assert from "node:assert/strict";
import test from "node:test";
import { summarizeMonthlyCashFlow } from "../src/lib/dashboard/monthly-summary.ts";
import {
  PERIOD_TOTALS_FILTER_NOTE,
  periodTotalsDisplay,
  periodTotalsFilterNote,
} from "../src/lib/dashboard/period-totals.ts";

const complete = (resolvedJpyTotal, includedCount) => ({ resolvedJpyTotal, includedCount, unresolvedCount: 0 });
// [posted, missing] per side.
const sides = ({ income, expense }) => ({ income: { posted: income[0], missing: income[1] }, expense: { posted: expense[0], missing: expense[1] } });
const none = { search: "", kind: "all", status: "posted", missingJpyConversion: false };

test("the period totals note appears when the list also filters by search, kind, status or missing rates", () => {
  assert.equal(periodTotalsFilterNote({ ...none, search: "Lunch" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, kind: "transfer" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, status: "voided" }), PERIOD_TOTALS_FILTER_NOTE);
  // All statuses lists voided entries too, which the totals never count (#281).
  assert.equal(periodTotalsFilterNote({ ...none, status: "all" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, missingJpyConversion: true }), PERIOD_TOTALS_FILTER_NOTE);
});

test("the period totals note also appears when the list filters by category or account", () => {
  assert.equal(periodTotalsFilterNote({ ...none, categoryId: "6f1c2a4e-1b2c-4d5e-8f90-a1b2c3d4e5f6" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, accountId: "0a9b8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d" }), PERIOD_TOTALS_FILTER_NOTE);
});

test("the period totals note is absent when only the period's own range is set", () => {
  assert.equal(periodTotalsFilterNote(none), null);
});

test("an empty period with insufficient history reads the Dashboard's line and shows no figures", () => {
  const summary = summarizeMonthlyCashFlow(complete(null, 0), complete(null, 0));
  assert.deepEqual(periodTotalsDisplay(summary, "insufficient_history"), {
    kind: "empty",
    message: "Insufficient tracking history.",
  });
});

test("an empty fully tracked period reads that no posted income or spending was recorded", () => {
  const summary = summarizeMonthlyCashFlow(complete(null, 0), complete(null, 0));
  assert.deepEqual(periodTotalsDisplay(summary, "fully_tracked"), {
    kind: "empty",
    message: "No posted income or spending this period.",
  });
});

test("a side with some rates missing reads At least with its resolved part, and Net reads a dash", () => {
  const summary = summarizeMonthlyCashFlow(
    { resolvedJpyTotal: "425000", includedCount: 3, unresolvedCount: 1 },
    complete("271000", 4),
  );
  const display = periodTotalsDisplay(summary, "fully_tracked", sides({ income: [3, 1], expense: [4, 0] }));
  assert.equal(display.kind, "figures");
  assert.deepEqual(display.income, { text: "+¥425,000", atLeast: true, posted: 3, missing: 1 });
  assert.deepEqual(display.expense, { text: "−¥271,000", atLeast: false, posted: 4, missing: 0 });
  assert.deepEqual(display.net, { text: "—", missing: 1 });
});

test("a side with no resolved rate reads Rate missing, never a zero, and Net stays a dash", () => {
  const summary = summarizeMonthlyCashFlow({ resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 }, complete("0", 1));
  const display = periodTotalsDisplay(summary, "fully_tracked", sides({ income: [1, 1], expense: [1, 0] }));
  assert.equal(display.kind, "figures");
  assert.deepEqual(display.income, { text: "Rate missing", atLeast: false, posted: 1, missing: 1 });
  assert.equal(display.expense.text, "¥0");
  assert.equal(display.net.text, "—");
  assert.equal(display.net.missing, 1);
});

test("a complete period shows a signed net and no missing count", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), complete("271000", 1));
  const display = periodTotalsDisplay(summary, "fully_tracked", sides({ income: [1, 0], expense: [1, 0] }));
  assert.equal(display.net.text, "+¥154,000");
  assert.equal(display.net.missing, 0);
  assert.equal(display.income.missing, 0);
});

test("a complete period with spending above income shows a negative net with a minus sign and no missing count", () => {
  const summary = summarizeMonthlyCashFlow(complete("100000", 1), complete("271000", 1));
  const display = periodTotalsDisplay(summary, "fully_tracked", sides({ income: [1, 0], expense: [1, 0] }));
  assert.equal(display.net.text, "−¥171,000");
  assert.equal(display.net.missing, 0);
});

test("partial coverage stays a marker on a period with figures; missing rates are counted on each figure", () => {
  const summary = summarizeMonthlyCashFlow(
    { resolvedJpyTotal: "425000", includedCount: 3, unresolvedCount: 1 },
    complete("271000", 4),
  );
  const display = periodTotalsDisplay(summary, "partial_account_coverage", sides({ income: [3, 1], expense: [4, 0] }));
  assert.equal(display.kind, "figures");
  assert.deepEqual(display.markers, ["Partial account coverage."]);
});

test("a fully tracked period with every rate resolved shows no markers", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), complete("271000", 1));
  assert.deepEqual(periodTotalsDisplay(summary, "fully_tracked", sides({ income: [1, 0], expense: [1, 0] })).markers, []);
});

test("a future period reads Rate pending for a missing rate, and its empty line says upcoming (#231)", () => {
  const summary = summarizeMonthlyCashFlow({ resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 }, complete("0", 1));
  const upcoming = periodTotalsDisplay(summary, "fully_tracked", sides({ income: [1, 1], expense: [1, 0] }), true);
  assert.deepEqual(upcoming.income, { text: "Rate pending", atLeast: false, posted: 1, missing: 1 });
  const plain = periodTotalsDisplay(summary, "fully_tracked", sides({ income: [1, 1], expense: [1, 0] }));
  assert.deepEqual(plain.income, { text: "Rate missing", atLeast: false, posted: 1, missing: 1 });
  const empty = summarizeMonthlyCashFlow(complete(null, 0), complete(null, 0));
  assert.deepEqual(periodTotalsDisplay(empty, "fully_tracked", undefined, true), { kind: "empty", message: "No upcoming income or spending entered for this period." });
  assert.deepEqual(periodTotalsDisplay(empty, "fully_tracked"), { kind: "empty", message: "No posted income or spending this period." });
});

