import assert from "node:assert/strict";
import test from "node:test";
import { buildAccountsListModel } from "../src/lib/accounts/list-model.ts";
import { buildNetWorthView, netWorthRateCurrencyCodes } from "../src/lib/tracked-assets/net-worth-view.ts";
import { convertTrackedAssets } from "../src/lib/tracked-assets/conversion.ts";
import { buildNetWorthAccounts } from "../src/lib/tracked-assets/net-worth-accounts.ts";

// Issue #135: the Accounts list model (Estimated net worth total, groups, row states). Synthetic accounts and amounts only.
// Every expected total below is written out by hand from the fixture, never read back from the code under test.

const TODAY = "2026-12-22";
const RATES = [{ currencyCode: "VND", rate: "0.006", effectiveOn: "2026-12-21" }];

const ACCOUNTS = [
  { id: "00000000-0000-4000-8000-000000000001", name: "Everyday", accountKind: "bank", currencyCode: "JPY", balance: "842310", status: "active", includeInAssets: true, asOf: "2026-12-20", openingAsOf: "2026-01-05" },
  { id: "00000000-0000-4000-8000-000000000002", name: "Wallet", accountKind: "cash", currencyCode: "JPY", balance: "18400", status: "active", includeInAssets: true, asOf: "2026-12-20", openingAsOf: "2026-01-05" },
  { id: "00000000-0000-4000-8000-000000000003", name: "Vietnam bank", accountKind: "bank", currencyCode: "VND", balance: "12000000", status: "active", includeInAssets: true, asOf: "2026-12-20", openingAsOf: "2026-02-01" },
  { id: "00000000-0000-4000-8000-000000000004", name: "Brokerage", accountKind: "investment", currencyCode: "JPY", balance: "1000000", status: "active", includeInAssets: true, asOf: "2026-12-20", openingAsOf: "2026-01-05" },
  { id: "00000000-0000-4000-8000-000000000005", name: "Brokerage 2", accountKind: "investment", currencyCode: "JPY", balance: "200000", status: "active", includeInAssets: true, asOf: "2026-12-20", openingAsOf: "2026-12-03" },
  { id: "00000000-0000-4000-8000-000000000006", name: "Joint account", accountKind: "bank", currencyCode: "JPY", balance: "350000", status: "active", includeInAssets: false, asOf: "2026-12-20", openingAsOf: "2026-03-01" },
  { id: "00000000-0000-4000-8000-000000000007", name: "Excluded fund", accountKind: "investment", currencyCode: "JPY", balance: "999999", status: "active", includeInAssets: false, asOf: "2026-12-20", openingAsOf: "2026-01-05" },
  { id: "00000000-0000-4000-8000-000000000008", name: "Old savings", accountKind: "bank", currencyCode: "JPY", balance: "120000", status: "archived", includeInAssets: false, asOf: "2026-06-30", openingAsOf: "2025-04-01" },
  { id: "00000000-0000-4000-8000-000000000009", name: "Gold 24K", accountKind: "gold", currencyCode: "JPY", balance: null, status: "active", includeInAssets: true, asOf: "2026-12-20", openingAsOf: "2026-06-01" },
];

// Investment values as the value read returns them: Brokerage valued Dec 15 (fresh), Brokerage 2 with no value, the excluded
// fund valued, gold valued at 891,000 from a price on Nov 12 (stale: more than 30 days before Dec 22).
const INVESTMENT_STATES = [
  { accountId: "00000000-0000-4000-8000-000000000004", hasValue: true, balance: "1212400", valuedOn: "2026-12-15", stale: false },
  { accountId: "00000000-0000-4000-8000-000000000005", hasValue: false, balance: null, valuedOn: null, stale: false },
  { accountId: "00000000-0000-4000-8000-000000000007", hasValue: true, balance: "999999", valuedOn: "2026-12-15", stale: false },
  { accountId: "00000000-0000-4000-8000-000000000009", hasValue: true, balance: "891000", valuedOn: "2026-11-12", stale: true },
];
const GOLD_SUMMARIES = [{ accountId: "00000000-0000-4000-8000-000000000009", gramsHeld: "60", entryCount: 4 }];

function view(overrides = {}) {
  return buildNetWorthView({
    accounts: ACCOUNTS,
    investmentStates: INVESTMENT_STATES,
    goldSummaries: GOLD_SUMMARIES,
    rates: RATES,
    today: TODAY,
    ...overrides,
  });
}

function group(model, key) {
  return model.groups.find((candidate) => candidate.key === key);
}

function row(model, name) {
  for (const candidate of model.groups.flatMap((item) => item.rows)) if (candidate.name === name) return candidate;
  throw new Error(`no row named ${name}`);
}

