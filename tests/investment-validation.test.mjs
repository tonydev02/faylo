import assert from "node:assert/strict";
import test from "node:test";
import {
  isValidLocalDate,
  normalizeAmountInput,
  validateInvestmentValueInput,
} from "../src/lib/investments/validation.ts";

test("investment value input accepts digits with optional separators and a blank invested amount", () => {
  const result = validateInvestmentValueInput(
    { valuedOn: "2026-12-15", value: "1,182,400", investedSoFar: "" },
    "2026-12-21",
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { valuedOn: "2026-12-15", value: "1182400", investedSoFar: null });
});

test("investment value input refuses a future date, signs, exponents and non-calendar dates", () => {
  const future = validateInvestmentValueInput({ valuedOn: "2026-12-22", value: "1000" }, "2026-12-21");
  assert.equal(future.ok, false);
  assert.match(future.errors.valuedOn, /after today/);

  const negative = validateInvestmentValueInput({ valuedOn: "2026-12-15", value: "-5" }, "2026-12-21");
  assert.equal(negative.ok, false);
  assert.ok(negative.errors.value);

  const exponent = validateInvestmentValueInput({ valuedOn: "2026-12-15", value: "1e6" }, "2026-12-21");
  assert.equal(exponent.ok, false);

  assert.equal(isValidLocalDate("2026-02-29"), false);
  assert.equal(isValidLocalDate("2028-02-29"), true);
});

test("invested so far is validated only when it is typed", () => {
  const result = validateInvestmentValueInput(
    { valuedOn: "2026-12-15", value: "1182400", investedSoFar: "x" },
    "2026-12-21",
  );
  assert.equal(result.ok, false);
  assert.ok(result.errors.investedSoFar);
  assert.equal(normalizeAmountInput(" 1,000,000 "), "1000000");
  assert.equal(normalizeAmountInput(" 1 000,000 "), "1 000,000");
  assert.equal(normalizeAmountInput("1,5"), "1,5");
});
