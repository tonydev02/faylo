import assert from "node:assert/strict";
import test from "node:test";
import { transactionListRow } from "../src/lib/transactions/list-rows.ts";

const TODAY = "2026-12-22";
const ASOF = "2026-12-22T12:00:00Z";
const base = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "expense",
  occurredAt: "2026-12-22T00:00:00Z",
  occurredOn: "2026-12-22",
  amount: "620",
  currencyCode: "JPY",
  categoryId: "22222222-2222-4222-8222-222222222222",
  categoryName: "Coffee",
  paymentMethodId: null,
  paymentMethodName: "Cash",
  paymentMethodKind: "cash",
  fundingAccountId: null,
  fundingAccountName: "Main account",
  fundingStatus: "funded",
  status: "posted",
  merchant: "Morning coffee",
  note: null,
  source: "manual",
  adjustmentReason: null,
  accountMovements: [],
  voidReason: null,
  voidedAt: null,
  voidedBy: null,
  recordedAt: "2026-12-22T00:00:00Z",
  correctedFromTransactionId: null,
  correctedByTransactionId: null,
  correctionReason: null,
  totalCount: 1,
  reportingFx: null,
  reportingFxHistory: [],
};
const row = (overrides = {}, category = { name: "Coffee", icon: null, parentName: "Dining out" }) =>
  transactionListRow({ ...base, ...overrides }, { href: "/transactions?selected=x", today: TODAY, asOf: ASOF, category });

test("the native amount is the primary line and a JPY reference is the muted second line", () => {
  const usd = row({
    currencyCode: "USD",
    amount: "48.00",
    kind: "expense",
    reportingFx: { status: "resolved", convertedAmountJpy: "7268", rateToJpy: "151.42" },
  });
  assert.equal(usd.primary, "−$48.00");
  assert.equal(usd.secondary, "≈ ¥7,268");
  assert.equal(usd.marker, null);
});

test("a JPY row has no second line", () => {
  const jpy = row();
  assert.equal(jpy.primary, "−¥620");
  assert.equal(jpy.secondary, null);
});

test("a category row carries its path, its icon and tint, and the account as its second text line", () => {
  const coffee = row();
  assert.equal(coffee.category, "Dining out › Coffee");
  // The payment method stays in the details; the list names the account only (#131 mockup).
  assert.equal(coffee.account, "Main account");
  assert.equal(coffee.tile.kind, "category");
  assert.equal(coffee.tile.icon, "cup");
  assert.equal(coffee.tile.tint, "teal");
});

// #199: a colour the owner chose shows on the row's tile; without one the icon's fixed colour does.
test("a row's tile takes the category's stored colour, else the colour of its icon", () => {
  const stored = row({}, { name: "Coffee", icon: "cup", tint: "pink", parentName: "Dining out" });
  assert.equal(stored.tile.tint, "pink");
  const fixed = row({}, { name: "Coffee", icon: "cup", tint: null, parentName: "Dining out" });
  assert.equal(fixed.tile.tint, "teal");
});

test("a missing conversion reads Rate missing with no second line; a future date reads Rate pending (#195, P-029)", () => {
  const missing = row({ currencyCode: "USD", amount: "48.00", reportingFx: null, occurredOn: "2026-12-20" });
  assert.equal(missing.secondary, null);
  assert.deepEqual(missing.marker, { text: "Rate missing", tone: "amber" });
  const pending = row({ currencyCode: "USD", amount: "210.00", reportingFx: null, occurredOn: "2026-12-23" });
  assert.deepEqual(pending.marker, { text: "Rate pending", tone: "amber" });
});

test("an unavailable lookup reads unavailable", () => {
  const unavailable = row({ currencyCode: "VND", amount: "120000", reportingFx: { status: "unavailable" } });
  assert.deepEqual(unavailable.marker, { text: "No rate available", tone: "amber" });
});

test("a correction row says it replaces a voided entry; a voided row says so and marks corrected", () => {
  const correction = row({ correctedFromTransactionId: "33333333-3333-4333-8333-333333333333" });
  assert.deepEqual(correction.marker, { text: "Correction · replaces a voided entry", tone: "muted" });
  const voided = row({ status: "voided", correctedByTransactionId: "44444444-4444-4444-8444-444444444444" });
  assert.equal(voided.voided, true);
  assert.deepEqual(voided.marker, { text: "Voided · corrected", tone: "muted" });
  assert.equal(row({ status: "voided" }).marker.text, "Voided");
});

