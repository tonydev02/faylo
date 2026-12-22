import assert from "node:assert/strict";
import test from "node:test";
import { buildTrackedAssetLine, parseInvestmentDailyBalanceRows } from "../src/lib/tracked-assets/balance-line.ts";
import { buildNetWorthAccounts } from "../src/lib/tracked-assets/net-worth-accounts.ts";
import { convertTrackedAssets } from "../src/lib/tracked-assets/conversion.ts";
import {
  firstOversellDate,
  formatGrams,
  gramsHeldOn,
  gramsToMilligrams,
  goldPriceIsStale,
  latestPriceOn,
  latestPriceUpdate,
  milligramsToGrams,
  startingHoldingProblem,
} from "../src/lib/gold/ledger.ts";
import { validateGoldEntryInput } from "../src/lib/gold/validation.ts";
import { readFileSync } from "node:fs";
import { goldGramsLabel, goldHasEntries, goldInspectorSections, goldPaidText, goldRowDisplay, goldRowState, startingSaveMessage } from "../src/lib/gold/summary.ts";
import { findInvestmentState } from "../src/lib/investments/account-lookup.ts";
import { buildAccountTableGroups } from "../src/lib/tracked-assets/account-table.ts";

// Issue #110: gold accounts. Synthetic accounts, grams and yen only. Expected values come from the issue's sample and
// the stated rules, not from re-running the code under test.
const TODAY = "2026-12-22";
const RATES = [{ currencyCode: "USD", rate: "150", effectiveOn: TODAY }];
const GOLD = "55555555-5555-4555-8555-555555555555";
const GOLD_18K = "66666666-6666-4666-8666-666666666666";
const BANK = "11111111-1111-4111-8111-111111111111";

const entry = (id, kind, occurredOn, fields = {}) => ({
  id,
  kind,
  occurredOn,
  grams: null,
  pricePerGram: null,
  totalPaid: null,
  updatedAt: "2026-12-01T00:00:00Z",
  ...fields,
});

// The issue's sample: 50 g starting, 20 g buy, 10 g sell, price 14,850 per gram.
const SAMPLE = [
  entry("e1", "starting", "2026-09-01", { grams: "50", totalPaid: "550000" }),
  entry("e2", "buy", "2026-10-20", { grams: "20", totalPaid: "290000" }),
  entry("e3", "sell", "2026-11-30", { grams: "10" }),
  entry("e4", "price", "2026-12-01", { pricePerGram: "14850" }),
];

test("grams are exact: text to whole milligrams and back, without binary floating point", () => {
  assert.equal(gramsToMilligrams("50"), BigInt(50000));
  assert.equal(gramsToMilligrams("0.125"), BigInt(125));
  assert.equal(gramsToMilligrams("1.5"), BigInt(1500));
  assert.equal(milligramsToGrams(BigInt(60000)), "60");
  assert.equal(milligramsToGrams(BigInt(1500)), "1.5");
  assert.equal(milligramsToGrams(BigInt(125)), "0.125");
  assert.equal(formatGrams("20.000"), "20");
  // 0.1 + 0.2 is not exactly 0.3 in binary floating point; the milligram sum is exact.
  assert.equal(milligramsToGrams(gramsToMilligrams("0.1") + gramsToMilligrams("0.2")), "0.3");
});

test("the sample holds 60 g on the price date, which is the 891,000 yen value the database must return", () => {
  assert.equal(milligramsToGrams(gramsHeldOn(SAMPLE, "2026-12-01")), "60");
  assert.equal(milligramsToGrams(gramsHeldOn(SAMPLE, "2026-11-29")), "70");
  assert.equal(milligramsToGrams(gramsHeldOn(SAMPLE, "2026-08-31")), "0");
  assert.equal(latestPriceOn(SAMPLE, "2026-11-30"), null, "no price yet means no value");
  assert.equal(latestPriceOn(SAMPLE, "2026-12-01").pricePerGram, "14850");
});

