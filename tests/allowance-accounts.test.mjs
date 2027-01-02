import assert from "node:assert/strict";
import test from "node:test";
import { allowanceAccountRows, parseAllowanceChoice } from "../src/lib/dashboard/allowance-accounts.ts";

// #296: the rows of the Available balance panel and the form it is saved from. Invented accounts and amounts only.
const account = (id, name, over = {}) => ({
  id, name, accountKind: "bank", currencyCode: "JPY", balance: "1000", status: "active", includeInAssets: true, ...over,
});
const WORLD = () => [
  account("main", "Main bank", { balance: "372000" }),
  account("wallet", "Wallet", { accountKind: "cash", balance: "48000" }),
  account("travel", "Travel fund", { balance: "620000", includeInAssets: false }),
  account("dong", "Dong account", { currencyCode: "VND", balance: "31990000" }),
  account("fund", "Index fund", { accountKind: "investment", balance: "900000" }),
  account("gold", "Gold", { accountKind: "gold", balance: null }),
  account("old", "Old bank", { status: "archived", balance: "5000" }),
];
const ids = (rows) => rows.map((row) => row.id);
const NONE = new Set();

test("rows are the active bank and cash accounts, in the order given", () => {
  const { rows } = allowanceAccountRows(WORLD(), NONE, null);
  assert.deepEqual(ids(rows), ["main", "wallet", "travel", "dong"]);
  assert.deepEqual(rows.map((row) => row.kind), ["bank", "cash", "bank", "bank"]);
  assert.deepEqual(ids(allowanceAccountRows([...WORLD()].reverse(), NONE, null).rows), ["dong", "travel", "wallet", "main"]);
});

test("investment, gold and archived accounts are not rows, even when ticked", () => {
  const { rows, picked } = allowanceAccountRows(WORLD(), new Set(["fund", "gold", "old"]), null);
  assert.deepEqual(ids(rows), ["main", "wallet", "travel", "dong"]);
  assert.equal(picked, false);
  assert.ok(rows.every((row) => row.counts));
});

test("no choice: every row counts and nothing is picked", () => {
  const result = allowanceAccountRows(WORLD(), NONE, null);
  assert.equal(result.picked, false);
  assert.deepEqual(result.rows.map((row) => row.counts), [true, true, true, true]);
});

test("a choice: only the ticked rows count and picked is true", () => {
  const result = allowanceAccountRows(WORLD(), new Set(["main", "wallet"]), null);
  assert.equal(result.picked, true);
  assert.deepEqual(result.rows.map((row) => row.counts), [true, true, false, false]);
});

test("only archived ticks: the fallback counts every row again and picks nothing", () => {
  const result = allowanceAccountRows(WORLD(), new Set(["old"]), null);
  assert.equal(result.picked, false);
  assert.deepEqual(result.rows.map((row) => row.counts), [true, true, true, true]);
});

test("the balance is formatted in its currency, and a balance not yet effective says so", () => {
  const withGap = [account("main", "Main bank", { balance: "372000" }), account("new", "New bank", { balance: null }), account("dong", "Dong", { currencyCode: "VND", balance: "31990000" })];
  const rows = allowanceAccountRows(withGap, NONE, null).rows;
  assert.deepEqual(rows.map((row) => row.balance), ["¥372,000", "Not yet effective", "₫31,990,000"]);
});

test("net worth flag comes from include in net worth", () => {
  const rows = allowanceAccountRows(WORLD(), NONE, null).rows;
  assert.deepEqual(rows.map((row) => row.inNetWorth), [true, true, false, true]);
});

test("the chosen icon and tint of an account are carried; an account without one has null", () => {
  const appearances = new Map([["wallet", { icon: "wallet", tint: "pink" }], ["main", { icon: null, tint: "gold" }]]);
  const rows = allowanceAccountRows(WORLD(), NONE, appearances).rows;
  assert.deepEqual(rows.map((row) => [row.icon, row.tint]), [[null, "gold"], ["wallet", "pink"], [null, null], [null, null]]);
  assert.deepEqual(allowanceAccountRows(WORLD(), NONE, null).rows[0].icon, null);
});

function form(entries) {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
}
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

test("parseAllowanceChoice: all is null, whatever ticks were sent", () => {
  assert.equal(parseAllowanceChoice(form([["mode", "all"]])), null);
  assert.equal(parseAllowanceChoice(form([["mode", "all"], ["accountId", A]])), null);
});

test("parseAllowanceChoice: some is the ticked ids", () => {
  assert.deepEqual(parseAllowanceChoice(form([["mode", "some"], ["accountId", A], ["accountId", B]])), [A, B]);
});

test("parseAllowanceChoice: some with no tick, a bad id or no mode is refused", () => {
  assert.equal(parseAllowanceChoice(form([["mode", "some"]])), undefined);
  assert.equal(parseAllowanceChoice(form([["mode", "some"], ["accountId", "main"]])), undefined);
  assert.equal(parseAllowanceChoice(form([["mode", "some"], ["accountId", A], ["accountId", "not-an-id"]])), undefined);
  assert.equal(parseAllowanceChoice(form([["accountId", A]])), undefined);
  assert.equal(parseAllowanceChoice(form([["mode", "bogus"], ["accountId", A]])), undefined);
});

test("parseAllowanceChoice: a file where an id belongs is refused", () => {
  const data = new FormData();
  data.append("mode", "some");
  data.append("accountId", new File(["x"], "id.txt"));
  assert.equal(parseAllowanceChoice(data), undefined);
  const mode = new FormData();
  mode.append("mode", new File(["all"], "mode.txt"));
  assert.equal(parseAllowanceChoice(mode), undefined);
});
