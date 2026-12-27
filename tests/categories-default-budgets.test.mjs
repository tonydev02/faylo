import assert from "node:assert/strict";
import test from "node:test";
import { buildDefaultBudgets, parseDefaultBudgetRows } from "../src/lib/categories/default-budgets.ts";
import { defaultBudgetsHref, parseDefaultBudgetsNotice } from "../src/lib/categories/default-budgets-link.ts";

// #193: the Default budgets page as pure data. Expected amounts are written out, not recomputed by the code under test.
const OVERALL = { category_id: null, is_archived: false, custom_jpy: null, default_jpy: null };
const FOOD = "00000000-0000-4000-8000-000000000001";
const LUNCH = "00000000-0000-4000-8000-000000000002";
const DINNER = "00000000-0000-4000-8000-000000000003";
const GYM = "00000000-0000-4000-8000-000000000004";
const OTHER = "00000000-0000-4000-8000-000000000005";
const ZZZ = "00000000-0000-4000-8000-000000000006";
const OLD = "00000000-0000-4000-8000-000000000007";
const BOOKS = "00000000-0000-4000-8000-000000000008";

const food = { id: FOOD, name: "Food & Drinks", parentId: null };
const lunch = { id: LUNCH, name: "Lunch", parentId: FOOD };
const dinner = { id: DINNER, name: "Dinner", parentId: FOOD };
const gym = { id: GYM, name: "Gym", parentId: null };
const row = (categoryId, defaultJpy, customJpy = null, archived = false) => ({ category_id: categoryId, is_archived: archived, custom_jpy: customJpy, default_jpy: defaultJpy });
const source = (categoryId, defaultJpy, customJpy = null, archived = false) => ({ categoryId, archived, customJpy, defaultJpy });

test("parseDefaultBudgetRows reads the overall and category rows, and keeps amounts as text", () => {
  const rows = parseDefaultBudgetRows([row(null, "300000", null), row(FOOD, "20000", "5000")]);
  assert.deepEqual(rows, [
    { categoryId: null, archived: false, customJpy: null, defaultJpy: "300000" },
    { categoryId: FOOD, archived: false, customJpy: "5000", defaultJpy: "20000" },
  ]);
});

test("parseDefaultBudgetRows returns null for every malformed answer", () => {
  assert.equal(parseDefaultBudgetRows(null), null);
  assert.equal(parseDefaultBudgetRows({}), null);
  assert.equal(parseDefaultBudgetRows([row(FOOD, "1000")]), null, "no overall row");
  assert.equal(parseDefaultBudgetRows([OVERALL, OVERALL]), null, "two overall rows");
  assert.equal(parseDefaultBudgetRows([OVERALL, row(FOOD, "12.5")]), null, "a decimal amount");
  assert.equal(parseDefaultBudgetRows([OVERALL, row(FOOD, "-1")]), null, "a negative amount");
  assert.equal(parseDefaultBudgetRows([OVERALL, row(FOOD, 12000)]), null, "a number amount");
  const withoutArchived = { category_id: FOOD, custom_jpy: null, default_jpy: "1000" };
  assert.equal(parseDefaultBudgetRows([OVERALL, withoutArchived]), null, "a missing is_archived");
});

test("a parent with its own default shows that default, not the sum of its subcategories", () => {
  const model = buildDefaultBudgets([food, lunch], [source(null, "60000"), source(FOOD, "20000"), source(LUNCH, "3000")]);
  assert.equal(model.groups[0].shownJpy, "20000");
  assert.equal(model.groups[0].fromSubcategories, false);
});

test("a parent without its own default shows the sum of its subcategories, marked from subcategories", () => {
  const model = buildDefaultBudgets([food, lunch, dinner], [source(null, "60000"), source(LUNCH, "8000"), source(DINNER, "4000")]);
  const parent = model.groups[0];
  assert.equal(parent.ownJpy, null);
  assert.equal(parent.shownJpy, "12000");
  assert.equal(parent.fromSubcategories, true);
});