test("staleness comes from price updates only: buys and sells never make a price current", () => {
  // Price on 2026-11-01, a buy on 2026-12-20: 51 days since the price, so stale, even though the buy is recent.
  const withBuy = [entry("p", "price", "2026-11-01", { pricePerGram: "14000" }), entry("b", "buy", "2026-12-20", { grams: "1" })];
  assert.equal(goldPriceIsStale(withBuy, TODAY), true);
  // A sell does not refresh the price either.
  const withSell = [entry("p", "price", "2026-11-01", { pricePerGram: "14000" }), entry("s", "sell", "2026-12-21", { grams: "0.5" })];
  assert.equal(goldPriceIsStale(withSell, TODAY), true);
  // Exactly 30 days is still current; 31 days is stale.
  assert.equal(goldPriceIsStale([entry("p", "price", "2026-11-22", { pricePerGram: "14000" })], TODAY), false);
  assert.equal(goldPriceIsStale([entry("p", "price", "2026-11-21", { pricePerGram: "14000" })], TODAY), true);
  // A newer price of any date counts: the latest price is the one that matters.
  const refreshed = [entry("old", "price", "2026-10-01", { pricePerGram: "13000" }), entry("new", "price", "2026-12-15", { pricePerGram: "14850" })];
  assert.equal(latestPriceUpdate(refreshed).id, "new");
  assert.equal(goldPriceIsStale(refreshed, TODAY), false);
  // No price update at all has no value and is not marked stale.
  assert.equal(goldPriceIsStale([entry("s", "starting", "2026-09-01", { grams: "5", totalPaid: "1" })], TODAY), false);
});

test("an oversell is found on the date it happens; same-day buys count before a same-day sell", () => {
  const oversold = [...SAMPLE, entry("s2", "sell", "2026-12-03", { grams: "61" })];
  assert.equal(firstOversellDate(oversold), "2026-12-03");
  const exact = [...SAMPLE, entry("s2", "sell", "2026-12-03", { grams: "60" })];
  assert.equal(firstOversellDate(exact), null, "selling every gram held is allowed");
  // A starting holding and a sell on the same date: the holding was there that day.
  const sameDay = [entry("st", "starting", "2026-09-01", { grams: "2" }), entry("sl", "sell", "2026-09-01", { grams: "2" })];
  assert.equal(firstOversellDate(sameDay), null);
  // Deleting the earlier buy from the sample leaves a sell of 10 g on a 50 g holding: fine, but a 60 g sell is not.
  const withoutBuy = SAMPLE.filter((item) => item.id !== "e2");
  assert.equal(firstOversellDate(withoutBuy), null);
  assert.equal(firstOversellDate([...withoutBuy, entry("s3", "sell", "2026-12-02", { grams: "45" })]), "2026-12-02");
});

test("the starting holding is the earliest entry: a buy, sell or price dated before it, or moving it after one, is refused", () => {
  // The sample is valid: every entry is on or after the starting holding (2026-09-01).
  assert.equal(startingHoldingProblem(SAMPLE), null);
  // A same-day entry is allowed: only a date strictly before the starting holding is refused.
  assert.equal(startingHoldingProblem([...SAMPLE, entry("b0", "buy", "2026-09-01", { grams: "1", totalPaid: "1000" })]), null);
  // A buy dated before the starting holding.
  assert.deepEqual(
    startingHoldingProblem([...SAMPLE, entry("b0", "buy", "2026-08-31", { grams: "1", totalPaid: "1000" })]),
    { kind: "before-start", startingOn: "2026-09-01" },
  );
  // A price update before the starting holding.
  assert.deepEqual(
    startingHoldingProblem([...SAMPLE, entry("p0", "price", "2026-08-15", { pricePerGram: "14000" })]),
    { kind: "before-start", startingOn: "2026-09-01" },
  );
  // Moving the starting holding to 2026-10-25, after the 2026-10-20 buy, is refused.
  const moved = SAMPLE.map((item) => (item.id === "e1" ? { ...item, occurredOn: "2026-10-25" } : item));
  assert.deepEqual(startingHoldingProblem(moved), { kind: "before-start", startingOn: "2026-10-25" });
  // Deleting the starting holding while other entries exist is refused.
  assert.deepEqual(startingHoldingProblem(SAMPLE.filter((item) => item.id !== "e1")), { kind: "missing" });
  // A starting holding on its own can be deleted: nothing is left that it must come before.
  assert.equal(startingHoldingProblem([]), null);
  assert.equal(startingHoldingProblem([SAMPLE[0]]), null);
});

