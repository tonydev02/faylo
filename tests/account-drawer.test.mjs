import assert from "node:assert/strict";
import test from "node:test";
import {
  accountDrawerActions,
  accountDrawerSubtitle,
  formatDrawerAsOfDate,
  limitedRows,
} from "../src/lib/accounts/drawer-view.ts";

test("the drawer subtitle names the kind, the currency and the net worth state (#136)", () => {
  assert.equal(
    accountDrawerSubtitle({ kind: "bank", currencyCode: "JPY", archived: false, includeInAssets: true }),
    "Bank · JPY · Included in net worth",
  );
  assert.equal(
    accountDrawerSubtitle({ kind: "investment", currencyCode: "JPY", archived: false, includeInAssets: true }),
    "Investment ledger · JPY · Included in net worth",
  );
  assert.equal(
    accountDrawerSubtitle({ kind: "cash", currencyCode: "VND", archived: false, includeInAssets: false }),
    "Cash · VND · Not in net worth",
  );
  assert.equal(
    accountDrawerSubtitle({ kind: "gold", currencyCode: "JPY", archived: false, includeInAssets: true }),
    "Gold · JPY · Included in net worth",
  );
});

test("an archived account says so in the subtitle instead of its net worth state", () => {
  assert.equal(
    accountDrawerSubtitle({ kind: "bank", currencyCode: "JPY", archived: true, includeInAssets: false }),
    "Bank · JPY · Archived",
  );
});

test("the actions list is Transfer and Adjust balance, and empty when the account is archived (#136)", () => {
  assert.deepEqual(accountDrawerActions({ archived: false }), [
    { key: "transfer", label: "Transfer", href: "/transactions?create=transfer" },
    { key: "adjust", label: "Adjust balance", href: "/transactions?create=adjustment" },
  ]);
  assert.deepEqual(accountDrawerActions({ archived: true }), []);
});

test("an open disclosure shows the latest 3 entries and reports how many are left (#136)", () => {
  const rows = ["a", "b", "c", "d", "e"];
  assert.deepEqual(limitedRows(rows, 3, false), { shown: ["a", "b", "c"], hiddenCount: 2 });
  assert.deepEqual(limitedRows(rows, 3, true), { shown: rows, hiddenCount: 0 });
  assert.deepEqual(limitedRows(["a", "b"], 3, false), { shown: ["a", "b"], hiddenCount: 0 });
  assert.deepEqual(limitedRows([], 3, false), { shown: [], hiddenCount: 0 });
});

test("the balance date is the Tokyo calendar day, with no time or zone (#136 round 2)", () => {
  // 16:30 UTC on Dec 24 is already Dec 25 in Tokyo.
  assert.equal(formatDrawerAsOfDate("2026-12-24T16:30:00Z"), "Dec 25, 2026");
  assert.equal(formatDrawerAsOfDate("2026-12-20T03:00:00Z"), "Dec 20, 2026");
});

// #137: the opening balance's negative note is plain wording for each account type; gold has no opening balance.
test("the opening balance note says in plain words that the balance can be negative, per account type (#137)", async () => {
  const { openingBalanceNote } = await import("../src/lib/accounts/drawer-view.ts");
  assert.equal(openingBalanceNote("bank"), "The balance can be negative, for example an overdraft.");
  assert.match(openingBalanceNote("cash"), /^The balance can be negative, for example/);
  assert.match(openingBalanceNote("investment"), /^The balance can be negative, for example/);
  assert.equal(openingBalanceNote("gold"), null);
  for (const kind of ["bank", "cash", "investment"]) {
    assert.doesNotMatch(openingBalanceNote(kind), /schema|ledger|row|database/i);
  }
});
