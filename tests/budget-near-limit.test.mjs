// #195 (P-034): one near-limit threshold for the Dashboard budget bars and their share text. 80% is near its limit,
// inclusive, as on Categories (usage band: 80% and up is amber); 79.99% is not. Share text is two decimals, truncated.
import assert from "node:assert/strict";
import test from "node:test";
import { percentLevel, percentTextTone, percentTone } from "../src/components/dashboard/card-chrome.ts";

test("79.99% is ok, 80.00% and 80.01% are near the limit, over 100% is over", () => {
  assert.equal(percentLevel(79.99), "ok");
  assert.equal(percentLevel(80), "near");
  assert.equal(percentLevel(80.01), "near");
  assert.equal(percentLevel(100), "near");
  assert.equal(percentLevel(100.01), "over");
});

test("the bar and the share text use the same level", () => {
  assert.equal(percentTone(79.99), "bg-mint");
  assert.equal(percentTone(80), "bg-apricot");
  assert.equal(percentTextTone(80), "text-apricot");
  assert.equal(percentTextTone(79.99), "text-mint");
});
