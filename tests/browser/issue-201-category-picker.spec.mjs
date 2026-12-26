// Issue #201: the Category picker of Add and Correct transaction, Transactions and the Dashboard in two layers. The fixture
// is synthetic yen, seeded through the local database container (psql) and the owner's own transaction RPC, as in #200.
// Console errors and page errors fail every test. Transactions are immutable, so the seed runs only while the owner has none.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";


const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [["desktop", DESKTOP], ["phone", PHONE]];

// The review shots (#201). Runs only when FAYLO_201_SHOTS names a folder:
// FAYLO_201_SHOTS=<folder> ... --grep "review shots". Each state is captured after its animations finish.
const SHOT_DIR = process.env.FAYLO_201_SHOTS ?? "";

// Waits for the drawer's slide-in (180ms) to finish, so a measurement is taken on the settled layout.
async function settled(page) {
  // A page that is still loading can navigate under the measurement, so the network settles first.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

async function snap(page, viewport, name) {
  await settled(page);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}x${viewport.height}.png`), fullPage: false });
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

function previousMonthKey() {
  const [year, month] = tokyoToday().slice(0, 7).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return date.toISOString().slice(0, 7);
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
// records for yen); a foreign amount without a snapshot stays unconverted.
async function postTransaction(api, token, { kind, categoryId, amount, currency, merchant, snapshot, occurredOn: onDay = null }) {
  const occurredOn = onDay ?? tokyoToday();
  const id = await apiJson(api, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: kind,
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 201 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: tokyoMidnight(occurredOn),
  });
  if (snapshot) {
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
  return id;
}

const MIRROR_EXPENSE = [
  { name: "Housing & Utilities", icon: "house", tint: "blue", budget: 25000, subs: [["Rent", "house", 0, null], ["Water", "droplet", 2100, null], ["Gas", "flame", 3800, null], ["Electricity", "zap", 6400, null], ["Internet", "wifi", 4600, null], ["Phone Bill", "smartphone", 1000, null], ["Other Housing & Utilities", "house", 0, null]] },
  { name: "Lifestyle", icon: "heart", tint: "violet", budget: null, subs: [["Hair & Grooming", "scissors", 2400, 3000], ["Dating", "heart", 0, null], ["Fitness", "dumbbell", 1400, 2500], ["Other Lifestyle", "heart", 0, null]] },
  { name: "Shopping", icon: "bag", tint: "teal", budget: 20000, subs: [["Gifts", "gift", 3200, null], ["Daily Essentials", "package", 4100, null], ["Clothing & Accessories", "shirt", 3600, null], ["Electronics", "monitor", 0, null], ["Personal Care", "bath", 1900, null], ["Household Supplies", "spray-can", 1500, null], ["Other Shopping", "bag", 0, null]] },
  { name: "Food & Drinks", icon: "fork", tint: "green", budget: 50000, subs: [["Groceries & Cooking", "shopping-basket", 21300, 22000], ["Breakfast", "croissant", 1800, null], ["Lunch", "sandwich", 8400, 9000], ["Dinner", "soup", 9700, 12000], ["Drinks & Cafés", "coffee", 3900, 4000], ["Snacks & Convenience Food", "cookie", 1500, 2000], ["Other Food & Drinks", "fork", 1000, null]] },
  { name: "Transport", icon: "train", tint: "blue", budget: null, subs: [["Commuting", "train-front", 6300, 8000], ["Private Transport", "car", 1900, 4000], ["Business Transport", "briefcase", 1600, null], ["Other Transport", "train", 0, null]] },
  { name: "Entertainment", icon: "gamepad", tint: "gold", budget: 15000, subs: [["Tickets & Events", "ticket", 6800, null], ["Games & Top-ups", "dices", 5400, null], ["Sports & Activities", "volleyball", 2600, null], ["Nightlife", "wine", 2400, null], ["Other Entertainment", "gamepad", 0, null]] },
  { name: "Education", icon: "book", tint: "indigo", budget: null, subs: [["Books", "book-open", 2100, null], ["Courses", "graduation-cap", 1500, null], ["Certifications", "badge-check", 0, null], ["Other Education", "book", 0, null]] },
  { name: "Healthcare", icon: "pulse", tint: "green", budget: 10000, subs: [["Medicine", "pill", 1600, null], ["Health Checkups", "stethoscope", 0, null], ["Medical & Dental", "smile", 2500, null], ["Supplements", "flask-conical", 0, null], ["Other Healthcare", "pulse", 0, null]] },
  { name: "Travel", icon: "plane", tint: "clay", budget: 20000, subs: [["Flights", "plane", 0, null], ["Accommodation", "bed-double", 0, null], ["Shopping", "shopping-cart", 0, null], ["Food & Drinks", "utensils-crossed", 1800, null], ["Local Transport", "bus", 1200, null], ["Tickets & Activities", "ticket", 1500, null], ["Other Travel", "plane", 0, null]] },
  { name: "Subscriptions", icon: "card", tint: "sky", budget: 8000, subs: [["AI Tools", "bot", 2000, null], ["Software & Cloud", "cloud", 2400, null], ["Streaming", "tv", 1400, null], ["Other Subscriptions", "card", 0, null]] },
  { name: "Family & Support", icon: "people", tint: "pink", budget: 5000, subs: [["Family Allowance", "hand-coins", 2000, null], ["Family Purchases", "shopping-cart", 500, null], ["Other Support", "people", 0, null]] }
];
const MIRROR_INCOME = [
  { name: "Employment", icon: "briefcase", tint: "green", budget: null, subs: [["Salary", "banknote", 300000, null], ["Bonus", "award", 0, null], ["Allowances", "hand-coins", 12000, null], ["Other Employment", "briefcase", 0, null]] },
  { name: "Side Income", icon: "laptop", tint: "blue", budget: null, subs: [["Freelancing", "laptop", 45000, null], ["Business Income", "store", 0, null], ["Other Side Income", "laptop", 0, null]] },
  { name: "Investment Income", icon: "trend", tint: "teal", budget: null, subs: [["Dividends", "trending-up", 8400, null], ["Interest", "percent", 1200, null], ["Other Investment Income", "trend", 0, null]] },
  { name: "Other Income", icon: "gift", tint: "violet", budget: null, subs: [["Gifts Received", "gift", 10000, null], ["Miscellaneous Income", "ellipsis", 0, null]] }
];

async function seedMirror(ownerId) {
  const month = currentMonthStart();
  psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}'`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IS NOT NULL`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}'`);
  psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) SELECT '${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE user_id = '${ownerId}')`);
  const insert = (kind, name, parentSql, icon, tint) => psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon, tint) VALUES ('${ownerId}', '${kind}', '${name.replace(/'/g, "''")}', ${parentSql}, ${icon ? `'${icon}'` : "NULL"}, ${tint ? `'${tint}'` : "NULL"}) RETURNING id`);
  const budget = (categoryId, amount) => psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${categoryId}', '${month}', ${amount})`);
  // The mockup's monthly budget for this month (¥300,000).
  psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${ownerId}', '${month}', 300000)`);
  const postings = [];
  const byName = {};
  for (const [kind, groups] of [["expense", MIRROR_EXPENSE], ["income", MIRROR_INCOME]]) {
    for (const group of groups) {
      const parentId = insert(kind, group.name, "NULL", group.icon, group.tint);
      byName[group.name] = parentId;
      if (group.budget !== null) budget(parentId, group.budget);
      for (const [name, icon, spent, limit] of group.subs) {
        const subId = insert(kind, name, `'${parentId}'`, icon, null);
        if (limit !== null) budget(subId, limit);
        if (spent > 0) postings.push({ kind, categoryId: subId, amount: String(spent), name });
      }
    }
  }
  const session = await authSession();
  assert.equal(session.user.id, ownerId);
  const api = await playwrightRequest.newContext();
  try {
    for (const posting of postings) {
      await postTransaction(api, session.access_token, { kind: posting.kind, categoryId: posting.categoryId, amount: posting.amount, currency: "JPY", merchant: `Synthetic ${posting.name}`, snapshot: true });
    }
  } finally {
    await api.dispose();
  }
  return {
    food: byName["Food & Drinks"],
    lunch: psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Lunch' AND parent_id = '${byName["Food & Drinks"]}'`),
    dinner: psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Dinner' AND parent_id = '${byName["Food & Drinks"]}'`),
    transport: byName.Transport,
    housing: byName["Housing & Utilities"],
    employment: byName.Employment,
    salary: psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Salary'`)
  };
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

