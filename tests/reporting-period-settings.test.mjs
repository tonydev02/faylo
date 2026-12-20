import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PERIOD_START_DAY, parsePeriodStartDay } from "../src/lib/dashboard/reporting-period.ts";

test("the period start day accepts whole days 1 to 28 and defaults to 1", () => {
  assert.equal(DEFAULT_PERIOD_START_DAY, 1);
  for (const day of [1, 15, 16, 25, 28]) {
    assert.deepEqual(parsePeriodStartDay(day), { ok: true, value: day }, `number ${day}`);
    assert.deepEqual(parsePeriodStartDay(String(day)), { ok: true, value: day }, `string ${day}`);
  }
});

test("the period start day rejects 0, 29 and the days after the 28th", () => {
  for (const day of [0, 29, 30, 31, -1, 100]) {
    assert.deepEqual(parsePeriodStartDay(day), { ok: false }, `number ${day}`);
    assert.deepEqual(parsePeriodStartDay(String(day)), { ok: false }, `string ${day}`);
  }
});

test("the period start day rejects non-integers and malformed input", () => {
  for (const value of [25.5, 1.0000001, Number.NaN, Number.POSITIVE_INFINITY, "25.0", "2.5e1", "025", " 25", "25 ", "", "abc", null, undefined, true, [25], { day: 25 }]) {
    assert.deepEqual(parsePeriodStartDay(value), { ok: false }, JSON.stringify(value) ?? String(value));
  }
});