test("with no default at all the shown amount is null, and a default of 0 is a default on a parent and on a subcategory", () => {
  const none = buildDefaultBudgets([gym], [source(null, "60000")]);
  assert.equal(none.groups[0].shownJpy, null);
  const zeroParent = buildDefaultBudgets([gym], [source(null, "60000"), source(GYM, "0")]);
  assert.equal(zeroParent.groups[0].shownJpy, "0");
  assert.equal(zeroParent.empty, false);
  const zeroSub = buildDefaultBudgets([food, lunch], [source(null, "60000"), source(LUNCH, "0")]);
  assert.equal(zeroSub.groups[0].shownJpy, "0");
  assert.equal(zeroSub.empty, false);
});

test("parents are A to Z and subcategories are A to Z with Other last", () => {
  const other = { id: OTHER, name: "Other Food", parentId: FOOD };
  const zzz = { id: ZZZ, name: "Zzz", parentId: FOOD };
  const model = buildDefaultBudgets([gym, other, zzz, food], [source(null, "60000")]);
  assert.deepEqual(model.groups.map((group) => group.name), ["Food & Drinks", "Gym"]);
  assert.deepEqual(model.groups[0].subcategories.map((sub) => sub.name), ["Zzz", "Other Food"]);
});

test("the total counts each parent once, with the parent's own default when it has one", () => {
  const model = buildDefaultBudgets([food, lunch, gym], [source(null, "60000"), source(FOOD, "20000"), source(LUNCH, "9000"), source(GYM, "5000")]);
  assert.equal(model.categoryTotalJpy, "25000");
});

test("assigned compares the total with the overall default", () => {
  const assigned = buildDefaultBudgets([gym], [source(null, "60000"), source(GYM, "25000")]).assigned;
  assert.deepEqual(assigned, { remainingJpy: "35000", overJpy: null, fillHundredths: 4166 });
  const zero = buildDefaultBudgets([gym], [source(null, "0")]).assigned;
  assert.deepEqual(zero, { remainingJpy: "0", overJpy: null, fillHundredths: 0 });
  assert.equal(buildDefaultBudgets([gym], [source(GYM, "5000")]).assigned, null, "no overall default");
  const over = buildDefaultBudgets([gym], [source(null, "10000"), source(GYM, "15000")]).assigned;
  assert.deepEqual(over, { remainingJpy: "0", overJpy: "5000", fillHundredths: 10000 });
});

test("empty and monthHasBudgets follow the month's values, and archived rows are not budgets", () => {
  const custom = buildDefaultBudgets([gym], [source(null, null, "5000"), source(GYM, null, "5000")]);
  assert.equal(custom.empty, true);
  assert.equal(custom.monthHasBudgets, true);
  const nothing = buildDefaultBudgets([gym], [source(null, null)]);
  assert.equal(nothing.empty, true);
  assert.equal(nothing.monthHasBudgets, false);
  const archivedOnly = buildDefaultBudgets([gym], [source(null, null), source(OLD, "9000", "700", true)]);
  assert.equal(archivedOnly.monthHasBudgets, false);
  assert.equal(archivedOnly.categoryTotalJpy, "0", "an archived category's default is not in the total");
});

test("amounts above 2^53 add up exactly", () => {
  const big = buildDefaultBudgets([gym, { id: BOOKS, name: "Books", parentId: null }], [source(null, "99999999999999999999"), source(GYM, "9007199254740993"), source(BOOKS, "1")]);
  assert.equal(big.categoryTotalJpy, "9007199254740994");
});

test("defaultBudgetsHref builds the page address with open, selected and notice", () => {
  const plain = new URL(defaultBudgetsHref(), "https://faylo.invalid");
  assert.equal(plain.pathname, "/categories/defaults");
  assert.equal(plain.search, "");
  const full = new URL(defaultBudgetsHref({ open: [FOOD, LUNCH], selectedId: "monthly", notice: "saved" }), "https://faylo.invalid");
  assert.equal(full.pathname, "/categories/defaults");
  assert.equal(full.searchParams.get("open"), `${FOOD},${LUNCH}`);
  assert.equal(full.searchParams.get("selected"), "monthly");
  assert.equal(full.searchParams.get("notice"), "saved");
});

test("parseDefaultBudgetsNotice accepts the three notices and refuses anything else", () => {
  assert.equal(parseDefaultBudgetsNotice("saved"), "saved");
  assert.equal(parseDefaultBudgetsNotice("removed"), "removed");
  assert.equal(parseDefaultBudgetsNotice("copied"), "copied");
  assert.equal(parseDefaultBudgetsNotice("x"), null);
});
