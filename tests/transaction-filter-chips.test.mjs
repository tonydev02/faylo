import assert from "node:assert/strict";
import test from "node:test";
import {
  activeTransactionFilterChips,
  clearTransactionFilterChips,
  removeTransactionFilterChip,
} from "../src/lib/transactions/filter-chips.ts";

const none = { search: "", kind: "all", status: "posted", occurredFrom: "", occurredThrough: "", categoryId: "", accountId: "", missingJpyConversion: false };
const everything = {
  search: "Lunch",
  kind: "expense",
  status: "all",
  occurredFrom: "2026-10-01",
  occurredThrough: "2026-10-31",
  categoryId: "",
  accountId: "",
  missingJpyConversion: true,
};

test("no chips when no chip filter is applied, and the search text never gets a chip", () => {
  assert.deepEqual(activeTransactionFilterChips(none), []);
  assert.deepEqual(activeTransactionFilterChips({ ...none, search: "Lunch" }), []);
});

test("each applied filter gets one chip with its visible label, in a fixed order", () => {
  const chips = activeTransactionFilterChips(everything);
  assert.deepEqual(chips.map((chip) => chip.key), ["occurredRange", "kind", "status", "missingJpyConversion"]);
  assert.deepEqual(chips.map((chip) => chip.label), [
    "Oct 1–31, 2026",
    "Type: Expenses",
    "Status: All",
    "Missing JPY conversion",
  ]);
});

test("the date range is one chip whether one or both bounds are set, and labels the bound that is set", () => {
  const label = (filters) => activeTransactionFilterChips(filters).find((chip) => chip.key === "occurredRange")?.label;
  assert.equal(label({ ...none, occurredFrom: "2026-10-05" }), "From Oct 5, 2026");
  assert.equal(label({ ...none, occurredThrough: "2026-10-31" }), "Through Oct 31, 2026");
  assert.equal(label({ ...none, occurredFrom: "2026-09-30", occurredThrough: "2026-10-02" }), "Sep 30, 2026–Oct 2, 2026");
  assert.equal(activeTransactionFilterChips({ ...none, occurredFrom: "2026-09-30", occurredThrough: "2026-10-02" }).length, 1);
});

test("the chip count equals the number of applied chip filters in every combination", () => {
  const options = {
    occurredRange: { occurredFrom: "2026-10-01", occurredThrough: "2026-10-31" },
    kind: { kind: "income" },
    status: { status: "voided" },
    missingJpyConversion: { missingJpyConversion: true },
  };
  const keys = Object.keys(options);
  for (let mask = 0; mask < 1 << keys.length; mask += 1) {
    let filters = { ...none, search: "Lunch" };
    let expected = 0;
    keys.forEach((key, index) => {
      if (mask & (1 << index)) {
        filters = { ...filters, ...options[key] };
        expected += 1;
      }
    });
    assert.equal(activeTransactionFilterChips(filters).length, expected, `combination ${mask}`);
  }
});

test("removing one chip removes only that filter and keeps the other applied values, including search", () => {
  const expectedRemovals = {
    occurredRange: { occurredFrom: "", occurredThrough: "" },
    kind: { kind: "all" },
    status: { status: "posted" },
    missingJpyConversion: { missingJpyConversion: false },
  };
  for (const [key, cleared] of Object.entries(expectedRemovals)) {
    const next = removeTransactionFilterChip(everything, key);
    assert.deepEqual(next, { ...everything, ...cleared }, `removing ${key}`);
  }
});

test("clear all removes every chip filter and keeps the search text", () => {
  assert.deepEqual(clearTransactionFilterChips(everything), {
    ...everything,
    kind: "all",
    status: "posted",
    occurredFrom: "",
    occurredThrough: "",
    missingJpyConversion: false,
  });
  assert.deepEqual(activeTransactionFilterChips(clearTransactionFilterChips(everything)), []);
});

// #134: category and account chips. The names come from the owner's own categories and accounts.
const categoryId = "6f1c2a4e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const accountId = "0a9b8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d";
const withReferences = { ...none, categoryId, accountId };

test("a category and an account each get one chip labelled with the owner's name", () => {
  const chips = activeTransactionFilterChips(withReferences, { category: "Groceries", account: "Main account" });
  assert.deepEqual(chips.map((chip) => chip.key), ["category", "account"]);
  assert.deepEqual(chips.map((chip) => chip.label), ["Category: Groceries", "Account: Main account"]);
});

test("a category or account id the names do not contain gets an Unknown chip, not a blank one", () => {
  const chips = activeTransactionFilterChips(withReferences, {});
  assert.deepEqual(chips.map((chip) => chip.label), ["Unknown category", "Unknown account"]);
});

test("the category and account chips sit after Type and Status and before Missing JPY conversion", () => {
  const chips = activeTransactionFilterChips({ ...everything, categoryId, accountId }, { category: "Groceries", account: "Main account" });
  assert.deepEqual(chips.map((chip) => chip.key), ["occurredRange", "kind", "status", "category", "account", "missingJpyConversion"]);
});

test("removing the category chip clears only the category; removing the account chip clears only the account", () => {
  const removedCategory = removeTransactionFilterChip(withReferences, "category");
  assert.equal(removedCategory.categoryId, "");
  assert.equal(removedCategory.accountId, accountId);
  const removedAccount = removeTransactionFilterChip(withReferences, "account");
  assert.equal(removedAccount.accountId, "");
  assert.equal(removedAccount.categoryId, categoryId);
});

test("clear all removes the category and account too, and keeps the search text", () => {
  const cleared = clearTransactionFilterChips({ ...everything, categoryId, accountId });
  assert.equal(cleared.categoryId, "");
  assert.equal(cleared.accountId, "");
  assert.equal(cleared.search, "Lunch");
});
