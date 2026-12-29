import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// Issue #202: the one-time categories setup screen (/categories/setup) and its offer on the Categories page. The fixture is
// synthetic yen, seeded through the local database container (psql) and the owner's own transaction RPC, so every figure
// below is written out here. Transactions are immutable and the setup cannot be undone, so the setup is applied exactly once,
// in the last test of the file. Each runner call gets a fresh owner; the review shots are taken one viewport per call
// (--grep "review shots desktop", then "review shots phone").

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [["desktop", DESKTOP], ["phone", PHONE]];
const CONFIRM = "I have checked where each category goes. This cannot be undone.";

// The review shots (#202). Runs only when FAYLO_202_SHOTS names a folder.
const SHOT_DIR = process.env.FAYLO_202_SHOTS ?? "";

// Waits for the animations of the page to finish, so a screenshot is taken on the settled layout.
async function settled(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

async function snap(page, viewport, name) {
  await page.mouse.move(0, 0);
  await settled(page);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}x${viewport.height}.png`), fullPage: false });
}

async function snapFull(page, viewport, name) {
  await page.mouse.move(0, 0);
  await settled(page);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-full-${viewport.width}x${viewport.height}.png`), fullPage: true });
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

function authSession() {
  return readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8").then((text) => {
    const authState = JSON.parse(text);
    const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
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

// For statements the database checks against the signed-in owner (an unarchive runs that check): the owner's session claim is
// set in the same call.
function psqlAsOwner(ownerId, sql) {
  return psql(`SELECT set_config('request.jwt.claim.sub', '${ownerId}', false), set_config('request.jwt.claims', '{"sub":"${ownerId}","role":"authenticated"}', false); ${sql}`);
}

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function currentMonthKey() {
  return tokyoToday().slice(0, 7);
}

function currentMonthStart() {
  return `${currentMonthKey()}-01`;
}

function previousMonthKey() {
  const [year, month] = currentMonthKey().split("-").map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

function tokyoMidnight(date) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString();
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

// A yen transaction of the owner, posted through the app's own RPC, with the identity snapshot the app records for yen.
async function postTransaction(api, token, { kind, categoryId, amount, merchant, occurredOn = tokyoToday() }) {
  const id = await apiJson(api, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: kind,
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: "JPY",
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 202 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: tokyoMidnight(occurredOn),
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

function categoryCount(ownerId) {
  return Number(psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`));
}

function setSetUp(ownerId, isSetUp) {
  if (isSetUp) {
    psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${ownerId}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  } else {
    psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  }
}

// The seed (#202 section 5): flat categories, this month's and last month's budgets, and the spending below. Each posting goes
// before its category is archived. This month: expense 17,200 in six rows, income 300,000; last month: expense 2,500 in one row.
async function seedOwner(ownerId) {
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) SELECT '${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE user_id = '${ownerId}')`);
  const insert = (kind, name, icon, tint) => psql(`INSERT INTO public.categories (user_id, kind, name, icon, tint) VALUES ('${ownerId}', '${kind}', '${name}', ${icon ? `'${icon}'` : "NULL"}, ${tint ? `'${tint}'` : "NULL"}) RETURNING id`);
  const ids = {
    groceries: insert("expense", "Groceries", "basket", "green"),
    supermarket: insert("expense", "Supermarket", "basket", null),
    diningOut: insert("expense", "Dining out", "fork", null),
    pets: insert("expense", "Pets", "tag", null),
    utilities: insert("expense", "Utilities", "house", null),
    oldBox: insert("expense", "Old box", "tag", null),
    salary: insert("income", "Salary", "wallet", "green"),
  };
  const month = currentMonthStart();
  const previous = `${previousMonthKey()}-01`;
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.groceries}', '${month}', 5000), ('${ownerId}', '${ids.supermarket}', '${month}', 1000), ('${ownerId}', '${ids.oldBox}', '${month}', 800), ('${ownerId}', '${ids.groceries}', '${previous}', 5000)`);
  const session = await authSession();
  assert.equal(session.user.id, ownerId);
  const api = await playwrightRequest.newContext();
  try {
    const post = (args) => postTransaction(api, session.access_token, args);
    await post({ kind: "expense", categoryId: ids.groceries, amount: "4000", merchant: "Synthetic groceries" });
    await post({ kind: "expense", categoryId: ids.supermarket, amount: "1500", merchant: "Synthetic supermarket" });
    await post({ kind: "expense", categoryId: ids.diningOut, amount: "3000", merchant: "Synthetic dining" });
    await post({ kind: "expense", categoryId: ids.pets, amount: "2000", merchant: "Synthetic pets" });
    await post({ kind: "expense", categoryId: ids.utilities, amount: "6000", merchant: "Synthetic utilities" });
    await post({ kind: "expense", categoryId: ids.oldBox, amount: "700", merchant: "Synthetic old box" });
    await post({ kind: "income", categoryId: ids.salary, amount: "300000", merchant: "Synthetic salary" });
    await post({ kind: "expense", categoryId: ids.groceries, amount: "2500", merchant: "Synthetic groceries last month", occurredOn: `${previousMonthKey()}-15` });
  } finally {
    await api.dispose();
  }
  psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${ids.oldBox}'`);
}

// The owner's category ids by name, read before the setup (the names are unique then).
function categoryIds(ownerId) {
  const rows = psql(`SELECT name || '|' || id FROM public.categories WHERE user_id = '${ownerId}'`).split("\n").filter(Boolean);
  return Object.fromEntries(rows.map((row) => row.split("|")));
}

// What the database holds for the owner's categories, as text: a change of any row shows in it.
function categorySnapshot(ownerId) {
  return psql(`SELECT id || '|' || name || '|' || coalesce(parent_id::text, '-') || '|' || (archived_at IS NOT NULL)::text FROM public.categories WHERE user_id = '${ownerId}' ORDER BY id`);
}

// Each month's posted totals by kind, and each month's category budget totals. The setup must not change either (#202).
function monthlyTotals(ownerId) {
  return psql(`SELECT to_char(occurred_on, 'YYYY-MM') || '|' || transaction_kind::text || '|' || sum(amount)::text || '|' || count(*)::text FROM public.transactions WHERE user_id = '${ownerId}' AND status = 'posted' GROUP BY to_char(occurred_on, 'YYYY-MM'), transaction_kind ORDER BY 1`);
}

function budgetTotals(ownerId) {
  return psql(`SELECT month_start::text || '|' || sum(limit_jpy)::text FROM public.category_budgets WHERE user_id = '${ownerId}' GROUP BY month_start ORDER BY month_start`);
}

function setupCount(ownerId) {
  return Number(psql(`SELECT count(*) FROM public.category_setups WHERE user_id = '${ownerId}'`));
}

// The lines of a multi-row psql result, sorted, so two results compare as sets.
const lines = (text) => text.split("\n").filter(Boolean).sort();

test.describe("Categories setup, empty owner", () => {
  test.use({ viewport: DESKTOP });

  test("an owner with no categories sees the empty setup, and no checkbox", async ({ page }) => {
    const assertNoProblems = guardConsole(page);
    const session = await authSession();
    assert.equal(categoryCount(session.user.id), 0);
    await page.goto("/categories/setup");
    await expect(page.getByText("You have no categories yet.")).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Set up categories", exact: true })).toBeEnabled();
    assertNoProblems();
  });
});

test.describe("Categories setup, seeded owner", () => {
  let ownerId;
  let ids;

  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    if (categoryCount(ownerId) === 0) await seedOwner(ownerId);
    ids = categoryIds(ownerId);
  });

  test.describe("phone", () => {
    test.use({ viewport: PHONE });

    test("the offer and the proposal, with the rows that need a look counted", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/categories");
      await expect(page.getByText("Subcategories are available once your categories are set up.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toBeVisible();
      await page.goto("/categories/setup");
      await expect(page.getByRole("heading", { name: "Expense categories · 11" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Income categories · 4" })).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Where Groceries goes" })).toHaveValue("merge|Food & Drinks|Groceries & Cooking");
      await expect(page.getByRole("combobox", { name: "Where Supermarket goes" })).toHaveValue("merge|Food & Drinks|Groceries & Cooking");
      await expect(page.getByRole("combobox", { name: "Where Dining out goes" })).toHaveValue("merge|Food & Drinks|Dinner");
      await expect(page.getByRole("combobox", { name: "Where Pets goes" })).toHaveValue("keep|Shopping");
      await expect(page.getByRole("combobox", { name: "Where Utilities goes" })).toHaveValue("merge|Housing & Utilities|Other Housing & Utilities");
      await expect(page.getByRole("combobox", { name: "Where Old box goes" })).toHaveValue("merge|Shopping|Other Shopping");
      await expect(page.getByRole("combobox", { name: "Where Salary goes" })).toHaveValue("merge|Employment|Salary");
      await expect(page.getByText("2 categories need a look. They are marked below.")).toBeVisible();
      assertNoProblems();
    });

    test("the phone targets are 16px text and 44px high", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/categories/setup");
      const targets = await page.evaluate(() => {
        const height = (node) => node.getBoundingClientRect().height;
        return {
          selects: [...document.querySelectorAll(".cat-setup-row select")].map((node) => ({ size: getComputedStyle(node).fontSize, height: height(node) })),
          confirm: height(document.querySelector(".cat-settings-check")),
          submit: height(document.querySelector(".cat-primary-button")),
          notNow: height(document.querySelector(".cat-secondary-button")),
        };
      });
      assert.ok(targets.selects.length > 0);
      for (const select of targets.selects) {
        assert.equal(select.size, "16px");
        assert.ok(select.height >= 44, `a select is ${select.height}px high`);
      }
      assert.ok(targets.confirm >= 44, `the checkbox label is ${targets.confirm}px high`);
      assert.ok(targets.submit >= 44, `the button is ${targets.submit}px high`);
      assert.ok(targets.notNow >= 44, `Not now is ${targets.notNow}px high`);
      assertNoProblems();
    });

    test("Not now changes nothing and leaves the setup on offer", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const before = categorySnapshot(ownerId);
      const setUpBefore = setupCount(ownerId);
      await page.goto("/categories/setup");
      await waitForHydration(page.getByRole("combobox", { name: "Where Dining out goes" }));
      await page.getByRole("combobox", { name: "Where Dining out goes" }).selectOption("keep|Food & Drinks");
      await page.getByRole("link", { name: "Not now", exact: true }).click();
      await expect(page).toHaveURL(/\/categories$/);
      await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toBeVisible();
      assert.equal(categorySnapshot(ownerId), before);
      assert.equal(setupCount(ownerId), setUpBefore);
      assert.equal(setUpBefore, 0);
      assertNoProblems();
    });
  });

  test.describe("desktop", () => {
    test.use({ viewport: DESKTOP });

    test("the hints state what each choice does", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/categories/setup");
      await expect(page.getByText("Combined with Supermarket. Budgets for the same month are added together.")).toBeVisible();
      await expect(page.getByText("No close match. Check this one.")).toBeVisible();
      await waitForHydration(page.getByRole("combobox", { name: "Where Supermarket goes" }));
      await page.getByRole("combobox", { name: "Where Supermarket goes" }).selectOption("merge|Shopping|Other Shopping");
      await expect(page.getByText("Combined with Groceries. Budgets for the same month are added together.")).toHaveCount(0);
      await expect(page.getByText("Combined with Supermarket. Budgets for the same month are added together.")).toBeVisible();
      await expect(page.getByText("No close match. Check this one.")).toBeVisible();
      const oldBoxOptions = await page.getByRole("combobox", { name: "Where Old box goes" }).locator("option").allTextContents();
      assert.equal(oldBoxOptions.filter((label) => /\(keep name\)$/.test(label)).length, 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      assertNoProblems();
    });

    test("a joined name that could be two things is flagged, and the flag goes once a choice is made", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const name = "Travel & gifts";
      psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', '${name}')`);
      try {
        await page.goto("/categories/setup");
        await expect(page.getByRole("combobox", { name: `Where ${name} goes` })).toHaveValue("merge|Shopping|Gifts");
        await expect(page.getByText("Could be Travel or Shopping. Check this one.")).toBeVisible();
        await waitForHydration(page.getByRole("combobox", { name: `Where ${name} goes` }));
        await page.getByRole("combobox", { name: `Where ${name} goes` }).selectOption("merge|Travel|Other Travel");
        await expect(page.getByText("Could be Travel or Shopping. Check this one.")).toHaveCount(0);
      } finally {
        psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = '${name}'`);
      }
      assert.equal(categoryCount(ownerId), 7);
      assertNoProblems();
    });

    test("Set up categories is refused without the tick, and a change clears the tick", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const posts = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().includes("/categories/setup")) posts.push(request.url());
      });
      const setUpBefore = setupCount(ownerId);
      await page.goto("/categories/setup");
      const confirm = page.getByRole("checkbox", { name: CONFIRM });
      await page.getByRole("button", { name: "Set up categories", exact: true }).click();
      await expect(confirm).toBeFocused();
      assert.equal(posts.length, 0);
      assert.equal(setupCount(ownerId), setUpBefore);
      // The server checks the tick too: without the browser's own check, the post is refused.
      await waitForHydration(confirm);
      await confirm.evaluate((node) => node.removeAttribute("required"));
      await page.getByRole("button", { name: "Set up categories", exact: true }).click();
      await expect(page.locator("[data-refusal-message]")).toContainText("Tick the box to confirm, then set up. Nothing was changed.");
      assert.equal(posts.length, 1);
      assert.equal(setupCount(ownerId), setUpBefore);
      await confirm.check();
      await page.getByRole("combobox", { name: "Where Dining out goes" }).selectOption("merge|Food & Drinks|Lunch");
      await expect(confirm).not.toBeChecked();
      assertNoProblems();
    });

    test("a stale page is refused, nothing changes, and the choices stay", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const extra = "Shot extra";
      await page.goto("/categories/setup");
      await waitForHydration(page.getByRole("combobox", { name: "Where Dining out goes" }));
      await page.getByRole("combobox", { name: "Where Dining out goes" }).selectOption("merge|Food & Drinks|Lunch");
      psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', '${extra}')`);
      try {
        await page.getByRole("checkbox", { name: CONFIRM }).check();
        await page.getByRole("button", { name: "Set up categories", exact: true }).click();
        const message = page.locator("[data-refusal-message]");
        await expect(message).toContainText("Your categories changed after this page opened. Nothing was changed.");
        await expect(message).toBeFocused();
        await expect(page.getByRole("combobox", { name: "Where Dining out goes" })).toHaveValue("merge|Food & Drinks|Lunch");
        assert.equal(setupCount(ownerId), 0);
      } finally {
        psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = '${extra}'`);
      }
      assertNoProblems();
    });

    test("a category renamed or archived after the page opened is refused, and nothing changes", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const changes = [
        ["name = 'Renamed pets'", "name = 'Pets'"],
        ["archived_at = now()", "archived_at = NULL"],
      ];
      for (const [change, undo] of changes) {
        await page.goto("/categories/setup");
        await waitForHydration(page.getByRole("checkbox", { name: CONFIRM }));
        await page.getByRole("checkbox", { name: CONFIRM }).check();
        psqlAsOwner(ownerId, `UPDATE public.categories SET ${change} WHERE id = '${ids.Pets}'`);
        try {
          const before = categorySnapshot(ownerId);
          await page.getByRole("button", { name: "Set up categories", exact: true }).click();
          await expect(page.locator("[data-refusal-message]")).toContainText("Your categories changed after this page opened. Nothing was changed.");
          assert.equal(setupCount(ownerId), 0);
          assert.equal(categorySnapshot(ownerId), before);
        } finally {
          psqlAsOwner(ownerId, `UPDATE public.categories SET ${undo} WHERE id = '${ids.Pets}'`);
        }
      }
      assertNoProblems();
    });

    test("a setup already made in another tab is refused, and the page lands on Categories", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/categories/setup");
      try {
        setSetUp(ownerId, true);
        await waitForHydration(page.getByRole("checkbox", { name: CONFIRM }));
        await page.getByRole("checkbox", { name: CONFIRM }).check();
        await page.getByRole("button", { name: "Set up categories", exact: true }).click();
        await expect(page.locator("[data-refusal-message]")).toContainText("Your categories are already set up. Nothing was changed.");
        await expect(page.getByRole("link", { name: "Go to Categories", exact: true })).toBeVisible();
        await page.goto("/categories/setup");
        await expect(page).toHaveURL(/\/categories$/);
        await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toHaveCount(0);
      } finally {
        setSetUp(ownerId, false);
      }
      assertNoProblems();
    });

    // Last test of the file: the setup is applied once. A failure after this point needs a new run, not an undo.
    test("the setup is applied once, the totals hold, and the card shows the rule", async ({ page }) => {
      test.setTimeout(300000);
      const assertNoProblems = guardConsole(page);
      const monthTotalsBefore = monthlyTotals(ownerId);
      const budgetTotalsBefore = budgetTotals(ownerId);
      const hero = page.locator('.cat-stat[data-hero="true"] .cat-stat-value');
      const monthlyBudgetValue = page.locator(".cat-stat").filter({ hasText: "Monthly budget" }).locator(".cat-stat-value").first();

      // Without a monthly budget the card counts only the budgeted categories (requirements, #145).
      await page.goto("/categories");
      await expect(hero).toHaveText("¥6,200");
      await expect(page.locator("body")).toContainText("¥11,000 outside budgets");

      // With a monthly budget the card counts every expense.
      psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${currentMonthStart()}', 20000)`);
      await page.goto("/categories");
      await expect(hero).toHaveText("¥17,200");
      await expect(monthlyBudgetValue).toHaveText("¥20,000");

      await page.goto("/categories/setup");
      await waitForHydration(page.getByRole("combobox", { name: "Where Dining out goes" }));
      await page.getByRole("combobox", { name: "Where Dining out goes" }).selectOption("merge|Food & Drinks|Lunch");
      await page.getByRole("checkbox", { name: CONFIRM }).check();
      let heldRoute = null;
      await page.route("**/categories/setup", (route) => {
        if (route.request().method() !== "POST") return route.continue();
        heldRoute = route;
        return undefined;
      });
      await page.getByRole("button", { name: "Set up categories", exact: true }).click();
      await expect(page.getByRole("button", { name: "Setting up…" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Not now", exact: true })).toBeDisabled();
      await expect(page.getByRole("combobox", { name: "Where Dining out goes" })).toBeDisabled();
      assert.ok(heldRoute, "the save request was held");
      await heldRoute.continue();
      await page.unroute("**/categories/setup");

      await page.waitForURL("**/categories?categoriesSetUp=1");
      await expect(page.getByText("Your categories are set up.")).toBeVisible();
      await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toHaveCount(0);
      await expect(hero).toHaveText("¥17,200");
      await expect(monthlyBudgetValue).toHaveText("¥20,000");

      // The notice keeps 16px below the summary cards, at both sizes.
      const gap = async () => {
        const summary = await page.locator(".cat-summary").first().boundingBox();
        const notice = await page.locator(".cat-page > .cat-notice").boundingBox();
        return notice.y - (summary.y + summary.height);
      };
      const desktopGap = await gap();
      assert.ok(desktopGap >= 15.5, `the notice gap is ${desktopGap}px`);
      await page.setViewportSize(PHONE);
      await settled(page);
      const phoneGap = await gap();
      assert.ok(phoneGap >= 15.5, `the notice gap on phone is ${phoneGap}px`);
      await page.setViewportSize(DESKTOP);

      // No month's totals or budget totals changed (#202).
      assert.equal(monthlyTotals(ownerId), monthTotalsBefore);
      assert.equal(budgetTotals(ownerId), budgetTotalsBefore);
      const monthKey = currentMonthKey();
      assert.deepEqual(lines(monthlyTotals(ownerId)), lines([`${monthKey}|expense|17200|6`, `${monthKey}|income|300000|1`, `${previousMonthKey()}|expense|2500|1`].join("\n")));

      // Where the transactions are now.
      assert.deepEqual(lines(psql(`SELECT coalesce(p.name || ' › ', '') || c.name || ' ' || sum(t.amount)::text FROM public.transactions t JOIN public.categories c ON c.id = t.category_id LEFT JOIN public.categories p ON p.id = c.parent_id WHERE t.user_id = '${ownerId}' AND t.status = 'posted' GROUP BY p.name, c.name`)), lines([
        "Employment › Salary 300000",
        "Food & Drinks › Groceries & Cooking 8000",
        "Food & Drinks › Lunch 3000",
        "Housing & Utilities › Other Housing & Utilities 6000",
        "Shopping › Other Shopping 700",
        "Shopping › Pets 2000",
      ].join("\n")));

      // The budgets: Groceries and Supermarket are one row, and the Other Shopping budget is Old box's.
      assert.deepEqual(lines(psql(`SELECT b.month_start::text || '|' || coalesce(p.name || ' › ', '') || c.name || '|' || sum(b.limit_jpy)::text FROM public.category_budgets b JOIN public.categories c ON c.id = b.category_id LEFT JOIN public.categories p ON p.id = c.parent_id WHERE b.user_id = '${ownerId}' GROUP BY b.month_start, p.name, c.name`)), lines([
        `${currentMonthStart()}|Food & Drinks › Groceries & Cooking|6000`,
        `${currentMonthStart()}|Shopping › Other Shopping|800`,
        `${previousMonthKey()}-01|Food & Drinks › Groceries & Cooking|5000`,
      ].join("\n")));

      // The merged categories are archived; Pets keeps its id under Shopping and stays active.
      for (const name of ["Groceries", "Supermarket", "Dining out", "Utilities", "Old box", "Salary"]) {
        assert.equal(psql(`SELECT archived_at IS NOT NULL FROM public.categories WHERE id = '${ids[name]}'`), "t", name);
      }
      assert.equal(psql(`SELECT (parent_id = (SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Shopping' AND parent_id IS NULL))::text || '|' || (archived_at IS NULL)::text FROM public.categories WHERE id = '${ids.Pets}'`), "true|true");
      assert.equal(setupCount(ownerId), 1);

      // Setting up again goes to Categories.
      await page.goto("/categories/setup");
      await expect(page).toHaveURL(/\/categories$/);
      await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toHaveCount(0);

      // Without the monthly budget the card returns to the budgeted categories: the known change of the card, by design.
      psql(`DELETE FROM public.monthly_budgets WHERE user_id = '${ownerId}'`);
      await page.goto("/categories");
      await expect(hero).toHaveText("¥11,200");
      await expect(page.locator("body")).toContainText("¥6,000 outside budgets");
      assertNoProblems();
    });
  });
});

test.describe("Categories setup review shots", () => {
  test.skip(SHOT_DIR === "", "Set FAYLO_202_SHOTS to a folder to take the review shots");
  let ownerId;

  test.beforeAll(async () => {
    mkdirSync(SHOT_DIR, { recursive: true });
    const session = await authSession();
    ownerId = session.user.id;
  });

  for (const [label, viewport] of VIEWPORTS) {
    test.describe(label, () => {
      test.use({ viewport });

      test(`review shots ${label}`, async ({ page }) => {
        test.setTimeout(480000);
        // One viewport per runner call: the setup is applied in this run, so a second run needs a fresh owner.
        assert.equal(categoryCount(ownerId), 0, "a review run starts with an owner who has no categories");
        const assertNoProblems = guardConsole(page);
        const select = (name) => page.getByRole("combobox", { name: `Where ${name} goes` });
        const setupButton = () => page.getByRole("button", { name: "Set up categories", exact: true });
        const confirm = () => page.getByRole("checkbox", { name: CONFIRM });

        await page.goto("/categories/setup");
        await expect(page.getByText("You have no categories yet.")).toBeVisible();
        await snap(page, viewport, "empty");
        await snapFull(page, viewport, "empty");
        assertNoProblems();

        await seedOwner(ownerId);
        await page.goto("/categories");
        await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toBeVisible();
        await snap(page, viewport, "offer");
        await snapFull(page, viewport, "offer");
        assertNoProblems();

        await page.goto("/categories/setup");
        await expect(page.getByRole("heading", { name: "Expense categories · 11" })).toBeVisible();
        await expect(select("Groceries")).toHaveValue("merge|Food & Drinks|Groceries & Cooking");
        await snap(page, viewport, "proposal");
        await snapFull(page, viewport, "proposal");
        assertNoProblems();

        await select("Groceries").scrollIntoViewIfNeeded();
        await expect(page.getByText("Combined with Supermarket. Budgets for the same month are added together.")).toBeVisible();
        await snap(page, viewport, "combined");

        await waitForHydration(select("Dining out"));
        await select("Dining out").selectOption("keep|Food & Drinks");
        await expect(page.getByText("Keeps its own name.")).toBeVisible();
        await select("Dining out").scrollIntoViewIfNeeded();
        await snap(page, viewport, "changed-keep");
        await page.goto("/categories/setup");

        psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Travel & gifts')`);
        try {
          await page.goto("/categories/setup");
          await expect(page.getByText("Could be Travel or Shopping. Check this one.")).toBeVisible();
          await page.getByText("Could be Travel or Shopping. Check this one.").scrollIntoViewIfNeeded();
          await snap(page, viewport, "mixed");
          await snapFull(page, viewport, "mixed");
        } finally {
          psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Travel & gifts'`);
        }
        await page.goto("/categories/setup");
        await waitForHydration(confirm());
        await confirm().check();
        await snap(page, viewport, "confirm");
        await snapFull(page, viewport, "confirm");

        // Saving: the request is held, so the button, "Not now" and the selects show their pending state. The held request
        // is never sent: the page is left by navigation, which cancels it.
        let hold = true;
        let heldRoute = null;
        await page.route("**/categories/setup", (route) => {
          if (hold && route.request().method() === "POST") {
            heldRoute = route;
            return undefined;
          }
          return route.continue();
        });
        await setupButton().click();
        await expect(page.getByRole("button", { name: "Setting up…" })).toBeDisabled();
        await snap(page, viewport, "saving");
        await snapFull(page, viewport, "saving");
        hold = false;
        assert.ok(heldRoute, "the save request was held");
        await page.goto("/categories/setup");

        // Refused as stale: a category added after the page opened. Nothing is set up; the extra category is removed.
        psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Shot extra')`);
        try {
          await waitForHydration(confirm());
          await confirm().check();
          await setupButton().click();
          await expect(page.locator("[data-refusal-message]")).toContainText("Your categories changed after this page opened.");
          await page.locator("[data-refusal-message]").scrollIntoViewIfNeeded();
          await snap(page, viewport, "refused");
          await snapFull(page, viewport, "refused");
        } finally {
          psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Shot extra'`);
        }
        assert.equal(categoryCount(ownerId), 7);
        assertNoProblems();

        // Success last: the setup is applied with the proposal, and the Categories page says so.
        await page.goto("/categories/setup");
        await waitForHydration(confirm());
        await confirm().check();
        await setupButton().click();
        await page.waitForURL("**/categories?categoriesSetUp=1");
        await expect(page.getByText("Your categories are set up.")).toBeVisible();
        await snap(page, viewport, "success");
        await snapFull(page, viewport, "success");
        assertNoProblems();
      });
    });
  }
});