test("the Estimated net worth total counts only included accounts that have a value, converted once", () => {
  const netWorth = view();
  // Everyday 842,310 + Wallet 18,400 + Vietnam bank 12,000,000 × 0.006 (72,000) + Brokerage 1,212,400 + gold 891,000.
  assert.equal(netWorth.total.jpyValue, "3036110");
  assert.equal(netWorth.total.convertedCount, 5);
  // Brokerage 2 (no value yet) is included but left out; the joint account, the excluded fund and the archived account never count.
  assert.equal(netWorth.total.includedCount, 6);
  assert.ok(netWorth.notes.some((note) => note.text === "Brokerage 2: no value yet, not counted"));
});

test("the list model total is the Dashboard total: the same view and the same rules", () => {
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: view(), investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  // The Dashboard builds its total from the same inputs with the same two functions.
  const dashboard = convertTrackedAssets({
    accounts: buildNetWorthAccounts(ACCOUNTS, INVESTMENT_STATES).accounts,
    rates: RATES,
    today: TODAY,
    investmentsUnavailable: false,
  });
  assert.equal(model.netWorth.total, dashboard.total.jpyValue);
  assert.equal(model.netWorth.total, "3036110");
  assert.equal(model.netWorth.countedCount, 5);
});

test("groups: bank and cash, then investments with gold, then excluded accounts, then archived, each with its own members", () => {
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: view(), investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  assert.deepEqual(model.groups.map((item) => item.key), ["bank", "investments", "excluded", "archived"]);
  assert.deepEqual(group(model, "bank").rows.map((item) => item.name), ["Everyday", "Wallet", "Vietnam bank"]);
  assert.deepEqual(group(model, "investments").rows.map((item) => item.name), ["Brokerage", "Brokerage 2", "Gold 24K"]);
  assert.deepEqual(group(model, "excluded").rows.map((item) => item.name), ["Joint account", "Excluded fund"]);
  assert.deepEqual(group(model, "archived").rows.map((item) => item.name), ["Old savings"]);
});

test("group subtotals sum the converted members; excluded and archived groups have no subtotal", () => {
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: view(), investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  // Bank and cash: 842,310 + 18,400 + 72,000. Investments: 1,212,400 + 891,000.
  assert.equal(group(model, "bank").subtotal, "932710");
  assert.equal(group(model, "investments").subtotal, "2103400");
  assert.equal(group(model, "excluded").subtotal, null);
  assert.equal(group(model, "archived").subtotal, null);
  assert.equal(group(model, "investments").noValueCount, 1);
  assert.equal(group(model, "bank").count, 3);
  assert.equal(group(model, "excluded").count, 2);
  assert.equal(group(model, "archived").count, 1);
});

test("an excluded or archived account is never converted, even when it has a value", () => {
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: view(), investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  for (const name of ["Joint account", "Excluded fund", "Old savings"]) {
    const item = row(model, name);
    assert.equal(item.jpyValue, null, name);
    assert.equal(item.conversion, null, name);
  }
  // The excluded fund still shows its own native value, as the list always did, but says it is not in net worth.
  assert.equal(row(model, "Excluded fund").nativeAmount, "999999");
  assert.equal(row(model, "Excluded fund").excluded, true);
});

test("a missing rate excludes the row from the total, says so, and lists the exclusion for its group", () => {
  const netWorth = view({ rates: [] });
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: netWorth, investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  assert.equal(model.netWorth.total, "2964110");
  assert.equal(model.netWorth.countedCount, 4);
  const vietnam = row(model, "Vietnam bank");
  assert.equal(vietnam.conversion, "rate-missing");
  assert.equal(vietnam.jpyValue, null);
  assert.equal(vietnam.nativeAmount, "12000000");
  assert.deepEqual(model.netWorth.exclusions, [{ currencyCode: "VND", nativeAmount: "12000000", accountCount: 1 }]);
  assert.equal(group(model, "bank").subtotal, "860710");
});

test("a stale rate is still used, and its row is marked stale", () => {
  const model = buildAccountsListModel({
    accounts: ACCOUNTS,
    view: view({ rates: [{ currencyCode: "VND", rate: "0.006", effectiveOn: "2026-12-10" }] }),
    investmentStates: INVESTMENT_STATES,
    goldSummaries: GOLD_SUMMARIES,
  });
  const vietnam = row(model, "Vietnam bank");
  assert.equal(vietnam.jpyValue, "72000");
  assert.equal(vietnam.rateStale, true);
  assert.equal(model.netWorth.total, "3036110");
  assert.equal(row(model, "Everyday").rateStale, false);
});

