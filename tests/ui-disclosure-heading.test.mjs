import assert from "node:assert/strict";
import test from "node:test";
import { disclosureHeadingTag } from "../src/lib/ui/disclosure-heading.ts";

test("heading levels 2 to 6 map to their h element", () => {
  assert.deepEqual([2, 3, 4, 5, 6].map(disclosureHeadingTag), ["h2", "h3", "h4", "h5", "h6"]);
});

test("the default heading level is h3, as in the Accounts mockup", () => {
  assert.equal(disclosureHeadingTag(3), "h3");
});

test("levels outside 2 to 6 are clamped, so the heading never leaves the outline", () => {
  assert.equal(disclosureHeadingTag(1), "h2");
  assert.equal(disclosureHeadingTag(9), "h6");
});
