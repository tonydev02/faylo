import assert from "node:assert/strict";
import test from "node:test";
import { colourDisplay } from "../src/lib/categories/colour-choice.ts";
import { CATEGORY_TINT_SWATCHES, CATEGORY_TINTS, isCategoryTint } from "../src/lib/categories/tints.ts";

// #199: the colour picker. A top-level category shows the swatch of its icon's fixed colour until the owner chooses one,
// and submits no tint while untouched (so no tint column is written). A subcategory defaults to "Same as <parent>".

test("the ten swatches are the ten tints, once each, in the mockup's order, each with a name", () => {
  assert.deepEqual(CATEGORY_TINT_SWATCHES.map((swatch) => swatch.tint), ["neutral", "clay", "gold", "green", "teal", "sky", "blue", "indigo", "violet", "pink"]);
  assert.deepEqual([...CATEGORY_TINT_SWATCHES.map((swatch) => swatch.tint)].sort(), [...CATEGORY_TINTS].sort());
  const labels = CATEGORY_TINT_SWATCHES.map((swatch) => swatch.label);
  assert.equal(new Set(labels).size, 10);
  assert.ok(labels.every((label) => label.length > 0));
});

test("only the ten tint keys are tints", () => {
  assert.equal(isCategoryTint("clay"), true);
  assert.equal(isCategoryTint("amber"), false);
  assert.equal(isCategoryTint(null), false);
});

test("a top-level category shows its icon's colour and submits no tint until one is chosen", () => {
  assert.deepEqual(colourDisplay({ choice: null, storedTint: null, fixedTint: "teal", parentTint: null }), { mode: "choose", selected: "teal", submitted: null });
});

test("a stored tint is shown and submitted again", () => {
  assert.deepEqual(colourDisplay({ choice: null, storedTint: "clay", fixedTint: "teal", parentTint: null }), { mode: "choose", selected: "clay", submitted: "clay" });
});

test("a chosen tint wins over the stored and the fixed colour", () => {
  assert.deepEqual(colourDisplay({ choice: { mode: "tint", tint: "pink" }, storedTint: "clay", fixedTint: "teal", parentTint: null }), { mode: "choose", selected: "pink", submitted: "pink" });
});

test("a subcategory untouched with no stored tint is 'Same as' its parent and submits no tint", () => {
  assert.deepEqual(colourDisplay({ choice: null, storedTint: null, fixedTint: "neutral", parentTint: "gold" }), { mode: "same", selected: "gold", submitted: null });
});

test("a subcategory that chooses a colour submits it; choosing the parent's colour back submits an empty tint, stored as no tint", () => {
  assert.deepEqual(colourDisplay({ choice: { mode: "tint", tint: "sky" }, storedTint: null, fixedTint: "neutral", parentTint: "gold" }), { mode: "choose", selected: "sky", submitted: "sky" });
  assert.deepEqual(colourDisplay({ choice: { mode: "same" }, storedTint: "sky", fixedTint: "neutral", parentTint: "gold" }), { mode: "same", selected: "gold", submitted: "" });
});

test("a subcategory with a stored colour opens on 'Choose a colour' with that colour", () => {
  assert.deepEqual(colourDisplay({ choice: null, storedTint: "indigo", fixedTint: "neutral", parentTint: "gold" }), { mode: "choose", selected: "indigo", submitted: "indigo" });
});
