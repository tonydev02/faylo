import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// Issue #192: the Categories page edits default budgets. Synthetic yen only. Each run has its own owner (run.mjs), so the
// seed runs once per run. Transactions are immutable, so the spending is posted once; budgets and defaults are cleared
// before every test.
//   Food & Drinks (parent) > Lunch, Dinner; Gym; Books; Old gym (archived after seeding).

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const SHOT_DIR = process.env.FAYLO_192_SHOTS ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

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
    p_note: "Synthetic Issue 192 browser fixture; not real financial data.",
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
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}x${viewport.height}.png`), fullPage: full });
}

function setSetUp(ownerId, isSetUp) {
  if (isSetUp) {
    psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${ownerId}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  } else {
    psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  }
}

// Makes the setup state unreadable for this run's owner only: a restrictive policy that fails when that owner reads it.
// Other owners are unaffected, so a run that is killed part way breaks nothing for later specs.
function setSetupReadable(ownerId, readable) {
  psql("DROP POLICY IF EXISTS test_192_unreadable ON public.category_setups");
  if (!readable) {
    psql(`CREATE POLICY test_192_unreadable ON public.category_setups AS RESTRICTIVE FOR SELECT TO authenticated USING (1 / (CASE WHEN auth.uid() = '${ownerId}'::uuid THEN 0 ELSE 1 END) = 1)`);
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

// Seeds the categories once for this run's owner, with one synthetic cash account and two Gym expenses (this month and last).
// Old gym is archived after its budget row is written (the rows of an archived category are written by psql only).
async function seedOnce(ownerId, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) !== "0") return;
  psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Food & Drinks'), ('${ownerId}', 'expense', 'Gym'), ('${ownerId}', 'expense', 'Books'), ('${ownerId}', 'expense', 'Old gym')`);
  psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', sub.name, parent.id FROM (VALUES ('Lunch'), ('Dinner')) AS sub(name) CROSS JOIN public.categories AS parent WHERE parent.user_id = '${ownerId}' AND parent.name = 'Food & Drinks'`);
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
  const ids = idsByName(ownerId);
  const api = await playwrightRequest.newContext();
  try {
    await postExpense(api, token, { categoryId: ids.Gym, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
    await postExpense(api, token, { categoryId: ids.Gym, amount: "500", occurredOn: `${lastMonth()}-15`, merchant: "Synthetic gym last month" });
  } finally {
    await api.dispose();
  }
  // The setup comes after the spending, which is filed under top-level categories (#227).
  setSetUp(ownerId, true);
  // Old gym is archived after its spending, and its one row this month is written before it is archived.
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids["Old gym"]}', '${thisMonth()}-01', 1000)`);
  psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${ids["Old gym"]}'`);
}

function idsByName(ownerId) {
  return Object.fromEntries(psql(`SELECT name, id FROM public.categories WHERE user_id = '${ownerId}'`).split("\n").map((line) => line.split("|")));
}

function clearBudgets(ownerId) {
  for (const table of ["category_budget_defaults", "monthly_budget_defaults", "category_budgets", "monthly_budgets"]) {
    psql(`DELETE FROM public.${table} WHERE user_id = '${ownerId}'`);
  }
}

// The no-defaults page: custom overall 60,000, Food & Drinks 20,000, Lunch 3,000, Gym 8,000, Books 4,000, Old gym 1,000 (archived).
async function seedNoDefaults(ownerId) {
  clearBudgets(ownerId);
  await setCustom(null, 60000);
  await setCustom("Lunch", 3000);
  await setCustom("Food & Drinks", 20000);
  await setCustom("Gym", 8000);
  await setCustom("Books", 4000);
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids["Old gym"]}', '${thisMonth()}-01', 1000) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
}

const row = (page, name) => page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name").filter({ hasText: new RegExp(`^${name}$`) }) });
const card = (page, index) => page.getByRole("region", { name: "Monthly budget summary", exact: true }).locator(".cat-stat").nth(index);

// The owner's budget values for the test: the test's own session calls the public functions (set_budget_override,
// set_default_budget, set_budget_this_and_later, remove_budget_override). Old gym's row is written by psql (archived).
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

// A custom value this month (name null = the overall monthly budget), or any month when given.
async function setCustom(name, yen, monthStart = `${thisMonth()}-01`) {
  await rpc("set_budget_override", { p_category_id: name === null ? null : ids[name], p_period_key: monthStart, p_limit_jpy: yen });
}

// A default from this month (name null = the overall monthly budget).
async function setDefault(name, yen) {
  await rpc("set_default_budget", { p_category_id: name === null ? null : ids[name], p_limit_jpy: yen });
}

const drawerOf = (page, name) => page.getByRole("dialog", { name, exact: true });
const amountIn = (drawer, name) => drawer.locator(name === "Monthly budget" ? "#monthly-budget-limit" : `#budget-limit-${ids[name]}`);
const budgetButton = (drawer, label) => drawer.getByRole("button", { name: label, exact: true });

// Opens a drawer's budget form, the button labelled "Edit budget" or "Set budget".
async function openForm(drawer, label = "Edit budget") {
  await budgetButton(drawer, label).click();
  await expect(drawer.locator(".cat-budget-form")).toBeVisible();
}

// Clicks Save and waits for the form's message.
async function save(drawer) {
  await budgetButton(drawer, "Save").click();
}

// Persistence checks, read from the database as the test's owner.
function countWhere(sql) {
  return Number(psql(sql));
}


// The mockup's own data (artifacts/budgets-default): this month's spending and defaults, last month's defaults and spending.
// Pet care is added only for the category-no-default state, which runs last.
const MOCK_CATEGORIES = [
  { name: "Groceries", icon: "basket", tint: "green", defaultNow: 45000, spentNow: 38400, budgetLast: 40000, spentLast: 36900 },
  { name: "Dining out", icon: "fork", tint: "teal", defaultNow: 20000, spentNow: 21300, budgetLast: 20000, spentLast: 18640 },
  { name: "Transport", icon: "train", tint: "blue", defaultNow: 12000, spentNow: 9800, budgetLast: 12000, spentLast: 11250 },
  { name: "Utilities", icon: "bolt", tint: null, defaultNow: 18000, spentNow: 17900, budgetLast: 18000, spentLast: 18300 },
  { name: "Gifts", icon: "gift", tint: "violet", defaultNow: 5000, spentNow: 3200, budgetLast: 4000, spentLast: 2500 },
  { name: "Subscriptions", icon: "card", tint: null, defaultNow: 6000, spentNow: 5800, budgetLast: 6000, spentLast: 5800 },
  { name: "Health & fitness", icon: "pulse", tint: "green", defaultNow: 10000, spentNow: 6400, budgetLast: 8000, spentLast: 4100 },
];

// The mockup's categories with their spending, once per run (the owner of a run is new). Seeds the cash account, the set-up
// marker and the spending; the budgets are written by mockBudgets for each state.
async function seedMockup(ownerId, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) !== "0") {
    ids = idsByName(ownerId);
    return;
  }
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

// The mockup's budgets for one state: last month's defaults as versions from last month (psql, past versions only), this
// month's defaults through the public function, and no custom values. overall null leaves the overall budget with no default.
async function mockBudgets(ownerId, { overall = 300000, custom = [] } = {}) {
  clearBudgets(ownerId);
  setSetUp(ownerId, true);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pet care'`);
  for (const category of MOCK_CATEGORIES) {
    psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids[category.name]}', '${lastMonth()}-01', ${category.budgetLast})`);
  }
  psql(`INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${lastMonth()}-01', 290000)`);
  await setDefault(null, overall);
  for (const category of MOCK_CATEGORIES) await setDefault(category.name, category.defaultNow);
  for (const [name, yen] of custom) await setCustom(name, yen);
}

// ---- Phase B helpers (#192 review 1) -------------------------------------------------------------------------------

const LATER = "This month and later months (changes the default)";
const WRITE_TABLES = ["category_budgets", "category_budget_defaults", "monthly_budgets", "monthly_budget_defaults"];

// Every budget row the owner has, per table: a refused save must leave these exactly as they were.
function budgetRows(ownerId) {
  return WRITE_TABLES.map((table) => countWhere(`SELECT count(*) FROM public.${table} WHERE user_id = '${ownerId}'`));
}

// "December 2026" and "December", as the app writes a month (en, Asia/Tokyo month).
function monthYear(monthStart) {
  const [year, month] = monthStart.slice(0, 7).split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
}
function monthOnly(monthStart) {
  return monthYear(monthStart).replace(/ \d{4}$/, "");
}

function nextMonth() {
  const [year, month] = thisMonth().split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
}

// Opens the budget form whichever of "Edit budget" and "Set budget" the drawer shows.
async function openFormAny(drawer) {
  await drawer.getByRole("button", { name: /^(Edit|Set) budget$/ }).first().click();
  await expect(drawer.locator(".cat-budget-form")).toBeVisible();
}

