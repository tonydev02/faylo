import assert from "node:assert/strict";
import test from "node:test";
import { filterCategoryLabel, unknownFilterReference } from "../src/lib/transactions/filter-references.ts";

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
  assert.equal(filterCategoryLabel({ name: "Groceries", parentName: "Food" }), "Food · Groceries");
});
