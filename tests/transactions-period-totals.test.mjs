import assert from "node:assert/strict";
import test from "node:test";
import { summarizeMonthlyCashFlow } from "../src/lib/dashboard/monthly-summary.ts";
import {
  PERIOD_TOTALS_FILTER_NOTE,
  periodTotalsDisplay,
  periodTotalsFilterNote,
  transactionPeriodEmptyLabel,
} from "../src/lib/dashboard/period-totals.ts";

const complete = (resolvedJpyTotal, includedCount) => ({ resolvedJpyTotal, includedCount, unresolvedCount: 0 });
const none = { search: "", kind: "all", status: "all", missingJpyConversion: false };

test("the period totals note appears when the list also filters by search, kind, status or missing rates", () => {
  assert.equal(periodTotalsFilterNote({ ...none, search: "Lunch" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, kind: "transfer" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, status: "voided" }), PERIOD_TOTALS_FILTER_NOTE);
  assert.equal(periodTotalsFilterNote({ ...none, missingJpyConversion: true }), PERIOD_TOTALS_FILTER_NOTE);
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

test("a figure that is not known reads as a dash, never as zero", () => {
  const summary = summarizeMonthlyCashFlow({ resolvedJpyTotal: null, includedCount: 1, unresolvedCount: 1 }, complete("0", 1));
  const display = periodTotalsDisplay(summary, "fully_tracked");
  assert.equal(display.kind, "figures");
  assert.equal(display.income, "—");
  assert.equal(display.expense, "¥0");
  assert.equal(display.net, "—");
});

test("partial coverage and missing rates are shown as markers on a period with figures", () => {
  const summary = summarizeMonthlyCashFlow(
    { resolvedJpyTotal: "425000", includedCount: 3, unresolvedCount: 1 },
    complete("271000", 4),
  );
  const display = periodTotalsDisplay(summary, "partial_account_coverage");
  assert.equal(display.kind, "figures");
  assert.deepEqual(display.markers, ["Partial account coverage.", "1 rate missing"]);
  assert.equal(display.income, "¥425,000");
  assert.equal(display.net, "+¥154,000");
});

test("a fully tracked period with every rate resolved shows no markers", () => {
  const summary = summarizeMonthlyCashFlow(complete("425000", 1), complete("271000", 1));
  assert.deepEqual(periodTotalsDisplay(summary, "fully_tracked").markers, []);
});

test("the picker's empty option reads All dates with a period selected and Custom dates only for a range with no period", () => {
  assert.equal(transactionPeriodEmptyLabel(true, true), "All dates");
  assert.equal(transactionPeriodEmptyLabel(true, false), "All dates");
  assert.equal(transactionPeriodEmptyLabel(false, true), "Custom dates");
  assert.equal(transactionPeriodEmptyLabel(false, false), "All dates");
});
