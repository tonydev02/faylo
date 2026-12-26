import assert from "node:assert/strict";
import test from "node:test";
import { mergeOpenParents, parseOpenParents } from "../src/lib/categories/open-parents.ts";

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

// #200 W14: a refusal's link keeps the parents the owner has open, and adds the parent it names (no duplicates).
test("a refusal link keeps the open parents and adds the one it names, first the open ones", () => {
  assert.equal(
    mergeOpenParents(`/categories?month=2026-12&tab=expense&open=${B}`, `${A}`),
    `/categories?month=2026-12&tab=expense&open=${A},${B}`,
  );
  assert.equal(mergeOpenParents(`/categories?month=2026-12&open=${B}`, `${B},${A}`), `/categories?month=2026-12&open=${B},${A}`);
  assert.equal(mergeOpenParents(`/categories?month=2026-12&open=${B}`, ""), `/categories?month=2026-12&open=${B}`);
});

test("a refusal link keeps its selected drawer and changes nothing else", () => {
  assert.equal(
    mergeOpenParents(`/categories?month=2026-12&tab=expense&selected=${B}&open=${B}`, `${A}`),
    `/categories?month=2026-12&tab=expense&selected=${B}&open=${A},${B}`,
  );
  assert.equal(mergeOpenParents("/categories?month=2026-12&selected=monthly", `${A}`), "/categories?month=2026-12&selected=monthly");
});
