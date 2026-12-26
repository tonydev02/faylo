import assert from "node:assert/strict";
import test from "node:test";
import { categoryFilterOptions, filterCategoryLabel, unknownFilterReference } from "../src/lib/transactions/filter-references.ts";

const mine = "6f1c2a4e-1b2c-4d5e-8f90-a1b2c3d4e5f6";
const other = "11111111-2222-4333-8444-555555555555";
const known = { categoryIds: new Set([mine]), accountIds: new Set([other]) };

test("an applied category or account the owner has is known; an unknown or malformed one is not", () => {
  assert.equal(unknownFilterReference({ categoryId: mine, accountId: other }, known), false);
  assert.equal(unknownFilterReference({ categoryId: "", accountId: "" }, known), false);
  assert.equal(unknownFilterReference({ categoryId: "99999999-9999-4999-8999-999999999999", accountId: "" }, known), true);
  assert.equal(unknownFilterReference({ categoryId: "", accountId: "not-a-uuid" }, known), true);
});

test("a category id is not accepted as an account id, and the reverse", () => {
  assert.equal(unknownFilterReference({ categoryId: other, accountId: "" }, known), true);
  assert.equal(unknownFilterReference({ categoryId: "", accountId: mine }, known), true);
});

test("a category label shows its parent first, so a child category is findable by name", () => {
  assert.equal(filterCategoryLabel({ name: "Groceries", parentName: null }), "Groceries");
  assert.equal(filterCategoryLabel({ name: "Groceries", parentName: "Food" }), "Food › Groceries");
});

// #134 review: the alert names which reference is no longer available.
import { unknownFilterReferenceKind, unavailableFilterMessage } from "../src/lib/transactions/filter-references.ts";

test("the unknown reference names its kind: category, account, or none", () => {
  assert.equal(unknownFilterReferenceKind({ categoryId: mine, accountId: other }, known), null);
  assert.equal(unknownFilterReferenceKind({ categoryId: "99999999-9999-4999-8999-999999999999", accountId: other }, known), "category");
  assert.equal(unknownFilterReferenceKind({ categoryId: mine, accountId: "not-a-uuid" }, known), "account");
});

test("the message for an unavailable category or account names the cause and the way out", () => {
  assert.equal(unavailableFilterMessage("category"), "This category filter is no longer available. Remove it to see your transactions.");
  assert.equal(unavailableFilterMessage("account"), "This account filter is no longer available. Remove it to see your transactions.");
});

// #134 review: archived categories and accounts stay selectable, listed after the active ones.
import { filterOptionList } from "../src/lib/transactions/filter-references.ts";

test("the option list puts active items first, each group by name, and marks archived ones", () => {
  const options = filterOptionList([
    { id: "c", label: "Zeta", archived: true },
    { id: "b", label: "Beta", archived: false },
    { id: "a", label: "Alpha", archived: false },
    { id: "d", label: "Gamma", archived: true },
  ]);
  assert.deepEqual(options, [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
    { id: "d", label: "Gamma (archived)" },
    { id: "c", label: "Zeta (archived)" },
  ]);
});

test("the category options list a parent, then its subcategories indented, archived ones after active ones", () => {
  const item = (id, name, parentId = null, archived = false) => ({ id, name, parentId, archived });
  const options = categoryFilterOptions([
    item("pets", "Pets"), item("food", "Food"), item("other", "Other Food", "food"), item("lunch", "Lunch", "food"),
    item("snacks", "Snacks", "food", true), item("old", "Old", null, true), item("older", "Older", null, true), item("sub", "Sub", "older", true),
  ]);
  const indent = "\u00a0\u00a0\u00a0\u00a0";
  assert.deepEqual(options, [
    { id: "food", label: "All of Food" },
    { id: "lunch", label: `${indent}Lunch` },
    { id: "other", label: `${indent}Other Food` },
    { id: "snacks", label: `${indent}Snacks (archived)` },
    { id: "pets", label: "Pets" },
    { id: "old", label: "Old (archived)" },
    { id: "older", label: "All of Older (archived)" },
    { id: "sub", label: `${indent}Sub (archived)` },
  ]);
});
