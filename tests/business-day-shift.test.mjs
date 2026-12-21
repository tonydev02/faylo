import assert from "node:assert/strict";
import test from "node:test";
import { periodLabel } from "../src/lib/dashboard/period-label.ts";
import {
  DEFAULT_PERIOD_START_SHIFT,
  holidayDataMissingNotes,
  parsePeriodStartShift,
  periodForSettings,
} from "../src/lib/dashboard/reporting-period.ts";

test("the business-day shift defaults to none and accepts only the two stored values", () => {
  assert.equal(DEFAULT_PERIOD_START_SHIFT, "none");
  for (const value of ["none", "previous_business_day"]) {
    assert.deepEqual(parsePeriodStartShift(value), { ok: true, value }, value);
  }
});

test("the business-day shift rejects unknown, malformed and non-string values", () => {
  for (const value of ["next_business_day", "Previous_business_day", "previous business day", " none", "none ", "", "true", 1, null, undefined, ["none"], { shift: "none" }]) {
    assert.deepEqual(parsePeriodStartShift(value), { ok: false }, JSON.stringify(value) ?? String(value));
  }
});

test("a shifted period keeps its name and shows its shifted range", () => {
  const february = { periodKey: "2025-02-01", startOn: "2025-01-24", endOn: "2025-02-24" };
  assert.equal(periodLabel(february, "2026-12-01"), "February 2025 · Jan 24 – Feb 24");
});

test("the current shifted period is labelled so far from its shifted start", () => {
  const current = { periodKey: "2027-01-01", startOn: "2026-12-24", endOn: "2027-01-23" };
  assert.equal(periodLabel(current, "2027-01-01"), "January · so far (Dec 24 – today)");
});

test("the shift does not change a calendar-month label", () => {
  const december = { periodKey: "2026-12-01", startOn: "2026-12-01", endOn: "2026-12-31" };
  assert.equal(periodLabel(december, "2026-12-01"), "December · so far");
});

const candidates = [
  { periodStartDay: 25, periodStartShift: "none", periodKey: "2027-01-01", startOn: "2026-12-25", endOn: "2027-01-24" },
  { periodStartDay: 25, periodStartShift: "previous_business_day", periodKey: "2027-01-01", startOn: "2026-12-24", endOn: "2027-01-24" },
];

test("the settings preview takes the period for the candidate settings from the database rows", () => {
  assert.deepEqual(periodForSettings(candidates, 25, "none"), { periodKey: "2027-01-01", startOn: "2026-12-25", endOn: "2027-01-24" });
  assert.deepEqual(periodForSettings(candidates, 25, "previous_business_day"), { periodKey: "2027-01-01", startOn: "2026-12-24", endOn: "2027-01-24" });
});

test("the settings preview refuses a candidate the database did not return", () => {
  assert.throws(() => periodForSettings(candidates, 26, "none"));
});

test("the missing holiday note names each uncovered year only when the shift is on", () => {
  const note = (year) => `Holiday data missing for ${year}. Until it is added, only weekends and Dec 31, Jan 2 and Jan 3 move the start day.`;
  assert.deepEqual(holidayDataMissingNotes([2028], "previous_business_day"), [note(2028)]);
  assert.deepEqual(holidayDataMissingNotes([2027, 2028], "previous_business_day"), [note(2027), note(2028)]);
  assert.deepEqual(holidayDataMissingNotes([2028], "none"), []);
  assert.deepEqual(holidayDataMissingNotes([], "previous_business_day"), []);
});
