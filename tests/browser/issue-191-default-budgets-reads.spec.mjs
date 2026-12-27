import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #191: Categories and the Dashboard show the budget in effect: the month's own value, else the default. Synthetic yen
// only. The spending is posted once (transactions are immutable); every test sets the budgets and defaults it needs.
//   Groceries (flat): spent 3,000 this month and 1,000 last month. Travel (parent) > Flights: spent 2,000 this month.
//   Gym (flat): spent 500 this month. Books (flat): nothing.

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";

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
    p_note: "Synthetic Issue 191 browser fixture; not real financial data.",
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

const row = (page, name) => page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name").filter({ hasText: new RegExp(`^${name}$`) }) });
const card = (page, index) => page.getByRole("region", { name: "Monthly budget summary", exact: true }).locator(".cat-stat").nth(index);
const progress = (page) => page.getByRole("region", { name: "Budget progress", exact: true });
const progressItem = (page, label) => progress(page).getByRole("listitem").filter({ hasText: label });

async function openCategories(page, query) {
  await page.goto(`/categories?${query}`);
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
}

test.describe("Default budgets on Categories and the Dashboard", () => {
  let ownerId;
  let token;
  let ids;

  // Playwright runs this again in a new worker after a failed test, so the seed runs only while the owner has no transactions.
  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    token = session.access_token;
    if (psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`) === "0") {
      psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IS NOT NULL`);
      psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}'`);
      psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Groceries'), ('${ownerId}', 'expense', 'Travel'), ('${ownerId}', 'expense', 'Gym'), ('${ownerId}', 'expense', 'Books')`);
      psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', 'Flights', id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Travel'`);
      // An expense without a payment method must fall on or after an account's opening date.
      psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true)`);
    }
    ids = Object.fromEntries(psql(`SELECT name, id FROM public.categories WHERE user_id = '${ownerId}'`).split("\n").map((line) => line.split("|")));
    if (psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`) === "0") {
      const api = await playwrightRequest.newContext();
      try {
        await postExpense(api, token, { categoryId: ids.Groceries, amount: "3000", occurredOn: tokyoToday(), merchant: "Synthetic groceries" });
        await postExpense(api, token, { categoryId: ids.Flights, amount: "2000", occurredOn: tokyoToday(), merchant: "Synthetic flight" });
        await postExpense(api, token, { categoryId: ids.Gym, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
        await postExpense(api, token, { categoryId: ids.Groceries, amount: "1000", occurredOn: `${lastMonth()}-15`, merchant: "Synthetic groceries last month" });
      } finally {
        await api.dispose();
      }
    }
  });

  // Defaults first, so that no removal can break a budget rule.
  function clearBudgets() {
    for (const table of ["category_budget_defaults", "monthly_budget_defaults", "category_budgets", "monthly_budgets"]) {
      psql(`DELETE FROM public.${table} WHERE user_id = '${ownerId}'`);
    }
  }

  // Defaults in effect from last month: overall 50,000 and Groceries 8,000.
  function seedLastMonthDefaults() {
    psql(`INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${lastMonth()}-01', 50000)`);
    psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${ownerId}', '${ids.Groceries}', '${lastMonth()}-01', 8000)`);
  }

  // The owner's default change this month, through the database function the app will call: overall 60,000, Groceries 10,000,
  // Flights 4,000 (Travel has none of its own) and Gym 5,000.
  async function changeDefaults() {
    const api = await playwrightRequest.newContext();
    try {
      for (const [categoryId, amount] of [[null, 60000], [ids.Groceries, 10000], [ids.Flights, 4000], [ids.Gym, 5000]]) {
        await apiJson(api, "/rest/v1/rpc/set_default_budget", token, { p_category_id: categoryId, p_limit_jpy: amount });
      }
    } finally {
      await api.dispose();
    }
  }

  test.beforeEach(() => {
    clearBudgets();
    seedLastMonthDefaults();
  });

  test.afterAll(() => {
    if (ids) clearBudgets();
  });

  // This month has one value of its own, Gym 1,000; everything else is the default.
  async function seedThisMonth() {
    await changeDefaults();
    psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.Gym}', '${thisMonth()}-01', 1000)`);
  }

  test.describe("desktop", () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test("a month with no saved budgets shows the defaults in the cards and rows, and its own value wins", async ({ page }) => {
      await seedThisMonth();
      await openCategories(page, `month=${thisMonth()}&open=${ids.Travel}`);
      await expect(card(page, 0).locator(".cat-stat-value")).toHaveText("¥60,000");
      await expect(card(page, 0).locator(".cat-stat-foot")).toHaveText("3 of 4 budgeted");
      await expect(card(page, 1).locator(".cat-stat-value")).toHaveText("¥5,500");
      await expect(card(page, 1).locator(".cat-stat-foot")).toHaveText("9.16% of budget");
      await expect(card(page, 2).locator(".cat-stat-value")).toHaveText("¥54,500");
      await expect(card(page, 2).locator(".cat-stat-foot")).toHaveText("All 3 categories within budget");
      await expect(card(page, 2).locator(".cat-legend li")).toHaveText(["3 Healthy", "0 Near limit", "0 Over"]);
      for (const [name, budget, percent] of [["Groceries", "¥10,000", "30.00%"], ["Travel", "¥4,000", "50.00%"], ["Flights", "¥4,000", "50.00%"], ["Gym", "¥1,000", "50.00%"], ["Books", "No budget", ""]]) {
        await expect(row(page, name).locator(".cat-row-budget > span").first(), `${name} budget`).toHaveText(budget);
        await expect(row(page, name).locator(".cat-percent"), `${name} usage`).toHaveText(percent);
      }
      await expect(row(page, "Travel").locator(".cat-row-budget .cat-row-src")).toHaveText("from subcategories");
      await expect(row(page, "Groceries").locator(".cat-row-src")).toHaveCount(0);
    });

    test("drawers show the value in effect, and only a month's own value can be removed", async ({ page }) => {
      await seedThisMonth();
      const removeButton = (dialog) => dialog.getByRole("button", { name: "Remove budget", exact: true });

      await openCategories(page, `month=${thisMonth()}&selected=${ids.Groceries}`);
      const groceries = page.getByRole("dialog", { name: "Groceries", exact: true });
      await expect(groceries.locator(".cat-drawer-amount")).toHaveText("¥3,000 / ¥10,000");
      await expect(groceries.locator(".cat-drawer-line")).toHaveText("30.00% used¥7,000 remaining");
      await groceries.getByRole("button", { name: "Edit budget", exact: true }).click();
      await expect(groceries.locator(`#budget-limit-${ids.Groceries}`)).toHaveValue("10,000");
      await expect(removeButton(groceries)).toHaveCount(0);

      await openCategories(page, `month=${thisMonth()}&selected=${ids.Gym}`);
      const gym = page.getByRole("dialog", { name: "Gym", exact: true });
      await expect(gym.locator(".cat-drawer-amount")).toHaveText("¥500 / ¥1,000");
      // Gym has a default, so its own value is reset, not removed (#192).
      await expect(gym.getByRole("button", { name: "Reset to default: Gym", exact: true })).toBeVisible();
      await gym.getByRole("button", { name: "Edit budget", exact: true }).click();
      await expect(removeButton(gym)).toHaveCount(0);

      await openCategories(page, `month=${thisMonth()}&selected=monthly`);
      const monthly = page.getByRole("dialog", { name: "Monthly budget", exact: true });
      await expect(monthly.locator(".cat-drawer-amount")).toHaveText("¥5,500 / ¥60,000");
      await expect(monthly.getByText("¥15,000 set on categories · ¥45,000 not allocated", { exact: true })).toBeVisible();
      await monthly.getByRole("button", { name: "Edit budget", exact: true }).click();
      await expect(monthly.locator("#monthly-budget-limit")).toHaveValue("60,000");
      await expect(removeButton(monthly)).toHaveCount(0);
    });

    test("the Dashboard budget card shows the same values for the same month", async ({ page }) => {
      await seedThisMonth();
      await page.goto(`/?month=${thisMonth()}`);
      await expect(progress(page).getByRole("listitem")).toHaveCount(3);
      await expect(progressItem(page, "Groceries")).toContainText("30.00%");
      await expect(progressItem(page, "Groceries")).toContainText("¥3,000 of ¥10,000");
      // Parents only (#201): the Dashboard lists the parent Travel, with its subcategory Flights rolled up.
      await expect(progressItem(page, "Travel")).toContainText("50.00%");
      await expect(progressItem(page, "Travel")).toContainText("¥2,000 of ¥4,000");
      await expect(progressItem(page, "Gym")).toContainText("50.00%");
      await expect(progressItem(page, "Gym")).toContainText("¥500 of ¥1,000");
    });

    test("a past month shows what it showed before a default change", async ({ page }) => {
      const readPast = async () => {
        await openCategories(page, `month=${lastMonth()}`);
        await expect(card(page, 0).locator(".cat-stat-value")).toHaveText("¥50,000");
        await expect(row(page, "Groceries").locator(".cat-row-budget > span").first()).toHaveText("¥8,000");
        await expect(row(page, "Groceries").locator(".cat-percent")).toHaveText("12.50%");
        await expect(row(page, "Gym").locator(".cat-row-budget > span").first()).toHaveText("No budget");
        const categories = [await page.getByRole("region", { name: "Monthly budget summary", exact: true }).innerText(), ...await page.locator(".cat-row-open").allInnerTexts()];
        await page.goto(`/?month=${lastMonth()}`);
        await expect(progress(page).getByRole("listitem")).toHaveCount(1);
        await expect(progressItem(page, "Groceries")).toContainText("¥1,000 of ¥8,000");
        return { categories, dashboard: await progress(page).innerText() };
      };
      const before = await readPast();
      await changeDefaults();
      assert.deepEqual(await readPast(), before);

      // The same change is in effect this month.
      await openCategories(page, `month=${thisMonth()}`);
      await expect(card(page, 0).locator(".cat-stat-value")).toHaveText("¥60,000");
      await expect(row(page, "Groceries").locator(".cat-row-budget > span").first()).toHaveText("¥10,000");
    });
  });

  test.describe("phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the phone rows and card show the defaults", async ({ page }) => {
      await seedThisMonth();
      await openCategories(page, `month=${thisMonth()}`);
      await expect(card(page, 0).locator(".cat-stat-value")).toHaveText("¥60,000");
      for (const [name, budget] of [["Groceries", "of ¥10,000"], ["Travel", "of ¥4,000"], ["Gym", "of ¥1,000"], ["Books", "No budget"]]) {
        const inline = row(page, name).locator(".cat-row-budget-inline");
        await expect(inline, `${name} budget`).toBeVisible();
        await expect(inline, `${name} budget`).toHaveText(budget);
      }
    });
  });
});
