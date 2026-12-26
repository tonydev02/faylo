import assert from "node:assert/strict";
import test from "node:test";
import { validateCategoryInput } from "../src/lib/transactions/validation.ts";
import { categoryTintFor } from "../src/lib/categories/tints.ts";

// #199: the category forms send a colour only once it is touched or stored. An untouched form names no tint at all.
const base = { kind: "expense", name: "Travel", parentId: "" };

test("a form that never touched the colour validates with no tint key", () => {
  const result = validateCategoryInput({ ...base, icon: "gift" });
  assert.deepEqual(result, { ok: true, value: { kind: "expense", name: "Travel", parentId: null, icon: "gift" } });
});

test("a chosen colour is kept, an empty one clears it, and a colour outside the ten is refused on the tint field", () => {
  assert.deepEqual(validateCategoryInput({ ...base, tint: "clay" }), { ok: true, value: { kind: "expense", name: "Travel", parentId: null, icon: null, tint: "clay" } });
  assert.deepEqual(validateCategoryInput({ ...base, tint: "" }), { ok: true, value: { kind: "expense", name: "Travel", parentId: null, icon: null, tint: null } });
  assert.deepEqual(Object.keys(validateCategoryInput({ ...base, tint: "red" }).errors ?? {}), ["tint"]);
});

test("a category shows its stored colour, else the fixed colour of its icon", () => {
  assert.equal(categoryTintFor({ name: "Dining out", icon: null, tint: "pink" }), "pink");
  assert.equal(categoryTintFor({ name: "Dining out", icon: null, tint: null }), "teal");
  assert.equal(categoryTintFor({ name: "Dining out", icon: "gift", tint: null }), "violet");
  assert.equal(categoryTintFor({ name: "Zebra", icon: null }), "neutral");
});