// A refused save (#192): the edit is saved, the words and the link are checked, and nothing is written.
async function refuse(page, { url, drawer: name, later = false, amount, message, link }) {
  const assertNoProblems = guardConsole(page);
  await openCategories(page, url);
  const drawer = drawerOf(page, name);
  await openFormAny(drawer);
  if (later) await drawer.getByRole("radio", { name: LATER, exact: true }).check();
  await amountIn(drawer, name).fill(amount);
  const before = budgetRows(session.user.id);
  await save(drawer);
  await expect(drawer.locator(".cat-budget-message-refusal")).toHaveText(message);
  if (link) {
    const anchor = drawer.getByRole("link", { name: link.label, exact: true });
    await expect(anchor).toBeVisible();
    const href = await anchor.getAttribute("href");
    for (const part of link.href) expect(href, `href of ${link.label}`).toContain(part);
  } else {
    await expect(drawer.locator(".cat-budget-refusal a")).toHaveCount(0);
  }
  assert.deepEqual(budgetRows(session.user.id), before, "a refused save writes nothing");
  assertNoProblems();
}

// A refused reset (#192): the message shows, the Reset button stays and is focused, and the custom value is unchanged.
async function refuseReset(page, { url, drawer: name, message, link }) {
  const assertNoProblems = guardConsole(page);
  await openCategories(page, url);
  const drawer = drawerOf(page, name);
  const reset = budgetButton(drawer, `Reset to default: ${name}`);
  const before = budgetRows(session.user.id);
  await reset.click();
  await expect(drawer.locator(".cat-budget-message-refusal")).toHaveText(message);
  await expect(reset).toBeVisible();
  await expect(reset).toBeFocused();
  if (link) {
    const anchor = drawer.getByRole("link", { name: link.label, exact: true });
    await expect(anchor).toBeVisible();
    const href = await anchor.getAttribute("href");
    for (const part of link.href) expect(href, `href of ${link.label}`).toContain(part);
  }
  assert.deepEqual(budgetRows(session.user.id), before, "a refused reset writes nothing");
  assertNoProblems();
}

// Keyboard order: the focused element after each Tab, from the drawer's first control (#192 2.8).
async function tabOrder(page, count) {
  const names = [];
  for (let index = 0; index < count; index += 1) {
    await page.keyboard.press("Tab");
    names.push(await page.evaluate(() => {
      const element = document.activeElement;
      if (!element) return "";
      if (element instanceof HTMLInputElement && element.type === "radio") return `radio:${element.value}`;
      if (element instanceof HTMLInputElement) return "amount";
      return element.getAttribute("aria-label") ?? element.textContent?.trim() ?? element.tagName;
    }));
  }
  return names;
}

const boxOf = async (locator) => {
  const value = await locator.boundingBox();
  assert.ok(value, "the element is visible");
  return value;
};

// The app's possessive: "November’s", "Food & Drinks’" (curly apostrophe, as in the approved wording).
const possessive = (text) => (/s$/.test(text) ? `${text}’` : `${text}’s`);

