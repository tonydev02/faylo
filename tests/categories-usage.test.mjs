import assert from "node:assert/strict";
import test from "node:test";
import { usageBand, usageFillHundredths, usagePercentLabel } from "../src/lib/categories/usage.ts";

// #128: the Categories usage bar. Under 80% green, 80% up to and including 100% amber, over 100% red.
// Comparisons are exact integer arithmetic on yen, never on a rounded or floating percentage.
test("the band changes exactly at 80.00% and 100.00% and 100.01% is over", () => {
  const limit = 10000n;
  assert.equal(usageBand(7999n, limit), "green", "79.99% is green");
  assert.equal(usageBand(8000n, limit), "amber", "80.00% is amber, the lower bound is inclusive");
  assert.equal(usageBand(10000n, limit), "amber", "100.00% is still amber");
  assert.equal(usageBand(10001n, limit), "red", "100.01% is over and red");
});

test("a percentage that truncates to 80.00 but is below 80% stays green", () => {
  // 80% of 12,345,678 is 9,876,542.4. 9,876,542 is 79.9999...% (truncated to 79.99), so it must stay green.
  const limit = 12345678n;
  assert.equal(usagePercentLabel(9876542n, limit), "79.99");
  assert.equal(usageBand(9876542n, limit), "green");
  assert.equal(usageBand(9876543n, limit), "amber", "the first whole yen at or above 80% is amber");
});

test("a zero budget is red when anything is spent and neutral when nothing is", () => {
  assert.equal(usageBand(0n, 0n), "zero");
  assert.equal(usageBand(1n, 0n), "red");
});

test("no budget has no band, whatever is spent", () => {
  assert.equal(usageBand(0n, null), "none");
  assert.equal(usageBand(5000n, null), "none");
});

test("a budget that nothing has been spent against is green", () => {
  assert.equal(usageBand(0n, 10000n), "green");
});

test("the bar fill is a whole-hundredths width capped at 100%, with no bar for no budget", () => {
  assert.equal(usageFillHundredths(7999n, 10000n), 7999);
  assert.equal(usageFillHundredths(10000n, 10000n), 10000);
  assert.equal(usageFillHundredths(20000n, 10000n), 10000, "an over-budget bar is full, never wider");
  assert.equal(usageFillHundredths(0n, 0n), 0, "a zero budget with nothing spent has an empty bar");
  assert.equal(usageFillHundredths(1n, 0n), 10000, "a zero budget with spending is a full red bar");
  assert.equal(usageFillHundredths(5n, null), 0);
});

test("the percentage label is the shared two-decimal truncated percentage, and absent without a budget", () => {
  assert.equal(usagePercentLabel(8484n, 10000n), "84.84");
  assert.equal(usagePercentLabel(1n, 3n), "33.33");
  assert.equal(usagePercentLabel(5n, 0n), null);
  assert.equal(usagePercentLabel(5n, null), null);
});
