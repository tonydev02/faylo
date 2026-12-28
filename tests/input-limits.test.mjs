import assert from "node:assert/strict";
import test from "node:test";
import { validateAccountInput, validateAccountUpdate, validateOpeningBalance } from "../src/lib/accounts/validation.ts";
import { isWholeYenTooLarge } from "../src/lib/dashboard/validation.ts";
import { validateGoldEntryInput } from "../src/lib/gold/validation.ts";
import { validateInvestedSoFarInput, validateInvestmentValueInput } from "../src/lib/investments/validation.ts";
import {
  validateAccountTransferInput,
  validateBalanceAdjustmentInput,
  validateCardSettlementInput,
  validateCategoryInput,
  validatePaymentMethodInput,
  validateTransactionInput,
  validateVoidReason,
} from "../src/lib/transactions/validation.ts";
import { validateReportingFxOverride } from "../src/lib/transactions/fx-validation.ts";

// The owner's limits (#246, decision D3 of 2026-12-28). Each limit itself is accepted; one more is refused.
const ID = "a1111111-1111-4111-8111-111111111111";
const OTHER_ID = "c3333333-3333-4333-8333-333333333333";
const KEY = "b2222222-2222-4222-8222-222222222222";
const DAY = "2026-11-10";
const TODAY = "2026-12-28";
const FITS = "9".repeat(18);
const TOO_LONG = "9".repeat(19);
const TOO_LARGE = "This amount is too large. Enter a smaller amount.";
const LONG_NAME = "Keep the name to 120 characters or fewer.";
const errorsOf = (result) => (result.ok ? {} : result.errors);

const transaction = (values) => validateTransactionInput({ transactionKind: "expense", amount: "1200", currencyCode: "JPY", occurredOn: DAY, categoryId: ID, paymentMethodId: null, merchant: "Shop", note: null, idempotencyKey: KEY, ...values });
const settlement = (values) => validateCardSettlementInput({ amount: "1000", currencyCode: "JPY", occurredOn: DAY, paymentMethodId: ID, accountId: OTHER_ID, note: "", idempotencyKey: KEY, ...values });
const transfer = (values) => validateAccountTransferInput({ sourceAccountId: ID, destinationAccountId: OTHER_ID, sentAmount: "10", receivedAmount: "10", occurredOn: DAY, note: "", idempotencyKey: KEY, ...values });
const adjustment = (values) => validateBalanceAdjustmentInput({ accountId: ID, amount: "-5", occurredOn: DAY, reason: "Counted", idempotencyKey: KEY, ...values });
const account = (values) => validateAccountInput({ name: "Synthetic", accountKind: "bank", currencyCode: "JPY", openingBalance: "0", openingAsOf: DAY, includeInAssets: true, ...values });

test("a transaction accepts each limit and refuses one more", () => {
  assert.equal(transaction({ merchant: "m".repeat(200), note: "n".repeat(4000), amount: FITS }).ok, true);
  assert.deepEqual(errorsOf(transaction({ merchant: "m".repeat(201), note: "n".repeat(4001), amount: TOO_LONG })), {
    amount: TOO_LARGE,
    merchant: "Keep the merchant or source to 200 characters or fewer.",
    note: "Keep the note to 4,000 characters or fewer.",
  });
});

test("a line break in a note counts once, as in the field", () => {
  const note = `${"n".repeat(3998)}\r\nn`;
  assert.equal(transaction({ note }).ok, true);
  assert.equal(settlement({ note }).ok, true);
  assert.equal(transfer({ note }).ok, true);
  assert.equal(transaction({ note: `${note}n` }).ok, false);
});

