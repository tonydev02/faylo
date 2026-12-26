// #195 F (P-033): each loading screen has the shape of the page it becomes (Accounts, Transactions),
// and the top bar keeps its inert search field (on phone, its icon button and the logo) while the route loads.
// The loading shell is the first part of a hard load, so the test loads the page and holds its data (the proxy's
// delay control holds every /rest/v1/ call for a few seconds). The proxy is started for this file (tests/browser/run.mjs).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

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

// listOk: also let the transaction list load (the proxy fails it by default); only the B6 test on /transactions needs it.
async function setDelay(request, delay, listOk = false) {
  const data = { fail: [], delay, ...(listOk ? { listTransactions: "ok" } : {}) };
  const response = await request.post(`${proxy()}/__control`, { data });
  assert.equal(response.status(), 200, "the proxy accepts the delay control");
}

// B6 (#195, P-033): the synthetic owner's API calls, to seed one JPY account for the layout check.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";

async function authToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function createJpyAccount(request, token, name) {
  const response = await request.fetch(`${SUPABASE_URL}/rest/v1/accounts`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    data: [{ user_id: OWNER_ID, name, account_kind: "bank", currency_code: "JPY", opening_balance: 100000, opening_as_of: "2026-01-01" }],
  });
  assert.ok(response.ok(), `the synthetic account is created (${response.status()})`);
}

// The real page's first block per shape, and the loading shape it must line up with (#195 review 2, B6).
const LOADED = {
  "/accounts": { title: "h1:visible", figure: ".account-networth" },
  "/transactions": { title: "h1.tx-title", period: '[role="group"][aria-label="Reporting period"]', toolbar: "button:has-text('Filters')", row: ".tx-list-card" },
};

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

// B6 (#195, P-033): the loading shapes sit where the loaded page's blocks start. The loading shell and the loaded page
// are measured with the same data, so the only difference is the layout itself.
for (const target of ["/accounts", "/transactions"]) {
  for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
    test.describe(`B6: loading shapes line up with ${target} (${label})`, () => {
      test.use({ viewport });

      test(`the ${target} loading shapes are within 4px of the loaded page's blocks (the Accounts title within 2px)`, async ({ page, request }) => {
        assert.ok(proxy(), "the transaction failure proxy must be running for this file");
        const token = await authToken();
        await createJpyAccount(request, token, `B6 account ${randomUUID().slice(0, 6)}`);
        const topsOf = (selector) => page.locator(selector).first().evaluate((node) => Math.round(node.getBoundingClientRect().top));
        await setDelay(request, HOLD_MS, true);
        const loading = {};
        try {
          await page.goto(target, { waitUntil: "commit" });
          for (const kind of Object.keys(LOADED[target])) {
            await expect(page.locator(`[data-loading-shape="${kind}"]`).first()).toBeVisible();
            loading[kind] = await topsOf(`[data-loading-shape="${kind}"]`);
          }
        } finally {
          // The loaded page below needs its data; the hold is released after the loading tops are read.
          await setDelay(request, 0, true);
        }
        const loaded = {};
        for (const [kind, selector] of Object.entries(LOADED[target])) {
          await expect(page.locator(selector).first()).toBeVisible({ timeout: 15_000 });
          loaded[kind] = await topsOf(selector);
        }
        for (const kind of Object.keys(loaded)) {
          const tolerance = target === "/accounts" && kind === "title" && viewport === PHONE ? 2 : 4;
          assert.ok(
            Math.abs(loading[kind] - loaded[kind]) <= tolerance,
            `${kind}: the loading shape top ${loading[kind]}px and the loaded block top ${loaded[kind]}px differ by more than ${tolerance}px`,
          );
        }
      });
    });
  }
}
