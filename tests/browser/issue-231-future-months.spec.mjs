import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #231: the next 12 reporting periods open on Transactions and Categories. Synthetic yen and dollars only. Each run has
// its own owner (run.mjs), so the seed runs once per run. Transactions are immutable, so the spending is posted once.
//   Food & Drinks (parent) > Lunch, Dinner; Gym; Salary (income).
//   Last month: Lunch 800 (Past lunch). This month: Lunch 1,200 (Now lunch). Next month: Lunch 3,400 (Next lunch), funded from the bank through a cash method.
//   The month after next: Gym USD 12.50 pending (Later gym) and Gym 5,000 (Later yen).

const SHOTS = process.env.FAYLO_231_SHOTS ?? "";
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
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

// "YYYY-MM" for the month `months` after `monthStart` (a "YYYY-MM" or "YYYY-MM-DD" string).
function shiftMonth(monthStart, months) {
  const [year, month] = monthStart.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
}

function nextMonth() {
  return shiftMonth(thisMonth(), 1);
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

// A transaction posted through the app's own RPCs. Yen gets the identity conversion the app records for yen; any other
// currency gets the pending_future snapshot (as zz-issue-8-fx-reporting does for a future-effective event).
async function postTransaction(api, token, { categoryId, amount, currency = "JPY", occurredOn, merchant, paymentMethodId = null, entries = [] }) {
  const id = await apiJson(api, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: paymentMethodId,
    p_entries: entries,
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 231 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: new Date(Date.parse(`${occurredOn}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString(),
  });
  const yen = currency === "JPY";
  await apiJson(api, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: id,
    p_idempotency_key: randomUUID(),
    p_status: yen ? "resolved" : "pending_future",
    p_rate_to_jpy: yen ? "1" : null,
    p_source_kind: yen ? "identity" : "unresolved",
    p_provider_code: null,
    p_rate_effective_on: yen ? occurredOn : null,
    p_fetched_at: null,
    p_provider_metadata: {},
    p_resolution_reason: yen ? null : "Synthetic future event remains ineligible until its Tokyo economic date.",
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

function setSetUp(ownerId, isSetUp) {
  if (isSetUp) {
    psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${ownerId}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  } else {
    psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  }
}

function idsByName(ownerId) {
  return Object.fromEntries(psql(`SELECT name, id FROM public.categories WHERE user_id = '${ownerId}'`).split("\n").map((line) => line.split("|")));
}

// The control's name button (aria-haspopup="dialog"), inside the reporting period group.
function nameButton(scope) {
  return scope.getByRole("group", { name: "Reporting period" }).locator('button[aria-haspopup="dialog"]');
}

function periodPanel(page) {
  return page.getByRole("dialog", { name: "Choose a period" });
}

// Seeds the owner once: categories, one bank account, a cash method linked to it, and the synthetic rows. Spending goes in
// before the category setup, because after it a transaction must sit under a subcategory (#227).
async function seed(ownerId, token) {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) === "0") {
    psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Food & Drinks'), ('${ownerId}', 'expense', 'Gym'), ('${ownerId}', 'income', 'Salary')`);
    psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${ownerId}', 'expense', sub.name, parent.id FROM (VALUES ('Lunch'), ('Dinner')) AS sub(name) CROSS JOIN public.categories AS parent WHERE parent.user_id = '${ownerId}' AND parent.name = 'Food & Drinks'`);
    psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${ownerId}', 'Synthetic bank', 'bank', 'JPY', 100000, current_date - 365, true)`);
    psql(`INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id) SELECT '${ownerId}', 'Synthetic cash card', 'cash', id FROM public.accounts WHERE user_id = '${ownerId}' AND name = 'Synthetic bank'`);
    const seeded = idsByName(ownerId);
    const bankId = psql(`SELECT id FROM public.accounts WHERE user_id = '${ownerId}' AND name = 'Synthetic bank'`);
    const cashId = psql(`SELECT id FROM public.payment_methods WHERE user_id = '${ownerId}' AND name = 'Synthetic cash card'`);
    const api = await playwrightRequest.newContext();
    try {
      await postTransaction(api, token, { categoryId: seeded.Lunch, amount: "800", occurredOn: `${shiftMonth(thisMonth(), -1)}-01`, merchant: "Past lunch" });
      const nowLunch = await postTransaction(api, token, { categoryId: seeded.Lunch, amount: "1200", occurredOn: tokyoToday(), merchant: "Now lunch" });
      const nextLunch = await postTransaction(api, token, {
        categoryId: seeded.Lunch,
        amount: "3400",
        occurredOn: `${nextMonth()}-01`,
        merchant: "Next lunch",
        paymentMethodId: cashId,
        entries: [{ account_id: bankId, amount: "-3400", currency_code: "JPY" }],
      });
      await postTransaction(api, token, { categoryId: seeded.Gym, amount: "12.50", currency: "USD", occurredOn: `${shiftMonth(thisMonth(), 2)}-01`, merchant: "Later gym" });
      await postTransaction(api, token, { categoryId: seeded.Gym, amount: "5000", occurredOn: `${shiftMonth(thisMonth(), 2)}-01`, merchant: "Later yen" });
      assert.ok(nowLunch && nextLunch);
    } finally {
      await api.dispose();
    }
    setSetUp(ownerId, true);
  }
  return {
    ...idsByName(ownerId),
    bank: psql(`SELECT id FROM public.accounts WHERE user_id = '${ownerId}' AND name = 'Synthetic bank'`),
    nextLunch: psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND category_id = '${idsByName(ownerId).Lunch}' AND occurred_on = '${nextMonth()}-01'`),
  };
}

test.describe("Future months, screenshots (#231)", () => {
  test.describe.configure({ mode: "serial" });

  let ids = {};
  let ownerId = "";

  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    ids = await seed(ownerId, session.access_token);
  });

  // Shots only: no assertion on the new words, so the same test runs on the old code for the BEFORE pictures.
  for (const viewport of [DESKTOP, PHONE]) {
    test.describe(`at ${viewport.width}`, () => {
      test.use({ viewport });

      test("shots", async ({ page }) => {
        test.skip(SHOTS === "", "FAYLO_231_SHOTS is not set");
        const shot = async (name) => {
          await settled(page);
          await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}.png`) });
        };
        // The panel open on the year of next month: "Next year" only when the page opens that year.
        const openPanel = async () => {
          await nameButton(page).click();
          await expect(periodPanel(page)).toBeVisible();
          const nextYear = periodPanel(page).getByRole("button", { name: "Next year", exact: true });
          if (nextMonth().slice(0, 4) !== thisMonth().slice(0, 4) && await nextYear.isEnabled()) await nextYear.click();
        };

        // The same-* pictures come first, before any budget is written: this month and last month, unchanged by #231.
        await page.goto("/", { waitUntil: "networkidle" });
        await shot("same-dashboard");
        await page.goto(`/?month=${shiftMonth(thisMonth(), -1)}`, { waitUntil: "networkidle" });
        await shot("same-dashboard-past");
        await page.goto(`/transactions?period=${thisMonth()}`, { waitUntil: "networkidle" });
        await shot("same-transactions");
        await page.goto(`/transactions?period=${shiftMonth(thisMonth(), -1)}`, { waitUntil: "networkidle" });
        await shot("same-transactions-past");
        await page.goto(`/categories?month=${thisMonth()}`, { waitUntil: "networkidle" });
        await shot("same-categories");
        await page.goto(`/categories?month=${shiftMonth(thisMonth(), -1)}`, { waitUntil: "networkidle" });
        await shot("same-categories-past");

        await page.goto("/");
        await openPanel();
        await shot("picker-dashboard");

        await page.goto(`/transactions?period=${nextMonth()}`, { waitUntil: "networkidle" });
        await openPanel();
        await shot("picker-transactions");

        await page.goto(`/categories?month=${nextMonth()}`, { waitUntil: "networkidle" });
        await openPanel();
        await shot("picker-categories");
        await page.keyboard.press("Escape");

        await page.goto(`/categories?month=${shiftMonth(thisMonth(), 5)}`, { waitUntil: "networkidle" });
        await shot("categories-future-empty");

        // A budget for Lunch next month, written by psql, so the month shows the budget in effect.
        psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.Lunch}', '${nextMonth()}-01', 5000) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
        await page.goto(`/categories?month=${nextMonth()}`, { waitUntil: "networkidle" });
        await shot("categories-future");

        await page.goto(`/transactions?period=${nextMonth()}`, { waitUntil: "networkidle" });
        await shot("transactions-future");

        await page.goto(`/transactions?period=${shiftMonth(thisMonth(), 2)}`, { waitUntil: "networkidle" });
        await shot("transactions-future-pending");

        await page.goto(`/transactions?from=${thisMonth()}-01&to=${shiftMonth(thisMonth(), 2)}-28`, { waitUntil: "networkidle" });
        await shot("row-tag");

        await page.goto(`/transactions/${ids.nextLunch}`, { waitUntil: "networkidle" });
        await expect(page.getByText("Next lunch").first()).toBeVisible();
        await shot("drawer-tag");

        await page.goto(`/categories?month=${nextMonth()}&selected=${ids.Gym}`, { waitUntil: "networkidle" });
        await page.getByRole("dialog").getByRole("button", { name: /^(Set|Edit) budget$/ }).click();
        await shot("budget-form-future");

        await page.goto("/", { waitUntil: "networkidle" });
        await page.getByText("Recent activity").first().scrollIntoViewIfNeeded();
        await shot("dashboard");

        await page.goto(`/accounts?selected=${ids.bank}`, { waitUntil: "networkidle" });
        const movements = page.getByRole("region", { name: "Actual movements" }).getByRole("button", { name: /^Actual movements/ });
        if ((await movements.getAttribute("aria-expanded")) === "false") await movements.click();
        await shot("account-history");
      });
    });
  }
});