test("form input: exact grams, whole yen, no future dates, and a sell has no total paid", () => {
  const today = "2026-12-22";
  const ok = validateGoldEntryInput({ kind: "buy", occurredOn: "2026-12-20", grams: "20", totalPaid: "290,000" }, today);
  assert.deepEqual(ok, { ok: true, value: { kind: "buy", occurredOn: "2026-12-20", grams: "20", pricePerGram: null, totalPaid: "290000" } });

  const blankPaid = validateGoldEntryInput({ kind: "starting", occurredOn: "2026-09-01", grams: "50", totalPaid: "" }, today);
  assert.equal(blankPaid.value.totalPaid, null);

  const sell = validateGoldEntryInput({ kind: "sell", occurredOn: "2026-11-30", grams: "10", totalPaid: "5000" }, today);
  assert.equal(sell.value.totalPaid, null, "a sell ignores any total paid");

  const price = validateGoldEntryInput({ kind: "price", occurredOn: "2026-12-01", pricePerGram: "14,850" }, today);
  assert.deepEqual(price.value, { kind: "price", occurredOn: "2026-12-01", grams: null, pricePerGram: "14850", totalPaid: null });

  assert.ok(validateGoldEntryInput({ kind: "buy", occurredOn: "2026-12-20", grams: "1.2345" }, today).errors.grams);
  assert.ok(validateGoldEntryInput({ kind: "buy", occurredOn: "2026-12-20", grams: "0" }, today).errors.grams);
  assert.ok(validateGoldEntryInput({ kind: "buy", occurredOn: "2026-12-20", grams: "-1" }, today).errors.grams);
  assert.ok(validateGoldEntryInput({ kind: "buy", occurredOn: "2026-12-20", grams: "1", totalPaid: "1000.5" }, today).errors.totalPaid);
  assert.ok(validateGoldEntryInput({ kind: "price", occurredOn: "2026-12-01", pricePerGram: "14850.5" }, today).errors.pricePerGram);
  assert.ok(validateGoldEntryInput({ kind: "buy", occurredOn: "2026-12-23", grams: "1" }, today).errors.occurredOn);
  assert.ok(validateGoldEntryInput({ kind: "buy", occurredOn: "2026-02-30", grams: "1" }, today).errors.occurredOn);
});

test("a gold account joins Estimated net worth as a valued account, with its own note wording", () => {
  const setup = [
    { id: GOLD, name: "Gold 24K", accountKind: "gold", currencyCode: "JPY", balance: "0", status: "active", includeInAssets: true, hasEntries: true },
    { id: GOLD_18K, name: "Gold 18K", accountKind: "gold", currencyCode: "JPY", balance: "0", status: "active", includeInAssets: true, hasEntries: false },
    { id: BANK, name: "Everyday", accountKind: "bank", currencyCode: "JPY", balance: "425000", status: "active", includeInAssets: true },
  ];
  const values = [
    { accountId: GOLD, hasValue: true, balance: "891000", valuedOn: "2026-11-12", stale: true },
    { accountId: GOLD_18K, hasValue: false, balance: null, valuedOn: null, stale: false },
  ];
  const built = buildNetWorthAccounts(setup, values);
  assert.equal(built.investmentsUnavailable, false);
  const gold = built.accounts.find((account) => account.id === GOLD);
  assert.equal(gold.accountKind, "investment", "gold sits in the Investments group");
  assert.equal(gold.isGold, true);
  assert.equal(gold.balance, "891000");

  const view = convertTrackedAssets({ accounts: built.accounts, rates: RATES, today: TODAY, investmentsUnavailable: false });
  assert.equal(view.total.jpyValue, "1316000", "gold counts in the total with the bank balance");
  assert.equal(view.groups.find((group) => group.kind === "investment").jpyValue, "891000");
  assert.equal(view.accounts.find((account) => account.id === GOLD).isGold, true);
  assert.equal(view.notes.length, 2);
  assert.equal(view.notes.find((note) => note.accountId === GOLD_18K).text, "Gold 18K: no entries yet, not counted");
  assert.equal(view.notes.find((note) => note.accountId === GOLD).text, "Gold 24K: price last updated Nov 12 (stale)");
});

