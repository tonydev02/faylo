import assert from "node:assert/strict";
import test from "node:test";
import { CATEGORY_ICON_KEYS } from "../src/lib/categories/icons.ts";
import { CATEGORY_TINTS, categoryIconTint } from "../src/lib/categories/tints.ts";

// #144: each icon key has one fixed tint for its row and drawer tile. The tints are the mockup's own (its
// data-tint values), so the sample categories of the mockup get the colours shown there.

test("every icon key has a tint, and the tints are the five of the mockup", () => {
  assert.deepEqual([...CATEGORY_TINTS], ["green", "blue", "violet", "teal", "neutral"]);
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
  assert.deepEqual(Object.keys(expected).sort(), [...CATEGORY_ICON_KEYS].sort());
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
