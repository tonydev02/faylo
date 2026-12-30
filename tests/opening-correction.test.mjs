import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CORRECTION_NOT_SAVED,
  canCorrectOpening,
  openingCorrectionNote,
  openingCorrectionPreview,
  openingCorrectionRefusal,
  validateOpeningCorrection,
} from "../src/lib/accounts/opening-correction.ts";

// #285: the arithmetic and the words of an opening balance correction. Synthetic amounts only.
const TODAY = "2026-12-31";
const BANK = { accountKind: "bank", currencyCode: "JPY", openingBalance: "500000", openingAsOf: "2026-12-01", balance: "412300", value: null };
const DOLLARS = { ...BANK, accountKind: "cash", currencyCode: "USD", openingBalance: "100.50", balance: "80.25" };
const FUND = { ...BANK, accountKind: "investment", openingBalance: "1000000", balance: "1050000", value: "1100000" };
const TOTALS = "Income, expenses and budgets do not change.";
const fields = (account, change = {}) => ({ openingBalance: account.openingBalance, openingAsOf: account.openingAsOf, reason: "", ...change });
const preview = (account, change) => openingCorrectionPreview(account, fields(account, change), TODAY);
const errors = (account, change) => validateOpeningCorrection(fields(account, change), account, TODAY).errors;

test("a lower or higher opening balance moves today's balance by the difference (#285)", () => {
  assert.deepEqual(preview(BANK, { openingBalance: "480,000" }), {
    before: "Today’s balance becomes ", amount: "¥392,300", difference: { amount: "¥20,000", words: "lower than now" },
    note: `Every balance since Dec 1, 2026 moves by the same amount. ${TOTALS}`,
  });
  assert.deepEqual(preview(BANK, { openingBalance: "500001" }).difference, { amount: "¥1", words: "higher than now" });
  assert.equal(preview(BANK, { openingBalance: "0" }).amount, "−¥87,700");
});

test("the balances that move start on the later of the two opening dates (#285)", () => {
  assert.match(preview(BANK, { openingBalance: "1", openingAsOf: "2026-12-05" }).note, /^Every balance since Dec 5, 2026 /);
  assert.match(preview(BANK, { openingBalance: "1", openingAsOf: "2026-11-05" }).note, /^Every balance since Dec 1, 2026 /);
});

test("a new date alone, or no change, leaves today's balance (#285)", () => {
  const stays = { before: "Today’s balance stays ", amount: "¥412,300", difference: null, note: TOTALS };
  assert.deepEqual(preview(BANK), stays);
  assert.deepEqual(preview(BANK, { openingAsOf: "2026-11-20" }), stays);
});

test("a foreign currency keeps its decimals exactly (#285)", () => {
  assert.deepEqual(preview(DOLLARS, { openingBalance: "100.4" }), {
    before: "Today’s balance becomes ", amount: "$80.15", difference: { amount: "$0.10", words: "lower than now" },
    note: `Every balance since Dec 1, 2026 moves by the same amount. ${TOTALS}`,
  });
  assert.equal(preview({ ...DOLLARS, currencyCode: "VND", openingBalance: "10000000", balance: "31990000" }, { openingBalance: "10,000,001" }).amount, "₫31,990,001");
});

test("an investment with a value keeps its value; without one its ledger balance moves (#285)", () => {
  assert.equal(preview(FUND, { openingBalance: "1" }), null);
  assert.equal(preview(FUND), null);
  assert.equal(preview({ ...FUND, value: null }, { openingBalance: "900000" }).before, "Ledger balance becomes ");
});

test("the note on an investment names the typed value, and other accounts have none (#285)", () => {
  const LATEST = { id: "b2850000-0000-4000-8000-000000000001", valuedOn: "2026-12-25", valueAmount: "1100000" };
  assert.equal(openingCorrectionNote(BANK, null), null);
  assert.deepEqual(openingCorrectionNote(FUND, LATEST), {
    before: "This does not change the account’s value. It comes from the ", amount: "¥1,100,000",
    after: " you typed for Dec 25, 2026, plus later transfers and adjustments.",
    link: { label: "Was that amount wrong? Change it", valuationId: LATEST.id },
  });
  assert.deepEqual(openingCorrectionNote({ ...FUND, value: null }, null), {
    before: "This account has no value yet. Its value will come from the first value you type.", amount: null, after: "", link: null,
  });
  assert.deepEqual(openingCorrectionNote(FUND, null), {
    before: "This does not change the account’s value. It comes from the values you type.", amount: null, after: "", link: null,
  });
});

