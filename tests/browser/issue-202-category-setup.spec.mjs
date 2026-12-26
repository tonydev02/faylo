import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #202: the one-time categories setup screen (/categories/setup) and its offer on the Categories page. The fixture is
// synthetic yen, seeded through the local database container (psql) and the owner's own transaction RPC, so every figure
// below is written out here. Transactions are immutable, so one owner's setup can be applied once: each runner call gets a
// fresh owner, and the review shots are taken one viewport per call (--grep "review shots desktop", then "review shots phone").

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [["desktop", DESKTOP], ["phone", PHONE]];

// The review shots (#202). Runs only when FAYLO_202_SHOTS names a folder:
// FAYLO_202_SHOTS=<folder> ... --grep "review shots desktop"
const SHOT_DIR = process.env.FAYLO_202_SHOTS ?? "";

// Waits for the animations of the page to finish, so a screenshot is taken on the settled layout.
async function settled(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

async function snap(page, viewport, name) {
  await settled(page);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}x${viewport.height}.png`), fullPage: false });
}

async function snapFull(page, viewport, name) {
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

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function currentMonthStart() {
  return `${tokyoToday().slice(0, 7)}-01`;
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

// A transaction of the owner, posted through the app's own RPC. A yen amount is converted at 1 (the identity snapshot the app
// records for yen).
async function postTransaction(api, token, { kind, categoryId, amount, merchant }) {
  const occurredOn = tokyoToday();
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
  // The identity snapshot the app records for yen, so the totals show figures and not "Rate missing" (#200 fixture).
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

// The flat categories of the screen's example (#202 section 5): seven rows, one archived with a budget. Budgets are written
// before the archive, and each transaction is posted before its category is archived.
async function seedShotOwner(ownerId) {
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
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.groceries}', '${month}', 5000), ('${ownerId}', '${ids.supermarket}', '${month}', 1000), ('${ownerId}', '${ids.oldBox}', '${month}', 800)`);
  const session = await authSession();
  assert.equal(session.user.id, ownerId);
  const api = await playwrightRequest.newContext();
  try {
    await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.groceries, amount: "4000", merchant: "Synthetic groceries" });
    await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.supermarket, amount: "1500", merchant: "Synthetic supermarket" });
    await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.diningOut, amount: "3000", merchant: "Synthetic dining" });
    await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.pets, amount: "2000", merchant: "Synthetic pets" });
    await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.utilities, amount: "6000", merchant: "Synthetic utilities" });
    await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.oldBox, amount: "700", merchant: "Synthetic old box" });
    await postTransaction(api, session.access_token, { kind: "income", categoryId: ids.salary, amount: "300000", merchant: "Synthetic salary" });
  } finally {
    await api.dispose();
  }
  psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${ids.oldBox}'`);
}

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
        test.setTimeout(420000);
        // One viewport per runner call: the setup is applied in this run, so a second run needs a fresh owner.
        assert.equal(categoryCount(ownerId), 0, "a review run starts with an owner who has no categories");
        const assertNoProblems = guardConsole(page);
        const select = (name) => page.getByRole("combobox", { name: `Where ${name} goes` });
        const setupButton = () => page.getByRole("button", { name: "Set up categories", exact: true });

        // Nothing to map: an owner with no categories.
        await page.goto("/categories/setup");
        await expect(page.getByText("You have no categories yet.")).toBeVisible();
        await snap(page, viewport, "empty");
        await snapFull(page, viewport, "empty");
        assertNoProblems();

        // The offer on the Categories page, then the seeded owner's proposal.
        await seedShotOwner(ownerId);
        await page.goto("/categories");
        await expect(page.getByRole("link", { name: "Set up categories", exact: true })).toBeVisible();
        await snap(page, viewport, "offer");
        await snapFull(page, viewport, "offer");
        assertNoProblems();

        await page.goto("/categories/setup");
        await expect(page.getByRole("heading", { name: "Expense categories · 11" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Income categories · 4" })).toBeVisible();
        await expect(select("Groceries")).toHaveValue("merge|Food & Drinks|Groceries & Cooking");
        await snap(page, viewport, "proposal");
        await snapFull(page, viewport, "proposal");
        assertNoProblems();

        // Two rows going to the same subcategory: each one says so.
        await select("Groceries").scrollIntoViewIfNeeded();
        await expect(page.getByText("Combined with Supermarket. Budgets for the same month are added together.")).toBeVisible();
        await snap(page, viewport, "combined");

        // The owner changes Dining out to keep its own name.
        await select("Dining out").selectOption("keep|Food & Drinks");
        await expect(page.getByText("Keeps its own name.")).toBeVisible();
        await select("Dining out").scrollIntoViewIfNeeded();
        await snap(page, viewport, "changed-keep");
        await page.goto("/categories/setup");

        // Saving: the request is held, so the button shows its pending state. The held request is never sent: the page is left
        // by navigation, which cancels it.
        let hold = true;
        await page.route("**/categories/setup", (route) => {
          if (hold && route.request().method() === "POST") return undefined;
          return route.continue();
        });
        await setupButton().click();
        await expect(page.getByRole("button", { name: "Setting up…" })).toBeDisabled();
        await snap(page, viewport, "saving");
        hold = false;
        await page.goto("/categories/setup");

        // Refused as stale: a category added after the page opened. Nothing is set up; the extra category is removed.
        psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${ownerId}', 'expense', 'Shot extra')`);
        try {
          await setupButton().click();
          await expect(page.locator("[data-refusal-message]")).toContainText("Your categories changed after this page opened.");
          await page.locator("[data-refusal-message]").scrollIntoViewIfNeeded();
          await snap(page, viewport, "refused");
        } finally {
          psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Shot extra'`);
        }
        assert.equal(categoryCount(ownerId), 7);
        assertNoProblems();

        // Success last: the setup is applied with the proposal, and the Categories page says so.
        await page.goto("/categories/setup");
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