test.describe("Default budgets on the Categories page (#192)", () => {
  let ownerId;

  test.beforeAll(async () => {
    session = await authSession();
    ownerId = session.user.id;
    await seedOnce(ownerId, session.access_token);
    ids = idsByName(ownerId);
  });

  test.beforeEach(() => {
    clearBudgets(ownerId);
  });

  test.afterAll(() => {
    // Drops the policy of the unreadable-setup test if that test was stopped part way.
    if (ownerId) setSetupReadable(ownerId, true);
    if (ownerId) clearBudgets(ownerId);
  });

  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
    test.describe(label, () => {
      test.use({ viewport });

      test(`B1 card and rows, inherited (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault(null, 60000);
        await setDefault("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(page.getByRole("link", { name: "Edit monthly budget", exact: true })).toBeVisible();
        await expect(page.locator(".cat-summary .cat-custom-tag")).toHaveCount(0);
        await expect(page.locator(".cat-custom-mini")).toHaveCount(0);
        await expect(page.locator(".cat-stat-links a:visible")).toHaveCount(1);
        assertNoProblems();
      });

      test(`B2 card and rows, custom with a default (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault(null, 60000);
        await setDefault("Gym", 5000);
        await setCustom(null, 70000);
        await setCustom("Gym", 8000);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(card(page, 0).locator(".cat-stat-marker")).toHaveCount(1);
        await expect(card(page, 0).locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await expect(card(page, 1).locator(".cat-stat-marker")).toHaveCount(0);
        await expect(card(page, 2).locator(".cat-stat-marker")).toHaveCount(0);
        await expect(card(page, 0).locator(".cat-stat-foot")).toHaveText("1 of 3 budgeted");
        await expect(card(page, 0).locator(".cat-stat-footline .cat-custom-tag")).toHaveCount(1);
        await expect(card(page, 0).locator(".cat-stat-footline .cat-stat-foot")).toHaveText("1 of 3 budgeted");
        if (label === "desktop") {
          const tagBox = await boxOf(card(page, 0).locator(".cat-stat-footline .cat-custom-tag"));
          const footBox = await boxOf(card(page, 0).locator(".cat-stat-footline .cat-stat-foot"));
          expect(Math.abs(tagBox.y + tagBox.height / 2 - (footBox.y + footBox.height / 2))).toBeLessThanOrEqual(2);
        }
        await expect(row(page, "Gym").locator(".cat-row-budget > span").first()).toHaveText("¥8,000");
        const tag = row(page, "Gym").locator(".cat-custom-mini");
        if (label === "desktop") {
          await expect(tag).toBeVisible();
          // The amounts keep their right edge beside the tag (D8): Gym's custom amount and Books' "No budget".
          const right = async (name) => {
            const box = await row(page, name).locator(".cat-row-budget > span").first().boundingBox();
            return box.x + box.width;
          };
          assert.ok(Math.abs((await right("Gym")) - (await right("Books"))) <= 1, "the amounts end on one edge");
        } else {
          await expect(tag).toBeHidden();
        }
        assertNoProblems();
      });

      test(`B3 no monthly budget: the link says Set, the card keeps its sum, and a default that equals a custom value changes no total (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}`);
        await expect(page.getByRole("link", { name: "Set monthly budget", exact: true })).toBeVisible();
        await expect(card(page, 0).locator(".cat-stat-foot")).toHaveText(/^Sum of category budgets/);
        const totals = async () => [await card(page, 1).innerText(), await card(page, 2).innerText()];
        const before = await totals();
        await setDefault("Gym", 5000);
        await page.reload();
        await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
        assert.deepEqual(await totals(), before);
        assertNoProblems();
      });

      test(`B4 drawer, inherited: the default shows, no Reset, and the form saves this month only (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault(null, 60000);
        await setDefault("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await expect(gym.locator(".cat-budget-meta")).toHaveText("Default ¥5,000");
        await expect(budgetButton(gym, "Reset to default: Gym")).toHaveCount(0);
        await openForm(gym);
        await expect(gym.getByRole("radio", { name: "This month only", exact: true })).toBeChecked();
        await expect(gym.getByRole("button", { name: "Remove budget", exact: true })).toHaveCount(0);
        await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
        const monthly = drawerOf(page, "Monthly budget");
        await expect(monthly.locator(".cat-budget-meta")).toHaveText("Default ¥60,000");
        await openFormAny(monthly);
        await expect(monthly.getByRole("radio", { name: "This month only", exact: true })).toBeChecked();
        await expect(budgetButton(monthly, "Remove budget")).toHaveCount(0);
        assertNoProblems();
      });

      test(`B5 Reset to default: viewing only, the message, the focus and the value after a reload (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 5000);
        await setCustom("Gym", 8000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await expect(gym.locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await expect(gym.locator(".cat-budget-meta")).toContainText("Default ¥5,000");
        await expect(budgetButton(gym, "Reset to default: Gym")).toBeVisible();
        await openForm(gym);
        await expect(budgetButton(gym, "Reset to default: Gym")).toHaveCount(0);
        await budgetButton(gym, "Cancel").click();
        await expect(budgetButton(gym, "Reset to default: Gym")).toBeVisible();
        await budgetButton(gym, "Reset to default: Gym").click();
        await expect(gym.locator(".cat-budget-message")).toHaveText("This month now uses the default.");
        await expect(gym.locator(".cat-drawer-row-value").first()).toHaveText("¥5,000");
        await expect(gym.locator(".cat-custom-tag")).toHaveCount(0);
        await expect(budgetButton(gym, "Reset to default: Gym")).toHaveCount(0);
        await expect(budgetButton(gym, "Edit budget")).toBeFocused();
        await page.reload();
        await expect(drawerOf(page, "Gym").locator(".cat-drawer-row-value").first()).toHaveText("¥5,000");
        await setDefault(null, 60000);
        await setCustom(null, 70000);
        await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
        const monthlyDrawer = drawerOf(page, "Monthly budget");
        await expect(monthlyDrawer.locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await settled(page);
        const editBox = await boxOf(budgetButton(monthlyDrawer, "Edit budget"));
        const metaBox = await boxOf(monthlyDrawer.locator(".cat-budget-meta"));
        expect(Math.abs(metaBox.y - (editBox.y + editBox.height) - 10)).toBeLessThanOrEqual(1);
        await budgetButton(monthlyDrawer, "Reset to default: Monthly budget").click();
        await expect(monthlyDrawer.locator(".cat-budget-message")).toHaveText("This month now uses the default.");
        await expect(monthlyDrawer.locator(".cat-drawer-row-value").first()).toHaveText("¥60,000");
        await expect(budgetButton(monthlyDrawer, "Edit budget")).toBeFocused();
        assertNoProblems();
      });

      test(`B6 custom with no default: no meta line, Remove in the form, and Remove takes the value away (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Gym", 8000);
        await setCustom(null, 70000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await expect(gym.locator(".cat-budget-meta")).toHaveCount(0);
        await openForm(gym);
        await expect(gym.locator(".cat-budget-meta")).toHaveCount(0);
        await expect(budgetButton(gym, "Reset to default: Gym")).toHaveCount(0);
        await expect(budgetButton(gym, "Remove budget")).toHaveCount(1);
        await budgetButton(gym, "Remove budget").click();
        await expect(gym.locator(".cat-budget-message")).toHaveText("Budget removed.");
        await expect(gym.locator(".cat-drawer-row-value").first()).toHaveText("No budget");
        await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
        const monthly = drawerOf(page, "Monthly budget");
        await expect(monthly.locator(".cat-budget-meta")).toHaveCount(0);
        await openForm(monthly);
        await expect(monthly.locator(".cat-budget-meta")).toHaveCount(0);
        await budgetButton(monthly, "Remove budget").click();
        await expect(monthly.locator(".cat-budget-message")).toHaveText("Monthly budget removed.");
        await expect(monthly.locator(".cat-drawer-row-value").first()).toHaveText("No budget");
        await expect(monthly.getByRole("button", { name: /^Reset to default/ })).toHaveCount(0);
        assertNoProblems();
      });

      test(`B7 save this month: a custom value beside its default, and the default stays (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await openForm(gym);
        await expect(amountIn(gym, "Gym")).toHaveValue("5,000");
        await amountIn(gym, "Gym").fill("8000");
        await expect(amountIn(gym, "Gym")).toHaveValue("8,000");
        await save(gym);
        await expect(gym.locator(".cat-budget-message")).toHaveText("Budget saved.");
        await expect(gym.locator(".cat-budget-meta")).toContainText("Custom for this month");
        await expect(gym.locator(".cat-budget-meta")).toContainText("Default ¥5,000");
        assert.equal(countWhere(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${thisMonth()}-01'`), 1);
        assert.equal(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' ORDER BY effective_from_period_key DESC LIMIT 1`), "5000");
        assertNoProblems();
      });

      test(`B8 save for this month and later months: the note, the default changes, and no custom value is left this month (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 5000);
        await setCustom("Gym", 8000);
        await setDefault(null, 60000);
        await setCustom(null, 70000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await openForm(gym);
        await gym.getByRole("radio", { name: "This month and later months (changes the default)", exact: true }).check();
        await expect(gym.locator(".cat-apply-note")).toBeVisible();
        await expect(gym.locator(".cat-apply-note")).toContainText("This month’s custom value is replaced by the new default.");
        await amountIn(gym, "Gym").fill("9000");
        await save(gym);
        await expect(gym.locator(".cat-budget-message")).toHaveText("Default saved. It applies to this month and later months.");
        await expect(gym.locator(".cat-budget-meta")).toHaveText("Default ¥9,000");
        await expect(gym.locator(".cat-custom-tag")).toHaveCount(0);
        await expect(gym.getByRole("radio", { name: "This month only", exact: true })).toBeChecked();
        assert.equal(countWhere(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${thisMonth()}-01'`), 0);
        assert.equal(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' ORDER BY effective_from_period_key DESC LIMIT 1`), "9000");

        await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
        const monthly = drawerOf(page, "Monthly budget");
        await openForm(monthly);
        await monthly.getByRole("radio", { name: "This month and later months (changes the default)", exact: true }).check();
        await amountIn(monthly, "Monthly budget").fill("80000");
        await save(monthly);
        await expect(monthly.locator(".cat-budget-message")).toHaveText("Default saved. It applies to this month and later months.");
        await expect(monthly.locator(".cat-budget-meta")).toHaveText("Default ¥80,000");
        assert.equal(psql(`SELECT effective_from_period_key FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' ORDER BY effective_from_period_key DESC LIMIT 1`), `${thisMonth()}-01`);
        assert.equal(psql(`SELECT effective_from_period_key FROM public.monthly_budget_defaults WHERE user_id = '${ownerId}' ORDER BY effective_from_period_key DESC LIMIT 1`), `${thisMonth()}-01`);
        assert.equal(countWhere(`SELECT count(*) FROM public.monthly_budgets WHERE user_id = '${ownerId}' AND period_key = '${thisMonth()}-01'`), 0, "no monthly row this month");
        assertNoProblems();
      });

      test(`B9 a category with no budget takes a default from later months (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Books}`);
        const books = drawerOf(page, "Books");
        await openForm(books, "Set budget");
        await books.getByRole("radio", { name: "This month and later months (changes the default)", exact: true }).check();
        await expect(books.locator(".cat-apply-note")).not.toContainText("replaced");
        await amountIn(books, "Books").fill("7000");
        await save(books);
        await expect(books.locator(".cat-budget-message")).toHaveText("Default saved. It applies to this month and later months.");
        await expect(books.locator(".cat-budget-meta")).toHaveText("Default ¥7,000");
        assertNoProblems();
      });

      test(`B10 a parent from its subcategories has no default line until it has a default of its own (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Lunch", 3000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids["Food & Drinks"]}&open=${ids["Food & Drinks"]}`);
        const food = drawerOf(page, "Food & Drinks");
        await expect(food.locator(".cat-drawer-note", { hasText: "From subcategories" })).toBeVisible();
        await expect(food.locator(".cat-budget-meta")).toHaveCount(0);
        await openForm(food);
        await amountIn(food, "Food & Drinks").fill("6000");
        await save(food);
        await expect(food.locator(".cat-budget-message")).toHaveText("Budget saved.");
        await expect(food.locator(".cat-budget-meta")).toHaveCount(0);
        await budgetButton(food, "Remove budget").click();
        await expect(food.locator(".cat-budget-message")).toHaveText("Budget removed.");
        await expect(food.locator(".cat-drawer-row-value").first()).toHaveText("¥3,000");
        // The form stays open: a later-months default of 6,000 is saved from it.
        await food.getByRole("radio", { name: "This month and later months (changes the default)", exact: true }).check();
        await amountIn(food, "Food & Drinks").fill("6000");
        await save(food);
        await expect(food.locator(".cat-budget-message")).toHaveText("Default saved. It applies to this month and later months.");
        await expect(food.locator(".cat-budget-meta")).toHaveText("Default ¥6,000");
        assertNoProblems();
      });

      test(`B11 a subcategory with a default and a custom value shows the marker, the default and Reset (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Lunch", 4000);
        await setCustom("Lunch", 1000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Lunch}&open=${ids["Food & Drinks"]}`);
        const lunch = drawerOf(page, "Lunch");
        await expect(lunch.locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await expect(lunch.locator(".cat-budget-meta")).toContainText("Default ¥4,000");
        await budgetButton(lunch, "Reset to default: Lunch").click();
        await expect(lunch.locator(".cat-budget-message")).toHaveText("This month now uses the default.");
        await expect(lunch.locator(".cat-drawer-row-value").first()).toHaveText("¥4,000");
        await expect(budgetButton(lunch, "Edit budget")).toBeFocused();
        assertNoProblems();
      });

      test(`B12 the draft guard: a changed radio asks before Escape closes the drawer, and a saved draft does not (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        let accept = false;
        const messages = [];
        page.on("dialog", (dialog) => {
          messages.push(dialog.message());
          if (accept) void dialog.accept();
          else void dialog.dismiss();
        });
        await setDefault("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await openForm(gym);
        await gym.getByRole("radio", { name: "This month and later months (changes the default)", exact: true }).check();
        await page.keyboard.press("Escape");
        await expect.poll(() => messages.length).toBe(1);
        await expect(gym).toBeVisible();
        await expect(gym.getByRole("radio", { name: "This month and later months (changes the default)", exact: true })).toBeChecked();
        accept = true;
        await page.keyboard.press("Escape");
        await expect.poll(() => messages.length).toBe(2);
        await expect(gym).toHaveCount(0);

        accept = false;
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        await openForm(drawerOf(page, "Gym"));
        await amountIn(drawerOf(page, "Gym"), "Gym").fill("8000");
        await save(drawerOf(page, "Gym"));
        await expect(drawerOf(page, "Gym").locator(".cat-budget-message")).toHaveText("Budget saved.");
        await page.keyboard.press("Escape");
        await expect(drawerOf(page, "Gym")).toHaveCount(0);
        assert.equal(messages.length, 2, "no prompt after a save");
        assertNoProblems();
      });

      test(`B13 Enter saves the amount and does not remove the budget, from the keyboard (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Gym", 8000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await openForm(gym);
        const amount = amountIn(gym, "Gym");
        await amount.click();
        await page.keyboard.press("Control+A");
        await amount.pressSequentially("12000");
        await expect(amount).toHaveValue("12,000");
        await amount.press("Enter");
        await expect(gym.locator(".cat-budget-message")).toHaveText("Budget saved.");
        await expect(gym.locator(".cat-drawer-row-value").first()).toHaveText("¥12,000");
        assert.equal(psql(`SELECT limit_jpy FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${thisMonth()}-01'`), "12000");
        assert.equal(countWhere(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}'`), 0, "no default row");
        await gym.getByRole("radio", { name: LATER, exact: true }).check();
        await amount.click();
        await amount.press("Enter");
        await expect(gym.locator(".cat-budget-message")).toHaveText("Default saved. It applies to this month and later months.");
        assert.equal(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' ORDER BY effective_from_period_key DESC LIMIT 1`), "12000");
        assertNoProblems();
      });

      test(`B22 a default only, then a custom value equal to it (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        await expect(row(page, "Gym").locator(".cat-custom-mini")).toHaveCount(0);
        const gym = drawerOf(page, "Gym");
        await expect(gym.locator(".cat-budget-meta")).toHaveText("Default ¥5,000");
        await expect(gym.locator(".cat-custom-tag")).toHaveCount(0);
        await setCustom("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const again = drawerOf(page, "Gym");
        await expect(again.locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await expect(again.locator(".cat-budget-meta")).toContainText("Default ¥5,000");
        await expect(budgetButton(again, "Reset to default: Gym")).toBeVisible();
        if (label === "desktop") await expect(row(page, "Gym").locator(".cat-custom-mini")).toBeVisible();
        else await expect(row(page, "Gym").locator(".cat-custom-mini")).toBeHidden();
        assertNoProblems();
      });

      test(`B14 a refused save keeps the amount, the choice and the focus, and the next valid save writes the default (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setDefault(null, 10000);
        await setDefault("Gym", 4000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Books}`);
        const books = drawerOf(page, "Books");
        await openFormAny(books);
        await books.getByRole("radio", { name: LATER, exact: true }).check();
        await amountIn(books, "Books").fill("7000");
        await save(books);
        await expect(books.locator(".cat-budget-message-refusal")).toHaveText("This puts category defaults ¥1,000 over your ¥10,000 default monthly budget.");
        await expect(amountIn(books, "Books")).toHaveValue("7,000");
        await expect(amountIn(books, "Books")).toBeFocused();
        await expect(books.getByRole("radio", { name: LATER, exact: true })).toBeChecked();
        await amountIn(books, "Books").fill("3000");
        await save(books);
        await expect(books.locator(".cat-budget-message")).toHaveText("Default saved. It applies to this month and later months.");
        assert.equal(psql(`SELECT limit_jpy FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Books}' ORDER BY effective_from_period_key DESC LIMIT 1`), "3000");
        assert.equal(countWhere(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Books}'`), 0, "no custom row");
        assertNoProblems();
      });

      test(`B15 a past month: the note, no tag or marker on the card and rows, the form for that month only, and a save for that month only (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const past = lastMonth();
        psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids.Gym}', '${past}-01', 5000)`);
        await setCustom("Gym", 8000, `${past}-01`);
        await openCategories(page, `?month=${past}&selected=${ids.Gym}`);
        await expect(page.locator(".cat-past-note")).toHaveText("Past month. Budgets are shown as they were for this month.");
        await expect(card(page, 0).locator(".cat-stat-marker")).toHaveCount(0);
        await expect(page.locator(".cat-custom-mini")).toHaveCount(0);
        const gym = drawerOf(page, "Gym");
        await expect(gym.locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await expect(budgetButton(gym, "Reset to default: Gym")).toBeVisible();
        await openFormAny(gym);
        await expect(gym.getByRole("radio")).toHaveCount(0);
        await expect(gym.locator(".cat-apply-single")).toHaveText(`Applies to ${monthYear(`${past}-01`)} only.`);
        await amountIn(gym, "Gym").fill("700");
        await save(gym);
        await expect(gym.locator(".cat-budget-message")).toHaveText("Budget saved.");
        assert.equal(psql(`SELECT limit_jpy FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${past}-01'`), "700");
        assert.equal(countWhere(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${thisMonth()}-01'`), 0, "this month is unchanged");
        await openCategories(page, `?month=${past}&selected=monthly`);
        const monthly = drawerOf(page, "Monthly budget");
        await openFormAny(monthly);
        await expect(monthly.getByRole("radio", { name: LATER, exact: true })).toHaveCount(0);
        assertNoProblems();
      });

      test(`B16 before the category setup, a category form has no later-months choice and says so; the overall form keeps it (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        setSetUp(ownerId, false);
        try {
          await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
          const gym = drawerOf(page, "Gym");
          await openFormAny(gym);
          await expect(gym.getByRole("radio")).toHaveCount(0);
          await expect(gym.locator(".cat-apply-single")).toHaveText("Applies to this month only. Defaults for categories are available once your categories are set up.");
          await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
          const monthly = drawerOf(page, "Monthly budget");
          await openFormAny(monthly);
          await expect(monthly.getByRole("radio", { name: LATER, exact: true })).toHaveCount(1);
        } finally {
          setSetUp(ownerId, true);
        }
        assertNoProblems();
      });

      test(`B17 an archived category: a custom value with a default gets the tag and Reset, a custom value alone gets Remove, a default alone is named (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const oldGym = ids["Old gym"];
        const seedOld = (customJpy, defaultJpy) => {
          psql(`DELETE FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${oldGym}'`);
          psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${oldGym}'`);
          if (defaultJpy !== null) psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${oldGym}', '${lastMonth()}-01', ${defaultJpy})`);
          if (customJpy !== null) psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${oldGym}', '${thisMonth()}-01', ${customJpy})`);
        };
        const openOld = async () => {
          await openCategories(page, `?month=${thisMonth()}&open=${ids["Food & Drinks"]}`);
          await page.locator(".cat-archived .app-disclosure-toggle").click();
          await row(page, "Old gym").click();
          return drawerOf(page, "Old gym");
        };
        // A custom value with a default: A1, the tag on the row and in the drawer, and Reset, which moves the focus to Close.
        seedOld(1000, 800);
        let drawer = await openOld();
        await expect(drawer.getByText("Archived categories cannot receive a new budget.", { exact: true })).toBeVisible();
        await expect(drawer.locator(".cat-custom-tag")).toHaveText("Custom for this month");
        await expect(drawer.locator(".cat-budget-meta")).toContainText("Default ¥800");
        if (label === "desktop") await expect(row(page, "Old gym").locator(".cat-custom-mini")).toBeVisible();
        await budgetButton(drawer, "Reset to default: Old gym").click();
        await expect(drawer.locator(".cat-budget-message")).toHaveText("This month now uses the default.");
        await expect(drawer.locator(".cat-drawer-row-value").first()).toHaveText("¥800");
        await expect(drawer.getByRole("button", { name: "Close", exact: true })).toBeFocused();

        // A custom value alone: A2, no tag, no meta line, and Remove works.
        seedOld(1000, null);
        drawer = await openOld();
        await expect(drawer.getByText("Archived categories cannot receive a new budget. Existing budgets remain removable.", { exact: true })).toBeVisible();
        await expect(drawer.locator(".cat-custom-tag")).toHaveCount(0);
        await expect(drawer.locator(".cat-budget-meta")).toHaveCount(0);
        // The archived editor is shown only while a budget exists, so it unmounts after Remove: the value is the check.
        await budgetButton(drawer, "Remove budget").click();
        await expect(drawer.locator(".cat-drawer-row-value").first()).toHaveText("No budget");

        // A default alone: A3, no tag and no button.
        seedOld(null, 800);
        drawer = await openOld();
        await expect(drawer.getByText("Archived categories cannot receive a new budget. This month keeps its default.", { exact: true })).toBeVisible();
        await expect(drawer.locator(".cat-custom-tag")).toHaveCount(0);
        await expect(drawer.getByRole("button", { name: /^Reset to default/ })).toHaveCount(0);
        await expect(drawer.getByRole("button", { name: "Remove budget", exact: true })).toHaveCount(0);
        assertNoProblems();
      });

      if (label === "desktop") {
        test("B18 keyboard order in the Gym drawer, viewing and with the form open (1440)", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await setDefault("Gym", 5000);
          await setCustom("Gym", 8000);
          await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
          const gym = drawerOf(page, "Gym");
          await gym.getByRole("button", { name: "Close", exact: true }).focus();
          expect(await tabOrder(page, 4)).toEqual(["Edit budget", "Reset to default: Gym", "Category transactions", "Category settings"]);
          await page.keyboard.press("Tab");
          await expect(gym.getByRole("button", { name: "Close", exact: true })).toBeFocused();
          await openFormAny(gym);
          await gym.getByRole("button", { name: "Cancel", exact: true }).waitFor();
          await gym.getByRole("button", { name: "Close", exact: true }).focus();
          expect(await tabOrder(page, 4)).toEqual(["amount", "radio:month", "Cancel", "Save"]);
          assertNoProblems();
        });
      }

      if (label === "phone") test(`B19 a long budget form on a short phone: the action row is flush with the sheet's foot and the later choice scrolls into view (390x560)`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.setViewportSize({ width: 390, height: 560 });
        await setDefault(null, 60000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids["Food & Drinks"]}&open=${ids["Food & Drinks"]}`);
        const food = drawerOf(page, "Food & Drinks");
        await openFormAny(food);
        const later = food.getByRole("radio", { name: LATER, exact: true });
        await later.check();
        await food.locator(".app-drawer-body").evaluate((node) => { node.scrollTop = 0; });
        await settled(page);
        const sheet = await boxOf(food);
        const actions = await boxOf(food.locator(".cat-budget-actions"));
        expect(Math.abs(actions.y + actions.height - (sheet.y + sheet.height))).toBeLessThanOrEqual(1);
        await later.evaluate((element) => element.scrollIntoView({ block: "center" }));
        const radio = await boxOf(later);
        expect(radio.y).toBeGreaterThanOrEqual(sheet.y);
        expect(radio.y + radio.height).toBeLessThanOrEqual(actions.y + 1);
        assertNoProblems();
      });

      if (label === "desktop") {
        test("B20 a tampered request is refused and writes nothing (1440)", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
          const gym = drawerOf(page, "Gym");
          await openFormAny(gym);
          const before = budgetRows(ownerId);
          await amountIn(gym, "Gym").fill("4000");
          await gym.locator('input[name="applyTo"]').evaluate((element) => { element.value = "x"; });
          await expect(gym.locator('input[name="applyTo"]')).toHaveValue("x");
          await save(gym);
          await expect(gym.locator(".cat-budget-message")).toHaveText("Choose what the budget applies to.");
          await openCategories(page, `?month=${lastMonth()}&selected=${ids.Gym}`);
          const past = drawerOf(page, "Gym");
          await openFormAny(past);
          await amountIn(past, "Gym").fill("4000");
          await past.locator('input[name="applyTo"]').evaluate((element) => { element.value = "later"; });
          await expect(past.locator('input[name="applyTo"]')).toHaveValue("later");
          await save(past);
          await expect(past.locator(".cat-budget-message")).toHaveText("Another month can only be changed for that month.");
          assert.deepEqual(budgetRows(ownerId), before, "nothing was written");
          assertNoProblems();
        });
      }

      test(`B23 the other cards keep their markup: no link, no button, the same parts in the same order (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await seedNoDefaults(ownerId);
        await openCategories(page, `?month=${thisMonth()}`);
        const parts = async (index) => card(page, index).evaluate((node) => [...node.children].map((child) => child.className));
        expect(await parts(0)).toEqual(["cat-stat-head", "cat-stat-value", "cat-stat-foot", "cat-stat-links cat-stat-links-card"]);
        expect(await parts(1)).toEqual(["cat-stat-label", "cat-stat-value", "cat-stat-foot", "cat-bar cat-summary-bar"]);
        expect(await parts(2)).toEqual(["cat-stat-label", "cat-stat-value", "cat-stat-foot cat-foot-card", "cat-legend cat-legend-card"]);
        await setDefault(null, 60000);
        await setDefault("Gym", 5000);
        await openCategories(page, `?month=${thisMonth()}`);
        for (const index of [1, 2]) await expect(card(page, index).locator("a, button")).toHaveCount(0);
        assertNoProblems();
      });

      test(`B24 the figures line up: the tops of the figures match within a pixel, and the Edit link is 44 by 44 (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom(null, 70000);
        await setDefault(null, 60000);
        await openCategories(page, `?month=${thisMonth()}`);
        const cards = label === "desktop" ? [0, 1, 2] : [0, 2];
        const tops = [];
        for (const index of cards) tops.push((await boxOf(card(page, index).locator(".cat-stat-value"))).y);
        for (const top of tops) expect(Math.abs(top - tops[0])).toBeLessThanOrEqual(1);
        const edit = await boxOf(page.getByRole("link", { name: "Edit monthly budget", exact: true }));
        expect(edit.width).toBeGreaterThanOrEqual(44);
        expect(edit.height).toBeGreaterThanOrEqual(44);
        assertNoProblems();
      });

      if (label === "desktop") {
        test("B25 a marker does not grow the card: the Monthly card is as tall with a custom value as without (1440)", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await setDefault(null, 60000);
          await openCategories(page, `?month=${thisMonth()}`);
          const without = (await boxOf(card(page, 0))).height;
          await setCustom(null, 70000);
          await openCategories(page, `?month=${thisMonth()}`);
          await expect(card(page, 0).locator(".cat-stat-marker")).toHaveCount(1);
          const withMarker = (await boxOf(card(page, 0))).height;
          expect(Math.abs(withMarker - without)).toBeLessThanOrEqual(1);
          assertNoProblems();
        });

      }

      if (label === "phone") {
        test("R6 on a phone the marker sits between the figure and the foot, with no overlap (390)", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await setDefault(null, 60000);
          await setCustom(null, 70000);
          await openCategories(page, `?month=${thisMonth()}`);
          await expect(card(page, 0).locator(".cat-stat-marker")).toHaveCount(1);
          const figure = await boxOf(card(page, 0).locator(".cat-stat-value"));
          const pill = await boxOf(card(page, 0).locator(".cat-stat-marker"));
          const foot = await boxOf(card(page, 0).locator(".cat-stat-foot"));
          expect(pill.y).toBeGreaterThanOrEqual(figure.y + figure.height);
          expect(foot.y).toBeGreaterThanOrEqual(pill.y + pill.height);
          assertNoProblems();
        });

        test("B26 touch targets: the Reset button and both Apply to options are at least 44 pixels high (390)", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await setDefault(null, 60000);
          await setCustom(null, 70000);
          await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
          const monthly = drawerOf(page, "Monthly budget");
          await expect(monthly).toBeVisible();
          await settled(page); // the sheet's slide-in is over: a moving box measures 43.9999px (#219)
          expect((await boxOf(budgetButton(monthly, "Reset to default: Monthly budget"))).height).toBeGreaterThanOrEqual(44);
          await openFormAny(monthly);
          const options = monthly.locator(".cat-apply-option");
          await expect(options).toHaveCount(2);
          await settled(page);
          for (let index = 0; index < 2; index += 1) expect((await boxOf(options.nth(index))).height).toBeGreaterThanOrEqual(44);
          assertNoProblems();
        });
      }

      // Refusals (#192, 4.3): each seeds its budgets in the order of the plan, makes one edit, and checks the wording and link.
      const FOOD = "Food & Drinks";
      const FOOD_LINK = (...extra) => ["tab=expense", `selected=${ids["Food & Drinks"]}`, `open=${ids["Food & Drinks"]}`, ...extra];
      const drawerFood = () => `?month=${thisMonth()}&selected=${ids["Food & Drinks"]}&open=${ids["Food & Drinks"]}`;
      const MONTHLY_URL = `?month=${thisMonth()}&selected=monthly`;

      test(`M1 the monthly budget is below the sum of the category budgets (${label})`, async ({ page }) => {
        await setCustom("Gym", 4000);
        await refuse(page, { url: MONTHLY_URL, drawer: "Monthly budget", amount: "3000", message: "At least ¥4,000, the sum of this period's category budgets." });
      });

      test(`M2 the category budgets are over the monthly budget, with the link to it (${label})`, async ({ page }) => {
        await setCustom(null, 10000);
        await setCustom("Gym", 4000);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Books}`, drawer: "Books", amount: "7000",
          message: "This puts category budgets ¥1,000 over your ¥10,000 monthly budget.",
          link: { label: "Raise the monthly budget first.", href: [`month=${thisMonth()}`, "selected=monthly"] },
        });
      });

      test(`M3 a parent is below its subcategory budgets, with the link to them (${label})`, async ({ page }) => {
        await setCustom("Lunch", 3000);
        await setCustom("Dinner", 2000);
        await refuse(page, {
          url: drawerFood(), drawer: FOOD, amount: "4000",
          message: "Food & Drinks has ¥5,000 in subcategory budgets. Set at least ¥5,000, or lower a subcategory first.",
          link: { label: "Review subcategory budgets", href: ["tab=expense", `open=${ids["Food & Drinks"]}`] },
        });
      });

      test(`M4 a subcategory takes the sum over its parent, with the link to the parent (${label})`, async ({ page }) => {
        await setCustom("Food & Drinks", 5000);
        await setCustom("Lunch", 3000);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Dinner}&open=${ids["Food & Drinks"]}`, drawer: "Dinner", amount: "3000",
          message: "Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Lower another subcategory by ¥1,000, or raise Food & Drinks’ budget to ¥6,000 first.",
          link: { label: "Open Food & Drinks", href: FOOD_LINK() },
        });
      });

      test(`F1 the overall default is below the sum of the category defaults (${label})`, async ({ page }) => {
        await setDefault("Gym", 4000);
        await refuse(page, { url: MONTHLY_URL, drawer: "Monthly budget", later: true, amount: "3000", message: "At least ¥4,000, the sum of your category defaults." });
      });

      test(`F2 the category defaults are over the default monthly budget, with the link to it (${label})`, async ({ page }) => {
        await setDefault(null, 10000);
        await setDefault("Gym", 4000);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Books}`, drawer: "Books", later: true, amount: "7000",
          message: "This puts category defaults ¥1,000 over your ¥10,000 default monthly budget.",
          link: { label: "Raise the default monthly budget first.", href: ["selected=monthly"] },
        });
      });

      test(`F3 a parent default is below its subcategory defaults, with the link to them (${label})`, async ({ page }) => {
        await setDefault("Lunch", 3000);
        await setDefault("Dinner", 2000);
        await refuse(page, {
          url: drawerFood(), drawer: FOOD, later: true, amount: "4000",
          message: "Food & Drinks has ¥5,000 in subcategory defaults. Set at least ¥5,000, or lower a subcategory default first.",
          link: { label: "Review subcategory budgets", href: ["tab=expense", `open=${ids["Food & Drinks"]}`] },
        });
      });

      test(`F4 a subcategory default takes the sum over its parent default, with the link to the parent (${label})`, async ({ page }) => {
        await setDefault("Food & Drinks", 5000);
        await setDefault("Lunch", 3000);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Dinner}&open=${ids["Food & Drinks"]}`, drawer: "Dinner", later: true, amount: "3000",
          message: "Food & Drinks’ subcategory defaults would add up to ¥6,000, more than its ¥5,000 default. Lower another subcategory default by ¥1,000, or raise Food & Drinks’ default to ¥6,000 first.",
          link: { label: "Open Food & Drinks", href: FOOD_LINK() },
        });
      });

      test(`R1 a reset leaves the overall default below the category budgets (${label})`, async ({ page }) => {
        await setDefault(null, 10000);
        await setCustom(null, 15000);
        await setCustom("Gym", 12000);
        await refuseReset(page, {
          url: MONTHLY_URL, drawer: "Monthly budget",
          message: "The default is below ¥12,000, the sum of this period’s category budgets. Lower a category budget first, or keep the custom value.",
        });
      });

      test(`R2 a reset takes the category budgets over the monthly budget, with the link to it (${label})`, async ({ page }) => {
        await setDefault("Gym", 8000);
        await setCustom("Gym", 4000);
        await setCustom("Books", 5000);
        await setCustom(null, 10000);
        await refuseReset(page, {
          url: `?month=${thisMonth()}&selected=${ids.Gym}`, drawer: "Gym",
          message: "With the default, category budgets would be ¥3,000 over your ¥10,000 monthly budget.",
          link: { label: "Raise the monthly budget first.", href: ["selected=monthly"] },
        });
      });

      test(`R3 a reset leaves the parent default below its subcategory budgets, with the link to them (${label})`, async ({ page }) => {
        await setDefault("Food & Drinks", 5000);
        await setCustom("Food & Drinks", 10000);
        await setCustom("Lunch", 7000);
        await refuseReset(page, {
          url: drawerFood(), drawer: FOOD,
          message: "Food & Drinks’ default is ¥5,000, less than its ¥7,000 in subcategory budgets. Lower a subcategory first, or keep the custom value.",
          link: { label: "Review subcategory budgets", href: ["tab=expense", `open=${ids["Food & Drinks"]}`] },
        });
      });

      test(`R4 a reset takes a subcategory's sibling total over its parent, with the link to the parent (${label})`, async ({ page }) => {
        await setDefault("Lunch", 4000);
        await setCustom("Lunch", 1000);
        await setCustom("Food & Drinks", 5000);
        await setCustom("Dinner", 2000);
        await refuseReset(page, {
          url: `?month=${thisMonth()}&selected=${ids.Lunch}&open=${ids["Food & Drinks"]}`, drawer: "Lunch",
          message: "With the default, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Lower another subcategory by ¥1,000, or raise Food & Drinks’ budget to ¥6,000 first.",
          link: { label: "Open Food & Drinks", href: FOOD_LINK() },
        });
      });

      test(`K1 a later default blocks this month's monthly budget, with the link to this month (${label})`, async ({ page }) => {
        await setCustom(null, 10000);
        await setCustom("Gym", 4000);
        const name = monthYear(`${thisMonth()}-01`);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Books}`, drawer: "Books", later: true, amount: "7000",
          message: `${name} has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Raise ${possessive(monthOnly(`${thisMonth()}-01`))} budget first.`,
          link: { label: `Open ${name}`, href: [`month=${thisMonth()}`, "selected=monthly"] },
        });
      });

      test(`K2 a later monthly default is below this month's category budgets, with no link (${label})`, async ({ page }) => {
        await setCustom("Gym", 4000);
        const name = monthYear(`${thisMonth()}-01`);
        await refuse(page, {
          url: MONTHLY_URL, drawer: "Monthly budget", later: true, amount: "3000",
          message: `${name} has ¥4,000 in category budgets, more than this ¥3,000 monthly budget. Set at least ¥4,000, or lower a category budget in ${monthOnly(`${thisMonth()}-01`)} first.`,
        });
      });

      test(`K3 a later parent default blocks the parent's subcategories this month, with the link to them (${label})`, async ({ page }) => {
        await setCustom("Lunch", 3000);
        await setCustom("Dinner", 2000);
        const name = monthYear(`${thisMonth()}-01`);
        await refuse(page, {
          url: drawerFood(), drawer: FOOD, later: true, amount: "4000",
          message: `${name} has ¥5,000 in Food & Drinks’ subcategory budgets, more than its ¥4,000 budget. Set at least ¥5,000, or lower a subcategory in ${monthOnly(`${thisMonth()}-01`)} first.`,
          link: { label: `Open ${name}`, href: ["tab=expense", `open=${ids["Food & Drinks"]}`] },
        });
      });

      test(`K4 a later subcategory default blocks its parent this month, with the link to the parent (${label})`, async ({ page }) => {
        await setCustom("Food & Drinks", 5000);
        await setCustom("Lunch", 3000);
        const name = monthYear(`${thisMonth()}-01`);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Dinner}&open=${ids["Food & Drinks"]}`, drawer: "Dinner", later: true, amount: "3000",
          message: `In ${name}, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Raise Food & Drinks’ budget in ${monthOnly(`${thisMonth()}-01`)} first.`,
          link: { label: `Open ${name}`, href: FOOD_LINK() },
        });
      });

      test(`K5 a later default blocks next month, with the link to it and the choice of this month only (${label})`, async ({ page }) => {
        psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${nextMonth()}-01', 10000)`);
        const name = monthYear(`${nextMonth()}-01`);
        await refuse(page, {
          url: `?month=${thisMonth()}&selected=${ids.Books}`, drawer: "Books", later: true, amount: "12000",
          message: `${name} has a monthly budget of ¥10,000, lower than these category budgets (¥12,000). Raise ${possessive(monthOnly(`${nextMonth()}-01`))} budget first. You can also choose “This month only”.`,
          link: { label: `Open ${name}`, href: [`month=${nextMonth()}`, "selected=monthly"] },
        });
      });

      // The server's own guard (#192, #202): the form is opened while the setup is readable and done, so it offers later
      // months; the state changes before Save, so only the action can refuse.
      if (label === "desktop") {
        for (const [state, message] of [
          ["unreadable", "Budgets are unavailable right now."],
          ["not run", "Defaults for categories are available once your categories are set up."],
        ]) {
          test(`F1 the server refuses a category default when the setup is ${state}`, async ({ page }) => {
            const assertNoProblems = guardConsole(page);
            setSetUp(ownerId, true);
            await openCategories(page, `?month=${thisMonth()}&selected=${ids.Books}`);
            const books = drawerOf(page, "Books");
            await openForm(books, "Set budget");
            await books.getByRole("radio", { name: LATER, exact: true }).check();
            await amountIn(books, "Books").fill("7000");
            const before = budgetRows(ownerId);
            try {
              if (state === "unreadable") setSetupReadable(ownerId, false);
              else setSetUp(ownerId, false);
              await save(books);
              await expect(books.locator(".cat-budget-message")).toHaveText(message);
              assert.deepEqual(budgetRows(ownerId), before, "nothing was written");
            } finally {
              // The setup row cannot be written while a category default exists, so the budgets go first.
              clearBudgets(ownerId);
              setSetupReadable(ownerId, true);
              setSetUp(ownerId, true);
            }
            assertNoProblems();
          });
        }
      }

      // B21: with no defaults the page shows no new marker, tag, meta line, Reset or Custom word, and reads as before.
      test(`B21 no defaults: no tag, marker, meta line or reset on the page or in its drawers (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await seedNoDefaults(ownerId);
        const month = thisMonth();
        await openCategories(page, `?month=${month}&open=${ids["Food & Drinks"]}`);
        await page.locator(".cat-archived .app-disclosure-toggle").click();
        for (const selector of [".cat-custom-mini", ".cat-custom-tag", ".cat-budget-meta", "[data-custom]"]) {
          await expect(page.locator(selector), selector).toHaveCount(0);
        }
        await expect(page.getByRole("button", { name: /^Reset to default/ })).toHaveCount(0);
        await expect(page.getByText("Custom for this month", { exact: true })).toHaveCount(0);
        await expect(row(page, "Gym").locator(".cat-row-budget > span").first()).toHaveText("¥8,000");
        for (const name of ["Gym", "Lunch", "Food & Drinks", "Old gym"]) {
          await openCategories(page, `?month=${month}&selected=${ids[name]}&open=${ids["Food & Drinks"]}`);
          const drawer = drawerOf(page, name);
          await expect(drawer.locator(".cat-budget-meta"), name).toHaveCount(0);
          await expect(drawer.getByRole("button", { name: /^Reset to default/ }), name).toHaveCount(0);
          await expect(drawer.locator("[data-custom]"), name).toHaveCount(0);
        }
        await openCategories(page, `?month=${month}&selected=monthly`);
        const monthly = drawerOf(page, "Monthly budget");
        await expect(monthly.locator(".cat-budget-meta")).toHaveCount(0);
        await expect(monthly.getByRole("button", { name: /^Reset to default/ })).toHaveCount(0);
        for (const name of ["Gym", "Lunch", "Food & Drinks"]) {
          await openCategories(page, `?month=${month}&selected=${ids[name]}&open=${ids["Food & Drinks"]}`);
          const drawer = drawerOf(page, name);
          await openFormAny(drawer);
          await expect(drawer.getByRole("radio"), name).toHaveCount(2);
          await expect(drawer.getByRole("radio", { name: "This month only", exact: true }), name).toBeChecked();
          await expect(budgetButton(drawer, "Remove budget"), name).toHaveCount(1);
        }
        await openCategories(page, `?month=${month}&selected=monthly`);
        const monthlyForm = drawerOf(page, "Monthly budget");
        await openFormAny(monthlyForm);
        await expect(monthlyForm.getByRole("radio"), "overall").toHaveCount(2);
        await expect(budgetButton(monthlyForm, "Remove budget"), "overall").toHaveCount(1);
        assertNoProblems();
      });

      // The no-defaults shots (#192 phase A): the same seed as B21, taken before and after the change (before/ holds the
      // build without the change). Run with FAYLO_192_SHOTS set and --grep "review shots <size>".
      if (SHOT_DIR) {
        test(`review shots ${label} no defaults`, async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await seedNoDefaults(ownerId);
          const month = thisMonth();
          await openCategories(page, `?month=${month}&open=${ids["Food & Drinks"]}`);
          await page.locator(".cat-archived .app-disclosure-toggle").click();
          await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
          await settled(page);
          await page.screenshot({ path: path.join(SHOT_DIR, `no-defaults-page-${viewport.width}x${viewport.height}.png`), fullPage: true });

          await openCategories(page, `?month=${month}&selected=${ids.Gym}&open=${ids["Food & Drinks"]}`);
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "no-defaults-drawer-category");
          await budgetButton(drawerOf(page, "Gym"), "Edit budget").click();
          await expect(drawerOf(page, "Gym").locator(".cat-budget-form")).toBeVisible();
          await snap(page, "no-defaults-form-category");

          await openCategories(page, `?month=${month}&selected=monthly`);
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "no-defaults-drawer-overall");

          await openCategories(page, `?month=${month}&selected=${ids["Old gym"]}&open=${ids["Food & Drinks"]}`);
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "no-defaults-drawer-archived");
          assertNoProblems();
        });
      }
    });
  }
});

// The mockup's 16 states at both sizes, plus default-error, reset-done and not-set-up (no mockup file). Run with
// FAYLO_192_SHOTS set and --grep "mockup states". Each state sets its own budgets; file names equal the mockup's.
const CUSTOM_STATE = [[null, 320000], ["Gifts", 8000]];
const monthUrl = (query = "", month = thisMonth()) => `?month=${month}${query}`;

if (SHOT_DIR) {
  test.describe("Issue #192 review shots: mockup states", () => {
    let ownerId;

    test.beforeAll(async () => {
      session = await authSession();
      ownerId = session.user.id;
      await seedMockup(ownerId, session.access_token);
    });

    test.afterAll(() => {
      if (ownerId) clearBudgets(ownerId);
    });

    for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      test.describe(label, () => {
        test.use({ viewport });
        test.describe.configure({ mode: "serial" });

        test("categories-inherited", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl());
          await snap(page, "categories-inherited");
        });

        test("categories-no-monthly-budget", async ({ page }) => {
          await mockBudgets(ownerId, { overall: null });
          await openCategories(page, monthUrl());
          await snap(page, "categories-no-monthly-budget");
        });

        test("categories-custom", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl());
          await snap(page, "categories-custom");
        });

        test("drawer-category-inherited", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "drawer-category-inherited");
        });

        test("drawer-category-custom", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "drawer-category-custom");
        });

        test("edit-category-month", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await openForm(drawerOf(page, "Gifts"));
          await snap(page, "edit-category-month");
        });

        test("edit-category-custom", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await openForm(drawerOf(page, "Gifts"));
          await snap(page, "edit-category-custom");
        });

        test("edit-category-all-months", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await openForm(drawerOf(page, "Gifts"));
          await drawerOf(page, "Gifts").getByRole("radio", { name: "This month and later months (changes the default)" }).check();
          await snap(page, "edit-category-all-months");
        });

        test("edit-category-custom-all-months", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await openForm(drawerOf(page, "Gifts"));
          await drawerOf(page, "Gifts").getByRole("radio", { name: "This month and later months (changes the default)" }).check();
          await snap(page, "edit-category-custom-all-months");
        });

        test("drawer-overall-inherited", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl("&selected=monthly"));
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "drawer-overall-inherited");
        });

        test("drawer-overall-custom", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl("&selected=monthly"));
          await expect(page.getByRole("dialog").first()).toBeVisible();
          await snap(page, "drawer-overall-custom");
        });

        test("edit-overall-month", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl("&selected=monthly"));
          await openForm(drawerOf(page, "Monthly budget"));
          await snap(page, "edit-overall-month");
        });

        test("edit-overall-custom", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl("&selected=monthly"));
          await openForm(drawerOf(page, "Monthly budget"));
          await snap(page, "edit-overall-custom");
        });

        test("month-error-over", async ({ page }) => {
          await mockBudgets(ownerId, { custom: [[null, 130000]] });
          await openCategories(page, monthUrl(`&selected=${ids["Dining out"]}`));
          await openForm(drawerOf(page, "Dining out"));
          await amountIn(drawerOf(page, "Dining out"), "Dining out").fill("40000");
          await save(drawerOf(page, "Dining out"));
          await expect(drawerOf(page, "Dining out").getByText("This puts category budgets", { exact: false })).toBeVisible();
          await snap(page, "month-error-over");
        });

        test("category-no-default", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          psql(`INSERT INTO public.categories (user_id, kind, name, icon) VALUES ('${ownerId}', 'expense', 'Pet care', 'tag')`);
          try {
            await openCategories(page, monthUrl());
            await snap(page, "category-no-default");
          } finally {
            psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pet care'`);
          }
        });

        test("past-month", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl("", lastMonth()));
          await snap(page, "past-month");
        });

        test("default-error", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          await openCategories(page, monthUrl(`&selected=${ids.Groceries}`));
          await openForm(drawerOf(page, "Groceries"));
          await drawerOf(page, "Groceries").getByRole("radio", { name: "This month and later months (changes the default)" }).check();
          // 300,000 as Groceries' default: the category defaults then sum to ¥371,000, over the ¥300,000 default monthly budget (F2).
          await amountIn(drawerOf(page, "Groceries"), "Groceries").fill("300000");
          await save(drawerOf(page, "Groceries"));
          await expect(drawerOf(page, "Groceries").getByText("This puts category defaults ¥71,000 over your ¥300,000 default monthly budget.")).toBeVisible();
          await snap(page, "default-error");
        });

        test("reset-done", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await drawerOf(page, "Gifts").getByRole("button", { name: "Reset to default: Gifts", exact: true }).click();
          await expect(drawerOf(page, "Gifts").getByText("This month now uses the default.")).toBeVisible();
          await snap(page, "reset-done");
        });

        // S1: the custom card, full page, and the Gifts row's tag (the row is below the fold at 1440).
        test("categories-custom-full", async ({ page }) => {
          await mockBudgets(ownerId, { custom: CUSTOM_STATE });
          await openCategories(page, monthUrl());
          await snap(page, "categories-custom-full", { full: true });
        });

        if (label === "desktop") {
          test("categories-custom-row-tag", async ({ page }) => {
            await mockBudgets(ownerId, { custom: CUSTOM_STATE });
            await openCategories(page, monthUrl());
            await row(page, "Gifts").scrollIntoViewIfNeeded();
            await expect(row(page, "Gifts").locator(".cat-custom-mini")).toBeVisible();
            await snap(page, "categories-custom-row-tag");
          });
        }

        // S3 and S4: a parent with a default of 45,000, its own custom value of 50,000 and subcategories of 49,000 in all.
        const withFoodTree = async (body) => {
          psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Food & Drinks')`);
          psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', sub.name, parent.id FROM (VALUES ('Lunch'), ('Dinner')) AS sub(name) CROSS JOIN public.categories AS parent WHERE parent.user_id = '${ownerId}' AND parent.name = 'Food & Drinks'`);
          ids = idsByName(ownerId);
          try {
            await mockBudgets(ownerId, { overall: 300000 });
            await setDefault("Food & Drinks", 45000);
            await setCustom("Food & Drinks", 50000);
            await setCustom("Lunch", 25000);
            await setCustom("Dinner", 24000);
            await body();
          } finally {
            clearBudgets(ownerId);
            psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name IN ('Lunch', 'Dinner')`);
            psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Food & Drinks'`);
            ids = idsByName(ownerId);
          }
        };

        test("drawer-parent-custom", async ({ page }) => {
          await withFoodTree(async () => {
            await openCategories(page, monthUrl(`&selected=${ids["Food & Drinks"]}&open=${ids["Food & Drinks"]}`));
            await expect(drawerOf(page, "Food & Drinks")).toBeVisible();
            await snap(page, "drawer-parent-custom");
          });
        });

        test("reset-refused", async ({ page }) => {
          await withFoodTree(async () => {
            await openCategories(page, monthUrl(`&selected=${ids["Food & Drinks"]}&open=${ids["Food & Drinks"]}`));
            const food = drawerOf(page, "Food & Drinks");
            await budgetButton(food, "Reset to default: Food & Drinks").click();
            await expect(food.locator(".cat-budget-message-refusal")).toHaveText("Food & Drinks’ default is ¥45,000, less than its ¥49,000 in subcategory budgets. Lower a subcategory first, or keep the custom value.");
            await expect(budgetButton(food, "Reset to default: Food & Drinks")).toBeVisible();
            await snap(page, "reset-refused");
          });
        });

        // S5: a blocked month (K5, with its link to next month). Next month's overall budget is 10,000; Gifts is saved for this month and later at 12,000.
        test("blocked-month", async ({ page }) => {
          clearBudgets(ownerId);
          setSetUp(ownerId, true);
          psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${nextMonth()}-01', 10000)`);
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          const gifts = drawerOf(page, "Gifts");
          await openFormAny(gifts);
          await gifts.getByRole("radio", { name: LATER, exact: true }).check();
          await amountIn(gifts, "Gifts").fill("12000");
          await save(gifts);
          await expect(gifts.locator(".cat-budget-message-refusal")).toContainText("You can also choose “This month only”.");
          await snap(page, "blocked-month");
        });

        // S5: a blocked month with its link (K1): Subscriptions has 4,000 this month, Gifts gets a default of 7,000 from this month.
        test("blocked-month-link", async ({ page }) => {
          clearBudgets(ownerId);
          setSetUp(ownerId, true);
          await setCustom(null, 10000);
          await setCustom("Subscriptions", 4000);
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          const gifts = drawerOf(page, "Gifts");
          await openFormAny(gifts);
          await gifts.getByRole("radio", { name: LATER, exact: true }).check();
          await amountIn(gifts, "Gifts").fill("7000");
          await save(gifts);
          await expect(gifts.getByRole("link", { name: `Open ${monthYear(`${thisMonth()}-01`)}`, exact: true })).toBeVisible();
          await snap(page, "blocked-month-link");
        });

        // S6: an archived category. Old gym is added for the shot and removed after it.
        const withOldGym = async (body) => {
          psql(`INSERT INTO public.categories (user_id, kind, name, archived_at) VALUES ('${ownerId}', 'expense', 'Old gym', now())`);
          ids = idsByName(ownerId);
          try {
            await body();
          } finally {
            clearBudgets(ownerId);
            psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Old gym'`);
            ids = idsByName(ownerId);
          }
        };

        test("archived-default", async ({ page }) => {
          await withOldGym(async () => {
            clearBudgets(ownerId);
            psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids["Old gym"]}', '${lastMonth()}-01', 800)`);
            await openCategories(page, monthUrl(`&selected=${ids["Old gym"]}`));
            await expect(drawerOf(page, "Old gym")).toBeVisible();
            await snap(page, "archived-default");
          });
        });

        test("archived-custom-default", async ({ page }) => {
          await withOldGym(async () => {
            clearBudgets(ownerId);
            psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids["Old gym"]}', '${lastMonth()}-01', 800)`);
            psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids["Old gym"]}', '${thisMonth()}-01', 1000)`);
            await openCategories(page, monthUrl(`&selected=${ids["Old gym"]}`));
            await expect(drawerOf(page, "Old gym")).toBeVisible();
            await snap(page, "archived-custom-default");
          });
        });

        test("not-set-up", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          setSetUp(ownerId, false);
          try {
            await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
            await openForm(drawerOf(page, "Gifts"));
            // Not set up: the form shows the one-line note and no choice (N2), so the month is the only option.
            await expect(drawerOf(page, "Gifts").getByText("Defaults for categories are available once your categories are set up.")).toBeVisible();
            await expect(drawerOf(page, "Gifts").getByRole("radio")).toHaveCount(0);
            await snap(page, "not-set-up");
          } finally {
            // The setup row cannot be written while category defaults exist (the database refuses it), so they go first.
            clearBudgets(ownerId);
            setSetUp(ownerId, true);
          }
        });
      });
    }
  });
}