test("a stale investment value still counts and is marked stale; the gold price line is stale too", () => {
  const states = INVESTMENT_STATES.map((state) => (state.accountId === "00000000-0000-4000-8000-000000000004"
    ? { ...state, valuedOn: "2026-11-12", stale: true }
    : state));
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: view({ investmentStates: states }), investmentStates: states, goldSummaries: GOLD_SUMMARIES });
  const brokerage = row(model, "Brokerage");
  assert.equal(brokerage.stale, true);
  assert.equal(brokerage.valueDate, "2026-11-12");
  assert.equal(model.netWorth.total, "3036110");
  assert.ok(model.netWorth.notes.some((note) => note.text === "Brokerage: value last updated Nov 12"));
  assert.equal(row(model, "Gold 24K").stale, true);
});

test("gold rows read their state: a price, no price yet, no entries yet, or value unavailable", () => {
  const priced = buildAccountsListModel({ accounts: ACCOUNTS, view: view(), investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  assert.equal(row(priced, "Gold 24K").goldState, "valued");
  assert.equal(row(priced, "Gold 24K").grams, "60");

  const noPrice = INVESTMENT_STATES.map((state) => (state.accountId === "00000000-0000-4000-8000-000000000009" ? { ...state, hasValue: false, balance: null, valuedOn: null, stale: false } : state));
  const withoutPrice = buildAccountsListModel({
    accounts: ACCOUNTS,
    view: view({ investmentStates: noPrice }),
    investmentStates: noPrice,
    goldSummaries: GOLD_SUMMARIES,
  });
  assert.equal(row(withoutPrice, "Gold 24K").goldState, "no-price");
  assert.equal(withoutPrice.netWorth.total, "2145110");

  const noEntries = buildAccountsListModel({
    accounts: ACCOUNTS,
    view: view({ investmentStates: noPrice, goldSummaries: [{ accountId: "00000000-0000-4000-8000-000000000009", gramsHeld: "0", entryCount: 0 }] }),
    investmentStates: noPrice,
    goldSummaries: [{ accountId: "00000000-0000-4000-8000-000000000009", gramsHeld: "0", entryCount: 0 }],
  });
  assert.equal(row(noEntries, "Gold 24K").goldState, "no-entries");

  const unavailable = buildAccountsListModel({ accounts: ACCOUNTS, view: view({ investmentStates: null }), investmentStates: null, goldSummaries: GOLD_SUMMARIES });
  assert.equal(row(unavailable, "Gold 24K").goldState, "unavailable");
});

test("when the investment values cannot be read, no total is shown and no investment is converted", () => {
  const netWorth = view({ investmentStates: null });
  const model = buildAccountsListModel({ accounts: ACCOUNTS, view: netWorth, investmentStates: null, goldSummaries: GOLD_SUMMARIES });
  assert.equal(model.netWorth.total, null);
  assert.equal(model.netWorth.investmentsUnavailable, true);
  assert.equal(row(model, "Brokerage").conversion, "value-unavailable");
  assert.equal(group(model, "investments").subtotal, null);
  assert.equal(group(model, "bank").subtotal, "932710");
});

test("with no counted account the total is not shown (the list says a dash, never zero)", () => {
  const onlyExcluded = ACCOUNTS.filter((account) => !account.includeInAssets || account.status === "archived");
  const netWorth = view({ accounts: onlyExcluded, investmentStates: [], goldSummaries: [] });
  const model = buildAccountsListModel({ accounts: onlyExcluded, view: netWorth, investmentStates: [], goldSummaries: [] });
  assert.equal(model.netWorth.total, null);
  assert.equal(model.netWorth.countedCount, 0);
});

test("the rates to load are the included accounts' currencies and every investment currency, once each", () => {
  assert.deepEqual(netWorthRateCurrencyCodes(ACCOUNTS, ["JPY", "JPY", "USD"]), ["JPY", "VND", "USD"]);
});

// #233: the owner's icon and colour reach the row; without them the row has none, and the total does not change.
test("a row carries the owner's icon and colour (null without them), and the net worth total does not change", () => {
  const plain = buildAccountsListModel({ accounts: ACCOUNTS, view: view(), investmentStates: INVESTMENT_STATES, goldSummaries: GOLD_SUMMARIES });
  const chosen = buildAccountsListModel({
    accounts: ACCOUNTS.map((account) => (account.name === "Everyday" ? { ...account, icon: "vault", tint: "pink" } : account)),
    view: view(),
    investmentStates: INVESTMENT_STATES,
    goldSummaries: GOLD_SUMMARIES,
  });
  const rowNamed = (model, name) => model.groups.flatMap((group) => group.rows).find((row) => row.name === name);
  assert.equal(rowNamed(chosen, "Everyday").icon, "vault");
  assert.equal(rowNamed(chosen, "Everyday").tint, "pink");
  assert.equal(rowNamed(plain, "Everyday").icon, null);
  assert.equal(rowNamed(plain, "Everyday").tint, null);
  assert.equal(chosen.netWorth.total, plain.netWorth.total);
});
