import assert from "node:assert/strict";
import test from "node:test";
import { matchPeriodToRange, periodForLocalDate } from "../src/lib/dashboard/reporting-period.ts";
import { parseMonthParameter } from "../src/lib/dashboard/presentation.ts";
import { isBudgetablePeriodKey } from "../src/lib/dashboard/validation.ts";

const period = (periodKey, startOn, endOn) => ({ periodKey, startOn, endOn });

test("with start day 25 the days from 25 to 31 December belong to the January 2027 period", () => {
  for (let day = 25; day <= 31; day += 1) {
    const localDate = `2026-12-${String(day).padStart(2, "0")}`;
    assert.deepEqual(periodForLocalDate(localDate, 25), {
      periodKey: "2027-01-01",
      startOn: "2026-12-25",
      endOn: "2027-01-24",
    }, localDate);
  }
  assert.equal(periodForLocalDate("2026-12-24", 25).periodKey, "2026-12-01");
});

test("the current period key is accepted for a budget on 25 to 31 December with start day 25, and keys more than 12 months ahead are refused", () => {
  const currentPeriodKey = "2027-01-01";
  assert.equal(isBudgetablePeriodKey("2027-01-01", currentPeriodKey), true);
  assert.equal(isBudgetablePeriodKey("2026-12-01", currentPeriodKey), true);
  assert.equal(isBudgetablePeriodKey("2027-02-01", currentPeriodKey), true, "a future month is budgetable (#231)");
  assert.equal(isBudgetablePeriodKey("2028-01-01", currentPeriodKey), true, "the twelfth month ahead (#231)");
  assert.equal(isBudgetablePeriodKey("2028-02-01", currentPeriodKey), false, "more than 12 months ahead (#231)");
  assert.equal(isBudgetablePeriodKey("2027-01-15", currentPeriodKey), false);
  assert.equal(isBudgetablePeriodKey("not-a-key", currentPeriodKey), false);
});

test("a period key from the Categories month parameter is not clamped to the calendar month", () => {
  assert.equal(parseMonthParameter("2027-01", "2027-01-01"), "2027-01-01");
  assert.equal(parseMonthParameter("2027-02", "2027-01-01"), "2027-01-01");
  assert.equal(parseMonthParameter("2026-12", "2027-01-01"), "2026-12-01");
});

test("a month parameter may name a month up to the last one the page opens, and falls back to the current month after it (#231)", () => {
  assert.equal(parseMonthParameter("2027-02", "2027-01-01", "2028-01-01"), "2027-02-01");
  assert.equal(parseMonthParameter("2028-02", "2027-01-01", "2028-01-01"), "2027-01-01");
});

test("a date range matches the listed period only when both ends are that period's bounds", () => {
  const periods = [
    period("2027-01-01", "2026-12-25", "2027-01-24"),
    period("2026-12-01", "2026-11-25", "2026-12-24"),
  ];
  assert.equal(matchPeriodToRange(periods, "2026-12-25", "2027-01-24")?.periodKey, "2027-01-01");
  assert.equal(matchPeriodToRange(periods, "2026-12-25", "2027-01-23"), null);
  assert.equal(matchPeriodToRange(periods, "", ""), null);
  assert.equal(matchPeriodToRange(periods, "2026-12-25", ""), null);
});