// Measurements (#192 review V1 and the figures): numbers only, written to the shot folder when FAYLO_192_SHOTS is set.
if (SHOT_DIR) {
  const roundBox = async (locator) => {
    const value = await locator.first().boundingBox();
    if (!value) return null;
    return { top: Math.round(value.y * 10) / 10, bottom: Math.round((value.y + value.height) * 10) / 10, height: Math.round(value.height * 10) / 10 };
  };
  async function drawerNumbers(page, name) {
    const dialog = drawerOf(page, name);
    const meta = dialog.locator(".cat-budget-meta");
    const button = await roundBox(dialog.locator(".cat-budget-toggle-button"));
    const firstLine = await roundBox(meta.locator(":scope > *"));
    return {
      row: await roundBox(dialog.locator(".cat-drawer-row")),
      rowChildren: await dialog.locator(".cat-drawer-row > *").evaluateAll((nodes) => nodes.map((node) => ({ tag: node.tagName.toLowerCase(), cls: String(node.className), height: Math.round(node.getBoundingClientRect().height * 10) / 10 }))),
      button,
      meta: await roundBox(meta),
      metaMarginTop: await meta.evaluate((element) => getComputedStyle(element).marginTop),
      firstLine,
      gapButtonBottomToFirstLineTop: button && firstLine ? Math.round((firstLine.top - button.bottom) * 10) / 10 : null,
    };
  }
  test.describe("Issue #192 measurements", () => {
    let owner;
    test.beforeAll(async () => {
      session = await authSession();
      owner = session.user.id;
      await seedOnce(owner, session.access_token);
      // Gifts is the category of the review's custom drawer; the basic seed has no Gifts.
      psql(`INSERT INTO public.categories (user_id, kind, name, icon, tint) SELECT '${owner}', 'expense', 'Gifts', 'gift', 'violet' WHERE NOT EXISTS (SELECT 1 FROM public.categories WHERE user_id = '${owner}' AND name = 'Gifts')`);
      ids = idsByName(owner);
    });
    test.afterAll(() => {
      if (owner) {
        clearBudgets(owner);
        psql(`DELETE FROM public.categories WHERE user_id = '${owner}' AND name = 'Gifts'`);
      }
    });
    for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      test.describe(label, () => {
        test.use({ viewport });
        test(`measure ${label}`, async ({ page }) => {
          const out = { size: label };
          clearBudgets(owner);
          await setDefault(null, 60000);
          await setCustom(null, 70000);
          await openCategories(page, `?month=${thisMonth()}&selected=monthly`);
          await expect(drawerOf(page, "Monthly budget").locator(".cat-budget-meta")).toBeVisible();
          await settled(page);
          out.overallDrawer = await drawerNumbers(page, "Monthly budget");
          clearBudgets(owner);
          await setDefault("Gym", 5000);
          await setCustom("Gym", 8000);
          await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
          await expect(drawerOf(page, "Gym").locator(".cat-budget-meta")).toBeVisible();
          await settled(page);
          out.gymDrawer = await drawerNumbers(page, "Gym");
          clearBudgets(owner);
          await setDefault("Gifts", 5000);
          await setCustom("Gifts", 8000);
          await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gifts}`);
          await expect(drawerOf(page, "Gifts").locator(".cat-budget-meta")).toBeVisible();
          await settled(page);
          out.giftsDrawer = await drawerNumbers(page, "Gifts");
          clearBudgets(owner);
          await setDefault(null, 60000);
          await setCustom(null, 70000);
          await openCategories(page, `?month=${thisMonth()}`);
          await settled(page);
          const tops = [];
          for (const index of [0, 1, 2]) tops.push(await roundBox(card(page, index).locator(".cat-stat-value")));
          out.figureTops = tops.map((box) => box?.top ?? null);
          out.editLink = await roundBox(page.getByRole("link", { name: "Edit monthly budget", exact: true }));
          await writeFile(path.join(SHOT_DIR, `measure-${label}.json`), `${JSON.stringify(out, null, 2)}\n`);
          clearBudgets(owner);
        });
      });
    }
  });
}