test("a gold account with entries but no price says no price yet, and is not counted", () => {
  const setup = [{ id: GOLD_18K, name: "Gold 18K", accountKind: "gold", currencyCode: "JPY", balance: "0", status: "active", includeInAssets: true, hasEntries: true }];
  const built = buildNetWorthAccounts(setup, [{ accountId: GOLD_18K, hasValue: false, balance: null, valuedOn: null, stale: false }]);
  const view = convertTrackedAssets({ accounts: built.accounts, rates: RATES, today: TODAY, investmentsUnavailable: false });
  // Nothing converts, so no total is shown (never a silent zero); the gold account is listed as no value.
  assert.equal(view.total.jpyValue, null);
  assert.equal(view.accounts.find((account) => account.id === GOLD_18K).status, "no-value");
  assert.equal(view.notes[0].text, "Gold 18K: no price yet, not counted");
});

test("the line steps on price days and sell days, and not on a transfer into the account", () => {
  // Daily rows as investment_account_daily_balances returns them. The gold account joins on 2026-12-01 at 60 g x 14,850 =
  // 891,000. A 10 g sell on 2026-12-03 leaves 50 g, so the value steps to 742,500. A transfer on 2026-12-05 adds nothing to
  // the gold value, so that day does not step. A price update of 15,000 on 2026-12-06 gives 50 g x 15,000 = 750,000.
  const row = (balanceDate, balance) => ({ account_id: GOLD, currency_code: "JPY", joined_on: "2026-12-01", joining_balance: "891000", balance_date: balanceDate, balance });
  const rows = parseInvestmentDailyBalanceRows([
    row("2026-12-01", "891000"),
    row("2026-12-02", "891000"),
    row("2026-12-03", "742500"),
    row("2026-12-04", "742500"),
    row("2026-12-05", "742500"),
    row("2026-12-06", "750000"),
  ]);
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: "2026-12-06", days: 7 });
  const valueOn = (date) => line.points.find((point) => point.date === date).jpyValue;
  assert.equal(valueOn("2026-12-02"), "891000");
  assert.equal(valueOn("2026-12-03"), "742500", "a sell day steps the line");
  assert.equal(valueOn("2026-12-05"), "742500", "the transfer day does not step the line");
  assert.equal(valueOn("2026-12-06"), "750000", "a price day steps the line");
  assert.deepEqual(line.added, [{ accountId: GOLD, date: "2026-12-01", jpyValue: "891000" }]);
  // The change leaves out the joining value of 891,000: 750,000 - 0 - 891,000.
  assert.equal(line.change.jpy, "-141000", "the joining value is left out of the change; the sell and the price step count");
});

test("a gold account with no price is left out of the line", () => {
  const rows = parseInvestmentDailyBalanceRows([]);
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: "2026-12-06", days: 7 });
  assert.deepEqual(line.added, []);
  assert.equal(line.points.find((point) => point.date === "2026-12-06")?.jpyValue ?? "0", "0");
});

test("bank rows are unaffected by a gold account in the same view", () => {
  const setup = [{ id: BANK, name: "Everyday", accountKind: "bank", currencyCode: "JPY", balance: "1000", status: "active", includeInAssets: true }];
  const built = buildNetWorthAccounts(setup, []);
  assert.equal(built.accounts[0].isGold, undefined);
  assert.equal(built.accounts[0].accountKind, "bank");
});

