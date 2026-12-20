import assert from "node:assert/strict";
import test from "node:test";
import { periodForLocalDate } from "../src/lib/dashboard/reporting-period.ts";

// Mirrors private.reporting_period_key_for_date and private.resolve_reporting_period (pgTAP covers the database).
test("the period containing a local date follows the start day", () => {
  assert.deepEqual(periodForLocalDate("2026-12-20", 1), { periodKey: "2026-12-01", startOn: "2026-12-01", endOn: "2026-12-31" });
  assert.deepEqual(periodForLocalDate("2026-12-20", 25), { periodKey: "2026-12-01", startOn: "2026-11-25", endOn: "2026-12-24" });
  assert.deepEqual(periodForLocalDate("2026-12-25", 25), { periodKey: "2027-01-01", startOn: "2026-12-25", endOn: "2027-01-24" });
  assert.deepEqual(periodForLocalDate("2024-02-24", 25), { periodKey: "2024-02-01", startOn: "2024-01-25", endOn: "2024-02-24" });
  assert.deepEqual(periodForLocalDate("2027-01-14", 15), { periodKey: "2026-12-01", startOn: "2026-12-15", endOn: "2027-01-14" });
  assert.deepEqual(periodForLocalDate("2027-01-15", 15), { periodKey: "2027-01-01", startOn: "2027-01-15", endOn: "2027-02-14" });
  assert.deepEqual(periodForLocalDate("2026-12-15", 16), { periodKey: "2026-12-01", startOn: "2026-11-16", endOn: "2026-12-15" });
  assert.deepEqual(periodForLocalDate("2026-12-16", 16), { periodKey: "2027-01-01", startOn: "2026-12-16", endOn: "2027-01-15" });
  assert.deepEqual(periodForLocalDate("2026-12-27", 28), { periodKey: "2026-12-01", startOn: "2026-11-28", endOn: "2026-12-27" });
  assert.deepEqual(periodForLocalDate("2026-12-28", 28), { periodKey: "2027-01-01", startOn: "2026-12-28", endOn: "2027-01-27" });
});

test("the period containing a local date contains that date for every start day", () => {
  for (let startDay = 1; startDay <= 28; startDay += 1) {
    for (let day = Date.parse("2023-01-01T00:00:00Z"); day <= Date.parse("2025-12-31T00:00:00Z"); day += 86400000) {
      const local = new Date(day).toISOString().slice(0, 10);
      const period = periodForLocalDate(local, startDay);
      assert.ok(period.startOn <= local && local <= period.endOn, `${local} outside ${period.periodKey} for start day ${startDay}`);
    }
  }
});

test("invalid start days and dates are refused", () => {
  assert.throws(() => periodForLocalDate("2026-12-20", 0));
  assert.throws(() => periodForLocalDate("2026-12-20", 29));
  assert.throws(() => periodForLocalDate("2026-12-20", 1.5));
  assert.throws(() => periodForLocalDate("2026-13-01", 1));
});