test("an account that has not started yet has nothing to compare with (#285)", () => {
  assert.deepEqual(preview({ ...BANK, openingAsOf: "2027-01-05", balance: null }, { openingAsOf: TODAY }), {
    before: "Today’s balance becomes ", amount: "¥500,000", difference: null, note: TOTALS,
  });
});

test("the form refuses what the database would refuse, and shows no result for it (#285)", () => {
  assert.deepEqual(errors(BANK, { openingBalance: "" }), { openingBalance: "Enter an opening balance." });
  assert.deepEqual(errors(BANK, { openingBalance: "480000.5" }), { openingBalance: "JPY amounts must be whole numbers." });
  assert.deepEqual(errors(DOLLARS, { openingBalance: "1.005" }), { openingBalance: "USD allows at most 2 decimal places." });
  assert.deepEqual(errors(BANK, { openingAsOf: "2027-01-01" }), { openingAsOf: "The opening date cannot be later than today." });
  assert.deepEqual(errors(BANK, { openingAsOf: "" }), { openingAsOf: "Enter an opening date." });
  assert.deepEqual(errors(BANK, { reason: "r".repeat(501) }), { reason: "Keep the reason to 500 characters or fewer." });
  assert.equal(preview(BANK, { openingBalance: "" }), null);
  assert.equal(preview(BANK, { openingAsOf: "2027-01-01" }), null);
});

test("the amount is sent in one plain form, and the same amount written differently is no change (#285)", () => {
  const result = (account, change) => validateOpeningCorrection(fields(account, change), account, TODAY);
  assert.deepEqual(result(BANK, { openingBalance: " +0480,000 " }).ok, false);
  assert.deepEqual(result(BANK, { openingBalance: " 480,000 ", reason: "  Late money  " }), {
    ok: true, changed: true, value: { openingBalance: "480000", openingAsOf: "2026-12-01", reason: "Late money" },
  });
  assert.equal(result(DOLLARS, { openingBalance: "-.5" }).value.openingBalance, "-0.50");
  assert.equal(result(DOLLARS, { openingBalance: "100.5" }).changed, false);
  assert.equal(result(BANK, { openingBalance: "+500,000", reason: "Only a reason" }).changed, false);
  assert.equal(result(BANK, { openingAsOf: "2026-11-30" }).changed, true);
});

test("gold and archived accounts have nothing to correct (#285)", () => {
  for (const accountKind of ["bank", "cash", "investment"]) assert.equal(canCorrectOpening({ accountKind, status: "active" }), true);
  assert.equal(canCorrectOpening({ accountKind: "gold", status: "active" }), false);
  assert.equal(canCorrectOpening({ accountKind: "bank", status: "archived" }), false);
});

test("a refused date names the entries and the latest usable date (#285)", () => {
  const refusal = (details) => openingCorrectionRefusal({ code: "22023", message: "entries are dated before the new opening date", details });
  assert.deepEqual(refusal("2 2026-12-01"), { errors: { openingAsOf: "2 entries are dated before this. Choose Dec 1, 2026 or earlier." } });
  assert.deepEqual(refusal("1 2026-12-08"), { errors: { openingAsOf: "1 entry is dated before this. Choose Dec 8, 2026 or earlier." } });
  assert.deepEqual(refusal("internal detail"), { errors: { openingAsOf: "Entries are dated before this. Choose an earlier date." } });
});

test("every refusal of the database function has its own words, and no other message is shown (#285, #255)", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261231000000_opening_balance_corrections.sql", import.meta.url), "utf8");
  const body = sql.slice(sql.indexOf("CREATE FUNCTION public.correct_account_opening"));
  const raised = [...body.matchAll(/RAISE EXCEPTION '([^']+)' USING ERRCODE = '22023'/g)].map((match) => match[1]);
  assert.equal(raised.length, body.split("'22023'").length - 1);
  assert.equal(raised.length, 9);
  for (const message of raised) {
    const answer = openingCorrectionRefusal({ code: "22023", message });
    assert.ok(answer.errors || answer.message !== CORRECTION_NOT_SAVED, message);
  }
  for (const error of [{ code: "22023", message: "internal detail" }, { code: "XX000", message: "an opening date is required" }, {}]) {
    assert.deepEqual(openingCorrectionRefusal(error), { message: CORRECTION_NOT_SAVED });
  }
});