// Issue #110 review items 4 to 6: the list, the Dashboard and the notes read grams and the entry count per account, not every
// entry. A failed read is never reported as "no entries yet".
test("gold summaries: the note says no price yet when entries exist, and never no entries yet when the read failed", () => {
  const summaries = [
    { accountId: GOLD, gramsHeld: "60.000", entryCount: 4 },
    { accountId: GOLD_18K, gramsHeld: "0", entryCount: 0 },
  ];
  assert.equal(goldHasEntries(summaries, GOLD), true);
  assert.equal(goldHasEntries(summaries, GOLD_18K), false);
  assert.equal(goldHasEntries(null, GOLD_18K), true, "a failed read counts as having entries");

  // A gold account with entries but no price: the note says no price yet.
  const built = buildNetWorthAccounts(
    [{ id: GOLD_18K, name: "Gold 18K", accountKind: "gold", currencyCode: "JPY", balance: "0", status: "active", includeInAssets: true, hasEntries: goldHasEntries(null, GOLD_18K) }],
    [{ accountId: GOLD_18K, hasValue: false, balance: null, valuedOn: null, stale: false }],
  );
  const view = convertTrackedAssets({ accounts: built.accounts, rates: RATES, today: TODAY, investmentsUnavailable: false });
  assert.equal(view.notes[0].text, "Gold 18K: no price yet, not counted");
});

test("gold summaries: grams read as the list and the Dashboard show them, and the row state follows the entries and the price", () => {
  assert.equal(goldGramsLabel("60.000"), "60 g");
  assert.equal(goldGramsLabel("1.500"), "1.5 g");
  assert.equal(goldGramsLabel("0"), "0 g");
  assert.equal(goldRowState(true, true), "valued");
  assert.equal(goldRowState(false, true), "no-price");
  assert.equal(goldRowState(false, false), "no-entries");
  // Grams flow into the Dashboard account rows, so the holdings cell can show grams instead of yen.
  const setup = [{ id: GOLD, name: "Gold 24K", accountKind: "gold", currencyCode: "JPY", balance: "0", status: "active", includeInAssets: true, hasEntries: true, grams: "60.000" }];
  const built = buildNetWorthAccounts(setup, [{ accountId: GOLD, hasValue: true, balance: "891000", valuedOn: "2026-11-12", stale: true }]);
  assert.equal(built.accounts[0].grams, "60.000");
  const view = convertTrackedAssets({ accounts: built.accounts, rates: RATES, today: TODAY, investmentsUnavailable: false });
  const rows = buildAccountTableGroups(view).find((group) => group.kind === "investment").rows;
  assert.equal(rows[0].grams, "60.000");
  assert.equal(rows[0].isGold, true);
});

// Issue #110 review item 12: the investment valuation actions find only investment accounts. A gold account id is refused
// by them, and the gold actions have their own guard.
test("investment actions find only investment accounts, never a gold account", () => {
  const states = [
    { accountId: BANK, accountKind: "investment", status: "active" },
    { accountId: GOLD, accountKind: "gold", status: "active" },
  ];
  assert.equal(findInvestmentState(states, BANK).accountId, BANK);
  assert.equal(findInvestmentState(states, GOLD), null);
  assert.equal(findInvestmentState(states, "77777777-7777-4777-8777-777777777777"), null);
});

// Issue #110 review item 3: the Entries list shows what was paid for a starting holding or a buy, or that no total was paid.
test("entries list: a starting holding or buy shows its total paid, or says no total paid", () => {
  assert.equal(goldPaidText("starting", "550000"), "paid ¥550,000");
  assert.equal(goldPaidText("buy", "290000"), "paid ¥290,000");
  assert.equal(goldPaidText("buy", null), "no total paid");
  assert.equal(goldPaidText("starting", null), "no total paid");
  assert.equal(goldPaidText("sell", null), null, "a sell shows no paid text");
  assert.equal(goldPaidText("price", null), null, "a price update shows no paid text");
});

