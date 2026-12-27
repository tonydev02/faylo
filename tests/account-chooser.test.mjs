import assert from "node:assert/strict";
import test from "node:test";
import { buildAccountsListModel } from "../src/lib/accounts/list-model.ts";
import { accountBalanceText, buildAccountDisplays } from "../src/lib/accounts/chooser-displays.ts";
import { paymentMethodKindLabel } from "../src/components/settings/payment-method-presentation.ts";
import { buildNetWorthView } from "../src/lib/tracked-assets/net-worth-view.ts";
import {
  accountOptions,
  chooserGroups,
  chosenOption,
  methodOptions,
  movedRow,
  typedRow,
  UNASSIGNED_OPTION,
} from "../src/lib/transactions/account-chooser.ts";

// Issue #234: the account chooser's rows, groups, keys and balances. Synthetic names only. Every expected text is written out
// by hand from the fixture, never read back from the code under test.

const TODAY = "2026-12-27";
const OPENED = "2026-10-28";

function account(overrides) {
  return {
    balance: "0",
    status: "active",
    includeInAssets: true,
    asOf: TODAY,
    openingAsOf: OPENED,
    ...overrides,
  };
}

const MAIN = account({ id: "main", name: "Main bank", accountKind: "bank", currencyCode: "JPY", balance: "250000" });
const USD = account({ id: "usd", name: "USD account", accountKind: "bank", currencyCode: "USD", balance: "3200" });
const VND = account({ id: "vnd", name: "Second bank", accountKind: "bank", currencyCode: "VND", balance: "1250000000" });
const NO_BALANCE = account({ id: "none", name: "Pending bank", accountKind: "bank", currencyCode: "JPY", balance: null });
const BROKERAGE = account({ id: "brokerage", name: "Brokerage", accountKind: "investment", currencyCode: "JPY", balance: "500000" });
const NEW_FUND = account({ id: "fund", name: "New fund", accountKind: "investment", currencyCode: "JPY", balance: "100000" });
const GOLD = account({ id: "gold", name: "Gold bars", accountKind: "gold", currencyCode: "JPY", balance: null });
const WALLET = account({ id: "wallet", name: "Wallet", accountKind: "cash", currencyCode: "JPY", balance: "15000" });

const BROKERAGE_VALUE = { accountId: "brokerage", hasValue: true, balance: "800000", valuedOn: "2026-12-22", stale: false };
const FUND_NO_VALUE = { accountId: "fund", hasValue: false, balance: null, valuedOn: null, stale: false };
const GOLD_NO_PRICE = { accountId: "gold", hasValue: false, balance: null, valuedOn: null, stale: false };
const GOLD_VALUED = { accountId: "gold", hasValue: true, balance: "148500", valuedOn: "2026-12-22", stale: false };

const ALL = [MAIN, USD, VND, NO_BALANCE, BROKERAGE, NEW_FUND, GOLD, WALLET];

function displaysFor(accounts, overrides = {}) {
  return buildAccountDisplays({
    accounts,
    appearances: null,
    investmentStates: [BROKERAGE_VALUE, FUND_NO_VALUE, GOLD_NO_PRICE],
    goldSummaries: [{ accountId: "gold", gramsHeld: "10", entryCount: 1 }],
    today: TODAY,
    ...overrides,
  });
}

test("U1: each account's balance text, in its own currency and in the Accounts list's words", () => {
  const displays = displaysFor(ALL);
  assert.equal(displays.main.balance, "¥250,000");
  assert.equal(displays.usd.balance, "$3,200.00");
  assert.equal(displays.vnd.balance, "₫1,250,000,000");
  assert.equal(displays.none.balance, "Not yet effective");
  assert.equal(displays.brokerage.balance, "¥800,000");
  assert.equal(displays.fund.balance, "No value yet");
  assert.equal(displays.gold.balance, "No price yet");
  assert.equal(displays.wallet.balance, "¥15,000");
});

test("U1: gold with a price shows its value, and gold with no entries says so", () => {
  const valued = displaysFor([GOLD], { investmentStates: [GOLD_VALUED], goldSummaries: [{ accountId: "gold", gramsHeld: "10", entryCount: 1 }] });
  assert.equal(valued.gold.balance, "¥148,500");
  const empty = displaysFor([GOLD], { investmentStates: [{ accountId: "gold", hasValue: false, balance: null, valuedOn: null, stale: false }], goldSummaries: [{ accountId: "gold", gramsHeld: "0", entryCount: 0 }] });
  assert.equal(empty.gold.balance, "No entries yet");
});

