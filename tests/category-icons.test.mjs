import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  CATEGORY_ICON_KEYS,
  CATEGORY_ICON_NEUTRAL,
  categoryIconFor,
  defaultCategoryIcon,
  isCategoryIconKey,
  parseCategoryIconField,
} from "../src/lib/categories/icons.ts";

// #129: a category's icon is the one the owner saved, or else one picked from its name. The names below are the
// categories of the approved Categories mockup, so the defaults shown there are the defaults the app shows.

// #198: the set grew to the mockup's Lucide-based list. The nineteen #129 keys are still in it and unchanged.
const ORIGINAL_NINETEEN = ["fork", "cup", "basket", "gamepad", "heart", "train", "bolt", "bag", "card", "house", "pulse",
  "gift", "dumbbell", "wallet", "laptop", "percent", "refund", "briefcase", "tag"];

test("the icon set is the 172 keys (162 of the approved mockup and ten account icons), with the nineteen of #129 among them and the neutral tag", () => {
  assert.equal(CATEGORY_ICON_KEYS.length, 172);
  assert.equal(new Set(CATEGORY_ICON_KEYS).size, 172);
  assert.equal(CATEGORY_ICON_NEUTRAL, "tag");
  for (const key of ORIGINAL_NINETEEN) assert.ok(CATEGORY_ICON_KEYS.includes(key), key);
});

// The key list here and the categories_icon_known check must be the same set. The check lives in the newest migration
// that defines it; this test reads that migration and fails when the two drift apart.
test("the icon keys match the categories_icon_known check in the newest migration that defines it", () => {
  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
  const definitions = readdirSync(migrationsDir).sort().filter((file) => {
    return readFileSync(path.join(migrationsDir, file), "utf8").includes("ADD CONSTRAINT categories_icon_known");
  });
  const newest = readFileSync(path.join(migrationsDir, definitions.at(-1)), "utf8");
  const block = newest.slice(newest.indexOf("ADD CONSTRAINT categories_icon_known"));
  const listed = [...block.slice(0, block.indexOf(");")).matchAll(/'([a-z0-9-]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...listed].sort(), [...CATEGORY_ICON_KEYS].sort());
});

test("the mockup's category names get the mockup's icons", () => {
  const expected = {
    "Dining out": "fork",
    "Coffee": "cup",
    "Groceries": "basket",
    "Entertainment": "gamepad",
    "Family & Hometown": "heart",
    "Transport": "train",
    "Utilities": "bolt",
    "Shopping": "bag",
    "Subscriptions": "card",
    "Rent": "house",
    "Health & fitness": "pulse",
    "Gifts": "gift",
    "Gym membership": "dumbbell",
    "Salary": "wallet",
    "Freelance": "laptop",
    "Interest": "percent",
    "Refunds": "refund",
    "Gifts received": "gift",
    "Side project": "briefcase",
  };
  for (const [name, icon] of Object.entries(expected)) {
    assert.equal(defaultCategoryIcon(name), icon, name);
  }
});

test("the same name always gives the same icon, whatever its case or surrounding spaces", () => {
  assert.equal(defaultCategoryIcon("Dining out"), defaultCategoryIcon("Dining out"));
  assert.equal(defaultCategoryIcon("dining OUT"), "fork");
  assert.equal(defaultCategoryIcon("  Dining out  "), "fork");
});

test("a name with no match gets the neutral default", () => {
  assert.equal(defaultCategoryIcon("Zebra"), CATEGORY_ICON_NEUTRAL);
  assert.equal(defaultCategoryIcon(""), CATEGORY_ICON_NEUTRAL);
  assert.equal(defaultCategoryIcon("   "), CATEGORY_ICON_NEUTRAL);
  assert.equal(defaultCategoryIcon("ランチ"), CATEGORY_ICON_NEUTRAL);
});

test("a keyword must start a word, so 'current' does not pick the rent icon", () => {
  assert.equal(defaultCategoryIcon("Current account fees"), CATEGORY_ICON_NEUTRAL);
  assert.equal(defaultCategoryIcon("Rent"), "house");
});

test("a saved icon wins over the name's default", () => {
  assert.equal(categoryIconFor({ name: "Dining out", icon: "gift" }), "gift");
});

test("without a saved icon, the icon comes from the current name", () => {
  assert.equal(categoryIconFor({ name: "Dining out", icon: null }), "fork");
  assert.equal(categoryIconFor({ name: "Zebra", icon: null }), CATEGORY_ICON_NEUTRAL);
});

test("only keys of the icon set are valid icons", () => {
  assert.equal(isCategoryIconKey("fork"), true);
  assert.equal(isCategoryIconKey("tag"), true);
  assert.equal(isCategoryIconKey("skull"), false);
  assert.equal(isCategoryIconKey(""), false);
  assert.equal(isCategoryIconKey(null), false);
  assert.equal(isCategoryIconKey(undefined), false);
});

test("the form's icon field: empty means no saved icon, a key is kept, anything else is refused", () => {
  assert.deepEqual(parseCategoryIconField(""), { ok: true, value: null });
  assert.deepEqual(parseCategoryIconField(undefined), { ok: true, value: null });
  assert.deepEqual(parseCategoryIconField(null), { ok: true, value: null });
  assert.deepEqual(parseCategoryIconField("gift"), { ok: true, value: "gift" });
  assert.deepEqual(parseCategoryIconField("skull"), { ok: false });
  assert.deepEqual(parseCategoryIconField(["gift"]), { ok: false });
});
