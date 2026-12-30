import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// Issue #231: the next 12 reporting periods open on Transactions and Categories. Synthetic yen and dollars only. Each run has
// its own owner (run.mjs), so the seed runs once per run. Transactions are immutable: an entry added by a test is voided in
// its finally, so later tests see the same seed.
//   Food & Drinks (parent) > Lunch, Dinner; Gym; Salary (income).
//   Last month: Lunch 800 (Past lunch). This month: Lunch 1,200 (Now lunch). Next month: Lunch 3,400 (Next lunch), funded
//   from the bank through a cash method. The month after next: Gym USD 12.50 pending (Later gym) and Gym 5,000 (Later yen).
// Every month is taken from thisMonth() (Tokyo), so no month name or year is written down.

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

function tokyoTomorrow() {
  const [year, monthNumber, day] = tokyoToday().split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1, day + 1)).toISOString().slice(0, 10);
}

function thisMonth() {
  return tokyoToday().slice(0, 7);
}

// "YYYY-MM" for the month `months` after `monthStart` (a "YYYY-MM" or "YYYY-MM-DD" string).
function shiftMonth(monthStart, months) {
  const [year, monthNumber] = monthStart.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + months, 1)).toISOString().slice(0, 7);
}

// "YYYY-MM" for the month `n` after this one (negative for earlier months).
const month = (n) => shiftMonth(thisMonth(), n);

function monthYear(monthStart) {
  const [year, monthNumber] = monthStart.slice(0, 7).split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}
const monthName = (n) => monthYear(`${month(n)}-01`);
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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

// The app's own RPC, as the test's session (a default budget is set this way).
async function rpcWithSession(token, name, body) {
  const api = await playwrightRequest.newContext();
  try {
    return await apiJson(api, `/rest/v1/rpc/${name}`, token, body);
  } finally {
    await api.dispose();
  }
}

// Voids an entry added by a test (entries cannot be deleted). The reason is synthetic.
async function voidTransaction(token, id) {
  const api = await playwrightRequest.newContext();
  try {
    await apiJson(api, "/rest/v1/rpc/void_transaction", token, { p_transaction_id: id, p_reason: "Synthetic Issue 231 test cleanup" });
  } finally {
    await api.dispose();
  }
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

function clearBudgets(ownerId) {
  for (const table of ["category_budget_defaults", "monthly_budget_defaults", "category_budgets", "monthly_budgets"]) {
    psql(`DELETE FROM public.${table} WHERE user_id = '${ownerId}'`);
  }
}

// Records the console and page errors of a page; the returned function asserts there were none.
function guardConsole(page) {
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") problems.push(`${message.type()}: ${message.text()}`);
  });
  return () => assert.deepEqual(problems, [], "no console errors, warnings or page errors");
}

// The control's name button (aria-haspopup="dialog"), inside the reporting period group.
function nameButton(scope) {
  return scope.getByRole("group", { name: "Reporting period" }).locator('button[aria-haspopup="dialog"]');
}

function periodPanel(page) {
  return page.getByRole("dialog", { name: "Choose a period" });
}

// The panel's year is the target's year: "Next year" is pressed until the panel shows it (at most twice here).
async function showYear(page, monthKey) {
  const panel = periodPanel(page);
  for (let step = 0; step < 2 && !(await panel.getByText(monthKey.slice(0, 4), { exact: true }).isVisible()); step += 1) {
    await panel.getByRole("button", { name: "Next year", exact: true }).click();
  }
  await expect(panel.getByText(monthKey.slice(0, 4), { exact: true })).toBeVisible();
}

// A month tile of the open panel, by the start of its accessible name.
function tileNamed(page, text) {
  return periodPanel(page).getByRole("button", { name: new RegExp(`^${escapeRe(text)}`) });
}

// The Add transaction link of the top bar, which opens the transaction form.
const topBarAdd = (page) => page.locator("header.app-header").getByRole("link", { name: "Add transaction", exact: true });

