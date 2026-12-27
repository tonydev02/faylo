import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #228: the polish after the redesign. Synthetic data only. Phase A (this file's fixture and shots) takes the
// before and after screenshots; the look and wording assertions are added in Phase B.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOT_DIR = process.env.FAYLO_228_SHOTS ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: "serial" });

const state = {};

// The proxy's failure switches. Every test that sets one releases it in a finally block.
const control = async (request, data = {}) => {
  const response = await request.post(`${process.env.FAYLO_BROWSER_PROXY_URL}/__control`, { data: { fail: [], delay: 0, listTransactions: "ok", ...data } });
  assert.equal(response.status(), 200);
};

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function tokyoToday() {
  return tokyoDate(0);
}

// The first day of this month in Tokyo, as the budget tables store it.
function currentMonthStart() {
  return `${tokyoToday().slice(0, 7)}-01`;
}

async function authorised() {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0);
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function api(request, method, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  assert.ok(response.ok(), `${method} ${pathName} failed: ${response.status()} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

async function insertAccount(request, token, { status, ...row }) {
  const [created] = await api(request, "POST", "/rest/v1/accounts", token, [{ user_id: OWNER_ID, include_in_assets: true, ...row }]);
  if (status) await api(request, "PATCH", `/rest/v1/accounts?id=eq.${created.id}`, token, { status });
  return created.id;
}

function recordGold(request, token, accountId, entry) {
  return api(request, "POST", "/rest/v1/rpc/record_gold_entry", token, {
    p_account_id: accountId,
    p_kind: entry.kind,
    p_occurred_on: entry.occurredOn,
    p_grams: entry.grams === undefined ? null : String(entry.grams),
    p_price_per_gram: entry.pricePerGram === undefined ? null : String(entry.pricePerGram),
    p_total_paid: entry.totalPaid === undefined ? null : String(entry.totalPaid),
  });
}

function recordValuation(request, token, accountId, valuedOn, value) {
  return api(request, "POST", "/rest/v1/rpc/record_investment_valuation", token, { p_account_id: accountId, p_valued_on: valuedOn, p_value: String(value) });
}

function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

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

// A yen expense posted through the app's own RPC, with the identity conversion the app records for yen. Returns its id.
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

// Waits for the drawer's slide-in and any other animation, so a shot is taken on the settled layout.
async function settled(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

async function snap(page, name) {
  await settled(page);
  const { width } = page.viewportSize();
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${width}.png`) });
}

async function visit(page, url) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
}

const drawerOf = (page) => page.getByRole("dialog");

// One state at both sizes. `steps` runs on the loaded page before the shot.
async function shotBoth(page, name, url, steps) {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await visit(page, url);
    if (steps) await steps(page);
    await snap(page, name);
  }
}

// One state at both sizes with a proxy failure set for the whole load (always released).
async function shotFailing(request, page, name, failPath, url, steps) {
  await control(request, { fail: [failPath] });
  try {
    await shotBoth(page, name, url, steps);
  } finally {
    await control(request);
  }
}

