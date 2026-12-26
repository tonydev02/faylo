import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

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
}

async function openDefaults(page, query = "") {
  await page.goto(`/categories/defaults${query}`);
  await expect(page.getByRole("heading", { name: "Default budgets", exact: true })).toBeVisible();
}

// Seeds the categories once for this run's owner, with one synthetic cash account and two Gym expenses (this month and last).
// Old gym is archived after its budget row is written (the rows of an archived category are written by psql only).
async function seedOnce(ownerId, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) !== "0") return;
  psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Food & Drinks'), ('${ownerId}', 'expense', 'Gym'), ('${ownerId}', 'expense', 'Books'), ('${ownerId}', 'expense', 'Old gym')`);
  psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', sub.name, parent.id FROM (VALUES ('Lunch'), ('Dinner')) AS sub(name) CROSS JOIN public.categories AS parent WHERE parent.user_id = '${ownerId}' AND parent.name = 'Food & Drinks'`);
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
  setSetUp(ownerId, true);
  const seeded = idsByName(ownerId);
  const api = await playwrightRequest.newContext();
  try {
    await postExpense(api, token, { categoryId: seeded.Gym, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
    await postExpense(api, token, { categoryId: seeded.Gym, amount: "500", occurredOn: `${lastMonth()}-15`, merchant: "Synthetic gym last month" });
  } finally {
    await api.dispose();
  }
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
  setSetUp(ownerId, true);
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
    clearBudgets(ownerId);
    setSetUp(ownerId, true);
  });

  test.afterAll(() => {
    if (ownerId) {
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

        await openDefaults(page, `?selected=${ids.Gym}`);
        await amountField(drawerOf(page, "Gym")).fill("7000");
        await saveDefaultForm(drawerOf(page, "Gym"));
        await expect(page).toHaveURL(/notice=saved/);
        expect(messages.length).toBe(4);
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
        const before = await boxOf(page.locator(".cat-list-card").first());
        expect(Math.abs(before.x - categoriesList.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(before.width - categoriesList.width)).toBeLessThanOrEqual(1);
        await openDefaults(page, `?selected=${ids.Gym}`);
        const during = await boxOf(page.locator(".cat-list-card").first());
        expect(Math.abs(during.x - before.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(during.width - before.width)).toBeLessThanOrEqual(1);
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

    for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      test.describe(label, () => {
        test.use({ viewport });
        test.describe.configure({ mode: "serial" });

        test("defaults-two-layer", async ({ page }) => {
          await openDefaults(page, `?open=${idOf(ownerId, "Food & Drinks", null)}`);
          await expect(page.getByText("¥165,500 of ¥300,000", { exact: true })).toBeVisible();
          await snap(page, "defaults-two-layer");
          await snap(page, "defaults-two-layer", { full: true });
        });

        test("drawer-from-subcategories", async ({ page }) => {
          await openDefaults(page, `?selected=${idOf(ownerId, "Transport", null)}`);
          await expect(drawerOf(page, "Transport")).toBeVisible();
          await snap(page, "drawer-from-subcategories");
        });

        test("drawer-subcategory", async ({ page }) => {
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
          await openDefaults(page);
          await expect(page.getByRole("alert")).toBeVisible();
          await snap(page, "unavailable");
        });
      });
    }
  });
}
