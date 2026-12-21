import assert from "node:assert/strict";
import test from "node:test";
import {
  STALE_AFTER_DAYS,
  daysBetweenLocalDates,
  investmentValueState,
  isValuationStale,
  localDateIn,
  valuationRowKey,
} from "../src/lib/investments/valuation-state.ts";

test("a valuation is stale only after more than 30 days in the owner's timezone", () => {
  const today = "2026-12-21";
  assert.equal(STALE_AFTER_DAYS, 30);
  assert.equal(daysBetweenLocalDates("2026-11-21", today), 30);
  // Exactly 30 days old is still current.
  assert.equal(isValuationStale("2026-11-21", today), false);
  // 31 days old is stale.
  assert.equal(daysBetweenLocalDates("2026-11-20", today), 31);
  assert.equal(isValuationStale("2026-11-20", today), true);
});

test("the staleness day count crosses month and year boundaries", () => {
  assert.equal(daysBetweenLocalDates("2026-12-31", "2027-01-30"), 30);
  assert.equal(isValuationStale("2026-12-31", "2027-01-30"), false);
  assert.equal(isValuationStale("2026-12-31", "2027-01-31"), true);
});

test("the local date follows the owner's timezone, not UTC", () => {
  // 16:00 UTC on Dec 20 is already Dec 21 in Tokyo, but still Dec 20 in Los Angeles.
  const instant = new Date("2026-12-20T16:00:00Z");
  assert.equal(localDateIn("Asia/Tokyo", instant), "2026-12-21");
  assert.equal(localDateIn("America/Los_Angeles", instant), "2026-12-20");
});

test("an account with no valuation has no value, no balance and no stale marker", () => {
  const state = investmentValueState({ valuedOn: null, balance: null, transfersSince: null }, "2026-12-21");
  assert.equal(state.hasValue, false);
  assert.equal(state.balance, null);
  assert.equal(state.stale, false);
  assert.equal(state.valuedOn, null);
});

test("a valued account reports its balance and marks stale values", () => {
  const current = investmentValueState(
    { valuedOn: "2026-12-15", balance: "1212400", transfersSince: "30000" },
    "2026-12-21",
  );
  assert.equal(current.hasValue, true);
  assert.equal(current.balance, "1212400");
  assert.equal(current.stale, false);

  const old = investmentValueState(
    { valuedOn: "2026-11-12", balance: "1037400", transfersSince: "0" },
    "2026-12-21",
  );
  assert.equal(old.stale, true);
});

test("a valuation row's key changes on every save, so an edit with no changes closes the edit form (#107 leftover)", () => {
  const saved = { id: "v1", valuedOn: "2026-12-15", valueAmount: "1182400", updatedAt: "2026-12-22T01:00:00.000001+00:00" };
  const sameValues = { ...saved, updatedAt: "2026-12-22T01:05:00.000001+00:00" };
  assert.equal(valuationRowKey(saved), valuationRowKey({ ...saved }), "an unchanged row keeps its key while it is shown");
  assert.notEqual(valuationRowKey(saved), valuationRowKey(sameValues), "a save with no changes still remounts the row closed");
  assert.notEqual(valuationRowKey(saved), valuationRowKey({ ...saved, id: "v2" }));
});