test("U2: when the investment read failed, investments and gold say Value unavailable, included or not", () => {
  const excludedFund = account({ id: "excluded", name: "Excluded fund", accountKind: "investment", currencyCode: "JPY", balance: "70000", includeInAssets: false });
  const displays = buildAccountDisplays({
    accounts: [BROKERAGE, GOLD, excludedFund, MAIN],
    appearances: null,
    investmentStates: null,
    goldSummaries: [{ accountId: "gold", gramsHeld: "10", entryCount: 1 }],
    today: TODAY,
  });
  assert.equal(displays.brokerage.balance, "Value unavailable");
  assert.equal(displays.gold.balance, "Value unavailable");
  assert.equal(displays.excluded.balance, "Value unavailable");
  assert.equal(displays.main.balance, "¥250,000");
});

test("U2: when the gold read failed, a gold account without a value says Value unavailable", () => {
  const displays = buildAccountDisplays({
    accounts: [GOLD],
    appearances: null,
    investmentStates: [GOLD_NO_PRICE],
    goldSummaries: null,
    today: TODAY,
  });
  assert.equal(displays.gold.balance, "Value unavailable");
});

test("U2: when the appearances read failed, every tile is automatic", () => {
  const displays = buildAccountDisplays({
    accounts: ALL,
    appearances: null,
    investmentStates: [BROKERAGE_VALUE, FUND_NO_VALUE, GOLD_NO_PRICE],
    goldSummaries: [],
    today: TODAY,
  });
  for (const id of ALL.map((row) => row.id)) {
    assert.equal(displays[id].icon, null);
    assert.equal(displays[id].tint, null);
  }
});

test("U2: a failed read never shows a zero the account does not have", () => {
  const displays = buildAccountDisplays({ accounts: [BROKERAGE, GOLD], appearances: null, investmentStates: null, goldSummaries: null, today: TODAY });
  for (const display of Object.values(displays)) assert.notEqual(display.balance, "¥0");
});

test("U2: accountBalanceText says Not yet effective for a bank with no balance", () => {
  const row = buildAccountsListModel({ accounts: [NO_BALANCE], view: buildNetWorthView({ accounts: [NO_BALANCE], investmentStates: [], goldSummaries: [], rates: [], today: TODAY }), investmentStates: [], goldSummaries: [] }).groups[0].rows[0];
  assert.equal(accountBalanceText(row, false), "Not yet effective");
});

test("U3: the balance text equals the Accounts list's own native amount, with no rate and with USD and VND rates", () => {
  const rates = [
    { currencyCode: "USD", rate: "150", effectiveOn: TODAY },
    { currencyCode: "VND", rate: "0.006", effectiveOn: TODAY },
  ];
  const states = [BROKERAGE_VALUE, FUND_NO_VALUE, GOLD_NO_PRICE];
  const goldSummaries = [{ accountId: "gold", gramsHeld: "10", entryCount: 1 }];
  const listFor = (usedRates) => buildAccountsListModel({
    accounts: ALL,
    view: buildNetWorthView({ accounts: ALL, investmentStates: states, goldSummaries, rates: usedRates, today: TODAY }),
    investmentStates: states,
    goldSummaries,
  });
  const withoutRates = listFor([]);
  const withRates = listFor(rates);
  const displays = displaysFor(ALL);
  for (const row of withoutRates.groups.flatMap((group) => group.rows)) {
    const other = withRates.groups.flatMap((group) => group.rows).find((candidate) => candidate.id === row.id);
    assert.equal(row.nativeAmount, other.nativeAmount, `native amount of ${row.name} does not depend on rates`);
    assert.equal(displays[row.id].balance, accountBalanceText(row, false));
  }
  assert.equal(withRates.groups.flatMap((group) => group.rows).find((row) => row.id === "usd").nativeAmount, "3200");
});

test("U4: accountOptions keeps every account, in the input's order, with its tile and balance", () => {
  const displays = displaysFor(ALL, { appearances: null });
  displays.main = { ...displays.main, icon: "landmark", tint: "blue" };
  const options = accountOptions(ALL, displays);
  assert.deepEqual(options.map((option) => option.id), ALL.map((row) => row.id));
  const main = options.find((option) => option.id === "main");
  assert.equal(main.tile.account.icon, "landmark");
  assert.equal(main.tile.account.tint, "blue");
  assert.equal(main.balance, "¥250,000");
  assert.equal(main.currencyCode, "JPY");
  assert.equal(main.disabledReason, null);
});

