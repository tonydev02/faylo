import assert from "node:assert/strict";
import test from "node:test";
import {
  canGoNext,
  latestPeriodKey,
  canGoPrevious,
  canGoNextYear,
  canGoPreviousYear,
  comparisonMonthName,
  controlName,
  monthTile,
  monthsOfYear,
  ordinalDay,
  nextPeriodKey,
  parsePeriodYearInput,
  periodNameFor,
  previousPeriodKey,
  shortControlName,
  shortPeriodNameFor,
} from "../src/lib/dashboard/period-navigation.ts";

// Mockup bounds (artifacts/period-control): earliest transaction in October 2023, current period January 2027.
const EARLIEST = "2023-10-01";
const CURRENT = "2027-01-01";
const withTransactions = new Set(["2023-10-01", "2025-04-01", "2026-12-01", "2027-01-01"]);

test("previous and next period keys step by calendar month across years", () => {
  assert.equal(previousPeriodKey("2027-01-01"), "2026-12-01");
  assert.equal(nextPeriodKey("2026-12-01"), "2027-01-01");
  assert.equal(previousPeriodKey("2024-01-01"), "2023-12-01");
  assert.equal(nextPeriodKey("2023-12-01"), "2024-01-01");
});

test("the previous arrow stops at the earliest period and the next arrow at the last period the page opens", () => {
  assert.equal(canGoPrevious("2023-10-01", EARLIEST), false);
  assert.equal(canGoPrevious("2023-11-01", EARLIEST), true);
  assert.equal(canGoNext("2027-01-01", CURRENT), false);
  assert.equal(canGoNext("2026-12-01", CURRENT), true);
});

test("the control names a period by month and year, with so far on the current period", () => {
  assert.equal(controlName("2027-01-01", CURRENT), "January 2027 · so far");
  assert.equal(controlName("2026-12-01", CURRENT), "December 2026");
  assert.equal(controlName("2023-10-01", CURRENT), "October 2023");
});

test("the name is All dates or Custom dates without a period, and the period's name with one", () => {
  assert.equal(periodNameFor({ selectedKey: null, currentKey: CURRENT, customRange: false }), "All dates");
  assert.equal(periodNameFor({ selectedKey: null, currentKey: CURRENT, customRange: true }), "Custom dates");
  assert.equal(periodNameFor({ selectedKey: "2026-12-01", currentKey: CURRENT, customRange: true }), "December 2026");
  assert.equal(periodNameFor({ selectedKey: CURRENT, currentKey: CURRENT, customRange: false }), "January 2027 · so far");
});

