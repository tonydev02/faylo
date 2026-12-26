// #195 F (P-033): each loading screen has the shape of the page it becomes (Accounts, Transactions),
// and the top bar keeps its inert search field (on phone, its icon button and the logo) while the route loads.
// The loading shell is the first part of a hard load, so the test loads the page and holds its data (the proxy's
// delay control holds every /rest/v1/ call for a few seconds). The proxy is started for this file (tests/browser/run.mjs).
import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const HOLD_MS = 4000;

// The shapes each loading screen draws (data-loading-shape), with their counts.
// Categories and the Dashboard have no loading screen: #195 F names Accounts and Transactions only. A route boundary also hides
// the Dashboard's server-rendered cards when scripts are off (tracked-assets.spec.mjs).
const SHAPES = {
  "/accounts": { title: 1, subtitle: 1, figure: 1, list: 1 },
  "/transactions": { title: 1, period: 1, toolbar: 1, row: 3 },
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

// Categories and the Dashboard keep no loading screen (see SHAPES): their first paint is the page's own content. The check
// watches the whole load: an init script sets a flag when a loading shape is inserted anywhere in the document, the page is
// loaded with its data held, and the flag must stay unset. The same helper on /accounts (which has a loading screen) must set it.
const WATCH_LOADING_SHAPES = () => {
  window.__loadingShapeSeen = false;
  const check = () => {
    if (document.querySelector("[data-loading-shape]")) window.__loadingShapeSeen = true;
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });
  check();
};

// Each page's own content, visible once it has loaded.
const OWN_CONTENT = {
  "/": '[aria-labelledby="monthly-summary-title"]',
  "/categories": "h1:visible",
  "/accounts": "h1:visible",
};

async function loadWithHeldData(page, request, target) {
  await page.addInitScript(WATCH_LOADING_SHAPES);
  await setDelay(request, HOLD_MS);
  try {
    await page.goto(target);
    await expect(page.locator(OWN_CONTENT[target]).first()).toBeVisible({ timeout: 15_000 });
    await page.waitForLoadState("networkidle");
    return page.evaluate(() => window.__loadingShapeSeen === true);
  } finally {
    await setDelay(request, 0);
  }
}

for (const target of ["/categories", "/"]) {
  for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
    test.describe(`F: no loading screen for ${target} (${label})`, () => {
      test.use({ viewport });

      test(`the ${target} hard load never shows a loading shape, from first paint to its own content`, async ({ page, request }) => {
        assert.ok(proxy(), "the transaction failure proxy must be running for this file");
        assert.equal(await loadWithHeldData(page, request, target), false, "no loading shape was inserted during the load");
      });
    });
  }
}

// Positive control: the same helper on a route that does have a loading screen must see one.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`F: the loading-shape watch sees the Accounts loading screen (${label})`, () => {
    test.use({ viewport });

    test("the watch reports a loading shape on /accounts", async ({ page, request }) => {
      assert.ok(proxy(), "the transaction failure proxy must be running for this file");
      assert.equal(await loadWithHeldData(page, request, "/accounts"), true, "the watch sees the Accounts loading shape");
    });
  });
}