test("U5: methodOptions offers Unassigned first and one row per method, with the empty id", () => {
  const methods = [
    { id: "m-debit", name: "Everyday debit", methodKind: "debit_card", linkedAccountId: "main", accountName: "Main bank", accountCurrency: "JPY", accountKind: "bank" },
    { id: "m-card", name: "Everyday card", methodKind: "credit_card", linkedAccountId: null, accountName: null, accountCurrency: null, accountKind: null },
    { id: "m-salary", name: "Salary transfer", methodKind: "bank_transfer", linkedAccountId: "main", accountName: "Main bank", accountCurrency: "JPY", accountKind: "bank" },
    { id: "m-debit2", name: "Debit card", methodKind: "debit_card", linkedAccountId: "usd", accountName: "USD account", accountCurrency: "USD", accountKind: "bank" },
  ];
  const displays = displaysFor(ALL);
  const options = methodOptions(methods, displays);
  assert.equal(options[0], UNASSIGNED_OPTION);
  assert.deepEqual(new Set(options.map((option) => option.id)), new Set(["", ...methods.map((method) => method.id)]));
  assert.equal(options.length, methods.length + 1);
});

test("U5: the methods of one account stand together, in the order the account first appears", () => {
  const methods = [
    { id: "m-debit", name: "Everyday debit", methodKind: "debit_card", linkedAccountId: "main", accountName: "Main bank", accountCurrency: "JPY", accountKind: "bank" },
    { id: "m-card", name: "Everyday card", methodKind: "credit_card", linkedAccountId: null, accountName: null, accountCurrency: null, accountKind: null },
    { id: "m-salary", name: "Salary transfer", methodKind: "bank_transfer", linkedAccountId: "main", accountName: "Main bank", accountCurrency: "JPY", accountKind: "bank" },
    { id: "m-debit2", name: "Debit card", methodKind: "debit_card", linkedAccountId: "usd", accountName: "USD account", accountCurrency: "USD", accountKind: "bank" },
  ];
  const ids = methodOptions(methods, displaysFor(ALL)).map((option) => option.id);
  assert.deepEqual(ids, ["", "m-debit", "m-salary", "m-card", "m-debit2"]);
});

test("U5: a card has no currency and a card icon; a method line reads its name, then its type", () => {
  const methods = [
    { id: "m-card", name: "Everyday card", methodKind: "credit_card", linkedAccountId: null, accountName: null, accountCurrency: null, accountKind: null },
    { id: "m-debit", name: "Everyday debit", methodKind: "debit_card", linkedAccountId: "main", accountName: "Main bank", accountCurrency: "JPY", accountKind: "bank" },
    { id: "m-debit2", name: "Debit card", methodKind: "debit_card", linkedAccountId: "usd", accountName: "USD account", accountCurrency: "USD", accountKind: "bank" },
  ];
  const options = methodOptions(methods, displaysFor(ALL));
  const card = options.find((option) => option.id === "m-card");
  assert.equal(card.currencyCode, null);
  assert.equal(card.tile.icon, "card");
  assert.equal(card.detail, "Credit card");
  assert.equal(options.find((option) => option.id === "m-debit").detail, "Everyday debit · Debit card");
  assert.equal(options.find((option) => option.id === "m-debit2").detail, "Debit card");
});

test("U6: groups come in the order null, Bank, Cash, Investment, Gold, Credit cards, and an empty group is left out", () => {
  const rows = [
    { id: "g", group: "gold" },
    { id: "b", group: "bank" },
    { id: "c", group: "card" },
    { id: "u", group: null },
    { id: "i", group: "investment" },
  ].map((row) => ({ ...UNASSIGNED_OPTION, ...row, name: row.id, disabledReason: null }));
  const groups = chooserGroups(rows);
  assert.deepEqual(groups.map((group) => group.key), [null, "bank", "investment", "gold", "card"]);
  assert.deepEqual(groups.map((group) => group.heading), [null, "Bank", "Investment", "Gold", "Credit cards"]);
  assert.equal(chooserGroups([]).length, 0);
});

test("U6: a cash group reads Cash", () => {
  const groups = chooserGroups([{ ...UNASSIGNED_OPTION, id: "w", name: "Wallet", group: "cash", disabledReason: null }]);
  assert.deepEqual(groups.map((group) => group.heading), ["Cash"]);
});

test("U7: chosenOption finds a known id; an unknown id is Unassigned when offered, else null", () => {
  const rows = [UNASSIGNED_OPTION, { ...UNASSIGNED_OPTION, id: "main", name: "Main bank", group: "bank" }];
  assert.equal(chosenOption(rows, "main").name, "Main bank");
  assert.equal(chosenOption(rows, "missing").id, "");
  assert.equal(chosenOption(rows.slice(1), "missing"), null);
});

const ROWS = [
  { id: "a", name: "Alpha", detail: null, disabledReason: null },
  { id: "b", name: "Beta", detail: null, disabledReason: "Chosen in From" },
  { id: "c", name: "Gamma", detail: null, disabledReason: null },
  { id: "d", name: "Delta", detail: null, disabledReason: null },
];

