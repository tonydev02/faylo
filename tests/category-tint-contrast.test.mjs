import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CATEGORY_TINTS } from "../src/lib/categories/tints.ts";

// #199: the ten tints are tokens in globals.css. The glyph of a category tile (its ink) must reach 3:1 against the tile
// (its background), the non-text contrast WCAG asks for. The values are read from the stylesheet, the app's source.
const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, "..", "src", "app", "globals.css"), "utf8");

function token(name) {
  const match = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  assert.ok(match, `token --color-${name} is defined`);
  return match[1];
}

function luminance(hex) {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r, g, b] = channels.map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function pairFor(tint) {
  if (tint === "neutral") return [token("chip-neutral-ink"), token("chip-neutral")];
  return [token(`tint-${tint}`), token(`tint-${tint}-bg`)];
}

test("every tint's glyph reaches 3:1 against its tile", () => {
  for (const tint of CATEGORY_TINTS) {
    const [ink, background] = pairFor(tint);
    const ratio = contrast(ink, background);
    assert.ok(ratio >= 3, `${tint}: ${ink} on ${background} is ${ratio.toFixed(2)}:1`);
  }
});

test("the five colours added in #199 carry the mockup's values", () => {
  assert.deepEqual(pairFor("clay"), ["#ebb79e", "#3a261c"]);
  assert.deepEqual(pairFor("gold"), ["#d4c390", "#322b16"]);
  assert.deepEqual(pairFor("sky"), ["#8fd0e1", "#153036"]);
  assert.deepEqual(pairFor("indigo"), ["#b1c3f3", "#242b3d"]);
  assert.deepEqual(pairFor("pink"), ["#e6b3cf", "#382430"]);
});

test("each non-neutral tint has a tile rule for category, transaction and account tiles", () => {
  for (const tint of CATEGORY_TINTS.filter((value) => value !== "neutral")) {
    for (const tile of ["cat-tile", "tx-tile", "account-tile"]) {
      assert.ok(css.includes(`.${tile}[data-tint="${tint}"]`), `${tile} ${tint}`);
    }
  }
});
