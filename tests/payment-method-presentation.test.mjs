import assert from "node:assert/strict";
import test from "node:test";
import {
  archivedMethodsLine,
  paymentMethodKindLabel,
  paymentMethodMetaLine,
} from "../src/components/settings/payment-method-presentation.ts";
import { createPaymentMethodFailureMessage } from "../src/lib/transactions/validation.ts";

// Issue #165 (C2, F36): the method type reads in sentence case in the list, the same words as the type select
// ("Other" is the list label; the select keeps "Other funded method").
test("the list shows each method type in sentence case", () => {
  assert.equal(paymentMethodKindLabel("cash"), "Cash");
  assert.equal(paymentMethodKindLabel("debit_card"), "Debit card");
  assert.equal(paymentMethodKindLabel("credit_card"), "Credit card");
  assert.equal(paymentMethodKindLabel("bank_transfer"), "Bank transfer");
  assert.equal(paymentMethodKindLabel("other"), "Other");
});

// Issue #165 (F36): the meta line is type, then the linked account, or the credit-card and no-account notes.
test("the meta line names the linked account or says why there is none", () => {
  assert.equal(paymentMethodMetaLine({ methodKind: "cash", accountName: "Synthetic checking" }), "Cash · Synthetic checking");
  assert.equal(paymentMethodMetaLine({ methodKind: "credit_card", accountName: null }), "Credit card · no tracked liability");
  assert.equal(paymentMethodMetaLine({ methodKind: "other", accountName: null }), "Other · no linked account");
});

// Issue #290: the archived line under the active list says how many are hidden, or that they are shown.
test("the archived line counts hidden methods and drops out when none are archived", () => {
  assert.equal(archivedMethodsLine(0, false), null);
  assert.equal(archivedMethodsLine(0, true), null);
  assert.equal(archivedMethodsLine(1, false), "1 archived payment method hidden");
  assert.equal(archivedMethodsLine(2, false), "2 archived payment methods hidden");
  assert.equal(archivedMethodsLine(1, true), "1 archived payment method");
  assert.equal(archivedMethodsLine(2, true), "2 archived payment methods");
});

// Issue #165 (C1): a database failure on create is not reported as a wrong account choice.
test("a failed create says why it failed", () => {
  assert.equal(createPaymentMethodFailureMessage({ ok: false, kind: "unavailable" }), "The payment method could not be saved. Try again.");
  assert.equal(createPaymentMethodFailureMessage({ ok: false, kind: "rejected", field: "linkedAccountId" }), "Choose an active bank or cash account for this method.");
  assert.equal(createPaymentMethodFailureMessage({ ok: false, kind: "rejected", field: "linkedAccountId", message: "Choose an active bank or cash account." }), "Choose an active bank or cash account.");
});
