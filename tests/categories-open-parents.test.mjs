import assert from "node:assert/strict";
import test from "node:test";
import { parseOpenParents } from "../src/lib/categories/open-parents.ts";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";

test("the open list is read from ?open as comma-separated category ids", () => {
  assert.deepEqual(parseOpenParents(`${A},${B}`), [A, B]);
  assert.deepEqual(parseOpenParents(""), []);
});

test("anything that is not a category id is dropped, and duplicates are kept once", () => {
  assert.deepEqual(parseOpenParents(`${A},nope,${A},<script>,${B}`), [A, B]);
  assert.deepEqual(parseOpenParents("all"), []);
});

test("the list is capped so a long URL cannot grow the page without limit", () => {
  const ids = Array.from({ length: 300 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
  assert.equal(parseOpenParents(ids.join(",")).length, 200);
});