// The seeded categories, the bank account, and the synthetic rows. Spending goes in before the category setup, because
// after it a transaction must sit under a subcategory (#227).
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
      await postTransaction(api, token, { categoryId: seeded.Lunch, amount: "800", occurredOn: `${month(-1)}-01`, merchant: "Past lunch" });
      await postTransaction(api, token, { categoryId: seeded.Lunch, amount: "1200", occurredOn: tokyoToday(), merchant: "Now lunch" });
      await postTransaction(api, token, {
        categoryId: seeded.Lunch,
        amount: "3400",
        occurredOn: `${month(1)}-01`,
        merchant: "Next lunch",
        paymentMethodId: cashId,
        entries: [{ account_id: bankId, amount: "-3400", currency_code: "JPY" }],
      });
      await postTransaction(api, token, { categoryId: seeded.Gym, amount: "12.50", currency: "USD", occurredOn: `${month(2)}-01`, merchant: "Later gym" });
      await postTransaction(api, token, { categoryId: seeded.Gym, amount: "5000", occurredOn: `${month(2)}-01`, merchant: "Later yen" });
    } finally {
      await api.dispose();
    }
    setSetUp(ownerId, true);
  }
  return {
    ...idsByName(ownerId),
    bank: psql(`SELECT id FROM public.accounts WHERE user_id = '${ownerId}' AND name = 'Synthetic bank'`),
    nowLunch: psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND merchant = 'Now lunch'`),
    nextLunch: psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND merchant = 'Next lunch'`),
  };
}

// A budget row for one category and month, by psql (the form itself is tested in test 10).
function setBudgetRow(ownerId, categoryId, monthKey, yen) {
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${categoryId}', '${monthKey}-01', ${yen}) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
}

