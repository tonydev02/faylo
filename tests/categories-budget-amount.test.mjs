import assert from "node:assert/strict";
import test from "node:test";
import { formatBudgetInput, submittedBudgetInput } from "../src/lib/categories/budget-amount.ts";

// #152: the budget form shows thousands separators (¥25,000), but the value it submits stays the whole-yen digits the
// server actions accept (/^(0|[1-9][0-9]*)$/). Text that is not a whole yen is kept as typed, so the server refuses it.

test("the input shows thousands separators for whole yen", () => {
  assert.equal(formatBudgetInput("25000"), "25,000");
  assert.equal(formatBudgetInput("1234567"), "1,234,567");
  assert.equal(formatBudgetInput("999"), "999");
  assert.equal(formatBudgetInput("0"), "0");
});

test("an empty input stays empty", () => {
  assert.equal(formatBudgetInput(""), "");
  assert.equal(submittedBudgetInput(""), "");
});

test("the submitted value is the plain whole-yen digits", () => {
  assert.equal(submittedBudgetInput("25,000"), "25000");
  assert.equal(submittedBudgetInput("1,234,567"), "1234567");
  assert.equal(submittedBudgetInput("25000"), "25000");
  assert.equal(submittedBudgetInput("¥ 25,000"), "25000");
});

test("leading zeros are dropped, and zero stays zero", () => {
  assert.equal(submittedBudgetInput("0025"), "25");
  assert.equal(submittedBudgetInput("000"), "0");
  assert.equal(submittedBudgetInput("0"), "0");
  assert.equal(formatBudgetInput("0025"), "25");
});

test("text that is not a whole yen is not rounded or changed into a different amount", () => {
  assert.equal(submittedBudgetInput("1.5"), "1.5");
  assert.equal(submittedBudgetInput("1e3"), "1e3");
  assert.equal(submittedBudgetInput("-5"), "-5");
  assert.equal(formatBudgetInput("1.5"), "1.5");
  assert.equal(formatBudgetInput("abc"), "abc");
});

test("the formatted input submits back to the same whole-yen amount", () => {
  for (const digits of ["0", "7", "120", "5000", "25000", "1234567", "98765432"]) {
    assert.equal(submittedBudgetInput(formatBudgetInput(digits)), digits);
  }
});
