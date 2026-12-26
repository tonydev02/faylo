import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { STARTING_SET } from "../src/lib/categories/starting-set.ts";

// #202: the starting set the screen shows must be the one set_up_categories inserts (#194, migration 20261225010000).
const migration = readFileSync(new URL("../supabase/migrations/20261225010000_two_layer_categories.sql", import.meta.url), "utf8");

function insertText(marker) {
  const start = migration.indexOf(marker);
  assert.notEqual(start, -1, `${marker.trim()} is in the migration`);
  return migration.slice(start, migration.indexOf(";", start));
}

const migrationParents = [...insertText("INSERT INTO setup_starting_parents ").matchAll(/\('([^']+)', '(expense|income)', '([^']+)', '([^']+)', (\d+)\)/g)]
  .map(([, name, kind, icon, tint]) => ({ name, kind, icon, tint }));
const migrationSubs = [...insertText("INSERT INTO setup_starting_subs ").matchAll(/\('([^']+)', '([^']+)', '([^']+)'\)/g)]
  .map(([, parent, name]) => ({ parent, name }));

test("the migration and the app hold the same 15 parents and 69 subcategories", () => {
  assert.equal(migrationParents.length, 15);
  assert.equal(migrationSubs.length, 69);
  assert.equal(STARTING_SET.length, 15);
  assert.equal(STARTING_SET.reduce((count, parent) => count + parent.subcategories.length, 0), 69);
});

test("each parent has the same name, kind, icon and tint in the same order as the migration", () => {
  assert.deepEqual(
    STARTING_SET.map(({ name, kind, icon, tint }) => ({ name, kind, icon, tint })),
    migrationParents,
  );
});

test("each parent has the same subcategories in the same order as the migration", () => {
  for (const parent of STARTING_SET) {
    const expected = migrationSubs.filter((sub) => sub.parent === parent.name).map((sub) => sub.name);
    assert.deepEqual([...parent.subcategories], expected, parent.name);
  }
});

test("the last subcategory of every parent is its Other catch-all, except Miscellaneous Income", () => {
  for (const parent of STARTING_SET) {
    const last = parent.subcategories[parent.subcategories.length - 1];
    if (parent.name === "Other Income") {
      assert.equal(last, "Miscellaneous Income");
    } else {
      assert.ok(last.startsWith("Other"), `${parent.name} ends with ${last}`);
    }
  }
});