test("U8: the ends stop, and a greyed row is skipped by all four movement keys", () => {
  assert.equal(movedRow(ROWS, "a", "ArrowDown"), "c");
  assert.equal(movedRow(ROWS, "c", "ArrowUp"), "a");
  assert.equal(movedRow(ROWS, "d", "ArrowDown"), "d");
  assert.equal(movedRow(ROWS, "a", "ArrowUp"), "a");
  assert.equal(movedRow(ROWS, "c", "Home"), "a");
  assert.equal(movedRow(ROWS, "a", "End"), "d");
});

test("U8: with no mark, Down and Up go to the first row", () => {
  assert.equal(movedRow(ROWS, null, "ArrowDown"), "a");
  assert.equal(movedRow(ROWS, null, "ArrowUp"), "a");
});

test("U8: Page Down and Page Up move ten usable rows and stop at the ends", () => {
  const twelve = Array.from({ length: 12 }, (_, index) => ({ id: `r${index + 1}`, name: `Row ${index + 1}`, detail: null, disabledReason: null }));
  assert.equal(movedRow(twelve, "r1", "PageDown"), "r11");
  assert.equal(movedRow(twelve, "r11", "PageDown"), "r12");
  assert.equal(movedRow(twelve, "r12", "PageUp"), "r2");
  assert.equal(movedRow(twelve, "r2", "PageUp"), "r1");
});

test("U8: when every row is greyed, a movement gives null; a letter is not a movement", () => {
  const greyed = ROWS.map((row) => ({ ...row, disabledReason: "Chosen in From" }));
  assert.equal(movedRow(greyed, null, "ArrowDown"), null);
  assert.equal(movedRow(ROWS, "a", "a"), undefined);
});

const NAMED = [
  { id: "wallet", name: "Wallet", detail: "Pocket cash · Cash", disabledReason: null },
  { id: "savings", name: "Savings", detail: null, disabledReason: null },
  { id: "second", name: "Second bank", detail: null, disabledReason: null },
  { id: "shared", name: "Shared savings", detail: null, disabledReason: null },
  { id: "main", name: "Main bank", detail: null, disabledReason: null },
  { id: "travel", name: "Travel card", detail: "Everyday debit · Debit card", disabledReason: null },
];

test("U9: letters jump by the start of the name", () => {
  assert.equal(typedRow(NAMED, null, "wa"), "wallet");
  assert.equal(typedRow(NAMED, null, "main b"), "main");
});

test("U9: one letter pressed after a pause goes to the next match after the marked row", () => {
  assert.equal(typedRow(NAMED, "savings", "s"), "second");
  assert.equal(typedRow(NAMED, "shared", "s"), "savings");
  assert.equal(typedRow(NAMED, "second", "se"), "second");
  assert.equal(typedRow(NAMED, "second", "sa"), "savings");
});

test("U9: one letter typed again goes to the next match, and wraps", () => {
  const first = typedRow(NAMED, null, "s");
  assert.equal(first, "savings");
  const second = typedRow(NAMED, first, "ss");
  assert.equal(second, "second");
  const third = typedRow(NAMED, second, "sss");
  assert.equal(third, "shared");
  assert.equal(typedRow(NAMED, third, "ssss"), "savings");
});

test("U9: a letter with no name match finds the line under a name, and a greyed row is never found", () => {
  assert.equal(typedRow(NAMED, null, "every"), "travel");
  const greyed = NAMED.map((row) => (row.id === "wallet" ? { ...row, disabledReason: "Chosen in From" } : row));
  assert.equal(typedRow(greyed, null, "wa"), null);
  assert.equal(typedRow(NAMED, null, "zz"), null);
});

test("U10: the type word of every payment method equals the Settings label", () => {
  for (const kind of ["cash", "debit_card", "credit_card", "bank_transfer", "other"]) {
    // Row 0 is Unassigned; the method is row 1. A linked method reads "name · type", a method named like its type reads the type.
    const linked = { linkedAccountId: "main", accountName: "Main bank", accountCurrency: "JPY", accountKind: "bank" };
    const [, option] = methodOptions([{ id: `m-${kind}`, name: "Test method", methodKind: kind, ...linked }], displaysFor(ALL));
    assert.equal(option.detail, `Test method · ${paymentMethodKindLabel(kind)}`);
    const [, named] = methodOptions([{ id: `n-${kind}`, name: paymentMethodKindLabel(kind), methodKind: kind, ...linked }], displaysFor(ALL));
    assert.equal(named.detail, paymentMethodKindLabel(kind));
    // A method with no account reads only its type: the type word itself.
    const [, unlinked] = methodOptions([{ id: `u-${kind}`, name: "Test method", methodKind: kind, linkedAccountId: null, accountName: null, accountCurrency: null, accountKind: null }], {});
    assert.equal(unlinked.detail, paymentMethodKindLabel(kind));
  }
});