// The ids of the posted entries with a merchant, as psql rows.
const idsOfMerchant = (ownerId, merchant) => psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND merchant = '${merchant}' AND status = 'posted'`).split("\n").filter(Boolean);

test.describe("Future months (#231)", () => {
  test.describe.configure({ mode: "serial" });

  let ids = {};
  let ownerId = "";
  let token = "";

  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    token = session.access_token;
    ids = await seed(ownerId, token);
  });

  test.afterAll(() => {
    clearBudgets(ownerId);
  });

  for (const viewport of [DESKTOP, PHONE]) {
    test.describe(`at ${viewport.width}`, () => {
      test.use({ viewport });

      test("1 Next period steps one month at a time and stops at the 12th month ahead", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        for (const pathName of [`/transactions?period=${month(0)}`, `/categories?month=${month(0)}`]) {
          await page.goto(pathName);
          const next = page.getByRole("link", { name: "Next period", exact: true });
          await expect(next).toBeVisible();
          await next.click();
          await expect(page).toHaveURL(new RegExp(`(period|month)=${month(1)}`));
          await expect(nameButton(page)).toHaveAttribute("aria-label", `${monthName(1)} · upcoming`);
          await page.goto(pathName.replace(month(0), month(11)));
          await page.getByRole("link", { name: "Next period", exact: true }).click();
          await expect(page).toHaveURL(new RegExp(`(period|month)=${month(12)}`));
          await expect(nameButton(page)).toHaveAttribute("aria-label", `${monthName(12)} · upcoming`);
          await expect(page.getByRole("button", { name: "Next period", exact: true })).toBeDisabled();
        }
        assertNoProblems();
      });

      test("2 the panel offers the next 12 months as upcoming and the 13th as not yet", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        for (const pathName of [`/transactions?period=${month(0)}`, `/categories?month=${month(0)}`]) {
          await page.goto(pathName);
          await waitForHydration(nameButton(page));
          await nameButton(page).click();
          await expect(periodPanel(page)).toBeVisible();
          await showYear(page, month(1));
          await expect(tileNamed(page, `${monthName(1)}, upcoming`)).toBeEnabled();
          await expect(tileNamed(page, `${monthName(1)}, upcoming`)).toContainText("upcoming");
          await showYear(page, month(12));
          await expect(tileNamed(page, `${monthName(12)}, upcoming`)).toBeEnabled();
          await expect(periodPanel(page).getByRole("button", { name: "Next year", exact: true })).toBeDisabled();
          if (month(13).slice(0, 4) === month(12).slice(0, 4)) {
            await expect(tileNamed(page, `${monthName(13)}, not yet`)).toBeDisabled();
          }
          await page.keyboard.press("Escape");
        }
        assertNoProblems();
      });

      test("3 the Dashboard keeps future months closed and says where they open", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/", { waitUntil: "networkidle" });
        await expect(page.getByRole("button", { name: "Next period", exact: true })).toBeDisabled();
        await nameButton(page).click();
        const panel = periodPanel(page);
        await expect(panel).toBeVisible();
        await expect(page.getByText("Future months open on Transactions and Categories.", { exact: true })).toBeVisible();
        const describedBy = await panel.getAttribute("aria-describedby");
        assert.ok(describedBy, "the panel is described by the note");
        await expect(page.locator(`[id="${describedBy}"]`)).toHaveText("Future months open on Transactions and Categories.");
        await showYear(page, month(1));
        await expect(tileNamed(page, `${monthName(1)}, opens on Transactions and Categories`)).toBeDisabled();
        await page.keyboard.press("Escape");
        await page.goto(`/?month=${month(1)}`, { waitUntil: "networkidle" });
        await expect(nameButton(page)).toContainText(monthYear(`${month(0)}-01`));
        assertNoProblems();
      });

      test("4 the name of a period is not clipped, from 1440 down to 320 pixels", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const september = Array.from({ length: 12 }, (_, index) => month(index + 1)).find((key) => key.endsWith("-09"));
        assert.ok(september, "a September is among the next 12 months");
        // The visible name's own box (an ellipsis shows when the text is wider than it), and the page's sideways scroll.
        const state = () => nameButton(page).evaluate((button) => {
          const box = button.querySelector('span[aria-live="polite"]');
          return {
            name: [box.scrollWidth, box.clientWidth],
            page: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
          };
        });
        for (const pathName of [`/transactions?period=${september}`, `/categories?month=${september}`]) {
          await page.goto(pathName, { waitUntil: "networkidle" });
          for (const width of [viewport.width, 480, 360, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await page.waitForFunction((expected) => window.innerWidth === expected, width);
            // The content's left padding is animated for 150 ms when the sidebar goes away.
            await settled(page);
            const { name, page: pageWidth } = await state();
            expect(name[0], `${pathName} at ${width}: name ${name}`).toBeLessThanOrEqual(name[1]);
            expect(pageWidth[0], `${pathName} at ${width}: page ${pageWidth}`).toBeLessThanOrEqual(pageWidth[1]);
          }
          await page.setViewportSize(viewport);
        }
        assertNoProblems();
      });

      test("5 a future month's budget and total, and an entry added ahead, count only in their month", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        clearBudgets(ownerId);
        let addedId = null;
        try {
          setBudgetRow(ownerId, ids.Lunch, month(1), 5000);
          await page.goto(`/categories?month=${month(1)}`, { waitUntil: "networkidle" });
          await expect(page.getByText("Total spent", { exact: true }).locator("xpath=..")).toContainText("¥3,400");
          await page.goto(`/categories?month=${month(0)}`, { waitUntil: "networkidle" });
          await expect(page.locator(".cat-row-open").filter({ hasText: "Food & Drinks" }).first()).toContainText("¥1,200");

          await page.goto(`/categories?month=${month(4)}`, { waitUntil: "networkidle" });
          await topBarAdd(page).click();
          const form = page.locator("form.transaction-drawer-form");
          await expect(form).toBeVisible();
          await form.getByRole("combobox", { name: "Category", exact: true }).click();
          await page.getByRole("option", { name: "Lunch", exact: true }).click();
          await form.locator("#transaction-amount").fill("2100");
          const merchant = `Added ahead ${viewport.width}`;
          await form.locator("#transaction-merchant").fill(merchant);
          await form.getByRole("button", { name: "Save transaction", exact: true }).click();
          await expect(page).toHaveURL((url) => url.searchParams.get("notice") === "created");
          await expect(page.getByText("Saving transaction…")).toHaveCount(0);
          await page.goto(`/categories?month=${month(4)}`, { waitUntil: "networkidle" });
          await expect(page.locator(".cat-row-open").filter({ hasText: "Food & Drinks" }).first()).toContainText("¥2,100");
          [addedId] = idsOfMerchant(ownerId, merchant);
          assert.ok(addedId, "the entry was saved");
          await voidTransaction(token, addedId);
          addedId = null;
          await page.goto(`/categories?month=${month(4)}`, { waitUntil: "networkidle" });
          await expect(page.locator(".cat-row-open").filter({ hasText: "Food & Drinks" }).first()).toContainText("¥0");
        } finally {
          if (addedId) await voidTransaction(token, addedId);
          clearBudgets(ownerId);
        }
        assertNoProblems();
      });

      test("6 an upcoming entry reads Upcoming in its drawer, and a posted one reads Posted", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const drawer = page.locator(".transaction-inspector-scroll");
        await page.goto(`/transactions?period=${month(1)}`, { waitUntil: "networkidle" });
        await expect(page.locator("#v-expense")).toHaveText("−¥3,400");
        await expect(page.locator("#f-expense")).toHaveText("1 upcoming");
        await page.goto(`/transactions/${ids.nextLunch}`, { waitUntil: "networkidle" });
        await expect(drawer.getByText("Upcoming", { exact: true })).toBeVisible();
        await expect(drawer.getByText("Posted", { exact: true })).toHaveCount(0);
        await page.goto(`/transactions/${ids.nowLunch}`, { waitUntil: "networkidle" });
        await expect(drawer.getByText("Posted", { exact: true })).toBeVisible();
        await expect(drawer.getByText("Upcoming", { exact: true })).toHaveCount(0);
        assertNoProblems();
      });

      test("7 today is untouched: the Dashboard, the balance and the account history", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/", { waitUntil: "networkidle" });
        await expect(page.getByText("Now lunch").first()).toBeVisible();
        await expect(page.getByText("Next lunch", { exact: true })).toHaveCount(0);
        await expect(page.getByText("Later gym", { exact: true })).toHaveCount(0);
        await expect(page.getByText("¥100,000").first()).toBeVisible();
        await expect(page.getByRole("region", { name: "Monthly summary", exact: true }).getByText("¥1,200", { exact: true })).toBeVisible();
        await page.goto(`/accounts?selected=${ids.bank}`, { waitUntil: "networkidle" });
        const movements = page.getByRole("region", { name: "Actual movements" }).getByRole("button", { name: /^Actual movements/ });
        if ((await movements.getAttribute("aria-expanded")) === "false") await movements.click();
        const region = page.getByRole("region", { name: "Actual movements" });
        await expect(region).toContainText("Next lunch");
        await expect(region).toContainText("Upcoming");
        await expect(region).toContainText("Excluded from current balance");
        assertNoProblems();
      });

      test("8 Add transaction starts on the period's first day, and on today from the current month", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        for (const pathName of [`/transactions?period=${month(1)}`, `/categories?month=${month(1)}`]) {
          await page.goto(pathName, { waitUntil: "networkidle" });
          await topBarAdd(page).click();
          await expect(page.locator("#transaction-date")).toHaveValue(`${month(1)}-01`);
          await page.keyboard.press("Escape");
        }
        for (const pathName of [`/transactions?period=${month(0)}`, "/transactions"]) {
          await page.goto(pathName, { waitUntil: "networkidle" });
          await topBarAdd(page).click();
          await expect(page.locator("#transaction-date")).toHaveValue(tokyoToday());
          await page.keyboard.press("Escape");
        }
        assertNoProblems();
      });

      test("9 with a payday start day, the period's first day is the payday", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const savedDay = psql(`SELECT coalesce((SELECT period_start_day FROM public.user_preferences WHERE user_id = '${ownerId}'), 1)`);
        try {
          psql(`INSERT INTO public.user_preferences (user_id, period_start_day, period_start_shift) VALUES ('${ownerId}', 25, 'none') ON CONFLICT (user_id) DO UPDATE SET period_start_day = 25`);
          const currentKey = psql(`SELECT private.reporting_period_key_for_settings(25, 'none', (now() AT TIME ZONE 'Asia/Tokyo')::date)`);
          const nextKey = shiftMonth(currentKey, 1);
          const expected = `${shiftMonth(nextKey, -1)}-25`;
          await page.goto(`/transactions?period=${nextKey}`, { waitUntil: "networkidle" });
          await topBarAdd(page).click();
          await expect(page.locator("#transaction-date")).toHaveValue(expected);
          await page.keyboard.press("Escape");
        } finally {
          psql(`UPDATE public.user_preferences SET period_start_day = ${savedDay} WHERE user_id = '${ownerId}'`);
        }
        assertNoProblems();
      });

      test("10 a future month's budget is for that month only, and reset or removed like this month's", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        clearBudgets(ownerId);
        try {
          await page.goto(`/categories?month=${month(1)}&selected=${ids.Gym}`, { waitUntil: "networkidle" });
          await page.getByRole("dialog").getByRole("button", { name: /^(Set|Edit) budget$/ }).click();
          const form = page.locator("form.cat-budget-form");
          await expect(form.getByText("Apply to", { exact: true })).toHaveCount(0);
          await expect(form.getByText(`Applies to ${monthName(1)} only.`, { exact: true })).toBeVisible();
          await form.locator(`#budget-limit-${ids.Gym}`).fill("6000");
          await form.getByRole("button", { name: "Save", exact: true }).click();
          await expect(page.getByText("6,000").first()).toBeVisible();
          expect(psql(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${month(1)}-01'`)).toBe("1");
          expect(psql(`SELECT count(*) FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}'`)).toBe("0");
          await rpcWithSession(token, "set_default_budget", { p_category_id: ids.Gym, p_limit_jpy: 4000 });
          await page.goto(`/categories?month=${month(1)}&selected=${ids.Gym}`, { waitUntil: "networkidle" });
          await page.getByRole("button", { name: "Reset to default: Gym", exact: true }).click();
          // "4,000" is on the page before the reset too ("Default ¥4,000"), so wait for the reset itself (#268).
          const gym = page.getByRole("dialog");
          await expect(gym.locator(".cat-budget-message")).toHaveText("This month now uses the default.");
          await expect(gym.locator(".cat-drawer-row-value").first()).toHaveText("¥4,000");
          // Without a default the custom value is removed, not reset: the default row goes first.
          psql(`DELETE FROM public.category_budget_defaults WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}'`);
          setBudgetRow(ownerId, ids.Gym, month(1), 6000);
          await page.goto(`/categories?month=${month(1)}&selected=${ids.Gym}`, { waitUntil: "networkidle" });
          // An assertion stops after 5 s; a click alone would wait for the whole test timeout (#268).
          const editGym = page.getByRole("dialog").getByRole("button", { name: "Edit budget", exact: true });
          await expect(editGym).toBeVisible();
          await editGym.click();
          await page.getByRole("button", { name: /^Remove budget/ }).click();
          await expect.poll(() => psql(`SELECT count(*) FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.Gym}' AND month_start = '${month(1)}-01'`)).toBe("0");
        } finally {
          clearBudgets(ownerId);
        }
        assertNoProblems();
      });

      test("11 a month two ahead says rate pending, never rate missing, and the row keeps its tag", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/transactions?period=${month(2)}`, { waitUntil: "networkidle" });
        const summary = page.locator("main");
        await expect(summary).toContainText("At least");
        await expect(summary).toContainText("1 rate pending");
        await expect(summary.getByRole("link", { name: /1 rate pending/ })).toHaveCount(0);
        await expect(page.getByText("Rate missing")).toHaveCount(0);
        const row = page.locator("main li:visible:not(:has(li))", { hasText: "Later gym" });
        await expect(row).toContainText("Upcoming");
        await expect(row).toContainText("Rate pending");
        // Gym has ¥5,000 converted and $12.50 pending. As in the current month: the converted part, then what is not converted.
        await page.goto(`/categories?month=${month(2)}`, { waitUntil: "networkidle" });
        const gym = page.locator(".cat-row-open").filter({ hasText: "Gym" }).first();
        await expect(gym).toContainText("At least ¥5,000");
        await expect(gym).toContainText("$12.50 not converted");
        await expect(page.getByText(/rates? missing/i)).toHaveCount(0);
        // With a budget the row and the Total spent card say that the rate is pending, not missing.
        clearBudgets(ownerId);
        try {
          setBudgetRow(ownerId, ids.Gym, month(2), 6000);
          await page.goto(`/categories?month=${month(2)}`, { waitUntil: "networkidle" });
          await expect(gym).toContainText("Rate pending · no %");
          await expect(page.getByText("Total spent", { exact: true }).locator("xpath=..")).toContainText("1 rate pending · no % shown");
          await expect(page.getByText(/rates? missing/i)).toHaveCount(0);
        } finally {
          clearBudgets(ownerId);
        }
        assertNoProblems();
      });

      test("12 a later blocking month links to that month on the default budgets page", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        clearBudgets(ownerId);
        try {
          setBudgetRow(ownerId, ids.Gym, month(1), 4000);
          await page.goto("/categories/defaults?selected=monthly", { waitUntil: "networkidle" });
          const drawer = page.getByRole("dialog", { name: "Monthly budget", exact: true });
          await expect(drawer).toBeVisible();
          await drawer.locator("#default-budget-limit").fill("3000");
          await drawer.getByRole("button", { name: "Save", exact: true }).click();
          const link = page.getByRole("link", { name: `Open ${monthYear(`${month(1)}-01`)}`, exact: true });
          await expect(link).toBeVisible();
          await link.click();
          await expect(page).toHaveURL(new RegExp(`month=${month(1)}`));
          await expect(page).toHaveURL(/\/categories/);
        } finally {
          clearBudgets(ownerId);
        }
        assertNoProblems();
      });

      test("13 an empty future month says so on Transactions", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/transactions?period=${month(8)}`, { waitUntil: "networkidle" });
        await expect(page.getByText("No upcoming income or spending entered for this period.", { exact: true })).toBeVisible();
        assertNoProblems();
      });

      test("14 tomorrow's entry is upcoming this month, and stays out of the Dashboard's figures and recent activity", async ({ page }) => {
        test.skip(tokyoTomorrow().slice(0, 7) !== thisMonth(), "tomorrow in Tokyo is in the next month, so this test has no same-month day to use");
        const assertNoProblems = guardConsole(page);
        const api = await playwrightRequest.newContext();
        let addedId = null;
        try {
          addedId = await postTransaction(api, token, { categoryId: ids.Lunch, amount: "640", occurredOn: tokyoTomorrow(), merchant: "Tomorrow lunch" });
          await page.goto("/", { waitUntil: "networkidle" });
          await expect(page.getByText("Tomorrow lunch", { exact: true })).toHaveCount(0);
          await page.goto(`/transactions?period=${month(0)}`, { waitUntil: "networkidle" });
          await expect(page.getByText("Tomorrow lunch", { exact: true }).first()).toBeVisible();
          await expect(page.locator("main li:visible", { hasText: "Tomorrow lunch" }).filter({ hasText: "Upcoming" }).first()).toBeVisible();
          await expect(page.locator("main")).toContainText("1 posted");
          await expect(page.locator("#v-expense")).toHaveText("−¥1,200");
          await page.goto(`/categories?month=${month(0)}`, { waitUntil: "networkidle" });
          await expect(page.locator(".cat-row-open").filter({ hasText: "Food & Drinks" }).first()).toContainText("¥1,200");
        } finally {
          await api.dispose();
          if (addedId) await voidTransaction(token, addedId);
        }
        assertNoProblems();
      });

      test("15 a past month is unchanged and has no upcoming tag", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/transactions?period=${month(-1)}`, { waitUntil: "networkidle" });
        await expect(page.locator("main")).toContainText("−¥800");
        await expect(page.locator("main")).toContainText("1 posted");
        await expect(nameButton(page)).not.toHaveAttribute("aria-label", /upcoming/);
        await expect(page.getByText("Upcoming", { exact: true })).toHaveCount(0);
        await page.goto(`/categories?month=${month(-1)}`, { waitUntil: "networkidle" });
        await expect(page.locator(".cat-row-open").filter({ hasText: "Food & Drinks" }).first()).toContainText("¥800");
        await expect(page.getByText("Upcoming", { exact: true })).toHaveCount(0);
        assertNoProblems();
      });

      test("shots", async ({ page }) => {
        test.skip(SHOTS === "", "FAYLO_231_SHOTS is not set");
        const shot = async (name) => {
          await settled(page);
          await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}.png`) });
        };
        const openPanel = async () => {
          await waitForHydration(nameButton(page));
          await nameButton(page).click();
          await expect(periodPanel(page)).toBeVisible();
          const nextYear = periodPanel(page).getByRole("button", { name: "Next year", exact: true });
          if (month(1).slice(0, 4) !== thisMonth().slice(0, 4) && await nextYear.isEnabled()) await nextYear.click();
        };

        await page.goto("/", { waitUntil: "networkidle" });
        await shot("same-dashboard");
        await page.goto(`/?month=${month(-1)}`, { waitUntil: "networkidle" });
        await shot("same-dashboard-past");
        await page.goto(`/transactions?period=${month(0)}`, { waitUntil: "networkidle" });
        await shot("same-transactions");
        await page.goto(`/transactions?period=${month(-1)}`, { waitUntil: "networkidle" });
        await shot("same-transactions-past");
        await page.goto(`/categories?month=${month(0)}`, { waitUntil: "networkidle" });
        await shot("same-categories");
        await page.goto(`/categories?month=${month(-1)}`, { waitUntil: "networkidle" });
        await shot("same-categories-past");

        await page.goto("/");
        await openPanel();
        await shot("picker-dashboard");
        await page.goto(`/transactions?period=${month(1)}`, { waitUntil: "networkidle" });
        await openPanel();
        await shot("picker-transactions");
        await page.goto(`/categories?month=${month(1)}`, { waitUntil: "networkidle" });
        await openPanel();
        await shot("picker-categories");
        await page.keyboard.press("Escape");

        await page.goto(`/categories?month=${month(5)}`, { waitUntil: "networkidle" });
        await shot("categories-future-empty");

        setBudgetRow(ownerId, ids.Lunch, month(1), 5000);
        await page.goto(`/categories?month=${month(1)}`, { waitUntil: "networkidle" });
        await shot("categories-future");
        await page.goto(`/transactions?period=${month(1)}`, { waitUntil: "networkidle" });
        await shot("transactions-future");
        await page.goto(`/transactions?period=${month(2)}`, { waitUntil: "networkidle" });
        await shot("transactions-future-pending");
        await page.goto(`/transactions?from=${thisMonth()}-01&to=${month(2)}-28`, { waitUntil: "networkidle" });
        await shot("row-tag");
        await page.goto(`/transactions/${ids.nextLunch}`, { waitUntil: "networkidle" });
        await expect(page.getByText("Next lunch").first()).toBeVisible();
        await shot("drawer-tag");
        await page.goto(`/categories?month=${month(1)}&selected=${ids.Gym}`, { waitUntil: "networkidle" });
        await page.getByRole("dialog").getByRole("button", { name: /^(Set|Edit) budget$/ }).click();
        await shot("budget-form-future");
        await page.goto("/", { waitUntil: "networkidle" });
        await page.getByText("Recent activity").first().scrollIntoViewIfNeeded();
        await shot("dashboard");
        await page.goto(`/accounts?selected=${ids.bank}`, { waitUntil: "networkidle" });
        const movements = page.getByRole("region", { name: "Actual movements" }).getByRole("button", { name: /^Actual movements/ });
        if ((await movements.getAttribute("aria-expanded")) === "false") await movements.click();
        await shot("account-history");
        clearBudgets(ownerId);
      });
    });
  }
});
