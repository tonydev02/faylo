import assert from "node:assert/strict";
import test from "node:test";
import { removeGroupingSeparators } from "../src/lib/amount-input.ts";
import { validateTransactionInput, validateCardSettlementInput, validateAccountTransferInput, validateBalanceAdjustmentInput } from "../src/lib/transactions/validation.ts";
import { validateOpeningBalance } from "../src/lib/accounts/validation.ts";
import { formatBudgetInput, submittedBudgetInput } from "../src/lib/categories/budget-amount.ts";
import { validateInvestmentValueInput, validateInvestedSoFarInput } from "../src/lib/investments/validation.ts";
import { validateGoldEntryInput } from "../src/lib/gold/validation.ts";

// #195 H (P-003): correctly grouped thousands separators are accepted in every amount field. Anything else is returned
// unchanged, so the existing validators refuse it and nothing is guessed.

const UUID = "11111111-1111-4111-8111-111111111111";

test("correctly grouped amounts lose their separators and keep their decimals", () => {
  assert.equal(removeGroupingSeparators("1,200"), "1200");
  assert.equal(removeGroupingSeparators("1,200.50"), "1200.50");
  assert.equal(removeGroupingSeparators("12,345,678"), "12345678");
  assert.equal(removeGroupingSeparators("1,000,000.5"), "1000000.5");
  assert.equal(removeGroupingSeparators("999"), "999");
  assert.equal(removeGroupingSeparators("0.25"), "0.25");
});

test("a sign is kept only where the caller allows one", () => {
  assert.equal(removeGroupingSeparators("-1,200", { signed: true }), "-1200");
  assert.equal(removeGroupingSeparators("+1,200", { signed: true }), "+1200");
  assert.equal(removeGroupingSeparators("-1,200"), "-1,200");
  assert.equal(removeGroupingSeparators("+1,200"), "+1,200");
});

test("ambiguous or malformed text is returned unchanged so the validator refuses it", () => {
  const refused = [
    "1,2,3.4.5",
    "1,200,",
    ",200",
    "1,20",
    "1,5",
    "1,2000",
    "1,2,3",
    "12,34,567",
    "1,200.",
    "1,200.5.0",
    "1,200,,000",
    "0,200",
    "1,200e3",
    "1 200",
    "1.200,50",
    "1..200",
    "--1,200",
    "a,200",
    "",
  ];
  for (const text of refused) {
    assert.equal(removeGroupingSeparators(text, { signed: true }), text, JSON.stringify(text));
  }
});

test("the transaction validator accepts grouped amounts and stores them without separators", () => {
  const base = { transactionKind: "expense", currencyCode: "USD", occurredOn: "2026-06-01", categoryId: UUID, paymentMethodId: null, idempotencyKey: UUID };
  const accepted = validateTransactionInput({ ...base, amount: "1,200.50" });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.value.amount, "1200.50");
  const yen = validateTransactionInput({ ...base, currencyCode: "JPY", amount: "1,200" });
  assert.equal(yen.ok, true);
  assert.equal(yen.value.amount, "1200");
});

test("the transaction validator still refuses decimals for a whole-unit currency and malformed separators", () => {
  const base = { transactionKind: "expense", currencyCode: "JPY", occurredOn: "2026-06-01", categoryId: UUID, paymentMethodId: null, idempotencyKey: UUID };
  const decimals = validateTransactionInput({ ...base, amount: "1,200.50" });
  assert.equal(decimals.ok, false);
  assert.match(decimals.errors.amount, /whole numbers/);
  for (const amount of ["1,2,3.4.5", "1,20", ",200", "1,200,", "1,5"]) {
    const result = validateTransactionInput({ ...base, amount });
    assert.equal(result.ok, false, amount);
    assert.ok(result.errors.amount, amount);
  }
});

test("the card settlement and account transfer validators accept grouped amounts", () => {
  const settlement = validateCardSettlementInput({
    amount: "12,000", currencyCode: "JPY", occurredOn: "2026-06-01", paymentMethodId: UUID, accountId: UUID, idempotencyKey: UUID,
  });
  assert.equal(settlement.ok, true);
  assert.equal(settlement.value.amount, "12000");
  const transfer = validateAccountTransferInput({
    sourceAccountId: UUID, destinationAccountId: "22222222-2222-4222-8222-222222222222", sentAmount: "1,000.00", receivedAmount: "1,000",
    occurredOn: "2026-06-01", idempotencyKey: UUID,
  });
  assert.equal(transfer.ok, true);
  assert.equal(transfer.value.sentAmount, "1000.00");
  assert.equal(transfer.value.receivedAmount, "1000");
});

test("the balance adjustment accepts a grouped negative amount", () => {
  const result = validateBalanceAdjustmentInput({ accountId: UUID, amount: "-1,500", occurredOn: "2026-06-01", reason: "Counted", idempotencyKey: UUID });
  assert.equal(result.ok, true);
  assert.equal(result.value.amount, "-1500");
});

