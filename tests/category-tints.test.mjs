import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CATEGORY_ICON_KEYS } from "../src/lib/categories/icons.ts";
import { CATEGORY_TINTS, categoryIconTint } from "../src/lib/categories/tints.ts";

// #144: each icon key has one fixed tint for its row and drawer tile. The tints are the mockup's own (its
// data-tint values), so the sample categories of the mockup get the colours shown there.

// #198: a category can store one of ten tints; the first five are the mockup's and keep their colours.
test("every icon key has a tint, and the tints are the ten of the #198 palette", () => {
  assert.deepEqual([...CATEGORY_TINTS], ["green", "blue", "violet", "teal", "neutral", "clay", "gold", "sky", "indigo", "pink"]);
  for (const key of CATEGORY_ICON_KEYS) {
    assert.ok(CATEGORY_TINTS.includes(categoryIconTint(key)), `${key} has a tint from the set`);
  }
});

test("the icon tints match the mockup's sample categories", () => {
  const expected = {
    fork: "teal", cup: "teal", basket: "green", gamepad: "violet", heart: "blue", train: "blue", bolt: "neutral",
    bag: "violet", card: "neutral", house: "neutral", pulse: "green", gift: "violet", dumbbell: "neutral",
    wallet: "green", laptop: "blue", percent: "neutral", refund: "teal", briefcase: "neutral", tag: "neutral",
  };
  // The keys added in #198 have no fixed tint yet, so the check is that each #129 key is in the set and its tint holds.
  for (const key of Object.keys(expected)) assert.ok(CATEGORY_ICON_KEYS.includes(key), key);
  for (const [key, tint] of Object.entries(expected)) {
    assert.equal(categoryIconTint(key), tint, `${key} is ${tint}`);
  }
});

test("the same icon always gets the same tint, and no tint is amber or red", () => {
  for (const key of CATEGORY_ICON_KEYS) {
    assert.equal(categoryIconTint(key), categoryIconTint(key));
  }
  assert.equal(CATEGORY_TINTS.includes("amber"), false);
  assert.equal(CATEGORY_TINTS.includes("red"), false);
});

// #199: the tint list must equal the database's categories_tint_known check (the newest migration that defines it), in
// both directions, as the icon keys do.
test("the tint list equals the categories_tint_known check in the newest migration that defines it", () => {
  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
  const definitions = readdirSync(migrationsDir).sort().filter((file) => {
    return readFileSync(path.join(migrationsDir, file), "utf8").includes("categories_tint_known");
  });
  const newest = readFileSync(path.join(migrationsDir, definitions.at(-1)), "utf8");
  const block = newest.slice(newest.indexOf("categories_tint_known"));
  const listed = [...block.slice(0, block.indexOf(")")).matchAll(/'([a-z]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...listed].sort(), [...CATEGORY_TINTS].sort());
});