const drawerName = (name) => ({ name, exact: true });
const thisMonth = () => currentMonthStart().slice(0, 7);

// The ids of the seeded fixture, read by name so a re-run (after a failure) finds the same rows.
function fixtureIds(ownerId) {
  const categoryId = (name) => psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${name}' LIMIT 1`);
  const transactionId = (merchant) => psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND merchant = '${merchant}' ORDER BY occurred_on DESC LIMIT 1`);
  return {
    food: categoryId("Food & Drinks"),
    lunch: categoryId("Lunch"),
    entertainment: categoryId("Entertainment"),
    modelKit: categoryId("Model kits"),
    modelKitTransaction: transactionId("Synthetic model kit"),
    lunchTransaction: transactionId("Synthetic Lunch"),
  };
}

test.describe("Category picker, Transactions and Dashboard in two layers", () => {
  let ownerId;
  let ids;

  // Playwright runs this again in a new worker after a failed test, so the seed runs only while the owner has no transactions.
  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    const seeded = psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`) !== "0";
    if (!seeded) {
      const mirror = await seedMirror(ownerId);
      // A subcategory that is archived after it has a transaction, so the correction shows its archived hint (#201).
      const entertainment = psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Entertainment' AND parent_id IS NULL`);
      const modelKit = psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon) VALUES ('${ownerId}', 'expense', 'Model kits', '${entertainment}', 'gamepad') RETURNING id`);
      const api = await playwrightRequest.newContext();
      try {
        await postTransaction(api, session.access_token, { kind: "expense", categoryId: modelKit, amount: "900", currency: "JPY", merchant: "Synthetic model kit", snapshot: true, occurredOn: `${previousMonthKey()}-15` });
        // A foreign amount with no rate: the Dashboard shows its rate as missing (#201 browser 7).
        await postTransaction(api, session.access_token, { kind: "expense", categoryId: mirror.lunch, amount: "12.50", currency: "USD", merchant: "Synthetic lunch abroad", snapshot: false, occurredOn: `${previousMonthKey()}-15` });
      } finally {
        await api.dispose();
      }
      psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${modelKit}'`);
    }
    setSetUp(ownerId, true);
    ids = fixtureIds(ownerId);
  });

  test.describe("review shots", () => {
    test.skip(SHOT_DIR === "", "Set FAYLO_201_SHOTS to a folder to take the review shots");

    for (const [label, viewport] of VIEWPORTS) {
      test.describe(label, () => {
        test.use({ viewport });

        test(`review shots ${label}`, async ({ page }) => {
          test.setTimeout(420000);
          mkdirSync(SHOT_DIR, { recursive: true });
          const assertNoProblems = guardConsole(page);
          const drawer = page.getByRole("dialog", drawerName("Add expense"));
          const field = page.locator("button#transaction-category");
          const filterBox = page.getByRole("combobox", { name: "Filter categories", exact: true });
          const card = (name) => page.getByRole("region", drawerName(name));

          // The picker, opened, filtered, empty and after a choice.
          await page.goto("/transactions?create=expense");
          await expect(drawer).toBeVisible();
          await field.click();
          await expect(filterBox).toBeVisible();
          await snap(page, viewport, "picker");
          await filterBox.fill("lun");
          await snap(page, viewport, "picker-filtered");
          await filterBox.fill("zzz");
          await expect(page.getByText("No category matches “zzz”. Add it from Categories.")).toBeVisible();
          await snap(page, viewport, "picker-empty");
          await filterBox.fill("lun");
          await filterBox.press("Enter");
          await expect(field).toHaveText("Food & Drinks › Lunch");
          await snap(page, viewport, "picker-chosen");

          // Saved without a category: the server's answer under the field.
          await page.goto("/transactions?create=expense");
          await expect(drawer).toBeVisible();
          await page.locator("#transaction-amount").fill("500");
          await page.getByRole("button", { name: "Save transaction", exact: true }).click();
          await expect(page.locator("#transaction-category-error")).toHaveText("Choose an active category.");
          await snap(page, viewport, "picker-error");

          // A correction whose category is archived.
          await page.goto(`/transactions?selected=${ids.modelKitTransaction}&edit=1`);
          await expect(page.locator("#transaction-category-hint")).toHaveText("Entertainment › Model kits is archived. Choose another category.");
          await snap(page, viewport, "picker-archived");

          // Before the setup the native select stays (restored in finally).
          setSetUp(ownerId, false);
          try {
            await page.goto("/transactions?create=expense");
            await expect(page.locator("select#transaction-category")).toBeVisible();
            await snap(page, viewport, "picker-before-setup");
          } finally {
            setSetUp(ownerId, true);
          }

          // Transactions: the Category filter, the rows and one transaction's details.
          await page.goto(`/transactions?period=${thisMonth()}`);
          await page.locator("#filter-btn").click();
          await page.locator("#transaction-category-filter").selectOption(ids.food);
          await snap(page, viewport, "filter-category");
          await page.goto(`/transactions?period=${thisMonth()}`);
          await expect(page.locator(".tx-row").first()).toBeVisible();
          await snap(page, viewport, "transactions-rows");
          await page.goto(`/transactions?period=${thisMonth()}&selected=${ids.lunchTransaction}`);
          await expect(page.locator(".transaction-inspector-facts dd").first()).toHaveText("Food & Drinks › Lunch");
          await snap(page, viewport, "transaction-details");

          // Dashboard: the two cards after the setup, then the missing rate, then before the setup.
          await page.goto("/");
          await expect(card("Spending by category")).toBeVisible();
          await card("Spending by category").scrollIntoViewIfNeeded();
          await snap(page, viewport, "dashboard-cards");
          await settled(page);
          await page.screenshot({ path: path.join(SHOT_DIR, `dashboard-cards-full-${viewport.width}x${viewport.height}.png`), fullPage: true });

          await page.goto(`/?month=${previousMonthKey()}`);
          await expect(card("Spending by category")).toBeVisible();
          await card("Spending by category").scrollIntoViewIfNeeded();
          await snap(page, viewport, "dashboard-missing-rate");

          setSetUp(ownerId, false);
          try {
            await page.goto("/");
            await expect(card("Spending by category")).toBeVisible();
            await card("Spending by category").scrollIntoViewIfNeeded();
            await snap(page, viewport, "dashboard-before-setup");
          } finally {
            setSetUp(ownerId, true);
          }

          assertNoProblems();
        });
      });
    }
  });
});