test("the opening balance accepts grouped amounts and refuses the same malformed text", () => {
  assert.equal(validateOpeningBalance("1,200", "JPY"), null);
  assert.equal(validateOpeningBalance("1,200.00", "USD"), null);
  assert.notEqual(validateOpeningBalance("1,2,3", "USD"), null);
  assert.notEqual(validateOpeningBalance("1,200.5", "JPY"), null);
});

test("the budget amount accepts grouped yen and refuses malformed separators", () => {
  assert.equal(submittedBudgetInput("1,200"), "1200");
  assert.equal(submittedBudgetInput("¥ 1,200,000"), "1200000");
  assert.equal(formatBudgetInput("1200000"), "1,200,000");
  assert.equal(submittedBudgetInput("1,2,3"), "1,2,3");
  assert.equal(submittedBudgetInput("1,20"), "1,20");
});

// U1 (#195 H, P-003): the investment and gold amount fields use the same parser. Correctly grouped text loses its commas;
// everything else is refused, never saved as another number.
const U1_TODAY = "2026-12-21";
const U1_DATE = "2026-12-15";

test("U1: investment value, invested so far, gold price and gold total paid accept \"1,200\" as 1200", () => {
  const value = validateInvestmentValueInput({ valuedOn: U1_DATE, value: "1,200" }, U1_TODAY);
  assert.ok(value.ok);
  assert.equal(value.value.value, "1200");

  const invested = validateInvestedSoFarInput({ investedSoFar: "1,200", investedSoFarOn: U1_DATE }, U1_TODAY);
  assert.ok(invested.ok);
  assert.equal(invested.value.investedSoFar, "1200");

  const price = validateGoldEntryInput({ kind: "price", occurredOn: U1_DATE, pricePerGram: "1,200" }, U1_TODAY);
  assert.ok(price.ok);
  assert.equal(price.value.pricePerGram, "1200");

  const paid = validateGoldEntryInput({ kind: "buy", occurredOn: U1_DATE, grams: "2", totalPaid: "1,200" }, U1_TODAY);
  assert.ok(paid.ok);
  assert.equal(paid.value.totalPaid, "1200");
});

test("U1: the same fields refuse badly placed commas, spaces and signs, and gold refuses decimal yen", () => {
  for (const bad of ["1,5", "1,2,3", ",200", "1,200,", "1 200", "-1,200"]) {
    assert.equal(validateInvestmentValueInput({ valuedOn: U1_DATE, value: bad }, U1_TODAY).ok, false, `value ${bad}`);
    assert.equal(validateInvestedSoFarInput({ investedSoFar: bad, investedSoFarOn: U1_DATE }, U1_TODAY).ok, false, `invested ${bad}`);
    assert.equal(validateGoldEntryInput({ kind: "price", occurredOn: U1_DATE, pricePerGram: bad }, U1_TODAY).ok, false, `price ${bad}`);
    assert.equal(validateGoldEntryInput({ kind: "buy", occurredOn: U1_DATE, grams: "2", totalPaid: bad }, U1_TODAY).ok, false, `paid ${bad}`);
  }
  assert.equal(validateGoldEntryInput({ kind: "price", occurredOn: U1_DATE, pricePerGram: "1,200.50" }, U1_TODAY).ok, false);
  assert.equal(validateGoldEntryInput({ kind: "buy", occurredOn: U1_DATE, grams: "2", totalPaid: "1,200.50" }, U1_TODAY).ok, false);
});

// U2 (#195, H, review 2): text that is not a correctly grouped amount is never guessed at. Fullwidth digits and commas, a
// yen sign, a leading or trailing space and an apostrophe stay as typed, so every validator refuses them.
test("U2: fullwidth, yen-signed, spaced and apostrophe amounts are returned unchanged and refused by the transaction validator", () => {
  const base = { transactionKind: "expense", currencyCode: "JPY", occurredOn: "2026-06-01", categoryId: UUID, paymentMethodId: null, idempotencyKey: UUID };
  for (const text of ["１，２００", "¥1,200", " 1,200", "1,200 ", "1'200"]) {
    assert.equal(removeGroupingSeparators(text), text, JSON.stringify(text));
    const result = validateTransactionInput({ ...base, amount: text });
    assert.equal(result.ok, false, JSON.stringify(text));
    assert.ok(result.errors.amount, JSON.stringify(text));
  }
});

test("U2: an adjustment of +1,200 is refused, an opening balance of +1,200 is accepted, and a settlement of 1,200.50 in JPY is refused", () => {
  const adjustment = validateBalanceAdjustmentInput({ accountId: UUID, amount: "+1,200", occurredOn: "2026-06-01", reason: "Counted", idempotencyKey: UUID });
  assert.equal(adjustment.ok, false);
  assert.equal(validateOpeningBalance("+1,200", "JPY"), null);
  const settlement = validateCardSettlementInput({
    amount: "1,200.50", currencyCode: "JPY", occurredOn: "2026-06-01", paymentMethodId: UUID, accountId: UUID, idempotencyKey: UUID,
  });
  assert.equal(settlement.ok, false);
});