test("income is green only while posted; the amount carries a plus sign", () => {
  const salary = row({ kind: "income", amount: "412000", categoryName: "Salary", merchant: null });
  assert.equal(salary.income, true);
  assert.equal(salary.primary, "+¥412,000");
  assert.equal(row({ kind: "income", status: "voided" }).income, false);
});

test("a transfer shows the sent amount first and the received amount second", () => {
  const transfer = transactionListRow({
    ...base,
    kind: "transfer",
    amount: null,
    currencyCode: null,
    categoryId: null,
    categoryName: "Transfer",
    accountMovements: [
      { accountId: "a", accountName: "Main account", amount: "-30000", currencyCode: "JPY", recordedAt: "x" },
      { accountId: "b", accountName: "USD account", amount: "200.00", currencyCode: "USD", recordedAt: "x" },
    ],
  }, { href: "/h", today: TODAY, asOf: ASOF, category: null });
  assert.equal(transfer.title, "Main account → USD account");
  assert.equal(transfer.primary, "−¥30,000");
  assert.equal(transfer.secondary, "Received +$200.00");
  assert.equal(transfer.account, "Own-account transfer");
  assert.deepEqual(transfer.tile, { kind: "event", name: "transfer" });
  assert.equal(transfer.category, null);
});

test("the list's second line names the account, with the mockup's labels for unassigned and credit card rows", () => {
  assert.equal(row({ fundingStatus: "unassigned", fundingAccountName: null, paymentMethodName: null }).account, "Unassigned · reconcile");
  assert.equal(row({ fundingStatus: "credit_card", fundingAccountName: null, paymentMethodName: "Everyday card" }).account, "Credit card · no card balance tracked");
  assert.equal(row({ fundingAccountName: "USD account", paymentMethodName: "USD everyday" }).account, "USD account");
});

test("a card settlement and a balance adjustment use their own event tiles and signs", () => {
  const settlement = row({ kind: "card_settlement", amount: "45000", categoryId: null, categoryName: "Card settlement", fundingAccountName: "Main account", paymentMethodName: "Credit card" }, null);
  assert.equal(settlement.primary, "−¥45,000");
  assert.deepEqual(settlement.tile, { kind: "event", name: "cardcheck" });
  assert.equal(settlement.account, "Paid from Main account · Credit card");
  const adjustment = row({ kind: "balance_adjustment", amount: "5000", categoryId: null, categoryName: "Balance adjustment", accountMovements: [{ accountId: "a", accountName: "Main account", amount: "5000", currencyCode: "JPY", recordedAt: "x" }] }, null);
  assert.equal(adjustment.primary, "+¥5,000");
  assert.deepEqual(adjustment.tile, { kind: "event", name: "sliders" });
});

test("an uncategorized row falls back to the neutral tag icon", () => {
  const plain = row({ categoryId: null, categoryName: "Uncategorized" }, null);
  assert.equal(plain.tile.kind, "category");
  assert.equal(plain.tile.icon, "tag");
  assert.equal(plain.tile.tint, "neutral");
});

test("a posted row dated after the moment it is read is upcoming, and a voided one never is (#231)", () => {
  assert.equal(row({ occurredAt: "2026-12-30T00:00:00Z", occurredOn: "2026-12-30" }).upcoming, true);
  assert.equal(row({ occurredAt: ASOF }).upcoming, false, "at exactly the moment it is read");
  assert.equal(row({ status: "voided", occurredAt: "2026-12-30T00:00:00Z", occurredOn: "2026-12-30" }).upcoming, false);
});

test("a future foreign row is upcoming and reads Rate pending (#231)", () => {
  const usd = row({ currencyCode: "USD", amount: "48.00", reportingFx: null, occurredAt: "2027-01-05T00:00:00Z", occurredOn: "2027-01-05" });
  assert.equal(usd.upcoming, true);
  assert.deepEqual(usd.marker, { text: "Rate pending", tone: "amber" });
});
