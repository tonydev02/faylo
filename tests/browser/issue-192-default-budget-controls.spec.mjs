import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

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

async function snap(page, name) {
  await settled(page);
  const viewport = page.viewportSize();
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}x${viewport.height}.png`), fullPage: false });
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

// Seeds the categories once for this run's owner, with one synthetic cash account and two Gym expenses (this month and last).
// Old gym is archived after its budget row is written (the rows of an archived category are written by psql only).
async function seedOnce(ownerId, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) !== "0") return;
  psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Food & Drinks'), ('${ownerId}', 'expense', 'Gym'), ('${ownerId}', 'expense', 'Books'), ('${ownerId}', 'expense', 'Old gym')`);
  psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', sub.name, parent.id FROM (VALUES ('Lunch'), ('Dinner')) AS sub(name) CROSS JOIN public.categories AS parent WHERE parent.user_id = '${ownerId}' AND parent.name = 'Food & Drinks'`);
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
  setSetUp(ownerId, true);
  const ids = idsByName(ownerId);
  const api = await playwrightRequest.newContext();
  try {
    await postExpense(api, token, { categoryId: ids.Gym, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
    await postExpense(api, token, { categoryId: ids.Gym, amount: "500", occurredOn: `${lastMonth()}-15`, merchant: "Synthetic gym last month" });
  } finally {
    await api.dispose();
  }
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
        await expect(page.getByRole("link", { name: "Edit default budgets", exact: false })).toHaveCount(0);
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

      test(`B13 Enter saves the amount and does not remove the budget (${label})`, async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await setCustom("Gym", 8000);
        await openCategories(page, `?month=${thisMonth()}&selected=${ids.Gym}`);
        const gym = drawerOf(page, "Gym");
        await openForm(gym);
        await amountIn(gym, "Gym").fill("9000");
        await amountIn(gym, "Gym").press("Enter");
        await expect(gym.locator(".cat-budget-message")).toHaveText("Budget saved.");
        await expect(gym.locator(".cat-drawer-row-value").first()).toHaveText("¥9,000");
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
          await settled(page);
          await page.screenshot({ path: path.join(SHOT_DIR, `no-defaults-page-${viewport.width}x${viewport.height}.png`), fullPage: true });

          await openCategories(page, `?month=${month}&selected=${ids.Gym}&open=${ids["Food & Drinks"]}`);
          await snap(page, "no-defaults-drawer-category");
          await budgetButton(drawerOf(page, "Gym"), "Edit budget").click();
          await snap(page, "no-defaults-form-category");

          await openCategories(page, `?month=${month}&selected=monthly`);
          await snap(page, "no-defaults-drawer-overall");

          await openCategories(page, `?month=${month}&selected=${ids["Old gym"]}&open=${ids["Food & Drinks"]}`);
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

        test("not-set-up", async ({ page }) => {
          await mockBudgets(ownerId, { overall: 300000 });
          setSetUp(ownerId, false);
          await openCategories(page, monthUrl(`&selected=${ids.Gifts}`));
          await openForm(drawerOf(page, "Gifts"));
          // Not set up: the form shows the one-line note and no choice (N2), so the month is the only option.
          await expect(drawerOf(page, "Gifts").getByText("Defaults for categories are available once your categories are set up.")).toBeVisible();
          await expect(drawerOf(page, "Gifts").getByRole("radio")).toHaveCount(0);
          await snap(page, "not-set-up");
        });
      });
    }
  });
}
