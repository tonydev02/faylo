import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// Issue #193: the Default budgets page. Synthetic yen only. Each run has its own owner (run.mjs), so the seed runs once per
// run. Transactions are immutable, so the spending is posted once; budgets and defaults are cleared before every test.
//   Food & Drinks (parent) > Lunch, Dinner; Gym; Books; Old gym (archived after seeding).

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const SHOT_DIR = process.env.FAYLO_193_SHOTS ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1920, height: 1000 };

function authSession() {
  return readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8").then((text) => {
    const cookie = JSON.parse(text).cookies.find((item) => item.value.startsWith("base64-"));
    assert.ok(cookie, "the local synthetic owner session must exist");
    return JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  });
}

function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function thisMonth() {
  return tokyoToday().slice(0, 7);
}

function lastMonth() {
  const [year, month] = thisMonth().split("-").map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

function nextMonth() {
  const [year, month] = thisMonth().split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
}

// "December 2026" and "December", as the app writes a month (en, Asia/Tokyo month).
function monthYear(monthStart) {
  const [year, month] = monthStart.slice(0, 7).split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}
function monthOnly(monthStart) {
  return monthYear(monthStart).replace(/ \d{4}$/, "");
}

// The app's possessive: "December’s", "Food & Drinks’" (curly apostrophe, as in the approved wording).
const possessive = (text) => (/s$/.test(text) ? `${text}’` : `${text}’s`);

async function apiJson(api, pathName, token, body) {
  const response = await api.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// A yen expense posted through the app's own RPC, with the identity conversion the app records for yen.
async function postExpense(api, token, { categoryId, amount, occurredOn, merchant }) {
  const id = await apiJson(api, "/rest/v1/rpc/post_transaction", token, {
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
    p_note: "Synthetic Issue 193 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: new Date(Date.parse(`${occurredOn}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString(),
  });
  await apiJson(api, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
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
}

// Waits for the drawer's slide-in and any other animation, so a measurement or a shot is taken on the settled layout.
async function settled(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

async function snap(page, name, { full = false } = {}) {
  await settled(page);
  const viewport = page.viewportSize();
  await page.screenshot({ path: path.join(SHOT_DIR, full ? `${name}-full-${viewport.width}.png` : `${name}-${viewport.width}x${viewport.height}.png`), fullPage: full });
}

function setSetUp(ownerId, isSetUp) {
  if (isSetUp) {
    psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${ownerId}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  } else {
    psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  }
}

// Console errors, warnings and page errors fail the test.
function guardConsole(page) {
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") problems.push(`${message.type()}: ${message.text()}`);
  });
  return () => assert.deepEqual(problems, [], "no console errors, warnings or page errors");
}

async function openCategories(page, query = "") {
  await page.goto(`/categories${query}`);
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
  await waitForHydration(page.getByRole("heading", { name: "Categories", exact: true }));
}

async function openDefaults(page, query = "") {
  await page.goto(`/categories/defaults${query}`);
  await expect(page.getByRole("heading", { name: "Default budgets", exact: true })).toBeVisible();
  await waitForHydration(page.getByRole("heading", { name: "Default budgets", exact: true }));
}

// Seeds the categories once for this run's owner, with one synthetic cash account and two Gym expenses (this month and last).
// Old gym is archived after its budget row is written (the rows of an archived category are written by psql only).
async function seedOnce(ownerId, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) !== "0") return;
  psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Food & Drinks'), ('${ownerId}', 'expense', 'Gym'), ('${ownerId}', 'expense', 'Books'), ('${ownerId}', 'expense', 'Old gym')`);
  psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', sub.name, parent.id FROM (VALUES ('Lunch'), ('Dinner')) AS sub(name) CROSS JOIN public.categories AS parent WHERE parent.user_id = '${ownerId}' AND parent.name = 'Food & Drinks'`);
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
  const seeded = idsByName(ownerId);
  const api = await playwrightRequest.newContext();
  try {
    await postExpense(api, token, { categoryId: seeded.Gym, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
    await postExpense(api, token, { categoryId: seeded.Gym, amount: "500", occurredOn: `${lastMonth()}-15`, merchant: "Synthetic gym last month" });
  } finally {
    await api.dispose();
  }
  // The setup comes after the spending, which is filed under top-level categories (#227).
  setSetUp(ownerId, true);
  // Old gym is archived after its spending, and its one row this month is written before it is archived.
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${seeded["Old gym"]}', '${thisMonth()}-01', 1000)`);
  psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${seeded["Old gym"]}'`);
}

function idsByName(ownerId) {
  return Object.fromEntries(psql(`SELECT name, id FROM public.categories WHERE user_id = '${ownerId}'`).split("\n").map((line) => line.split("|")));
}

function clearBudgets(ownerId) {
  for (const table of ["category_budget_defaults", "monthly_budget_defaults", "category_budgets", "monthly_budgets"]) {
    psql(`DELETE FROM public.${table} WHERE user_id = '${ownerId}'`);
  }
}

// Row counts and values for assertions that read the database as the test's owner.
function countWhere(sql) {
  return Number(psql(sql));
}

// The owner's budget values for the test: the test's own session calls the public functions (set_budget_override,
// set_default_budget). The session is set once for the run, and ids come from the seed.
let ids = {};
let session = { access_token: "" };

async function rpc(name, body) {
  const api = await playwrightRequest.newContext();
  try {
    return await apiJson(api, `/rest/v1/rpc/${name}`, session.access_token, body);
  } finally {
    await api.dispose();
  }
}

// A custom value for a month (name null = the overall monthly budget).
async function setCustom(name, yen, monthStart = `${thisMonth()}-01`) {
  await rpc("set_budget_override", { p_category_id: name === null ? null : ids[name], p_period_key: monthStart, p_limit_jpy: yen });
}

// A default from this month (name null = the overall monthly budget).
async function setDefault(name, yen) {
  await rpc("set_default_budget", { p_category_id: name === null ? null : ids[name], p_limit_jpy: yen });
}

// Page rows and drawers on the defaults page.
const defaultRow = (page, name) => page.locator(".cat-default-row").filter({ has: page.locator(".cat-default-name").filter({ hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
const overallRow = (page) => page.locator(".cat-default-overall");
const drawerOf = (page, name) => page.getByRole("dialog", { name, exact: true });
const budgetButton = (drawer, label) => drawer.getByRole("button", { name: label, exact: true });
const amountField = (drawer) => drawer.locator("#default-budget-limit");
// The Categories page's own row and drawer, for the checks that read the same budgets there.
const categoryRow = (page, name) => page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name").filter({ hasText: new RegExp(`^${name}$`) }) });

const boxOf = async (locator) => {
  const value = await locator.boundingBox();
  assert.ok(value, "the element is visible");
  return value;
};

// The boxes of every match, in document order.
const boxesOf = async (locator) => Promise.all((await locator.all()).map((item) => boxOf(item)));

// The rows and their order at the top level of the list.
const topLevelNames = (page) => page.locator(".cat-rows > li > .cat-default-row .cat-default-name");

// The default budgets page's list reads one value per row, so each row's text is exact.
async function saveDefaultForm(drawer) {
  await budgetButton(drawer, "Save").click();
}

// The mockup's own data (artifacts/budgets-default): this month's spending and defaults, last month's defaults and spending.
const MOCK_CATEGORIES = [
  { name: "Groceries", icon: "basket", tint: "green", defaultNow: 45000, spentNow: 38400, budgetLast: 40000, spentLast: 36900 },
  { name: "Dining out", icon: "fork", tint: "teal", defaultNow: 20000, spentNow: 21300, budgetLast: 20000, spentLast: 18640 },
  { name: "Transport", icon: "train", tint: "blue", defaultNow: 12000, spentNow: 9800, budgetLast: 12000, spentLast: 11250 },
  { name: "Utilities", icon: "bolt", tint: null, defaultNow: 18000, spentNow: 17900, budgetLast: 18000, spentLast: 18300 },
  { name: "Gifts", icon: "gift", tint: "violet", defaultNow: 5000, spentNow: 3200, budgetLast: 4000, spentLast: 2500 },
  { name: "Subscriptions", icon: "card", tint: null, defaultNow: 6000, spentNow: 5800, budgetLast: 6000, spentLast: 5800 },
  { name: "Health & fitness", icon: "pulse", tint: "green", defaultNow: 10000, spentNow: 6400, budgetLast: 8000, spentLast: 4100 },
];

// The mockup's categories with their spending, once per run. Used only by the review shots.
async function seedMockup(ownerId, token) {
  for (const category of MOCK_CATEGORIES) {
    psql(`INSERT INTO public.categories (user_id, kind, name, icon, tint) VALUES ('${ownerId}', 'expense', '${category.name}', '${category.icon}', ${category.tint ? `'${category.tint}'` : "NULL"})`);
  }
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
  ids = idsByName(ownerId);
  const api = await playwrightRequest.newContext();
  try {
    for (const category of MOCK_CATEGORIES) {
      await postExpense(api, token, { categoryId: ids[category.name], amount: String(category.spentNow), occurredOn: tokyoToday(), merchant: "Synthetic mockup spending" });
      await postExpense(api, token, { categoryId: ids[category.name], amount: String(category.spentLast), occurredOn: `${lastMonth()}-15`, merchant: "Synthetic mockup spending last month" });
    }
  } finally {
    await api.dispose();
  }
  // The setup comes after the spending, which is filed under top-level categories (#227).
  setSetUp(ownerId, true);
}

// The mockup's defaults for one state: last month's defaults as versions from last month (psql), this month's defaults
// through the public functions, and no custom values. overall null leaves the overall budget with no default.
async function mockBudgets(ownerId, { overall = 300000, custom = [] } = {}) {
  // Pet care is added only by the category-no-default-page state; every other state starts without it.
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pet care' AND parent_id IS NULL`);
  clearBudgets(ownerId);
  setSetUp(ownerId, true);
  for (const category of MOCK_CATEGORIES) {
    psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids[category.name]}', '${lastMonth()}-01', ${category.budgetLast})`);
  }
  psql(`INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${lastMonth()}-01', 290000)`);
  await setDefault(null, overall);
  for (const category of MOCK_CATEGORIES) await setDefault(category.name, category.defaultNow);
  for (const [name, yen] of custom) await setCustom(name, yen);
}

// ---- Phase B helpers (#193) ----------------------------------------------------------------------------------------------

// A regular expression for exactly this text (the href attribute, a relative path).
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exactRe = (text) => new RegExp(`^${escapeRe(text)}$`);
// The same path at the end of a full URL (toHaveURL).
const pathRe = (text) => new RegExp(`${escapeRe(text)}$`);

// Rows written to the two default tables for this owner (the "no row was written" checks).
const defaultRowCount = (ownerId) => countWhere(`SELECT (SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}') + (SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}')`);

// Budget rows as the app writes them (the triggers are off for one session only: the broken states the app must not worsen).
const monthRow = (ownerId, monthStart, yen) => `INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${monthStart}', ${yen}) ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy;`;
const catRow = (ownerId, categoryId, monthStart, yen) => `INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${categoryId}', '${monthStart}', ${yen}) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy;`;
const brokenRows = (...statements) => psql(`SET session_replication_role = replica; ${statements.join(" ")}`);

// The refusal box under a field: its exact text, then its link (label and href) or no link at all.
async function expectRefusal(drawer, { text, link }) {
  const box = drawer.locator(".cat-budget-refusal");
  await expect(box.locator(".cat-budget-message")).toHaveText(text);
  if (link === null) {
    await expect(box.locator(".cat-link")).toHaveCount(0);
  } else {
    await expect(box.locator(".cat-link")).toHaveText(link.label);
    await expect(box.locator(".cat-link")).toHaveAttribute("href", link.href);
  }
}

// The accessible name of the focused element (its aria-label, else its text); the amount field is "field".
const focusedName = (page) => page.evaluate(() => {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement)) return "";
  if (element.id === "default-budget-limit") return "field";
  return element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "";
});

// The refusal cases F1 to F4, K1 to K6 and the later-month cases. Seeds run after this run's clear; each returns nothing.
function refusalCases() {
  const food = ids["Food & Drinks"];
  const thisKey = `${thisMonth()}-01`;
  const laterKey = `${nextMonth()}-01`;
  const thisYear = monthYear(thisKey);
  const thisOnly = monthOnly(thisKey);
  const laterYear = monthYear(laterKey);
  const laterOnly = monthOnly(laterKey);
  const monthListPath = `/categories?month=${thisMonth()}&tab=expense`;
  const monthDrawerPath = `/categories?month=${thisMonth()}&selected=monthly`;
  const monthFoodPath = `/categories?month=${thisMonth()}&tab=expense&open=${food}`;
  const monthFoodDrawerPath = `/categories?month=${thisMonth()}&tab=expense&selected=${food}&open=${food}`;
  const monthList = exactRe(monthListPath);
  const monthDrawer = exactRe(monthDrawerPath);
  const monthFood = exactRe(monthFoodPath);
  const monthFoodDrawer = exactRe(monthFoodDrawerPath);
  // The same places in the next month (#231: a later blocking month links to it).
  const laterMonthListPath = `/categories?month=${nextMonth()}&tab=expense`;
  const laterMonthDrawerPath = `/categories?month=${nextMonth()}&selected=monthly`;
  const laterMonthList = exactRe(laterMonthListPath);
  const laterMonthDrawer = exactRe(laterMonthDrawerPath);
  const laterFoodDrawer = exactRe(`/categories?month=${nextMonth()}&tab=expense&selected=${food}&open=${food}`);
  const defaultsMonthly = exactRe("/categories/defaults?selected=monthly");
  const defaultsFood = exactRe(`/categories/defaults?open=${food}`);
  const defaultsFoodDrawer = exactRe(`/categories/defaults?open=${food}&selected=${food}`);
  const monthly = { drawer: "Monthly budget", query: () => "?selected=monthly" };
  const books = { drawer: "Books", query: () => `?selected=${ids.Books}` };
  const gym = { drawer: "Gym", query: () => `?selected=${ids.Gym}` };
  const foodDrawer = { drawer: "Food & Drinks", query: () => `?selected=${food}` };
  const dinner = { drawer: "Dinner", query: () => `?open=${food}&selected=${ids.Dinner}` };
  return [
    { id: "F1", ...monthly, seed: async () => setDefault("Gym", 4000), value: "3000", text: "At least ¥4,000, the sum of your category defaults.", link: null },
    { id: "F2", ...books, seed: async () => { await setDefault(null, 10000); await setDefault("Gym", 4000); }, value: "7000", text: "This puts category defaults ¥1,000 over your ¥10,000 default monthly budget.", link: { label: "Raise the default monthly budget first.", href: defaultsMonthly } },
    { id: "F3", ...foodDrawer, seed: async () => { await setDefault("Lunch", 3000); await setDefault("Dinner", 2000); }, value: "4000", text: "Food & Drinks has ¥5,000 in subcategory defaults. Set at least ¥5,000, or lower a subcategory default first.", link: { label: "Review subcategory budgets", href: defaultsFood } },
    { id: "F4", ...dinner, seed: async () => { await setDefault("Food & Drinks", 5000); await setDefault("Lunch", 3000); }, value: "3000", text: "Food & Drinks’ subcategory defaults would add up to ¥6,000, more than its ¥5,000 default. Lower another subcategory default by ¥1,000, or raise Food & Drinks’ default to ¥6,000 first.", link: { label: "Open Food & Drinks", href: defaultsFoodDrawer } },
    { id: "K1", ...monthly, seed: async () => setCustom("Gym", 4000), value: "3000", text: `${thisYear} has ¥4,000 in category budgets, more than this ¥3,000 monthly budget. Set at least ¥4,000, or lower a category budget in ${thisOnly} first.`, link: { label: `Open ${thisYear}`, href: monthList }, press: null },
    { id: "K2", ...books, seed: async () => { await setCustom(null, 10000); await setCustom("Gym", 4000); }, value: "7000", text: `${thisYear} has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Raise ${thisOnly}’s budget first.`, link: { label: `Open ${thisYear}`, href: monthDrawer }, press: { url: monthDrawerPath, dialog: "Monthly budget" } },
    { id: "K3", ...monthly, seed: async (owner) => brokenRows(monthRow(owner, thisKey, 1000), catRow(owner, ids.Gym, thisKey, 5000)), value: "100000", text: `${thisYear} has a monthly budget of ¥1,000, lower than its category budgets (¥5,000). No default can change until this is fixed. Raise ${thisOnly}’s budget first.`, link: { label: `Open ${thisYear}`, href: monthDrawer } },
    { id: "K4", ...foodDrawer, seed: async () => { await setCustom("Lunch", 3000); await setCustom("Dinner", 2000); }, value: "4000", text: `${thisYear} has ¥5,000 in Food & Drinks’ subcategory budgets, more than its ¥4,000 budget. Set at least ¥5,000, or lower a subcategory in ${thisOnly} first.`, link: { label: `Open ${thisYear}`, href: monthFood }, press: { url: monthFoodPath, expanded: "Food & Drinks" } },
    { id: "K5", ...dinner, seed: async () => { await setCustom("Food & Drinks", 5000); await setCustom("Lunch", 3000); }, value: "3000", text: `In ${thisYear}, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Raise Food & Drinks’ budget in ${thisOnly} first.`, link: { label: `Open ${thisYear}`, href: monthFoodDrawer }, press: { url: monthFoodDrawerPath, dialog: "Food & Drinks" } },
    { id: "K6", ...gym, seed: async (owner) => brokenRows(catRow(owner, food, thisKey, 1000), catRow(owner, ids.Lunch, thisKey, 2000)), value: "500", text: `In ${thisYear}, Food & Drinks’ subcategory budgets add up to ¥2,000, more than its ¥1,000 budget. No default can change until this is fixed. Raise Food & Drinks’ budget in ${thisOnly} first.`, link: { label: `Open ${thisYear}`, href: monthFoodDrawer } },
    { id: "K1L", ...monthly, seed: async (owner) => psql(catRow(owner, ids.Gym, laterKey, 4000)), value: "3000", text: `${laterYear} has ¥4,000 in category budgets, more than this ¥3,000 monthly budget. Set at least ¥4,000, or lower a category budget in ${laterOnly} first.`, link: { label: `Open ${laterYear}`, href: laterMonthList }, press: null },
    { id: "K2L", ...books, seed: async (owner) => psql(monthRow(owner, laterKey, 10000)), value: "12000", text: `${laterYear} has a monthly budget of ¥10,000, lower than these category budgets (¥12,000). Enter a lower amount, or raise ${laterOnly}’s budget first.`, link: { label: `Open ${laterYear}`, href: laterMonthDrawer }, press: { url: laterMonthDrawerPath, dialog: "Monthly budget" } },
    { id: "K3L", ...monthly, seed: async (owner) => brokenRows(monthRow(owner, laterKey, 1000), catRow(owner, ids.Gym, laterKey, 5000)), value: "100000", text: `${laterYear} has a monthly budget of ¥1,000, lower than its category budgets (¥5,000). No default can change until this is fixed. Raise ${laterOnly}’s budget first.`, link: { label: `Open ${laterYear}`, href: laterMonthDrawer } },
    { id: "K5L", ...dinner, seed: async (owner) => psql(`${catRow(owner, food, laterKey, 5000)} ${catRow(owner, ids.Lunch, laterKey, 3000)}`), value: "3000", text: `In ${laterYear}, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Enter a lower amount, or raise Food & Drinks’ budget in ${laterOnly} first.`, link: { label: `Open ${laterYear}`, href: laterFoodDrawer }, press: { url: `/categories?month=${nextMonth()}&tab=expense&selected=${food}&open=${food}`, dialog: "Food & Drinks" } },
  ];
}

test.describe("Default budgets page (#193)", () => {
  let ownerId;

  test.beforeAll(async () => {
    session = await authSession();
    ownerId = session.user.id;
    await seedOnce(ownerId, session.access_token);
    ids = idsByName(ownerId);
  });

  // The setup row cannot be written while a default exists (#202 trigger), so the budgets go first.
  test.beforeEach(() => {
    setSetupUnreadable(ownerId, false);
    clearBudgets(ownerId);
    setSetUp(ownerId, true);
  });

  test.afterAll(() => {
    if (ownerId) {
      setSetupUnreadable(ownerId, false);
      clearBudgets(ownerId);
      setSetUp(ownerId, true);
    }
  });

  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
    test.describe(label, () => {
      test.use({ viewport });

      test(`D1 the card links to the page, which is highlighted as Categories, and back (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?month=${thisMonth()}`);
        await page.locator("a:visible", { hasText: "Edit default budgets" }).click();
        await expect(page).toHaveURL(/\/categories\/defaults$/);
        await expect(page.getByRole("heading", { name: "Default budgets", exact: true })).toBeVisible();
        await expect(page.locator('a[aria-current="page"]:visible', { hasText: "Categories" })).toHaveCount(1);
        await page.locator(".cat-page .cat-default-back").click();
        await expect(page).toHaveURL(/\/categories(\?.*)?$/);
        assertNoProblems();
      });

      test(`D2 the list: overall, assigned amount, rows in order, a new category without a default, archived not listed (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault(null, 60000);
        await setDefault("Food & Drinks", 20000);
        await setDefault("Lunch", 3000);
        await setDefault("Gym", 5000);
        await openDefaults(page);
        await expect(overallRow(page).locator(".cat-default-value")).toHaveText("¥60,000");
        await expect(page.locator(".cat-default-total-line span").nth(1)).toHaveText("¥25,000 of ¥60,000");
        await expect(page.locator(".cat-default-total-foot")).toHaveText("¥35,000 not assigned to a category");
        await expect(topLevelNames(page)).toHaveText(["Books", "Food & Drinks", "Gym"]);
        await expect(defaultRow(page, "Books").locator(".cat-default-value")).toHaveText("No default");
        await expect(page.getByRole("link", { name: "Set default for Books", exact: true })).toBeVisible();
        await expect(page.getByText("Old gym", { exact: true })).toHaveCount(0);
        assertNoProblems();
      });

      test(`D3 the arrow expands a parent's subcategories, and the state survives a reload and a drawer (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Dinner", 2000);
        await setDefault("Lunch", 3000);
        await openDefaults(page);
        const foodId = ids["Food & Drinks"];
        const subs = page.locator(`#cat-default-subs-${foodId}`);
        await expect(subs).toBeHidden();
        await page.locator('button[aria-label="Expand Food & Drinks"]').click();
        await expect(page).toHaveURL(new RegExp(`open=${foodId}`));
        await expect(subs.locator(".cat-default-name")).toHaveText(["Dinner", "Lunch"]);
        await page.reload();
        await expect(subs.locator(".cat-default-name")).toHaveText(["Dinner", "Lunch"]);
        await defaultRow(page, "Gym").getByRole("link", { name: /^(Edit|Set) default for Gym$/ }).click();
        await expect(drawerOf(page, "Gym")).toBeVisible();
        await drawerOf(page, "Gym").getByRole("link", { name: "Cancel", exact: true }).click();
        await expect(drawerOf(page, "Gym")).toHaveCount(0);
        await expect(subs.locator(".cat-default-name")).toHaveText(["Dinner", "Lunch"]);
        const before = page.url();
        await defaultRow(page, "Food & Drinks").locator(".cat-default-name").click();
        await expect(page).toHaveURL(before);
        await expect(subs).toBeVisible();
        assertNoProblems();
      });

      test(`D4 a parent without its own default shows the sum of its subcategories (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Lunch", 8000);
        await setDefault("Dinner", 4000);
        await openDefaults(page);
        const food = defaultRow(page, "Food & Drinks");
        await expect(food.locator(".cat-default-value")).toHaveText("¥12,000");
        await expect(food.locator(".cat-row-src")).toHaveText("from subcategories");
        await expect(food.getByRole("link", { name: "Edit default for Food & Drinks", exact: true })).toBeVisible();
        await food.getByRole("link", { name: "Edit default for Food & Drinks", exact: true }).click();
        const drawer = drawerOf(page, "Food & Drinks");
        await expect(drawer).toBeVisible();
        await expect(drawer.locator(".cat-drawer-quiet")).toHaveText("From subcategories: ¥12,000, the sum of their defaults, until this category gets its own.");
        await expect(amountField(drawer)).toHaveValue("");
        await expect(budgetButton(drawer, "Remove default")).toHaveCount(0);
        assertNoProblems();
      });

      test(`D5 a default is set by keyboard: the title takes the focus, Enter saves, the notice and the focus return (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openDefaults(page);
        const setBooks = page.getByRole("link", { name: "Set default for Books", exact: true });
        await setBooks.focus();
        await page.keyboard.press("Enter");
        const drawer = drawerOf(page, "Books");
        await expect(drawer).toBeVisible();
        await expect(drawer.getByRole("heading", { name: "Books", exact: true })).toBeFocused();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(amountField(drawer)).toBeFocused();
        await amountField(drawer).pressSequentially("12000");
        await expect(amountField(drawer)).toHaveValue("12,000");
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(/notice=saved/);
        await expect(drawer).toHaveCount(0);
        await expect(page.locator(".cat-notice")).toHaveText("Default saved. It applies to this month and later months without a custom value.");
        await expect(defaultRow(page, "Books").locator(".cat-default-value")).toHaveText("¥12,000");
        await expect(page.getByRole("link", { name: "Edit default for Books", exact: true })).toBeFocused();
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Books}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe(1);
        expect(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Books}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe("12000");
        assertNoProblems();
      });

      test(`D6 editing keeps the caret where the owner put it (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 12000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await expect(drawer).toBeVisible();
        const field = amountField(drawer);
        await expect(field).toHaveValue("12,000");
        await field.click();
        await field.evaluate((element) => element.setSelectionRange(1, 1));
        await page.keyboard.type("5");
        await expect(field).toHaveValue("152,000");
        expect(await field.evaluate((element) => element.selectionStart)).toBe(2);
        assertNoProblems();
      });

      test(`D7 a default shows on Categories this month; the past month keeps its own values (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Books", 700, `${lastMonth()}-01`);
        await openCategories(page, `?month=${lastMonth()}`);
        const gymBefore = await categoryRow(page, "Gym").innerText();
        const booksBefore = await categoryRow(page, "Books").innerText();
        expect(booksBefore).toContain("¥700");
        expect(gymBefore).toContain("No budget");
        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("5000");
        await saveDefaultForm(drawerOf(page, "Gym"));
        await expect(page).toHaveURL(/notice=saved/);
        await openDefaults(page, `?selected=${ids.Books}`);
        await amountField(drawerOf(page, "Books")).fill("4000");
        await saveDefaultForm(drawerOf(page, "Books"));
        await expect(page).toHaveURL(/notice=saved/);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(categoryRow(page, "Gym")).toContainText("¥5,000");
        await expect(categoryRow(page, "Books")).toContainText("¥4,000");
        await expect(page.locator(".cat-custom-mini")).toHaveCount(0);
        await openCategories(page, `?month=${lastMonth()}`);
        expect(await categoryRow(page, "Gym").innerText()).toBe(gymBefore);
        expect(await categoryRow(page, "Books").innerText()).toBe(booksBefore);
        assertNoProblems();
      });

      test(`D8 a month's own value wins over the default, here and on Categories (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 5000);
        await setCustom("Gym", 8000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await amountField(drawer).fill("6000");
        await saveDefaultForm(drawer);
        await expect(page).toHaveURL(/notice=saved/);
        await expect(defaultRow(page, "Gym").locator(".cat-default-value")).toHaveText("¥6,000");
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(categoryRow(page, "Gym")).toContainText("¥8,000");
        assertNoProblems();
      });

      test(`D9 the overall drawer: no tile, the category defaults and their sum, then a saved overall default (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault(null, 60000);
        await setDefault("Food & Drinks", 20000);
        await setDefault("Gym", 5000);
        await openDefaults(page, `?selected=monthly`);
        const drawer = drawerOf(page, "Monthly budget");
        await expect(drawer).toBeVisible();
        await expect(drawer.locator(".cat-tile")).toHaveCount(0);
        await expect(drawer.locator(".cat-drawer-label")).toHaveText("Category defaults");
        await expect(drawer.locator(".cat-drawer-amount")).toHaveText("¥25,000");
        await amountField(drawer).fill("70000");
        await saveDefaultForm(drawer);
        await expect(page).toHaveURL(/notice=saved/);
        await expect(overallRow(page).locator(".cat-default-value")).toHaveText("¥70,000");
        await expect(page.locator(".cat-default-total-line span").nth(1)).toHaveText("¥25,000 of ¥70,000");
        assertNoProblems();
      });

      test(`D10 Remove default clears the default; Enter in the field saves and never removes (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 5000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await budgetButton(drawer, "Remove default").click();
        await expect(page).toHaveURL(/notice=removed/);
        await expect(page.locator(".cat-notice")).toHaveText("Default removed. Past months do not change.");
        await expect(defaultRow(page, "Gym").locator(".cat-default-value")).toHaveText("No default");
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND limit_jpy IS NOT NULL`)).toBe(0);
        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("7000");
        await amountField(drawerOf(page, "Gym")).press("Enter");
        await expect(page).toHaveURL(/notice=saved/);
        await expect(defaultRow(page, "Gym").locator(".cat-default-value")).toHaveText("¥7,000");
        assertNoProblems();
      });

      test(`D10b Remove default with a version from last month: this month gets an empty row, last month keeps its value (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids.Gym}', '${lastMonth()}-01', 4000)`);
        await setDefault("Gym", 5000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        await budgetButton(drawerOf(page, "Gym"), "Remove default").click();
        await expect(page).toHaveURL(/notice=removed/);
        await expect(defaultRow(page, "Gym").locator(".cat-default-value")).toHaveText("No default");
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND effective_from_period_key = '${thisMonth()}-01' AND limit_jpy IS NULL`)).toBe(1);
        expect(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND effective_from_period_key = '${lastMonth()}-01'`)).toBe("4000");
        await openCategories(page, `?month=${lastMonth()}`);
        await expect(categoryRow(page, "Gym")).toContainText("¥4,000");
        assertNoProblems();
      });

      test(`D11 the empty page copies this month's budgets as the defaults (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom(null, 60000);
        await setCustom("Food & Drinks", 20000);
        await setCustom("Lunch", 3000);
        await setCustom("Gym", 8000);
        await openDefaults(page);
        const month = monthOnly(`${thisMonth()}-01`);
        const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
        await expect(copy).toBeVisible();
        await copy.click();
        await expect(page).toHaveURL(/notice=copied/);
        await expect(page.locator(".cat-notice")).toHaveText(`${possessive(month)} budgets are now the default.`);
        await expect(page.locator(".cat-notice")).toBeFocused();
        await expect(page.locator(".cat-default-empty")).toHaveCount(0);
        await expect(overallRow(page).locator(".cat-default-value")).toHaveText("¥60,000");
        await expect(defaultRow(page, "Food & Drinks").locator(".cat-default-value")).toHaveText("¥20,000");
        await expect(defaultRow(page, "Books").locator(".cat-default-value")).toHaveText("No default");
        const defaults = countWhere(`SELECT (SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${thisMonth()}-01' AND limit_jpy IS NOT NULL) + (SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${thisMonth()}-01' AND limit_jpy IS NOT NULL)`);
        expect(defaults).toBe(4);
        expect(psql(`SELECT string_agg(limit_jpy::text, ',' ORDER BY limit_jpy) FROM public.category_budgets WHERE user_id = '${ownerId}' AND month_start = '${thisMonth()}-01'`)).toBe("3000,8000,20000");
        expect(psql(`SELECT limit_jpy FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe("60000");
        expect(psql(`SELECT string_agg(c.name || '=' || d.limit_jpy::text, ',' ORDER BY c.name) FROM public.category_budget_defaults d JOIN public.categories c ON c.id = d.category_id WHERE d.user_id = '${ownerId}' AND d.effective_from_period_key = '${thisMonth()}-01' AND d.limit_jpy IS NOT NULL`)).toBe("Food & Drinks=20000,Gym=8000,Lunch=3000");
        expect(psql(`SELECT limit_jpy FROM public.monthly_budgets WHERE user_id = '${ownerId}' AND period_key = '${thisMonth()}-01'`)).toBe("60000");
        assertNoProblems();
      });

      test(`D12 the empty page with nothing to copy says so, with no button (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openDefaults(page);
        const month = monthOnly(`${thisMonth()}-01`);
        await expect(page.locator(".cat-default-small", { hasText: `${month} has no budgets to copy. Set each value below.` })).toBeVisible();
        await expect(page.getByRole("button", { name: /as the default$/ })).toHaveCount(0);
        // Only the archived Old gym has a budget this month: it is not copied, so the message is the same.
        psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids["Old gym"]}', '${thisMonth()}-01', 1000) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
        await openDefaults(page);
        await expect(page.locator(".cat-default-small", { hasText: `${month} has no budgets to copy. Set each value below.` })).toBeVisible();
        await expect(page.getByRole("button", { name: /as the default$/ })).toHaveCount(0);
        assertNoProblems();
      });

      test(`D15 before the setup: only the overall default can be set, and the category list is replaced by the setup link (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Gym", 8000);
        setSetUp(ownerId, false);
        await openDefaults(page);
        await expect(page.locator(".cat-default-empty")).toHaveCount(0);
        await expect(page.locator(".cat-default-row")).toHaveCount(0);
        await expect(page.getByText("Defaults for categories are available once your categories are set up.", { exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toHaveAttribute("href", "/categories/setup");
        await page.getByRole("link", { name: "Set default for Monthly budget", exact: true }).click();
        const drawer = drawerOf(page, "Monthly budget");
        await expect(drawer).toBeVisible();
        await amountField(drawer).fill("60000");
        await saveDefaultForm(drawer);
        await expect(page).toHaveURL(/notice=saved/);
        await expect(overallRow(page).locator(".cat-default-value")).toHaveText("¥60,000");
        await page.goto(`/categories/defaults?selected=${ids.Gym}`);
        await expect(page.getByRole("heading", { name: "Default budgets", exact: true })).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        assertNoProblems();
      });

      test(`D16 a save or a copy sent after the setup was removed is refused and writes nothing (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Gym", 8000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await expect(drawer).toBeVisible();
        setSetUp(ownerId, false);
        await amountField(drawer).fill("5000");
        await saveDefaultForm(drawer);
        await expect(drawer.getByText("Defaults for categories are available once your categories are set up.", { exact: true })).toBeVisible();
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}'`)).toBe(0);
        clearBudgets(ownerId);
        setSetUp(ownerId, true);
        await setCustom(null, 60000);
        await setCustom("Gym", 8000);
        await openDefaults(page);
        const month = monthOnly(`${thisMonth()}-01`);
        const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
        await expect(copy).toBeVisible();
        setSetUp(ownerId, false);
        await copy.click();
        await expect(page.getByText("Defaults for categories are available once your categories are set up.", { exact: true })).toBeVisible();
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}'`)).toBe(0);
        expect(countWhere(`SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}'`)).toBe(0);
        assertNoProblems();
      });

      test(`D18 the draft guard: Escape and the close control ask once a field changed; Cancel does not; a save does not (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        let accept = false;
        const messages = [];
        page.on("dialog", (dialog) => {
          messages.push(dialog.message());
          if (accept) void dialog.accept();
          else void dialog.dismiss();
        });
        await setDefault("Gym", 5000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await amountField(drawer).fill("7000");
        await page.keyboard.press("Escape");
        await expect.poll(() => messages.length).toBe(1);
        await expect(drawer).toBeVisible();
        await expect(amountField(drawer)).toHaveValue("7,000");
        accept = true;
        await page.keyboard.press("Escape");
        await expect.poll(() => messages.length).toBe(2);
        await expect(drawer).toHaveCount(0);

        accept = false;
        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("7000");
        await drawerOf(page, "Gym").getByRole("link", { name: "Cancel", exact: true }).click();
        await expect(drawerOf(page, "Gym")).toHaveCount(0);
        expect(messages.length).toBe(2);

        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("7000");
        await drawerOf(page, "Gym").getByRole("button", { name: "Close", exact: true }).click();
        await expect.poll(() => messages.length).toBe(3);
        await expect(drawerOf(page, "Gym")).toBeVisible();
        accept = true;
        await drawerOf(page, "Gym").getByRole("button", { name: "Close", exact: true }).click();
        await expect.poll(() => messages.length).toBe(4);
        await expect(drawerOf(page, "Gym")).toHaveCount(0);

        // The scrim is a close too: it asks once, and dismissing keeps the drawer and the typed text.
        accept = false;
        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("7000");
        await page.mouse.click(10, 10);
        await expect.poll(() => messages.length).toBe(5);
        await expect(drawerOf(page, "Gym")).toBeVisible();
        await expect(amountField(drawerOf(page, "Gym"))).toHaveValue("7,000");

        await amountField(drawerOf(page, "Gym")).fill("7000");
        await saveDefaultForm(drawerOf(page, "Gym"));
        await expect(page).toHaveURL(/notice=saved/);
        expect(messages.length).toBe(5);
        assertNoProblems();
      });

      test(`D26 one default from the page to Categories to the Dashboard (${label}, #219)`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const month = `${thisMonth()}-01`;
        const editOnCategories = async (yen, later) => {
          await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
          const drawer = drawerOf(page, "Gym");
          await drawer.getByRole("button", { name: "Edit budget", exact: true }).click();
          await drawer.locator(".cat-budget-yen input").fill(yen);
          if (later) await drawer.getByRole("radio", { name: "This month and later months (changes the default)", exact: true }).check();
          await budgetButton(drawer, "Save").click();
          await expect(drawer.locator(".cat-budget-message")).toHaveText(later ? "Default saved. It applies to this month and later months." : "Budget saved.");
        };
        const customRows = () => countWhere(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${month}'`);
        const defaultYen = () => countWhere(`SELECT COALESCE(max(limit_jpy), 0) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND effective_from_period_key = '${month}'`);
        await setCustom("Gym", 700, `${lastMonth()}-01`);
        await openCategories(page, `?month=${lastMonth()}`);
        await expect(categoryRow(page, "Gym")).toBeVisible();
        const past = await categoryRow(page, "Gym").innerText();
        expect(past).toContain("¥700");

        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("5000");
        await saveDefaultForm(drawerOf(page, "Gym"));
        await expect(page).toHaveURL(/notice=saved/);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(categoryRow(page, "Gym")).toContainText("¥5,000");
        await expect(page.locator(".cat-custom-mini")).toHaveCount(0);

        await editOnCategories("8000", false);
        expect(customRows()).toBe(1);
        expect(defaultYen()).toBe(5000);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(categoryRow(page, "Gym")).toContainText("¥8,000");
        // On phone the tag is in the page but hidden (#192).
        await expect(categoryRow(page, "Gym").locator(".cat-custom-mini")).toHaveCount(1);

        await editOnCategories("9000", true);
        expect(defaultYen()).toBe(9000);
        expect(customRows()).toBe(0);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(categoryRow(page, "Gym")).toContainText("¥9,000");
        await expect(page.locator(".cat-custom-mini")).toHaveCount(0);

        await openCategories(page, `?month=${lastMonth()}`);
        await expect(categoryRow(page, "Gym")).toBeVisible();
        expect(await categoryRow(page, "Gym").innerText()).toBe(past);
        await page.goto("/");
        await expect(page.getByRole("region", { name: "Budget progress", exact: true }).locator("li").filter({ hasText: /Gym/ })).toContainText("¥9,000");
        assertNoProblems();
      });
    });
  }

  // Refusals (section 5): the exact text, the link (or none), the focus in the field, and no row written.
  const REFUSAL_TITLES = [
    ["F1", "overall below the category sum"],
    ["F2", "categories over the overall default"],
    ["F3", "parent below its subcategories"],
    ["F4", "subcategory over its parent"],
    ["K1", "the typed overall amount is too low for the month"],
    ["K2", "a category default pushes the month over its budget"],
    ["K3", "the month already breaks the overall rule"],
    ["K4", "the typed parent amount is too low for the month"],
    ["K5", "a subcategory default pushes its parent over"],
    ["K6", "the month already breaks a parent rule"],
    ["K1L", "a later month: the overall amount is too low"],
    ["K2L", "a later month: a category over the overall budget"],
    ["K3L", "a later month: the month already breaks the overall rule"],
    ["K5L", "a later month: a subcategory over its parent"],
  ];
  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test.describe(`refusals (${label})`, () => {
      test.use({ viewport });
      for (const [id, title] of REFUSAL_TITLES) {
        test(`${id} ${title} (${label})`, async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          const kase = refusalCases().find((candidate) => candidate.id === id);
          await kase.seed(ownerId);
          await openDefaults(page, kase.query());
          const drawer = drawerOf(page, kase.drawer);
          await expect(drawer).toBeVisible();
          await amountField(drawer).fill(kase.value);
          const before = defaultRowCount(ownerId);
          await saveDefaultForm(drawer);
          await expectRefusal(drawer, kase);
          await expect(amountField(drawer)).toBeFocused();
          await expect(amountField(drawer)).toHaveAttribute("aria-invalid", "true");
          expect(defaultRowCount(ownerId)).toBe(before);
          if (kase.press) {
            page.once("dialog", (dialog) => void dialog.accept());
            await drawer.getByRole("link", { name: kase.link.label, exact: true }).click();
            await expect(page).toHaveURL(pathRe(kase.press.url));
            if (kase.press.dialog) await expect(drawerOf(page, kase.press.dialog)).toBeVisible();
            if (kase.press.expanded) await expect(page.getByRole("button", { name: `Collapse ${kase.press.expanded}`, exact: true })).toBeVisible();
          }
          assertNoProblems();
        });
      }
    });
  }

  // The links and focus of the refusals on this page (D19, D20), and the drawer's structure (D23, D24).
  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test.describe(`refusal behaviour (${label})`, () => {
      test.use({ viewport });

      test(`D19 after a refusal the text and the typed amount stay; a valid amount then saves (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 4000);
        await openDefaults(page, "?selected=monthly");
        const drawer = drawerOf(page, "Monthly budget");
        await amountField(drawer).fill("3000");
        await saveDefaultForm(drawer);
        await expectRefusal(drawer, { text: "At least ¥4,000, the sum of your category defaults.", link: null });
        await expect(amountField(drawer)).toHaveValue("3,000");
        await expect(amountField(drawer)).toBeFocused();
        await amountField(drawer).fill("4000");
        await saveDefaultForm(drawer);
        await expect(page).toHaveURL(/notice=saved/);
        await expect(overallRow(page).locator(".cat-default-value")).toHaveText("¥4,000");
        assertNoProblems();
      });

      test(`D20 the links of the refusals on this page open the right drawer, and the arrow of a parent takes the focus (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const food = ids["Food & Drinks"];
        page.on("dialog", (dialog) => void dialog.accept());
        // F2: the overall drawer opens.
        await setDefault(null, 10000);
        await setDefault("Gym", 4000);
        await openDefaults(page);
        await defaultRow(page, "Books").getByRole("link", { name: "Set default for Books", exact: true }).click();
        await amountField(drawerOf(page, "Books")).fill("7000");
        await saveDefaultForm(drawerOf(page, "Books"));
        await drawerOf(page, "Books").getByRole("link", { name: "Raise the default monthly budget first.", exact: true }).click();
        await expect(page).toHaveURL(/\/categories\/defaults\?selected=monthly$/);
        await expect(drawerOf(page, "Monthly budget")).toBeVisible();
        // F3: the drawer closes, the parent expands, and its arrow takes the focus.
        clearBudgets(ownerId);
        await setDefault("Lunch", 3000);
        await setDefault("Dinner", 2000);
        await openDefaults(page, `?selected=${food}`);
        await amountField(drawerOf(page, "Food & Drinks")).fill("4000");
        await saveDefaultForm(drawerOf(page, "Food & Drinks"));
        await drawerOf(page, "Food & Drinks").getByRole("link", { name: "Review subcategory budgets", exact: true }).click();
        await expect(drawerOf(page, "Food & Drinks")).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Collapse Food & Drinks", exact: true })).toBeVisible();
        await expect(page.locator(`#cat-expander-${food}`)).toBeFocused();
        // F4: the parent's drawer opens, and the open parent stays open in the address.
        clearBudgets(ownerId);
        await setDefault("Food & Drinks", 5000);
        await setDefault("Lunch", 3000);
        await openDefaults(page, `?open=${food}&selected=${ids.Dinner}`);
        await amountField(drawerOf(page, "Dinner")).fill("3000");
        await saveDefaultForm(drawerOf(page, "Dinner"));
        await drawerOf(page, "Dinner").getByRole("link", { name: "Open Food & Drinks", exact: true }).click();
        await expect(drawerOf(page, "Food & Drinks")).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`open=${food}`));
        assertNoProblems();
      });

      test(`D13 copying from a stale page is refused: G10 when a default exists already, G9 when the month changed (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom(null, 60000);
        await setCustom("Gym", 8000);
        await openDefaults(page);
        const month = monthOnly(`${thisMonth()}-01`);
        const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
        await expect(copy).toBeVisible();
        await setDefault("Books", 1000);
        await copy.click();
        await expect(page.getByText("Defaults are already set. Reload to see them.", { exact: true })).toBeVisible();
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}'`)).toBe(1);
        expect(countWhere(`SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}'`)).toBe(0);
        // The page's month is last month's: the month-changed check refuses before any row is read.
        await page.locator('input[name="periodKey"]').evaluate((element, value) => { element.value = value; }, `${lastMonth()}-01`);
        await copy.click();
        await expect(page.getByText("The month has changed. Reload and try again.", { exact: true })).toBeVisible();
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}'`)).toBe(1);
        assertNoProblems();
      });

      test(`D14 a copy refused by the rules says why, links to the month, and keeps the focus on the button (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const key = `${thisMonth()}-01`;
        brokenRows(monthRow(ownerId, key, 1000), catRow(ownerId, ids.Gym, key, 5000));
        await openDefaults(page);
        const month = monthOnly(key);
        const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
        await expect(copy).toBeVisible();
        await copy.click();
        const box = page.locator(".cat-default-copy .cat-budget-refusal");
        await expect(box.locator(".cat-budget-message")).toHaveText(`${possessive(month)} category budgets (¥5,000) are more than its ¥1,000 monthly budget. Raise ${possessive(month)} budget first.`);
        await expect(box.locator(".cat-link")).toHaveText(`Open ${monthYear(key)}`);
        await expect(box.locator(".cat-link")).toHaveAttribute("href", exactRe(`/categories?month=${thisMonth()}&selected=monthly`));
        await expect(copy).toBeFocused();
        expect(defaultRowCount(ownerId)).toBe(0);
        assertNoProblems();
      });

      test(`D17 a tampered post is refused with its own text and writes nothing (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        if (label !== "1440") test.skip();
        await openDefaults(page, `?selected=${ids.Gym}`);
        let drawer = drawerOf(page, "Gym");
        await amountField(drawer).fill("5000");
        await drawer.locator('input[name="budget"]').evaluate((element) => { element.value = "x"; });
        await saveDefaultForm(drawer);
        await expect(drawer.locator(".cat-budget-message")).toHaveText("Choose a budget to change.");

        await openDefaults(page, `?selected=${ids.Gym}`);
        drawer = drawerOf(page, "Gym");
        await amountField(drawer).fill("5000");
        await drawer.locator('input[name="budget"]').evaluate((element, value) => { element.value = value; }, ids["Old gym"]);
        await saveDefaultForm(drawer);
        await expect(drawer.locator(".cat-budget-message")).toHaveText("Choose an active expense category.");

        await openDefaults(page, `?selected=${ids.Gym}`);
        drawer = drawerOf(page, "Gym");
        await drawer.locator('input[name="limitJpy"]').evaluate((element) => { element.value = "1.5"; });
        await saveDefaultForm(drawer);
        await expect(drawer.locator(".cat-budget-message")).toHaveText("Enter a non-negative whole-yen budget.");
        await expect(amountField(drawer)).toBeFocused();
        expect(defaultRowCount(ownerId)).toBe(0);
        assertNoProblems();
      });

      test(`D21 at 390 the page and the drawer do not scroll sideways, and every control is at least 44 pixels (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        if (label !== "390") test.skip();
        const food = ids["Food & Drinks"];
        await setDefault(null, 9999999);
        await setDefault("Food & Drinks", 1234567);
        await openDefaults(page, `?open=${food}`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
        for (const control of await page.locator(".cat-default-edit, .cat-expander").all()) {
          const box = await boxOf(control);
          expect(box.width).toBeGreaterThanOrEqual(44);
          expect(box.height).toBeGreaterThanOrEqual(44);
        }
        await defaultRow(page, "Food & Drinks").getByRole("link", { name: "Edit default for Food & Drinks", exact: true }).click();
        const drawer = drawerOf(page, "Food & Drinks");
        await expect(drawer).toBeVisible();
        expect(await drawer.locator(".app-drawer-body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        assertNoProblems();
      });

      test(`D24 keyboard order: the page with a copy refusal, then the drawer with a refusal shown (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        if (label !== "1440") test.skip();
        const key = `${thisMonth()}-01`;
        brokenRows(monthRow(ownerId, key, 1000), catRow(ownerId, ids.Gym, key, 5000));
        await openDefaults(page);
        const month = monthOnly(key);
        const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
        await copy.click();
        await expect(copy).toBeFocused();
        const pageOrder = [`Open ${monthYear(key)}`, "Set default for Monthly budget", "Set default for Books", "Expand Food & Drinks", "Set default for Food & Drinks", "Set default for Gym"];
        for (const name of pageOrder) {
          await page.keyboard.press("Tab");
          expect(await focusedName(page)).toBe(name);
        }
        assertNoProblems();
      });

      test(`D24b keyboard order inside the drawer with a refusal shown (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        if (label !== "1440") test.skip();
        await setDefault(null, 10000);
        await setDefault("Books", 4000);
        await setDefault("Gym", 4000);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await amountField(drawer).fill("7000");
        await saveDefaultForm(drawer);
        await expectRefusal(drawer, { text: "This puts category defaults ¥1,000 over your ¥10,000 default monthly budget.", link: { label: "Raise the default monthly budget first.", href: exactRe("/categories/defaults?selected=monthly") } });
        await drawer.getByRole("heading", { name: "Gym", exact: true }).focus();
        const order = ["Close", "field", "Raise the default monthly budget first.", "Remove default", "Cancel", "Save"];
        for (const name of order) {
          await page.keyboard.press("Tab");
          expect(await focusedName(page)).toBe(name);
        }
        assertNoProblems();
      });

      test(`D25 the defaults start in the current period, which follows the payday (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        if (label !== "1440") test.skip();
        psql(`UPDATE public.user_preferences SET period_start_day = CASE WHEN extract(day FROM now() AT TIME ZONE 'Asia/Tokyo') >= 16 THEN 16 ELSE 15 END WHERE user_id = '${ownerId}'`);
        try {
          const key = (await rpc("reporting_periods", { p_count: 1 }))[0].period_key;
          await setCustom(null, 60000, key);
          await setCustom("Gym", 8000, key);
          await openDefaults(page);
          const copy = page.getByRole("button", { name: `Use ${possessive(monthOnly(key))} budgets as the default`, exact: true });
          await expect(copy).toBeVisible();
          await copy.click();
          await expect(page).toHaveURL(/notice=copied/);
          expect(countWhere(`SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${key}' AND limit_jpy = 60000`)).toBe(1);
          expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${key}' AND category_id = '${ids.Gym}' AND limit_jpy = 8000`)).toBe(1);
        } finally {
          psql(`UPDATE public.user_preferences SET period_start_day = 1 WHERE user_id = '${ownerId}'`);
        }
        assertNoProblems();
      });
    });
  }

  test.describe("the phone sheet (390x560)", () => {
    test.use({ viewport: { width: 390, height: 560 } });

    test("D23 the action row is flush with the sheet's bottom with a refusal shown, and the note scrolls fully above the row", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const food = ids["Food & Drinks"];
      await setDefault("Lunch", 8000);
      await setDefault("Dinner", 4000);
      await openDefaults(page, `?selected=${food}`);
      const drawer = drawerOf(page, "Food & Drinks");
      await expect(drawer).toBeVisible();
      await amountField(drawer).fill("1000");
      await saveDefaultForm(drawer);
      await refusalShown(drawer);
      await settled(page);
      const sheet = await boxOf(drawer);
      const row = await boxOf(drawer.locator(".cat-budget-actions"));
      expect(Math.abs(row.y + row.height - (sheet.y + sheet.height))).toBeLessThanOrEqual(1);
      const note = drawer.locator(".cat-drawer-quiet");
      await note.scrollIntoViewIfNeeded();
      await settled(page);
      const noteBox = await boxOf(note);
      expect(noteBox.y).toBeGreaterThanOrEqual(sheet.y - 1);
      expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(row.y + 1);
      assertNoProblems();
    });
  });

  test.describe("the write guards (1440)", () => {
    test.use({ viewport: DESKTOP });

    // Each write path is refused by the server when the setup cannot be read (G4) or has not run (G5). The browser is loaded
    // while the setup is readable and done, so only the action's own guard can refuse.
    test("G-set-unreadable: a save is refused while the setup cannot be read; no default is written", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openDefaults(page, `?selected=${ids.Gym}`);
      const drawer = drawerOf(page, "Gym");
      await expect(drawer).toBeVisible();
      await amountField(drawer).fill("5000");
      setSetupUnreadable(ownerId, true);
      try {
        await saveDefaultForm(drawer);
        await expect(drawer.locator(".cat-budget-message")).toHaveText("Budgets are unavailable right now.");
        expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}'`)).toBe(0);
      } finally {
        clearBudgets(ownerId);
        setSetupUnreadable(ownerId, false);
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });

    test("G-remove-unreadable: a removal is refused while the setup cannot be read; the default stays", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setDefault("Gym", 5000);
      await openDefaults(page, `?selected=${ids.Gym}`);
      const drawer = drawerOf(page, "Gym");
      await expect(drawer).toBeVisible();
      setSetupUnreadable(ownerId, true);
      try {
        await budgetButton(drawer, "Remove default").click();
        await expect(drawer.locator(".cat-budget-message")).toHaveText("Budgets are unavailable right now.");
        expect(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe("5000");
      } finally {
        clearBudgets(ownerId);
        setSetupUnreadable(ownerId, false);
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });

    test("G-remove-not-run: a removal is refused before the setup; the default stays", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setDefault("Gym", 5000);
      await openDefaults(page, `?selected=${ids.Gym}`);
      const drawer = drawerOf(page, "Gym");
      await expect(drawer).toBeVisible();
      setSetUp(ownerId, false);
      try {
        await budgetButton(drawer, "Remove default").click();
        await expect(drawer.locator(".cat-budget-message")).toHaveText("Defaults for categories are available once your categories are set up.");
        expect(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe("5000");
      } finally {
        clearBudgets(ownerId);
        setSetupUnreadable(ownerId, false);
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });

    test("G-copy-unreadable: the copy is refused while the setup cannot be read; no default row is written", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setCustom(null, 60000);
      await setCustom("Gym", 8000);
      await openDefaults(page);
      const month = monthOnly(`${thisMonth()}-01`);
      const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
      await expect(copy).toBeVisible();
      setSetupUnreadable(ownerId, true);
      try {
        await copy.click();
        await expect(page.locator(".cat-default-copy .cat-budget-message")).toHaveText("Budgets are unavailable right now.");
        expect(defaultRowCount(ownerId)).toBe(0);
      } finally {
        clearBudgets(ownerId);
        setSetupUnreadable(ownerId, false);
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });

    test("G-copy-next-period: a copy is refused while a default starts next month, and that default is kept", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setCustom(null, 60000);
      await setCustom("Gym", 8000);
      // A default that starts next month (as after the period start day was moved back): this month has none.
      psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, category_kind, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids.Books}', 'expense', '${nextMonth()}-01', 1000)`);
      await openDefaults(page);
      const month = monthOnly(`${thisMonth()}-01`);
      const copy = page.getByRole("button", { name: `Use ${possessive(month)} budgets as the default`, exact: true });
      await expect(copy).toBeVisible();
      await copy.click();
      await expect(page.locator(".cat-default-copy .cat-budget-message")).toHaveText("Defaults already start next month. Set a value below to start it this month.");
      expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${nextMonth()}-01' AND limit_jpy = 1000`)).toBe(1);
      expect(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe(0);
      expect(countWhere(`SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}' AND effective_from_period_key = '${thisMonth()}-01'`)).toBe(0);
      assertNoProblems();
    });



    test("R7 the refusal box is as wide as the amount field (1440)", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setDefault("Gym", 4000);
      await openDefaults(page, "?selected=monthly");
      const drawer = drawerOf(page, "Monthly budget");
      await amountField(drawer).fill("3000");
      await saveDefaultForm(drawer);
      await refusalShown(drawer);
      const box = await boxOf(drawer.locator(".cat-budget-refusal"));
      const yen = await boxOf(drawer.locator(".cat-budget-yen"));
      expect(Math.abs(box.width - yen.width)).toBeLessThanOrEqual(1);
      assertNoProblems();
    });

  });

  test.describe("layout checks (1440)", () => {
    test.use({ viewport: DESKTOP });


    test("R2 a parent from its subcategories: its name is level with its Edit link, and 'from subcategories' ends at the amount's edge (1440)", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setDefault("Lunch", 8000);
      await setDefault("Dinner", 4000);
      await openDefaults(page);
      const food = defaultRow(page, "Food & Drinks");
      const name = await boxOf(food.locator(".cat-default-name"));
      const edit = await boxOf(food.getByRole("link", { name: "Edit default for Food & Drinks", exact: true }));
      expect(Math.abs((name.y + name.height / 2) - (edit.y + edit.height / 2))).toBeLessThanOrEqual(2);
      const source = await boxOf(food.locator(".cat-row-src"));
      const value = await boxOf(food.locator(".cat-default-value"));
      expect(Math.abs((source.x + source.width) - (value.x + value.width))).toBeLessThanOrEqual(1);
      assertNoProblems();
    });

  });

  test.describe("layout checks (390)", () => {
    test.use({ viewport: PHONE });

    test("D22 at 390 the heading, the list and the overall Edit keep their place when a drawer opens", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openDefaults(page);
      const marks = async () => ({
        heading: await boxOf(page.getByRole("heading", { name: "Default budgets", exact: true })),
        list: await boxOf(page.locator(".cat-list-card").first()),
        edit: await boxOf(overallRow(page).getByRole("link").first()),
      });
      const before = await marks();
      await page.getByRole("link", { name: "Set default for Gym", exact: true }).click();
      await expect(drawerOf(page, "Gym")).toBeVisible();
      await settled(page);
      const during = await marks();
      for (const key of ["heading", "list", "edit"]) {
        expect(Math.abs(during[key].x - before[key].x)).toBeLessThanOrEqual(1);
        expect(Math.abs(during[key].y - before[key].y)).toBeLessThanOrEqual(1);
        expect(Math.abs(during[key].width - before[key].width)).toBeLessThanOrEqual(1);
      }
      assertNoProblems();
    });

    test("R1b the overall amount ends on the rows' right edge (390, #219)", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await setDefault(null, 60000);
      await setDefault("Gym", 5000);
      await openDefaults(page);
      const right = (box) => box.x + box.width;
      const overall = await boxOf(overallRow(page).locator(".cat-default-value"));
      const gym = await boxOf(defaultRow(page, "Gym").locator(".cat-default-value"));
      expect(Math.abs(right(overall) - right(gym))).toBeLessThanOrEqual(1);
      assertNoProblems();
    });

    test("R3 long names stay on their own lines and never run into the amount (390)", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const longName = "W".repeat(40);
      psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Entertainment'), ('${ownerId}', 'expense', '${longName}')`);
      const made = idsByName(ownerId);
      try {
        await setDefaultById(made.Entertainment, 15000);
        await setDefaultById(made[longName], 1234567);
        await openDefaults(page);
        // boundingBox does not wait: the two new rows must be on the page before they are measured.
        await expect(defaultRow(page, "Entertainment")).toBeVisible();
        await expect(defaultRow(page, longName)).toBeVisible();
        const entertainment = await boxOf(defaultRow(page, "Entertainment").locator(".cat-default-name"));
        expect(entertainment.height).toBeLessThan(30);
        // Collapsed subcategory rows are in the page but hidden; only the rows a reader sees are measured.
        for (const row of await page.locator(".cat-default-row:visible").all()) {
          const name = row.locator(".cat-default-name");
          expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
          const nameBox = await boxOf(name);
          const valueBox = await boxOf(row.locator(".cat-default-value"));
          expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(valueBox.x + 1);
        }
      } finally {
        psql(`DELETE FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id IN ('${made.Entertainment}', '${made[longName]}')`);
        psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND id IN ('${made.Entertainment}', '${made[longName]}')`);
      }
      assertNoProblems();
    });
  });

  for (const [size, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test.describe(`both sizes (${size})`, () => {
      test.use({ viewport });

      test(`R5 a general error keeps the focus on Save: the setup not run (C11), Save focused (${size})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const drawer = drawerOf(page, "Gym");
        await amountField(drawer).fill("5000");
        setSetUp(ownerId, false);
        try {
          await saveDefaultForm(drawer);
          await expect(drawer.locator(".cat-budget-message")).toHaveText("Defaults for categories are available once your categories are set up.");
          await expect(budgetButton(drawer, "Save")).toBeFocused();
        } finally {
          setSetUp(ownerId, true);
        }
        assertNoProblems();
      });

      test(`R4 the overall drawer shows the category total only when a category has a default (${size})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openDefaults(page, "?selected=monthly");
        await expect(drawerOf(page, "Monthly budget")).toBeVisible();
        expect(await page.locator(".cat-drawer-amount").count()).toBe(0);
        await setDefault("Gym", 0);
        await openDefaults(page, "?selected=monthly");
        await expect(page.locator(".cat-drawer-amount")).toHaveText("¥0");
        assertNoProblems();
      });

      test(`G-page-unreadable: the page says it could not load and shows no amounts or forms (${size})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        setSetupUnreadable(ownerId, true);
        try {
          await page.goto("/categories/defaults");
          await expect(page.getByText("Default budgets unavailable", { exact: true })).toBeVisible();
          await expect(page.getByText("Faylo could not load your default budgets. Nothing was changed.", { exact: true })).toBeVisible();
          await expect(page.getByText("Try again", { exact: true })).toBeVisible();
          await expect(page.getByText("No default", { exact: true })).toHaveCount(0);
          await expect(page.locator(".cat-default-row, .cat-default-overall, .cat-default-edit")).toHaveCount(0);
        } finally {
          setSetupUnreadable(ownerId, false);
        }
        assertNoProblems();
      });

      test(`R1 the amounts share one right edge, and the Edit and Set links share one left edge (${size})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Lunch", 8000);
        await setDefault("Dinner", 4000);
        await setDefault("Gym", 5000);
        await openDefaults(page, `?open=${ids["Food & Drinks"]}`);
        const values = await boxesOf(page.locator(".cat-default-row .cat-default-value:visible"));
        const rights = values.map((box) => box.x + box.width);
        expect(Math.max(...rights) - Math.min(...rights)).toBeLessThanOrEqual(1);
        const edits = await boxesOf(page.locator(".cat-default-row .cat-default-edit:visible"));
        const lefts = edits.map((box) => box.x);
        expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
        assertNoProblems();
      });
    });
  }

  test.describe("wide and desktop widths", () => {
    for (const [label, viewport] of [["1440", DESKTOP], ["1920", WIDE]]) {
      test(`D22 the page is full width like Categories, and the drawer is 440 pixels wide (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.setViewportSize(viewport);
        await openCategories(page, `?month=${thisMonth()}`);
        const categoriesList = await boxOf(page.locator(".cat-list-card").first());
        await openDefaults(page);
        const marks = async () => ({
          heading: await boxOf(page.getByRole("heading", { name: "Default budgets", exact: true })),
          list: await boxOf(page.locator(".cat-list-card").first()),
          edit: await boxOf(overallRow(page).getByRole("link").first()),
        });
        const before = await marks();
        expect(Math.abs(before.list.x - categoriesList.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(before.list.width - categoriesList.width)).toBeLessThanOrEqual(1);
        // The drawer opens by a click, as a reader opens it: the page keeps its layout while it is open.
        await page.getByRole("link", { name: "Set default for Gym", exact: true }).click();
        await expect(drawerOf(page, "Gym")).toBeVisible();
        await settled(page);
        const during = await marks();
        for (const key of ["heading", "list", "edit"]) {
          expect(Math.abs(during[key].x - before[key].x)).toBeLessThanOrEqual(1);
          expect(Math.abs(during[key].width - before[key].width)).toBeLessThanOrEqual(1);
        }
        const drawer = await boxOf(drawerOf(page, "Gym"));
        expect(Math.abs(drawer.width - 440)).toBeLessThanOrEqual(1);
        assertNoProblems();
      });
    }
  });
});

