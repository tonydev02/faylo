import assert from "node:assert/strict";
import test from "node:test";
import { isWarningNotice, parseSuccessNotice, successMessage } from "../src/lib/transactions/drawer-notice.ts";
import { validateReportingFxOverride } from "../src/lib/transactions/fx-validation.ts";

const TRANSACTION_ID = "7f3c1c52-3b1e-4c9a-9d6e-2f4b8a1c0d11";
const KEY = "0b9f4e2a-6c1d-4f7e-8a3b-5d2c9e7f1a40";

test("a notice in the query is kept only when it is a known save or lookup result", () => {
  assert.equal(parseSuccessNotice("created", ""), "created");
  assert.equal(parseSuccessNotice("", "changed"), "fx-changed");
  assert.equal(parseSuccessNotice("", "updated"), "fx-updated");
  assert.equal(parseSuccessNotice("", "nonsense"), null);
  assert.equal(parseSuccessNotice("unknown", ""), null);
});

test("the Frankfurter rate-changed notice says nothing was saved and is a warning", () => {
  const notice = "fx-changed";
  assert.equal(
    successMessage(notice),
    "Frankfurter's rate changed before you confirmed, so nothing was saved. Review the new suggested rate below.",
  );
  assert.equal(isWarningNotice(notice), true);
});

test("the other nothing-saved notices are warnings, and the saved ones are not", () => {
  for (const notice of ["fx-unconfirmed", "fx-already", "fx-not-applicable", "fx-save-failed"]) {
    assert.equal(isWarningNotice(notice), true, notice);
  }
  for (const notice of ["fx-suggested", "fx-updated", "fx-retry", "created", "voided", null]) {
    assert.equal(isWarningNotice(notice), false, String(notice));
  }
});

test("a notice with no message has no text and no warning tone", () => {
  assert.equal(successMessage(null), null);
  assert.equal(successMessage("no-such-notice"), null);
});

const validOverride = {
  transactionId: TRANSACTION_ID,
  idempotencyKey: KEY,
  rate: "0.0062",
  effectiveOn: "2026-12-19",
  note: "Bank rate on the day",
};

test("Enter my own accepts a positive rate, a real date and an explanation", () => {
  const result = validateReportingFxOverride(validOverride);
  assert.equal(result.ok, true);
  assert.equal(result.value.rate, "0.0062");
});

test("Enter my own rejects a zero, negative or non-decimal rate with the rate message", () => {
  for (const rate of ["0", "0.00", "-150", "abc", "1e3", "", "  "]) {
    const result = validateReportingFxOverride({ ...validOverride, rate });
    assert.equal(result.ok, false, rate);
    assert.match(result.errors.rate ?? "", /positive decimal rate/, rate);
  }
});

test("Enter my own rejects an impossible calendar date", () => {
  const result = validateReportingFxOverride({ ...validOverride, effectiveOn: "2026-02-30" });
  assert.equal(result.ok, false);
  assert.equal(result.errors.effectiveOn, "Choose a real calendar date.");
});

test("Enter my own requires an explanation of 1 to 500 characters", () => {
  for (const note of ["", "   ", "x".repeat(501)]) {
    const result = validateReportingFxOverride({ ...validOverride, note });
    assert.equal(result.ok, false);
    assert.match(result.errors.note ?? "", /1–500 characters/);
  }
});
