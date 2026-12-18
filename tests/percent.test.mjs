import assert from "node:assert/strict";
import test from "node:test";
import { percentOf } from "../src/lib/percent.ts";

// Owner decision (R1.2, #61, 2026-12-18): every Dashboard percentage has two decimals, truncated toward zero.
test("percentages show two decimals, truncated rather than rounded", () => {
  assert.equal(percentOf(138000n, 140000n), "98.57", "98.5714% is 98.57, not 98.58");
  assert.equal(percentOf(99996n, 100000n), "99.99", "99.996% never shows as 100.00%");
  assert.equal(percentOf(133999n, 100000n), "133.99");
  assert.equal(percentOf(1n, 3n), "33.33");
  assert.equal(percentOf(2n, 3n), "66.66");
  assert.equal(percentOf(200n, 1000n), "20.00");
});

test("zero and whole results keep both decimals", () => {
  assert.equal(percentOf(0n, 5n), "0.00");
  assert.equal(percentOf(1000n, 1000n), "100.00");
});

test("negative values truncate toward zero", () => {
  assert.equal(percentOf(-1239n, 100000n), "-1.23", "-1.239% is -1.23%, not -1.24%");
  assert.equal(percentOf(-50n, 1000n), "-5.00");
  assert.equal(percentOf(100n, -1000n), "-10.00", "a negative total flips the sign");
  assert.equal(percentOf(-1n, 100000n), "0.00", "a tiny negative value is zero, with no minus sign");
});

test("a zero total has no percentage", () => {
  assert.equal(percentOf(1n, 0n), null);
});
