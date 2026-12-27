import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { categoryIconElement } from "../src/lib/categories/icon-render.ts";
import { CATEGORY_ICON_NODES } from "../src/lib/categories/icon-nodes.ts";
import { CATEGORY_ICON_LABELS } from "../src/lib/categories/icon-labels.ts";
import { CATEGORY_ICON_GROUPS, CATEGORY_ICON_MOST_USED_COUNT } from "../src/lib/categories/icon-groups.ts";
import { CATEGORY_ICON_KEYS } from "../src/lib/categories/icons.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const render = (icon) => renderToStaticMarkup(categoryIconElement(icon, "cat-tile-icon"));

// #199: the nineteen keys of #129 keep the glyph they render today. The fixture is the markup taken from the #129
// component before the Lucide change, so a change to any of them fails here.
test("each of the nineteen #129 icons renders the markup it rendered before #199", () => {
  const pinned = JSON.parse(readFileSync(path.join(here, "fixtures", "category-icons-19.json"), "utf8"));
  assert.deepEqual(Object.keys(pinned).sort(), [
    "fork", "cup", "basket", "gamepad", "heart", "train", "bolt", "bag", "card", "house",
    "pulse", "gift", "dumbbell", "wallet", "laptop", "percent", "refund", "briefcase", "tag",
  ].sort());
  for (const [icon, markup] of Object.entries(pinned)) assert.equal(render(icon), markup, icon);
});

test("every key of the database's known set renders its drawing, and the reverse holds", () => {
  assert.equal(CATEGORY_ICON_KEYS.length, 162);
  assert.deepEqual(Object.keys(CATEGORY_ICON_NODES).sort(), [...CATEGORY_ICON_KEYS].sort());
  for (const icon of CATEGORY_ICON_KEYS) {
    assert.ok(CATEGORY_ICON_NODES[icon].length > 0, `${icon} has drawing nodes`);
    const markup = render(icon);
    assert.match(markup, /^<svg [^>]*aria-hidden="true"/, icon);
    assert.ok(markup.includes(`data-icon="${icon}"`), icon);
    assert.ok(markup.includes('viewBox="0 0 24 24"'), icon);
    assert.ok(markup.length > 120, `${icon} has children`);
  }
});

test("the svg takes the caller's class and is decorative", () => {
  const markup = renderToStaticMarkup(createElement("div", null, categoryIconElement("gift", "tx-tile-icon")));
  assert.match(markup, /^<div><svg aria-hidden="true" class="tx-tile-icon" data-icon="gift"/);
  assert.ok(!markup.includes("<title"));
});

test("every key has a picker label, and the labels are unique", () => {
  assert.deepEqual(Object.keys(CATEGORY_ICON_LABELS).sort(), [...CATEGORY_ICON_KEYS].sort());
  const labels = Object.values(CATEGORY_ICON_LABELS);
  assert.equal(new Set(labels).size, labels.length);
  for (const label of labels) assert.ok(label.trim().length > 0);
});

test("the picker groups hold every key once per group, in twelve groups, with Most used first and 16 icons", () => {
  assert.equal(CATEGORY_ICON_GROUPS.length, 12);
  assert.equal(CATEGORY_ICON_GROUPS[0].id, "most");
  assert.equal(CATEGORY_ICON_GROUPS[0].label, "Most used");
  assert.equal(CATEGORY_ICON_MOST_USED_COUNT, 16);
  assert.equal(CATEGORY_ICON_GROUPS[0].icons.length, 16);
  assert.equal(new Set(CATEGORY_ICON_GROUPS.map((group) => group.id)).size, 12);
  for (const group of CATEGORY_ICON_GROUPS) {
    assert.equal(new Set(group.icons).size, group.icons.length, `${group.id} has no repeats`);
    for (const icon of group.icons) assert.ok(CATEGORY_ICON_KEYS.includes(icon), `${group.id}: ${icon}`);
  }
  const covered = new Set(CATEGORY_ICON_GROUPS.flatMap((group) => group.icons));
  assert.deepEqual([...covered].filter((icon) => !CATEGORY_ICON_KEYS.includes(icon)), []);
  assert.deepEqual(CATEGORY_ICON_KEYS.filter((icon) => !covered.has(icon)), []);
});
