import assert from "node:assert/strict";
import test from "node:test";
import { formatShortDate, isCalendarMonthPeriod, periodLabel, periodRangeText } from "../src/lib/dashboard/period-label.ts";

const period = (periodKey, startOn, endOn) => ({ periodKey, startOn, endOn });

test("a past period reads its name, its year and its range", () => {
  const january = period("2027-01-01", "2026-12-25", "2027-01-24");
  assert.equal(periodLabel(january, "2027-02-01"), "January 2027 · Dec 25 – Jan 24");
  assert.equal(periodLabel(period("2026-12-01", "2026-11-25", "2026-12-24"), "2027-01-01"), "December 2026 · Nov 25 – Dec 24");
});

test("a future period reads upcoming, with its range when the start day is not the 1st (#231)", () => {
  assert.equal(periodLabel(period("2027-01-01", "2027-01-01", "2027-01-31"), "2026-12-01"), "January 2027 · upcoming");
  assert.equal(periodLabel(period("2027-01-01", "2026-12-25", "2027-01-24"), "2026-12-01"), "January 2027 · upcoming (Dec 25 – Jan 24)");
});

test("the current period reads so far, with the range up to today", () => {
  const january = period("2027-01-01", "2026-12-25", "2027-01-24");
  assert.equal(periodLabel(january, "2027-01-01"), "January · so far (Dec 25 – today)");
});

test("with the default calendar-month period the current month reads so far and the range is left out", () => {
  const december = period("2026-12-01", "2026-12-01", "2026-12-31");
  assert.equal(periodLabel(december, "2026-12-01"), "December · so far");
  const november = period("2026-11-01", "2026-11-01", "2026-11-30");
  assert.equal(periodLabel(november, "2026-12-01"), "November 2026", "a completed calendar month has its name and year only");
});

test("a period that crosses a year reads the named month and year, with the range in the same year-free form", () => {
  const january = period("2028-01-01", "2027-12-25", "2028-01-24");
  assert.equal(periodLabel(january, "2028-02-01"), "January 2028 · Dec 25 – Jan 24");
  const leapFebruary = period("2028-02-01", "2028-01-25", "2028-02-24");
  assert.equal(periodLabel(leapFebruary, "2028-03-01"), "February 2028 · Jan 25 – Feb 24");
});

test("the range text uses short month and day on both ends", () => {
  assert.equal(periodRangeText("2026-12-25", "2027-01-24"), "Dec 25 – Jan 24");
  assert.equal(periodRangeText("2026-12-01", "2026-12-17"), "Dec 1 – Dec 17");
  assert.equal(periodRangeText("2026-12-01", "2026-12-01"), "Dec 1 – Dec 1");
  assert.equal(periodRangeText("2026-11-01", "2026-11-30"), "Nov 1 – Nov 30");
  assert.equal(periodRangeText("2028-02-01", "2028-02-29"), "Feb 1 – Feb 29");
});

test("a short date has no year and no leading zero", () => {
  assert.equal(formatShortDate("2027-01-05"), "Jan 5");
  assert.equal(formatShortDate("2026-12-25"), "Dec 25");
  assert.throws(() => formatShortDate("2026-12-5"));
});

test("a period is a calendar month exactly when it starts on day 1 and ends on its last day", () => {
  assert.equal(isCalendarMonthPeriod(period("2026-12-01", "2026-12-01", "2026-12-31")), true);
  assert.equal(isCalendarMonthPeriod(period("2028-02-01", "2028-02-01", "2028-02-29")), true);
  assert.equal(isCalendarMonthPeriod(period("2027-01-01", "2026-12-25", "2027-01-24")), false);
  assert.equal(isCalendarMonthPeriod(period("2027-01-01", "2027-01-01", "2027-01-30")), false);
});

test("labels reject period keys that are not the first day of a month", () => {
  assert.throws(() => periodLabel(period("2026-12-17", "2026-12-01", "2026-12-31"), "2026-12-01"), /first day/);
});