test("the fixture: accounts, gold, an archived account, and a Gym expense with its setup and budgets", async ({ request }) => {
  await control(request);
  const token = await authorised();
  const opened = tokyoDate(-60);
  state.token = token;
  state.bankId = await insertAccount(request, token, { name: "Everyday", account_kind: "bank", currency_code: "JPY", opening_balance: "842310", opening_as_of: opened });
  state.investmentId = await insertAccount(request, token, { name: "Brokerage", account_kind: "investment", currency_code: "JPY", opening_balance: "1000000", opening_as_of: opened });
  await recordValuation(request, token, state.investmentId, tokyoDate(-20), 1100000);
  await recordValuation(request, token, state.investmentId, tokyoDate(-10), 1182400);
  state.goldId = await insertAccount(request, token, { name: "Gold 24K", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  await recordGold(request, token, state.goldId, { kind: "starting", occurredOn: tokyoDate(-30), grams: 50, totalPaid: 550000 });
  await recordGold(request, token, state.goldId, { kind: "price", occurredOn: tokyoDate(-2), pricePerGram: 14850 });
  state.oldCashId = await insertAccount(request, token, { name: "Old cash", account_kind: "cash", currency_code: "JPY", opening_balance: "4200", opening_as_of: opened, status: "archived" });
  // The posting comes before the setup row: after #227 an expense cannot be posted under a top-level category once the setup exists.
  const gymId = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'expense', 'Gym') RETURNING id`);
  state.expenseId = await postExpense(request, token, { categoryId: gymId, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
  psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${OWNER_ID}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${OWNER_ID}', '${gymId}', '${currentMonthStart()}', 5000) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
  psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${OWNER_ID}', '${currentMonthStart()}', 20000) ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
});

test("shots: the states of #228 at 1440 and 390, saved to FAYLO_228_SHOTS", async ({ page, request }) => {
  test.skip(!SHOT_DIR, "the shots are taken on request (FAYLO_228_SHOTS)");
  // About 31 states at two sizes take longer than the default 180 s test timeout.
  test.setTimeout(420_000);
  await control(request);
  const { bankId, investmentId, goldId, oldCashId, expenseId } = state;
  const brokerage = `/accounts?selected=${investmentId}`;
  const everyday = `/accounts?selected=${bankId}`;
  const openHistory = async (p) => drawerOf(p).getByRole("button", { name: /^Value history/ }).click();
  const openEntries = async (p) => drawerOf(p).getByRole("button", { name: /^Entries/ }).click();

  // Drawer states: value history (edit and delete), invested so far, gold entries, account settings.
  await shotBoth(page, "value-edit", brokerage, async (p) => {
    await openHistory(p);
    await drawerOf(p).getByRole("button", { name: /^Edit value of / }).first().click();
  });
  await shotBoth(page, "value-delete", brokerage, async (p) => {
    await openHistory(p);
    await drawerOf(p).getByRole("button", { name: /^Delete value of / }).first().click();
  });
  await shotBoth(page, "invested", `${brokerage}&invested=1`);
  await shotBoth(page, "gold-add", `/accounts?selected=${goldId}`);
  await shotBoth(page, "gold-edit", `/accounts?selected=${goldId}`, async (p) => {
    await openEntries(p);
    await drawerOf(p).getByRole("button", { name: /^Edit / }).first().click();
  });
  await shotBoth(page, "gold-delete", `/accounts?selected=${goldId}`, async (p) => {
    await openEntries(p);
    await drawerOf(p).getByRole("button", { name: /^Delete / }).first().click();
  });
  await shotBoth(page, "account-settings", `${everyday}&edit=1`, async (p) => {
    await drawerOf(p).getByRole("button", { name: "Archive account", exact: true }).scrollIntoViewIfNeeded();
  });
  await shotBoth(page, "account-settings-delete", `${everyday}&edit=1`, async (p) => {
    await drawerOf(p).getByRole("button", { name: "Delete account permanently", exact: true }).scrollIntoViewIfNeeded();
  });

  // The pages of the wording and notice tests (#228 section 6.1, tests 6 to 18). Failures are set on the proxy.
  await shotFailing(request, page, "t06a", "/rest/v1/payment_methods", "/transactions?create=expense");
  await shotFailing(request, page, "t07a", "/rest/v1/payment_methods", "/");
  await shotFailing(request, page, "t08a", "/rest/v1/rpc/monthly_category_rollup", "/");
  await shotFailing(request, page, "t09a", "/rest/v1/payment_methods", "/settings");
  await shotFailing(request, page, "t10a", "/rest/v1/rpc/investment_account_values", brokerage);
  await shotFailing(request, page, "t11a", "/rest/v1/investment_valuations", brokerage, openHistory);
  await shotFailing(request, page, "t12a", "/rest/v1/rpc/investment_account_values", `/accounts?selected=${goldId}`);
  await shotFailing(request, page, "t13a", "/rest/v1/rpc/account_balances_as_of", everyday);
  await shotBoth(page, "t14a", "/accounts?notice=saved");
  await shotBoth(page, "t14b", `${everyday}&notice=saved`);
  await shotBoth(page, "t14c", `/transactions?selected=${expenseId}&notice=created`);
  await shotBoth(page, "t14d", "/settings?periodSaved=1");
  await shotBoth(page, "t14e", "/settings?methodSaved=1");
  await shotBoth(page, "t15a", `/transactions?selected=${expenseId}&fx=changed`);
  await shotBoth(page, "t16a", "/accounts?notice=include-failed");
  await shotBoth(page, "t16b", `${everyday}&notice=exclude-failed`);
  await shotBoth(page, "t17a", `/accounts?selected=${oldCashId}&edit=1`);
  await shotBoth(page, "t18a", `${everyday}&edit=1`, async (p) => {
    await p.locator("#delete-account-confirmation").fill("Wrong");
    await drawerOf(p).getByRole("button", { name: "Delete account permanently", exact: true }).click();
    await p.locator("[data-refusal-message]").waitFor();
  });
  await shotBoth(page, "t18b", `${everyday}&edit=1`, async (p) => {
    await p.locator("#rename-account").fill("   ");
    await drawerOf(p).getByRole("button", { name: "Save account changes", exact: true }).click();
  });

  // The Categories pages and their loading screens (#228 section 5). The loading shots wait 1500 ms, not for a shape.
  await shotBoth(page, "categories", "/categories");
  await shotBoth(page, "defaults", "/categories/defaults");
  for (const [name, url] of [["categories-loading", "/categories"], ["defaults-loading", "/categories/defaults"]]) {
    await control(request, { delay: 4000 });
    try {
      for (const viewport of [DESKTOP, PHONE]) {
        await page.setViewportSize(viewport);
        await page.goto(url, { waitUntil: "commit" });
        await page.waitForTimeout(1500);
        // Not snap(): the skeleton's pulse is an endless animation, so waiting for all animations to finish never returns.
        await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}.png`) });
      }
    } finally {
      await control(request);
    }
  }
});
