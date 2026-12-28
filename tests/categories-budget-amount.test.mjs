import assert from "node:assert/strict";
import test from "node:test";
import { caretAfterDigits, formatBudgetInput, nextBudgetInput, submittedBudgetInput } from "../src/lib/categories/budget-amount.ts";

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

// B1 (#195, P-003): the budget input regroups as the owner types. Typing a key or deleting inside a grouped number must not
// strand a comma; a comma the owner typed in the wrong place is still refused.
function typeKeys(start, keys) {
  let text = start;
  for (const key of keys) text = nextBudgetInput(text, text + key);
  return text;
}

test("B1: typing 12000 or 1234567 one key at a time shows the grouped number", () => {
  assert.equal(typeKeys("", "12000"), "12,000");
  assert.equal(typeKeys("", "1234567"), "1,234,567");
});

test("B1: deleting inside a grouped number regroups it; a typed comma is still refused", () => {
  assert.equal(nextBudgetInput("40,000", "40,00"), "4,000");
  assert.equal(nextBudgetInput("1,200", "1,20"), "120");
  assert.equal(nextBudgetInput("1,200", "15,200"), "15,200");
  assert.equal(nextBudgetInput("1", "1,"), "1,");
  assert.equal(nextBudgetInput("1,", "1,5"), "1,5");
  assert.equal(nextBudgetInput("1,200", "1,5"), "1,5");
  assert.equal(nextBudgetInput("", "1,200"), "1,200");
  assert.equal(nextBudgetInput("12,000", "12,000,"), "12,000,");
});

// B1 (#195, P-003): the caret goes after the same number of digits as before the edit.
test("caretAfterDigits puts the caret after the same digits in the regrouped text", () => {
  assert.equal(caretAfterDigits("125,000", 3), 3);
  assert.equal(caretAfterDigits("1,000", 1), 1);
  assert.equal(caretAfterDigits("12,000", 0), 0);
  assert.equal(caretAfterDigits("12,000", 4), 5);
  assert.equal(caretAfterDigits("12,000", 9), 6);
});

// #219: one digit typed over a selection of several digits. The text alone cannot tell it from a paste, so the form says so.
test("typing one digit over selected digits regroups; a paste or a typed comma keeps the strict rule", () => {
  assert.equal(nextBudgetInput("12,500", "12,7", true), "127");
  assert.equal(nextBudgetInput("1,234,567", "1,23967", true), "123,967");
  assert.equal(nextBudgetInput("12,500", "7", true), "7");
  assert.equal(nextBudgetInput("1,200", "1,7"), "1,7");
  assert.equal(nextBudgetInput("1,200", "1.7", true), "1.7");
});