// ---- Review shots (#193, Phase A) -------------------------------------------------------------------------------------
// Run only with FAYLO_193_SHOTS set. Each describe is its own run (grep), so each has its own owner and its own data.

function setDefaultById(categoryId, yen) {
  return rpc("set_default_budget", { p_category_id: categoryId, p_limit_jpy: yen });
}

function setCustomById(categoryId, yen, monthStart = `${thisMonth()}-01`) {
  return rpc("set_budget_override", { p_category_id: categoryId, p_period_key: monthStart, p_limit_jpy: yen });
}

// The id of a category by its name and its parent's name (null for a parent). Names repeat across parents in the mock.
function idOf(ownerId, name, parentName = null) {
  const parent = parentName === null
    ? "parent_id IS NULL"
    : `parent_id = (SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${parentName.replace(/'/g, "''")}' AND parent_id IS NULL)`;
  return psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${name.replace(/'/g, "''")}' AND ${parent}`);
}

// Makes this month's budget rows that break a rule, with the triggers off for this one session (the state the app must
// refuse to make worse). Only for review shots and the Phase B tests that name them.
function brokenThisMonth(ownerId, { overall, gym }) {
  const month = `${thisMonth()}-01`;
  const statements = [
    "SET session_replication_role = replica;",
    overall === undefined ? "" : `INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${month}', ${overall}) ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy;`,
    gym === undefined ? "" : `INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${idOf(ownerId, "Gym")}', '${month}', ${gym}) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy;`,
  ];
  psql(statements.join(" "));
}

// Makes the setup state unreadable for this run's owner only (the 192 technique), so the page reads as unavailable.
function setSetupUnreadable(ownerId, unreadable) {
  psql("DROP POLICY IF EXISTS test_193_unreadable ON public.category_setups");
  if (unreadable) {
    psql(`CREATE POLICY test_193_unreadable ON public.category_setups AS RESTRICTIVE FOR SELECT TO authenticated USING (1 / (CASE WHEN auth.uid() = '${ownerId}'::uuid THEN 0 ELSE 1 END) = 1)`);
  }
}

// Opens a drawer's form and waits for its message after a save or a refusal.
async function refusalShown(drawer) {
  await expect(drawer.locator(".cat-budget-message")).toBeVisible();
}

// The mockup's parents and subcategories (artifacts/categories-two-layer, PARENTS and SUB_ICON). Subcategory defaults are
// the mockup's; a parent without its own default shows the sum of its subcategories. Icons not in the app's list: none.
const TWO_LAYER = [
  { name: "Housing & Utilities", icon: "house", tint: "blue", def: 25000, subs: [["Rent", "house"], ["Water", "droplet"], ["Gas", "flame"], ["Electricity", "zap"], ["Internet", "wifi"], ["Phone Bill", "smartphone"], ["Other Housing & Utilities", "house"]] },
  { name: "Lifestyle", icon: "heart", tint: "violet", def: null, subs: [["Hair & Grooming", "scissors", 3000], ["Dating", "heart"], ["Fitness", "dumbbell", 2500], ["Other Lifestyle", "heart"]] },
  { name: "Shopping", icon: "bag", tint: "teal", def: 20000, subs: [["Gifts", "gift"], ["Daily Essentials", "package"], ["Clothing & Accessories", "shirt"], ["Electronics", "monitor"], ["Personal Care", "bath"], ["Household Supplies", "spray-can"], ["Other Shopping", "bag"]] },
  { name: "Food & Drinks", icon: "fork", tint: "green", def: 45000, subs: [["Groceries & Cooking", "shopping-basket", 20000], ["Breakfast", "croissant"], ["Lunch", "sandwich", 8000], ["Dinner", "soup", 10000], ["Drinks & Cafés", "coffee", 3000], ["Snacks & Convenience Food", "cookie", 2000], ["Other Food & Drinks", "fork"]] },
  { name: "Transport", icon: "train", tint: "blue", def: null, subs: [["Commuting", "train-front", 8000], ["Private Transport", "car", 4000], ["Business Transport", "briefcase"], ["Other Transport", "train"]] },
  { name: "Entertainment", icon: "gamepad", tint: "gold", def: 15000, subs: [["Tickets & Events", "ticket"], ["Games & Top-ups", "dices"], ["Sports & Activities", "volleyball"], ["Nightlife", "wine"], ["Other Entertainment", "gamepad"]] },
  { name: "Education", icon: "book", tint: "indigo", def: null, subs: [["Books", "book-open"], ["Courses", "graduation-cap"], ["Certifications", "badge-check"], ["Other Education", "book"]] },
  { name: "Healthcare", icon: "pulse", tint: "green", def: 10000, subs: [["Medicine", "pill"], ["Health Checkups", "stethoscope"], ["Medical & Dental", "smile"], ["Supplements", "flask-conical"], ["Other Healthcare", "pulse"]] },
  { name: "Travel", icon: "plane", tint: "clay", def: 20000, subs: [["Flights", "plane"], ["Accommodation", "bed-double"], ["Shopping", "shopping-cart"], ["Food & Drinks", "utensils-crossed"], ["Local Transport", "bus"], ["Tickets & Activities", "ticket"], ["Other Travel", "plane"]] },
  { name: "Subscriptions", icon: "card", tint: "sky", def: 8000, subs: [["AI Tools", "bot"], ["Software & Cloud", "cloud"], ["Streaming", "tv"], ["Other Subscriptions", "card"]] },
  { name: "Family & Support", icon: "people", tint: "pink", def: 5000, subs: [["Family Allowance", "hand-coins"], ["Family Purchases", "shopping-cart"], ["Other Support", "people"]] },
];

// Seeds the two-layer mockup once per run: parents, subcategories with their icons, the defaults. Totals: ¥165,500 of ¥300,000.
async function seedTwoLayer(ownerId) {
  for (const parent of TWO_LAYER) {
    psql(`INSERT INTO public.categories (user_id, kind, name, icon, tint) VALUES ('${ownerId}', 'expense', '${parent.name.replace(/'/g, "''")}', '${parent.icon}', '${parent.tint}')`);
    for (const [name, icon] of parent.subs) {
      psql(`INSERT INTO public.categories (user_id, kind, name, icon, parent_id) SELECT '${ownerId}', 'expense', '${name.replace(/'/g, "''")}', '${icon}', id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${parent.name.replace(/'/g, "''")}' AND parent_id IS NULL`);
    }
  }
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
  setSetUp(ownerId, true);
  await setDefaultById(null, 300000);
  for (const parent of TWO_LAYER) {
    if (parent.def !== null) await setDefaultById(idOf(ownerId, parent.name), parent.def);
    for (const [name, , def] of parent.subs) {
      if (def !== undefined) await setDefaultById(idOf(ownerId, name, parent.name), def);
    }
  }
}

if (SHOT_DIR) {
  test.describe("review shots: mockup states", () => {
    let ownerId;

    test.beforeAll(async () => {
      session = await authSession();
      ownerId = session.user.id;
      await seedMockup(ownerId, session.access_token);
      ids = idsByName(ownerId);
    });

    test.afterAll(() => {
      if (ownerId) {
        psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pet care' AND parent_id IS NULL`);
        clearBudgets(ownerId);
      }
    });

    for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE], ["wide", WIDE]]) {
      test.describe(label, () => {
        test.use({ viewport });
        test.describe.configure({ mode: "serial" });

        test("defaults-page", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openDefaults(page);
          await snap(page, "defaults-page");
          await snap(page, "defaults-page", { full: true });
        });

        test("defaults-edit", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openDefaults(page, `?selected=${ids.Groceries}`);
          await expect(drawerOf(page, "Groceries")).toBeVisible();
          await snap(page, "defaults-edit");
        });

        if (label === "wide") return;

        test("defaults-empty", async ({ page }) => {
          clearBudgets(ownerId);
          setSetUp(ownerId, true);
          await setCustomById(null, 300000);
          for (const category of MOCK_CATEGORIES) await setCustomById(ids[category.name], category.defaultNow);
          await openDefaults(page);
          await snap(page, "defaults-empty");
          await snap(page, "defaults-empty", { full: true });
        });

        test("defaults-error-below-sum", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openDefaults(page, "?selected=monthly");
          const drawer = drawerOf(page, "Monthly budget");
          await amountField(drawer).fill("110000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "defaults-error-below-sum");
        });

        test("defaults-error-blocked-month", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await setCustomById(null, 120000);
          await openDefaults(page, `?selected=${ids.Groceries}`);
          const drawer = drawerOf(page, "Groceries");
          await amountField(drawer).fill("55000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "defaults-error-blocked-month");
        });

        test("category-no-default-page", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          psql(`INSERT INTO public.categories (user_id, kind, name, icon) SELECT '${ownerId}', 'expense', 'Pet care', 'tag' WHERE NOT EXISTS (SELECT 1 FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pet care')`);
          await openDefaults(page);
          await expect(defaultRow(page, "Pet care").locator(".cat-default-value")).toHaveText("No default");
          await snap(page, "category-no-default-page");
        });
      });
    }
  });

  test.describe("review shots: two-layer", () => {
    let ownerId;

    test.beforeAll(async () => {
      session = await authSession();
      ownerId = session.user.id;
      await seedTwoLayer(ownerId);
      ids = idsByName(ownerId);
    });

    test.afterAll(() => {
      if (ownerId) clearBudgets(ownerId);
    });

    for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE], ["wide", WIDE]]) {
      test.describe(label, () => {
        test.use({ viewport });
        test.describe.configure({ mode: "serial" });

        test("defaults-two-layer", async ({ page }) => {
          await openDefaults(page, `?open=${idOf(ownerId, "Food & Drinks", null)}`);
          await expect(page.getByText("¥165,500 of ¥300,000", { exact: true })).toBeVisible();
          await snap(page, "defaults-two-layer");
          await snap(page, "defaults-two-layer", { full: true });
        });

        test("defaults-two-layer-from-subcategories", async ({ page }) => {
          if (label !== "phone") test.skip();
          await openDefaults(page, `?open=${idOf(ownerId, "Food & Drinks", null)}`);
          await defaultRow(page, "Transport").scrollIntoViewIfNeeded();
          await expect(defaultRow(page, "Transport")).toBeVisible();
          await snap(page, "defaults-two-layer-from-subcategories");
        });

        test("drawer-from-subcategories", async ({ page }) => {
          if (label === "wide") test.skip();
          await openDefaults(page, `?selected=${idOf(ownerId, "Transport", null)}`);
          await expect(drawerOf(page, "Transport")).toBeVisible();
          await snap(page, "drawer-from-subcategories");
        });

        test("drawer-subcategory", async ({ page }) => {
          if (label === "wide") test.skip();
          await openDefaults(page, `?selected=${idOf(ownerId, "Lunch", "Food & Drinks")}&open=${idOf(ownerId, "Food & Drinks", null)}`);
          await expect(drawerOf(page, "Lunch")).toBeVisible();
          await snap(page, "drawer-subcategory");
        });
      });
    }
  });

  test.describe("review shots: refusals and states", () => {
    let ownerId;

    test.beforeAll(async () => {
      session = await authSession();
      ownerId = session.user.id;
      await seedOnce(ownerId, session.access_token);
      ids = idsByName(ownerId);
    });

    test.beforeEach(() => {
      clearBudgets(ownerId);
      setSetUp(ownerId, true);
      setSetupUnreadable(ownerId, false);
    });

    test.afterAll(() => {
      if (ownerId) {
        setSetupUnreadable(ownerId, false);
        clearBudgets(ownerId);
        setSetUp(ownerId, true);
      }
    });

    for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      test.describe(label, () => {
        test.use({ viewport });
        test.describe.configure({ mode: "serial" });

        test("removed", async ({ page }) => {
          await setDefaultById(ids.Gym, 5000);
          await openDefaults(page, `?selected=${ids.Gym}`);
          await budgetButton(drawerOf(page, "Gym"), "Remove default").click();
          await expect(page.locator(".cat-notice")).toHaveText("Default removed. Past months do not change.");
          await snap(page, "removed");
        });

        test("overall-drawer-no-category-defaults", async ({ page }) => {
          await openDefaults(page, "?selected=monthly");
          await expect(drawerOf(page, "Monthly budget")).toBeVisible();
          await snap(page, "overall-drawer-no-category-defaults");
        });

        test("overall-only", async ({ page }) => {
          await setDefaultById(null, 60000);
          await openDefaults(page);
          await expect(overallRow(page).locator(".cat-default-value")).toHaveText("¥60,000");
          await snap(page, "overall-only");
        });

        test("before-setup-overall-set", async ({ page }) => {
          setSetUp(ownerId, false);
          await setDefaultById(null, 60000);
          await openDefaults(page);
          await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toBeVisible();
          await snap(page, "before-setup-overall-set");
        });

        test("save-unavailable", async ({ page }) => {
          await openDefaults(page, `?selected=${ids.Gym}`);
          const drawer = drawerOf(page, "Gym");
          await amountField(drawer).fill("5000");
          setSetupUnreadable(ownerId, true);
          try {
            await saveDefaultForm(drawer);
            await expect(drawer.locator(".cat-budget-message")).toHaveText("Budgets are unavailable right now.");
            await snap(page, "save-unavailable");
          } finally {
            setSetupUnreadable(ownerId, false);
          }
        });

        test("refusal-over-monthly", async ({ page }) => {
          await setDefaultById(null, 10000);
          await setDefaultById(ids.Gym, 4000);
          await openDefaults(page, `?selected=${ids.Books}`);
          const drawer = drawerOf(page, "Books");
          await amountField(drawer).fill("7000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "refusal-over-monthly");
        });

        test("refusal-parent", async ({ page }) => {
          await setDefaultById(ids.Lunch, 3000);
          await setDefaultById(ids.Dinner, 2000);
          await openDefaults(page, `?selected=${idOf(ownerId, "Food & Drinks", null)}`);
          const drawer = drawerOf(page, "Food & Drinks");
          await amountField(drawer).fill("4000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "refusal-parent");
        });

        test("refusal-subcategory", async ({ page }) => {
          await setDefaultById(idOf(ownerId, "Food & Drinks", null), 5000);
          await setDefaultById(ids.Lunch, 3000);
          await openDefaults(page, `?selected=${ids.Dinner}&open=${idOf(ownerId, "Food & Drinks", null)}`);
          const drawer = drawerOf(page, "Dinner");
          await amountField(drawer).fill("3000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "refusal-subcategory");
        });

        test("blocked-later-month", async ({ page }) => {
          psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${nextMonth()}-01', 10000) ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
          await openDefaults(page, `?selected=${ids.Books}`);
          const drawer = drawerOf(page, "Books");
          await amountField(drawer).fill("12000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "blocked-later-month");
        });

        test("already-broken", async ({ page }) => {
          brokenThisMonth(ownerId, { overall: 1000, gym: 5000 });
          await openDefaults(page, "?selected=monthly");
          const drawer = drawerOf(page, "Monthly budget");
          await amountField(drawer).fill("100000");
          await saveDefaultForm(drawer);
          await refusalShown(drawer);
          await snap(page, "already-broken");
        });

        test("copy-refused", async ({ page }) => {
          brokenThisMonth(ownerId, { overall: 1000, gym: 5000 });
          await openDefaults(page);
          await page.getByRole("button", { name: /as the default$/ }).click();
          await expect(page.locator(".cat-default-copy .cat-budget-message")).toBeVisible();
          await snap(page, "copy-refused");
        });

        test("nothing-to-copy", async ({ page }) => {
          await openDefaults(page);
          await snap(page, "nothing-to-copy");
        });

        test("before-setup", async ({ page }) => {
          setSetUp(ownerId, false);
          await openDefaults(page);
          await snap(page, "before-setup");
        });

        test("copied", async ({ page }) => {
          await setCustomById(null, 60000);
          await setCustomById(ids["Food & Drinks"], 20000);
          await setCustomById(ids.Lunch, 3000);
          await setCustomById(ids.Gym, 8000);
          await openDefaults(page);
          await page.getByRole("button", { name: /as the default$/ }).click();
          await expect(page.locator(".cat-notice")).toBeVisible();
          await snap(page, "copied");
        });

        test("saved", async ({ page }) => {
          await openDefaults(page, `?selected=${ids.Gym}`);
          const drawer = drawerOf(page, "Gym");
          await amountField(drawer).fill("5000");
          await saveDefaultForm(drawer);
          await expect(page.locator(".cat-notice")).toBeVisible();
          await snap(page, "saved");
        });

        test("categories-link", async ({ page }) => {
          await setDefaultById(null, 60000);
          await setDefaultById(ids.Gym, 5000);
          await openCategories(page, `?month=${thisMonth()}`);
          await expect(page.locator("a:visible", { hasText: "Edit default budgets" })).toBeVisible();
          await snap(page, "categories-link");
        });

        test("unavailable", async ({ page }) => {
          setSetupUnreadable(ownerId, true);
          try {
            await openDefaults(page);
            await expect(page.getByRole("alert")).toBeVisible();
            await snap(page, "unavailable");
          } finally {
            setSetupUnreadable(ownerId, false);
          }
        });
      });
    }
  });
}