test("a period older than the recent list is still named and reachable in the grid", () => {
  assert.equal(controlName("2024-03-01", CURRENT), "March 2024");
  assert.equal(monthTile({ key: "2024-03-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: "2024-03-01" }).selected, true);
});

test("the comparison label is the short month name of the previous period", () => {
  assert.equal(comparisonMonthName("2026-12-01"), "December");
  assert.equal(comparisonMonthName("2023-02-01"), "February");
});

test("a month tile is dimmed without transactions and disabled outside the bounds", () => {
  const dec2023 = monthTile({ key: "2023-12-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: "2027-01-01" });
  assert.deepEqual(dec2023, { key: "2023-12-01", disabled: false, dimmed: true, current: false, upcoming: false, selected: false });

  const before = monthTile({ key: "2023-09-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: "2027-01-01" });
  assert.equal(before.disabled, true, "before the earliest transaction");
  assert.equal(before.dimmed, false);

  const after = monthTile({ key: "2027-02-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: "2027-01-01" });
  assert.equal(after.disabled, true, "after the current period");

  const current = monthTile({ key: "2027-01-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: "2027-01-01" });
  assert.deepEqual(current, { key: "2027-01-01", disabled: false, dimmed: false, current: true, upcoming: false, selected: true });
});

test("a month with transactions is not dimmed and a selectable month is never disabled", () => {
  const apr2025 = monthTile({ key: "2025-04-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: null });
  assert.deepEqual(apr2025, { key: "2025-04-01", disabled: false, dimmed: false, current: false, upcoming: false, selected: false });
});

test("the year switcher stops at the earliest transaction year and the last reachable year", () => {
  assert.equal(canGoPreviousYear(2023, 2023), false);
  assert.equal(canGoPreviousYear(2024, 2023), true);
  assert.equal(canGoNextYear(2027, 2027), false);
  assert.equal(canGoNextYear(2026, 2027), true);
});

test("a year lists its twelve month keys in order", () => {
  const keys = monthsOfYear(2023);
  assert.equal(keys.length, 12);
  assert.equal(keys[0], "2023-01-01");
  assert.equal(keys[11], "2023-12-01");
});

test("the year request is accepted only as a year and two ordered month keys", () => {
  assert.deepEqual(parsePeriodYearInput({ year: 2023, earliestKey: EARLIEST, currentKey: CURRENT }), { ok: true, value: { year: 2023, earliestKey: EARLIEST, currentKey: CURRENT } });
  assert.equal(parsePeriodYearInput({ year: "2023", earliestKey: EARLIEST, currentKey: CURRENT }).ok, false, "a year as text");
  assert.equal(parsePeriodYearInput({ year: 2023, earliestKey: "2023-10", currentKey: CURRENT }).ok, false, "a month without its day");
  assert.equal(parsePeriodYearInput({ year: 2023, earliestKey: CURRENT, currentKey: EARLIEST }).ok, false, "earliest after current");
  assert.equal(parsePeriodYearInput(null).ok, false);
});

test("the start-day note reads its ordinal: 1st, 2nd, 3rd, 4th, 11th to 13th, 21st, 22nd, 23rd, 25th, 31st", () => {
  assert.equal(ordinalDay(1), "1st");
  assert.equal(ordinalDay(2), "2nd");
  assert.equal(ordinalDay(3), "3rd");
  assert.equal(ordinalDay(4), "4th");
  assert.equal(ordinalDay(11), "11th");
  assert.equal(ordinalDay(12), "12th");
  assert.equal(ordinalDay(13), "13th");
  assert.equal(ordinalDay(21), "21st");
  assert.equal(ordinalDay(22), "22nd");
  assert.equal(ordinalDay(23), "23rd");
  assert.equal(ordinalDay(25), "25th");
  assert.equal(ordinalDay(31), "31st");
  assert.throws(() => ordinalDay(0));
  assert.throws(() => ordinalDay(32));
});

test("the short name keeps so far and shortens the month to three letters, for the narrow control (#196)", () => {
  assert.equal(shortControlName("2027-01-01", CURRENT), "Jan 2027 · so far");
  assert.equal(shortControlName("2026-12-01", CURRENT), "Dec 2026");
  assert.equal(shortControlName("2023-10-01", CURRENT), "Oct 2023");
  assert.equal(shortPeriodNameFor({ selectedKey: CURRENT, currentKey: CURRENT, customRange: false }), "Jan 2027 · so far");
  assert.equal(shortPeriodNameFor({ selectedKey: null, currentKey: CURRENT, customRange: true }), "Custom dates");
  assert.equal(shortPeriodNameFor({ selectedKey: null, currentKey: CURRENT, customRange: false }), "All dates");
});

test("the latest period is twelve months after the current one", () => {
  assert.equal(latestPeriodKey("2027-01-01"), "2028-01-01");
  assert.equal(latestPeriodKey("2026-12-01"), "2027-12-01");
});

test("the next arrow stops at the last period the page opens, twelve months ahead (#231)", () => {
  const last = latestPeriodKey(CURRENT);
  assert.equal(canGoNext("2027-12-01", last), true);
  assert.equal(canGoNext("2028-01-01", last), false);
});

test("a period after the current one is named upcoming, with the short name too (#231)", () => {
  assert.equal(controlName("2027-02-01", CURRENT), "February 2027 · upcoming");
  assert.equal(shortControlName("2027-02-01", CURRENT), "Feb 2027 · upcoming");
});

test("a tile for a future month is enabled and upcoming where the page opens it, disabled past the last period (#231)", () => {
  const open = monthTile({ key: "2027-02-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: null, lastKey: "2028-01-01" });
  assert.deepEqual(open, { key: "2027-02-01", disabled: false, dimmed: true, current: false, upcoming: true, selected: false });
  const beyond = monthTile({ key: "2028-02-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: null, lastKey: "2028-01-01" });
  assert.equal(beyond.disabled, true);
  assert.equal(beyond.upcoming, false);
});

test("on the Dashboard, without a last period, a future month is disabled but still upcoming (#231)", () => {
  const closed = monthTile({ key: "2027-02-01", earliestKey: EARLIEST, currentKey: CURRENT, withTransactions, selectedKey: null });
  assert.equal(closed.disabled, true);
  assert.equal(closed.dimmed, false);
  assert.equal(closed.upcoming, true);
});
