// #195 F (P-033): each loading screen has the shape of the page it becomes (Accounts, Transactions),
// and the top bar keeps its inert search field (on phone, its icon button and the logo) while the route loads.
// The loading shell is the first part of a hard load, so the test loads the page and holds its data (the proxy's
// delay control holds every /rest/v1/ call for a few seconds). The proxy is started for this file (tests/browser/run.mjs).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const HOLD_MS = 4000;

// The shapes each loading screen draws (data-loading-shape), with their counts.
// Categories and Default budgets have one since #228. The Dashboard has none: a route boundary there also hides its
// server-rendered cards when scripts are off (tracked-assets.spec.mjs).
const SHAPES = {
  "/accounts": { title: 1, subtitle: 1, figure: 1, list: 1 },
  "/transactions": { title: 1, period: 1, toolbar: 1, row: 3 },
  "/categories": { title: 1, period: 1, add: 1, figure: 3, toolbar: 1, row: 5 },
  "/categories/defaults": { back: 1, title: 1, subtitle: 1, heading: 2, figure: 1, row: 5 },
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
  "/accounts": { title: "h1:visible", figure: ".account-networth", list: ".account-workspace-group" },
  "/transactions": { title: "h1.tx-title", period: '[role="group"][aria-label="Reporting period"]', toolbar: "button:has-text('Filters')", row: ".tx-list-card" },
  "/categories": { title: ".cat-header h1", period: '[role="group"][aria-label="Reporting period"]', add: ".cat-header .page-add-button", figure: ".cat-summary", toolbar: ".cat-toolbar", row: ".cat-list-card" },
  "/categories/defaults": { title: ".cat-header h1", figure: ".cat-list-card:has(.cat-default-overall)", row: '[aria-labelledby="default-categories"] .cat-list-card' },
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

// The Dashboard keeps no loading screen (see SHAPES): its first paint is the page's own content. The check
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

for (const target of ["/"]) {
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

// B6 for Categories (#228): the synthetic owner's categories, setup and budgets, seeded as spec 193 and 228 do, in this order.
function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

const currentMonthStart = () => `${tokyoDate(0).slice(0, 7)}-01`;

async function apiJson(context, pathName, token, body) {
  const response = await context.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// A yen expense posted through the app's own RPC, with the identity conversion the app records for yen.
async function postExpense(context, token, { categoryId, amount, occurredOn, merchant }) {
  const id = await apiJson(context, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: "JPY",
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 228 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: new Date(Date.parse(`${occurredOn}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString(),
  });
  await apiJson(context, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: id,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: "1",
    p_source_kind: "identity",
    p_provider_code: null,
    p_rate_effective_on: occurredOn,
    p_fetched_at: null,
    p_provider_metadata: {},
    p_resolution_reason: null,
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
  return id;
}

// Returns at once when the owner already has a category; otherwise makes the Gym expense, the setup row and the budgets.
async function seedCategories(context, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${OWNER_ID}'`) !== "0") return;
  const gymId = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'expense', 'Gym') RETURNING id`);
  await postExpense(context, token, { categoryId: gymId, amount: "500", occurredOn: tokyoDate(0), merchant: "Synthetic gym" });
  psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${OWNER_ID}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${OWNER_ID}', '${gymId}', '${currentMonthStart()}', 5000) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
  psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${OWNER_ID}', '${currentMonthStart()}', 20000) ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
}

// Test 24 (#228): this month's overall default and one category default, so the page is measured with defaults set.
function seedDefaults() {
  psql(`INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy) VALUES ('${OWNER_ID}', '${currentMonthStart()}', 20000) ON CONFLICT DO NOTHING`);
  const gymId = psql(`SELECT id FROM public.categories WHERE user_id = '${OWNER_ID}' AND name = 'Gym' ORDER BY created_at LIMIT 1`);
  psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${OWNER_ID}', '${gymId}', '${currentMonthStart()}', 5000) ON CONFLICT DO NOTHING`);
}

// B6 (#195, P-033): the loading shapes sit where the loaded page's blocks start. The loading shell and the loaded page
// are measured with the same data, so the only difference is the layout itself.
for (const target of ["/accounts", "/transactions", "/categories", "/categories/defaults"]) {
  for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
    test.describe(`B6: loading shapes line up with ${target} (${label})`, () => {
      test.use({ viewport });

      test(`the ${target} loading shapes are within 4px of the loaded page's blocks (the Accounts title within 2px)`, async ({ page, request }) => {
        assert.ok(proxy(), "the transaction failure proxy must be running for this file");
        const token = await authToken();
        if (target.startsWith("/categories")) await seedCategories(request, token);
        if (target === "/categories/defaults") seedDefaults();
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
