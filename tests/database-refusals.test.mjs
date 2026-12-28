import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { COULD_NOT_SAVE, GOLD_REFUSALS, INVESTMENT_REFUSALS, knownRefusal } from "../src/lib/database-refusals.ts";

const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);
const sql = readdirSync(MIGRATIONS).filter((file) => file.endsWith(".sql")).sort()
  .map((file) => readFileSync(new URL(file, MIGRATIONS), "utf8")).join("\n");

// Every 22023 sentence raised in the named database functions, in any migration.
function raisedIn(functionNames) {
  const bodies = sql.split(/^CREATE (?:OR REPLACE )?FUNCTION /m).slice(1)
    .filter((body) => functionNames.includes(/^(?:public|private)\.(\w+)/.exec(body)?.[1]));
  assert.ok(bodies.length >= functionNames.length, "every named function is found");
  const pattern = /RAISE EXCEPTION '([^'%]+)' USING ERRCODE = '22023'/g;
  for (const body of bodies) {
    assert.equal([...body.matchAll(pattern)].length, body.split("'22023'").length - 1, `every 22023 in ${body.slice(0, 60)} is read`);
  }
  return [...new Set(bodies.flatMap((body) => [...body.matchAll(pattern)].map((match) => match[1])))].sort();
}

test("an unknown database message is not shown (#255)", () => {
  for (const known of [INVESTMENT_REFUSALS, GOLD_REFUSALS]) {
    for (const message of ['time zone "Nowhere/Synthetic" not recognized', "internal detail", "", undefined, null, "constructor"]) {
      assert.equal(knownRefusal(message, known), "Couldn't save. Try again.", String(message));
    }
    assert.equal(knownRefusal("archived accounts are read-only: internal detail", known), COULD_NOT_SAVE);
  }
});

test("Faylo's own refusals are shown as they are (#255)", () => {
  for (const known of [INVESTMENT_REFUSALS, GOLD_REFUSALS]) {
    for (const message of known) assert.equal(knownRefusal(message, known), message);
  }
  assert.equal(knownRefusal("selling more grams than are held on that date", INVESTMENT_REFUSALS), COULD_NOT_SAVE);
});

test("the lists hold every refusal the write functions raise, and nothing else (#255)", () => {
  assert.deepEqual([...INVESTMENT_REFUSALS].sort(), raisedIn([
    "record_investment_valuation", "update_investment_valuation", "delete_investment_valuation",
    "set_investment_invested_so_far", "guard_investment_valuation", "assert_valuation_date",
  ]));
  assert.deepEqual([...GOLD_REFUSALS].sort(), raisedIn([
    "record_gold_entry", "update_gold_entry", "delete_gold_entry", "guard_gold_entry",
    "assert_gold_holdings", "assert_gold_entry_input", "assert_gold_starting_first",
  ]));
});

test("neither repository passes a database message on (#255)", () => {
  for (const [file, list] of [["investments", "INVESTMENT_REFUSALS"], ["gold", "GOLD_REFUSALS"]]) {
    const source = readFileSync(new URL(`../src/lib/${file}/repository.ts`, import.meta.url), "utf8");
    assert.ok(source.includes(`knownRefusal(error.message, ${list})`), file);
    assert.equal(source.match(/error\??\.message/g)?.length, 1, `${file} reads the message once`);
  }
});