test("settlement, transfer and adjustment amounts have the same limit", () => {
  assert.equal(settlement({ amount: FITS }).ok, true);
  assert.deepEqual(errorsOf(settlement({ amount: TOO_LONG })), { amount: TOO_LARGE });
  assert.equal(transfer({ sentAmount: FITS, receivedAmount: `${FITS}.99` }).ok, true);
  assert.deepEqual(errorsOf(transfer({ sentAmount: TOO_LONG, receivedAmount: TOO_LONG })), { sentAmount: TOO_LARGE, receivedAmount: TOO_LARGE });
  assert.equal(adjustment({ amount: `-${FITS}` }).ok, true);
  assert.deepEqual(errorsOf(adjustment({ amount: `-${TOO_LONG}` })), { amount: TOO_LARGE });
});

test("names have 120 characters at most", () => {
  const fits = "n".repeat(120);
  const long = "n".repeat(121);
  assert.equal(account({ name: fits }).ok, true);
  assert.deepEqual(errorsOf(account({ name: long })), { name: LONG_NAME });
  assert.equal(validateAccountUpdate(fits, true).ok, true);
  assert.deepEqual(errorsOf(validateAccountUpdate(long, true)), { name: LONG_NAME });
  assert.equal(validateCategoryInput({ kind: "expense", name: fits, parentId: "" }).ok, true);
  assert.deepEqual(errorsOf(validateCategoryInput({ kind: "expense", name: long, parentId: "" })), { name: LONG_NAME });
  assert.equal(validatePaymentMethodInput({ name: fits, methodKind: "credit_card", linkedAccountId: "" }).ok, true);
  assert.deepEqual(errorsOf(validatePaymentMethodInput({ name: long, methodKind: "credit_card", linkedAccountId: "" })), { name: LONG_NAME });
});

test("a void reason has 500 characters at most", () => {
  assert.equal(validateVoidReason("r".repeat(500)), null);
  assert.equal(validateVoidReason("r".repeat(501)), "Keep the reason to 500 characters or fewer.");
});

test("opening balances, valuations, gold and budgets have the same amount limit", () => {
  assert.equal(validateOpeningBalance(`-${FITS}`, "JPY"), null);
  assert.equal(validateOpeningBalance(TOO_LONG, "JPY"), "This amount is too large to record.");
  assert.equal(validateInvestmentValueInput({ valuedOn: DAY, value: FITS, investedSoFar: FITS }, TODAY).ok, true);
  assert.deepEqual(errorsOf(validateInvestmentValueInput({ valuedOn: DAY, value: TOO_LONG, investedSoFar: TOO_LONG }, TODAY)), { value: TOO_LARGE, investedSoFar: TOO_LARGE });
  assert.deepEqual(errorsOf(validateInvestedSoFarInput({ investedSoFar: TOO_LONG, investedSoFarOn: DAY }, TODAY)), { investedSoFar: TOO_LARGE });
  assert.equal(validateGoldEntryInput({ kind: "buy", occurredOn: DAY, grams: "1", totalPaid: FITS }, TODAY).ok, true);
  assert.deepEqual(errorsOf(validateGoldEntryInput({ kind: "buy", occurredOn: DAY, grams: TOO_LONG, totalPaid: TOO_LONG }, TODAY)), { grams: TOO_LARGE, totalPaid: TOO_LARGE });
  assert.deepEqual(errorsOf(validateGoldEntryInput({ kind: "price", occurredOn: DAY, pricePerGram: TOO_LONG }, TODAY)), { pricePerGram: TOO_LARGE });
  assert.equal(isWholeYenTooLarge(FITS), false);
  assert.equal(isWholeYenTooLarge(TOO_LONG), true);
  assert.equal(isWholeYenTooLarge("abc"), false);
  assert.equal(isWholeYenTooLarge(null), false);
});

test("the explanation of a manual rate has 500 characters at most, and a line break counts once", () => {
  const override = (note) => validateReportingFxOverride({ transactionId: ID, idempotencyKey: KEY, rate: "150.25", effectiveOn: DAY, note });
  assert.equal(override(`${"r".repeat(498)}\r\nr`).ok, true);
  assert.deepEqual(errorsOf(override(`${"r".repeat(499)}\r\nr`)), { note: "Explain the manual reporting rate in 1–500 characters." });
});
