import assert from "node:assert/strict";
import test from "node:test";
import { buildPickerGroups, filterPickerOptions, initialPickerValue, transactionCategoryRefusal } from "../src/lib/transactions/category-picker.ts";
import { inheritedCategoryTint } from "../src/lib/categories/tints.ts";

const category = (id, name, overrides = {}) => ({ id, kind: "expense", name, parentId: null, archivedAt: null, icon: null, tint: null, ...overrides });
const CATEGORIES = [
  category("transport", "Transport", { icon: "train", tint: "sky" }),
  category("food", "Food & Drinks", { icon: "fork", tint: "green" }),
  category("other-food", "Other Food & Drinks", { parentId: "food" }),
  category("lunch", "Lunch", { parentId: "food", icon: "cup" }),
  category("snacks", "Snacks", { parentId: "food", archivedAt: "2026-12-01T00:00:00Z" }),
  category("train", "Train", { parentId: "transport", icon: "train", tint: "pink" }),
  category("pets", "Pets"),
  category("old", "Old", { archivedAt: "2026-12-01T00:00:00Z" }),
  category("job", "Employment", { kind: "income" }),
  category("salary", "Salary", { kind: "income", parentId: "job" }),
];
const groups = buildPickerGroups(CATEGORIES, "expense");

test("parents are headings by name, subcategories follow with Other last, and archived or other-kind categories are left out", () => {
  assert.deepEqual(groups.map((group) => [group.heading?.name ?? null, group.options.map((option) => option.path)]), [
    ["Food & Drinks", ["Food & Drinks › Lunch", "Food & Drinks › Other Food & Drinks"]],
    ["Transport", ["Transport › Train"]],
  ]);
});

test("a subcategory keeps its own icon and takes its parent's colour unless it has one", () => {
  const [lunch] = groups[0].options;
  assert.deepEqual([lunch.icon, lunch.tint], ["cup", "green"]);
  assert.equal(groups[1].options[0].tint, "pink");
  assert.equal(inheritedCategoryTint({ name: "Lunch", icon: "cup", tint: null }, { name: "Food", icon: "fork", tint: null }), "teal");
});

test("a top-level category without active subcategories is not offered, except the one a correction keeps", () => {
  const list = [category("hobbies", "Hobbies"), category("painting", "Painting", { parentId: "hobbies", archivedAt: "2026-12-01T00:00:00Z" }), category("pets", "Pets")];
  assert.deepEqual(buildPickerGroups(list, "expense"), []);
  assert.deepEqual(buildPickerGroups(list, "expense", "hobbies").map((group) => [group.heading, group.options.map((option) => option.path)]), [[null, ["Hobbies"]]]);
  assert.deepEqual(buildPickerGroups(list, "income", "hobbies"), []);
  assert.deepEqual(buildPickerGroups(CATEGORIES, "expense", "old"), groups);
  assert.deepEqual(buildPickerGroups(CATEGORIES, "expense", "food"), groups);
  assert.deepEqual(buildPickerGroups([category("job", "Employment", { kind: "income" })], "income"), []);
});

test("the filter matches inside the whole path, ignoring capitals", () => {
  const paths = (query) => filterPickerOptions(groups, query).map((option) => option.path);
  assert.deepEqual(paths("LUN"), ["Food & Drinks › Lunch"]);
  assert.deepEqual(paths(" food "), ["Food & Drinks › Lunch", "Food & Drinks › Other Food & Drinks"]);
  assert.deepEqual(paths("zzz"), []);
  assert.equal(paths("").length, 3);
});

test("a saved category that can still be chosen is preselected", () => {
  assert.deepEqual(initialPickerValue(CATEGORIES, groups, "lunch"), { categoryId: "lunch", hint: null });
  assert.deepEqual(initialPickerValue(CATEGORIES, buildPickerGroups(CATEGORIES, "expense", "pets"), "pets"), { categoryId: "pets", hint: null });
  assert.deepEqual(initialPickerValue(CATEGORIES, groups, ""), { categoryId: "", hint: null });
  assert.deepEqual(initialPickerValue(CATEGORIES, groups, "unknown"), { categoryId: "", hint: null });
});

test("an archived category and a parent with subcategories are not kept, and the hint says why", () => {
  assert.deepEqual(initialPickerValue(CATEGORIES, groups, "snacks"), { categoryId: "", hint: "Food & Drinks › Snacks is archived. Choose another category." });
  assert.deepEqual(initialPickerValue(CATEGORIES, groups, "old"), { categoryId: "", hint: "Old is archived. Choose another category." });
  assert.deepEqual(initialPickerValue(CATEGORIES, groups, "food"), { categoryId: "", hint: "Food & Drinks has subcategories now. Choose one of them." });
});

test("the database's refusals of a top-level category get their own texts", () => {
  const refused = { code: "23514", message: "transaction_category_refused", details: JSON.stringify({ reason: "category_has_subcategories" }) };
  assert.equal(transactionCategoryRefusal(refused), "This category now has subcategories. Reload the page, then choose one of them.");
  const childless = { ...refused, details: JSON.stringify({ reason: "category_needs_subcategory" }) };
  assert.equal(transactionCategoryRefusal(childless), "This category has no active subcategories. Add one in Categories, or choose another category.");
  assert.equal(transactionCategoryRefusal({ code: "23503", message: "category is unavailable or incompatible with the event type" }), null);
  assert.equal(transactionCategoryRefusal({}), null);
});

test("the filter ignores accents, in the name and in the query (#219)", () => {
  const list = buildPickerGroups([
    category("drinks-parent", "Food & Drinks"),
    category("cafes", "Drinks & Cafés", { parentId: "drinks-parent" }),
    category("resume", "Resume help", { parentId: "drinks-parent" }),
  ], "expense");
  const ids = (query) => filterPickerOptions(list, query).map((option) => option.id);
  assert.deepEqual(ids("cafe"), ["cafes"]);
  assert.deepEqual(ids("CAFÉ"), ["cafes"]);
  assert.deepEqual(ids("résumé"), ["resume"]);
});

test("the filter reads Vietnamese without its marks and keeps Japanese voiced letters apart (#219)", () => {
  const list = buildPickerGroups([
    category("p", "Synthetic parent"),
    category("move", "Đi lại", { parentId: "p" }),
    category("school", "がくひ", { parentId: "p" }),
  ], "expense");
  const ids = (query) => filterPickerOptions(list, query).map((option) => option.id);
  assert.deepEqual(ids("di lai"), ["move"]);
  assert.deepEqual(ids("ĐI LẠI"), ["move"]);
  assert.deepEqual(ids("がく"), ["school"]);
  assert.deepEqual(ids("かく"), []);
});