// Issue #110 M1: a failed investment read, or a missing investment or summary state, never shows "No price yet" or "No entries yet".
test("gold row display: a failed or missing read shows unavailable, never a no-price or no-entries claim", () => {
  const summaryWithEntries = { accountId: GOLD, gramsHeld: "60", entryCount: 6 };
  const summaryWithoutEntries = { accountId: GOLD_18K, gramsHeld: "0", entryCount: 0 };
  // The investment read failed: even a valued-looking summary is unavailable.
  assert.equal(goldRowDisplay({ investmentsUnavailable: true, hasState: true, valued: true, summary: summaryWithEntries }), "unavailable");
  assert.equal(goldRowDisplay({ investmentsUnavailable: true, hasState: true, valued: false, summary: summaryWithEntries }), "unavailable");
  // The account's value state is missing from the read.
  assert.equal(goldRowDisplay({ investmentsUnavailable: false, hasState: false, valued: false, summary: summaryWithEntries }), "unavailable");
  // The account's summary is missing (the summary read failed or has no row): not known to have no entries.
  assert.equal(goldRowDisplay({ investmentsUnavailable: false, hasState: true, valued: false, summary: undefined }), "unavailable");
  // With the reads in place, the states are the ones the mockup shows.
  assert.equal(goldRowDisplay({ investmentsUnavailable: false, hasState: true, valued: true, summary: summaryWithEntries }), "valued");
  assert.equal(goldRowDisplay({ investmentsUnavailable: false, hasState: true, valued: false, summary: summaryWithEntries }), "no-price");
  assert.equal(goldRowDisplay({ investmentsUnavailable: false, hasState: true, valued: false, summary: summaryWithoutEntries }), "no-entries");
});

// Issue #110 S1: until a starting holding exists the gold inspector shows only the Starting holding form, not the value or entries.
test("gold inspector sections: before a starting holding only the starting form shows", () => {
  assert.deepEqual(goldInspectorSections({ hasStarting: false, archived: false }), {
    valueBlock: false, startingForm: true, addEntry: false, entriesList: false,
  });
  assert.deepEqual(goldInspectorSections({ hasStarting: true, archived: false }), {
    valueBlock: true, startingForm: false, addEntry: true, entriesList: true,
  });
  // An archived account is read-only: no forms, but the entries of a started holding still list.
  assert.deepEqual(goldInspectorSections({ hasStarting: true, archived: true }), {
    valueBlock: true, startingForm: false, addEntry: false, entriesList: true,
  });
  assert.deepEqual(goldInspectorSections({ hasStarting: false, archived: true }), {
    valueBlock: false, startingForm: false, addEntry: false, entriesList: false,
  });
});

// Issue #110 message change: moving the starting holding after an entry names the first entry's date.
test("starting holding message: moving the start after an entry names the first entry's date", () => {
  const moved = SAMPLE.map((item) => (item.id === "e1" ? { ...item, occurredOn: "2026-10-25" } : item));
  assert.equal(
    startingSaveMessage({ kind: "before-start", startingOn: "2026-10-25" }, "starting", moved),
    "The starting holding must be on or before the first entry (Oct 20, 2026).",
  );
  // A buy dated before the starting holding keeps the entry wording.
  const earlyBuy = [...SAMPLE, entry("b0", "buy", "2026-08-31", { grams: "1", totalPaid: "1000" })];
  assert.equal(
    startingSaveMessage({ kind: "before-start", startingOn: "2026-09-01" }, "buy", earlyBuy),
    "Entries can't be dated before the starting holding (Sep 1, 2026).",
  );
  assert.equal(startingSaveMessage({ kind: "missing" }, "sell", SAMPLE), "Add a starting holding before other entries.");
});

// Issue #110 trigger order: Postgres fires same-timing AFTER row triggers alphabetically, so the starting-holding trigger must
// sort before gold_entries_holdings_check for a sell before the start to get the starting-holding message.
test("the starting-holding trigger sorts before the holdings check", () => {
  const triggerName = (path) => {
    const sql = readFileSync(new URL(path, import.meta.url), "utf8");
    return /CREATE TRIGGER (\S+)\s+AFTER INSERT OR UPDATE OR DELETE ON public\.gold_entries/.exec(sql)?.[1];
  };
  const starting = triggerName("../supabase/migrations/20261223000400_gold_starting_holding_first.sql");
  const holdings = triggerName("../supabase/migrations/20261223000100_gold_entries.sql");
  assert.ok(starting, "the starting-holding trigger is defined");
  assert.ok(holdings, "the holdings trigger is defined");
  assert.equal(holdings, "gold_entries_holdings_check");
  assert.ok(starting < holdings, `${starting} must sort before ${holdings}`);
});
