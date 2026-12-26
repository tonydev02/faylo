// #195 F (P-033): each loading screen has the shape of the page it becomes (Accounts, Transactions, Categories, Dashboard),
// and the top bar keeps its inert search field (on phone, its icon button and the logo) while the route loads.
// The loading shell is the first part of a hard load, so the test loads the page and holds its data (the proxy's
// delay control holds every /rest/v1/ call for a few seconds). The proxy is started for this file (tests/browser/run.mjs).
import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const HOLD_MS = 4000;

// The shapes each loading screen draws (data-loading-shape), with their counts. Categories and the Dashboard have no loading
// screen: a route loading boundary there streams the page after the first paint. On Categories the #128 Enter-on-row test then
// presses Enter before the rows hydrate (3 of 3 full runs failed with the boundary, 0 of 2 without); on the Dashboard the
// #tracked-assets first-paint test (5 s to see its card) failed in both CI runs with the boundary and passed without it.
// Both are owner decisions (see the PR).
const SHAPES = {
  "/accounts": { title: 1, figure: 1, list: 1 },
  "/transactions": { title: 1, toolbar: 1, list: 1 },
};

const proxy = () => process.env.FAYLO_BROWSER_PROXY_URL ?? "";

async function setDelay(request, delay) {
  const response = await request.post(`${proxy()}/__control`, { data: { fail: [], delay } });
  assert.equal(response.status(), 200, "the proxy accepts the delay control");
}

for (const [target, expected] of Object.entries(SHAPES)) {
  for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
    test.describe(`F: loading screen for ${target} (${label})`, () => {
      test.use({ viewport });

      test(`the ${target} loading screen is shaped like the page, with the search field in the top bar`, async ({ page, request }) => {
        assert.ok(proxy(), "the transaction failure proxy must be running for this file");
        await setDelay(request, HOLD_MS);
        try {
          await page.goto(target, { waitUntil: "commit" });
          // Only the visible header counts: the page's own header is in the stream, hidden, until its boundary is revealed.
          const header = page.locator("header.app-header:visible");
          await expect(header).toHaveCount(1);
          if (viewport === DESKTOP) {
            await expect(header.getByRole("textbox", { name: "Search transactions", exact: true })).toBeDisabled();
          } else {
            await expect(header.getByRole("button", { name: "Search transactions", exact: true })).toBeDisabled();
            await expect(header.getByRole("link", { name: "Faylo dashboard", exact: true })).toBeVisible();
          }

          for (const [kind, count] of Object.entries(expected)) {
            await expect(page.locator(`[data-loading-shape="${kind}"]`)).toHaveCount(count);
          }
          const radii = await page.locator("[data-loading-shape]").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).borderRadius));
          assert.ok(radii.length > 0, "the loading screen has shapes");
          for (const radius of radii) assert.equal(radius, "12px");
          await expect(page.locator("[data-loading-shape]").first()).toHaveClass(/motion-safe:animate-pulse/);
          await expect(page.locator(".tx-row")).toHaveCount(0);
        } finally {
          await setDelay(request, 0);
        }
      });
    });
  }
}

// Categories and the Dashboard keep no loading screen (see SHAPES): their first paint is the page's own content.
for (const target of ["/categories", "/"]) {
  for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
    test.describe(`F: no loading screen for ${target} (${label})`, () => {
      test.use({ viewport });

      test(`the ${target} hard load shows no loading shape while its data is held`, async ({ page, request }) => {
        assert.ok(proxy(), "the transaction failure proxy must be running for this file");
        await setDelay(request, HOLD_MS);
        try {
          await page.goto(target, { waitUntil: "commit" });
          await expect(page.locator("[data-loading-shape]")).toHaveCount(0);
        } finally {
          await setDelay(request, 0);
        }
      });
    });
  }
}
