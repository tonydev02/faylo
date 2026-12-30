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
import { waitForHydration } from "./hydration.mjs";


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
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`);
const addDrawer = (page) => page.getByRole("dialog", drawerName("Add expense"));
const correctDrawer = (page) => page.getByRole("dialog", drawerName("Correct transaction"));
const field = (page) => page.locator("button#transaction-category");
// The picker's own listbox. Scoped, because the drawer's native selects also have options (role option).
const listbox = (page) => page.getByRole("listbox", drawerName("Category"));
const filterBox = (page) => page.getByRole("combobox", drawerName("Filter categories"));
const region = (page, name) => page.getByRole("region", drawerName(name));
const yen = (amount) => `¥${amount.toLocaleString("en-US")}`;
const spentBy = (name) => MIRROR_EXPENSE.find((parent) => parent.name === name).subs.reduce((sum, sub) => sum + sub[2], 0);
const INDENT = "\u00a0\u00a0\u00a0\u00a0";
const DISCARD = "Discard your unsaved changes and continue?";
// The Categories page's row for one parent, matched exactly (so "Food & Drinks" does not match "Other Food & Drinks").
const categoryRow = (page, name) => page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name").filter({ hasText: new RegExp(`^${escapeRe(name)}$`) }) });
// True when the page has no sideways scroll, so the layout fits the viewport width.
const noSidewaysScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
// A parent's expander on the Categories page.
const expanderFor = (page, name) => page.getByRole("button", { name: new RegExp(`^(Expand|Collapse) ${escapeRe(name)}$`) });

// The ids of the seeded fixture, read by name so a re-run (after a failure) finds the same rows.
function fixtureIds(ownerId) {
  const parentId = (name) => psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${name}' AND parent_id IS NULL`);
  const subId = (parent, name) => psql(`SELECT child.id FROM public.categories AS child JOIN public.categories AS parent ON parent.id = child.parent_id WHERE child.user_id = '${ownerId}' AND parent.name = '${parent}' AND child.name = '${name}'`);
  const transactionId = (merchant) => psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND merchant = '${merchant}' ORDER BY occurred_on DESC LIMIT 1`);
  return {
    food: parentId("Food & Drinks"),
    lunch: subId("Food & Drinks", "Lunch"),
    entertainment: parentId("Entertainment"),
    modelKit: subId("Entertainment", "Model kits"),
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
          // Open again: the chosen option is marked and in view.
          await field.click();
          await expect(filterBox).toBeVisible();
          await expect(page.getByRole("option", { name: "Lunch", exact: true })).toHaveAttribute("aria-selected", "true");
          await snap(page, viewport, "picker-selected");
          await page.keyboard.press("Escape");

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
          await waitForHydration(page.locator("#filter-btn"));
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

  // Tests 1 to 7, 14 and 15 run at both sizes.
  for (const [label, viewport] of VIEWPORTS) {
    test.describe(`both sizes, ${label}`, () => {
      test.use({ viewport });

      test("1 picker: headings, filter, pick and save", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await expect(field(page)).toHaveText("Choose category");
        await expect(field(page)).toHaveAttribute("role", "combobox");
        await expect(page.getByRole("combobox", drawerName("Category"))).toHaveCount(1);
        await expect(page.locator("select#transaction-category")).toHaveCount(0);

        await field(page).click();
        await expect(field(page)).toHaveAttribute("aria-expanded", "true");
        await expect(filterBox(page)).toBeVisible();
        const foodGroup = page.getByRole("group", drawerName("Food & Drinks"));
        await expect(foodGroup).toBeVisible();
        // Travel's own "Food & Drinks" subcategory is the only option with that name; the parent is a heading, not an option.
        await expect(listbox(page).getByRole("option", drawerName("Food & Drinks"))).toHaveCount(1);
        await expect(foodGroup.getByRole("option")).toHaveText(["Breakfast", "Dinner", "Drinks & Cafés", "Groceries & Cooking", "Lunch", "Snacks & Convenience Food", "Other Food & Drinks"]);
        await expect(listbox(page).getByRole("option", drawerName("Model kits"))).toHaveCount(0);

        await filterBox(page).fill("lun");
        await expect(listbox(page).getByRole("option")).toHaveText(["Food & Drinks › Lunch"]);
        await filterBox(page).fill("zzz");
        await expect(page.getByText("No category matches “zzz”. Add it from Categories.", { exact: true })).toBeVisible();
        await filterBox(page).fill("lun");
        await filterBox(page).press("Enter");
        await expect(page.locator(".cp-panel")).toHaveCount(0);
        await expect(field(page)).toHaveText("Food & Drinks › Lunch");
        await expect(field(page)).toBeFocused();
        await expect(addDrawer(page)).toBeVisible();

        await page.locator("#transaction-amount").fill("700");
        await page.locator("#transaction-date").fill(`${previousMonthKey()}-16`);
        await page.locator("#transaction-merchant").fill("Picker lunch");
        await page.getByRole("button", drawerName("Save transaction")).click();
        await expect(page.locator(".transaction-inspector-facts dd").first()).toHaveText("Food & Drinks › Lunch");
        assertNoProblems();
      });

      test("2 keyboard and the discard prompt", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const dialogs = [];
        page.on("dialog", (dialog) => {
          // A changed drawer also asks the browser before the page leaves (beforeunload): accept that one; the discard question is recorded.
          if (dialog.type() === "beforeunload") {
            void dialog.accept();
            return;
          }
          dialogs.push(dialog.message());
          void dialog.dismiss();
        });

        // Typing in the filter is not a change: Cancel closes without a prompt.
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await field(page).focus();
        await page.keyboard.press("ArrowDown");
        await expect(filterBox(page)).toBeFocused();
        await page.keyboard.type("lun");
        await page.keyboard.press("Escape");
        await expect(page.locator(".cp-panel")).toHaveCount(0);
        await expect(addDrawer(page)).toBeVisible();
        await expect(field(page)).toBeFocused();
        await page.getByRole("link", drawerName("Cancel")).click();
        await expect(addDrawer(page)).toBeHidden();
        assert.deepEqual(dialogs, []);

        // A chosen category is a change: Cancel asks first, and a dismissed prompt keeps the drawer open.
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await field(page).focus();
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
        await expect(field(page)).toHaveText("Education › Books");
        await page.getByRole("link", drawerName("Cancel")).click();
        await expect(addDrawer(page)).toBeVisible();
        assert.deepEqual(dialogs, [DISCARD]);

        // Escape closes the panel only; a second Escape closes the drawer (no changes, so no prompt).
        await page.goto("/transactions?create=expense");
        await field(page).click();
        await expect(page.locator(".cp-panel")).toHaveCount(1);
        await page.keyboard.press("Escape");
        await expect(page.locator(".cp-panel")).toHaveCount(0);
        await expect(addDrawer(page)).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(addDrawer(page)).toBeHidden();
        assert.deepEqual(dialogs, [DISCARD]);
        assertNoProblems();
      });

      test("3 no category, and a correction whose category is archived", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await page.locator("#transaction-amount").fill("500");
        await page.getByRole("button", drawerName("Save transaction")).click();
        await expect(page.locator("#transaction-category-error")).toHaveText("Choose an active category.");
        await expect(field(page)).toHaveAttribute("aria-invalid", "true");
        await expect(field(page)).toHaveAttribute("aria-describedby", /transaction-category-error/);
        await expect(field(page)).toBeFocused();

        await page.goto(`/transactions?selected=${ids.modelKitTransaction}&edit=1`);
        await expect(field(page)).toHaveText("Choose category");
        await expect(page.locator("#transaction-category-hint")).toHaveText("Entertainment › Model kits is archived. Choose another category.");
        await field(page).click();
        await filterBox(page).fill("lun");
        await filterBox(page).press("Enter");
        await expect(page.locator("#transaction-category-hint")).toHaveCount(0);
        assertNoProblems();
      });

      test("4 filter: a parent includes its subcategories", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/transactions?period=${thisMonth()}`);
        await waitForHydration(page.locator("#filter-btn"));
        await page.locator("#filter-btn").click();
        const texts = await page.locator("#transaction-category-filter option").allTextContents();
        const start = texts.indexOf("All of Entertainment");
        assert.notEqual(start, -1, "All of Entertainment is an option");
        assert.deepEqual(texts.slice(start, start + 7), ["All of Entertainment", ...["Games & Top-ups", "Nightlife", "Sports & Activities", "Tickets & Events", "Other Entertainment", "Model kits (archived)"].map((name) => `${INDENT}${name}`)]);
        await expect(page.getByText("Choosing a category includes all of its subcategories.", { exact: true })).toBeVisible();
        assert.ok(await page.locator("#transaction-filter-pop").evaluate((element) => element.scrollWidth <= element.clientWidth), "the filter popover has no sideways overflow");

        await page.locator("#transaction-category-filter").selectOption(ids.food);
        await page.getByRole("button", drawerName("Apply filters")).click();
        await expect(page).toHaveURL(new RegExp(`category=${ids.food}`));
        await expect(page.locator(".tx-row")).toHaveCount(7);
        await expect(page.getByRole("button", drawerName("Remove Category: Food & Drinks filter"))).toBeVisible();

        await page.goto(`/transactions?period=${thisMonth()}&category=${ids.lunch}`);
        await expect(page.locator(".tx-row")).toHaveCount(1);
        await expect(page.getByRole("button", drawerName("Remove Category: Food & Drinks › Lunch filter"))).toBeVisible();
        assertNoProblems();
      });

      test("5 rows read Parent › Subcategory on one line", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/transactions?period=${thisMonth()}&category=${ids.lunch}`);
        const row = page.locator(".tx-row").first();
        await expect(row.locator(".tx-sub-cat")).toBeVisible();
        await expect(row.locator(".tx-sub-cat")).toHaveText("Food & Drinks › Lunch");
        const sub = await row.locator(".tx-row-sub").boundingBox();
        assert.ok(sub.height < 24, `the second line is one line high, measured ${sub.height}px`);
        // Lunch has no colour of its own, so its row takes Food & Drinks' green.
        await expect(row.locator(".tx-tile")).toHaveAttribute("data-tint", "green");
        assert.ok(await noSidewaysScroll(page), "no sideways scroll");
        assertNoProblems();
      });

      test("6 Dashboard: parents, top six, agreeing with Categories", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/");
        const spending = region(page, "Spending by category");
        await expect(spending).toBeVisible();
        await expect(spending.locator("li")).toHaveCount(7);
        const spendingNames = ["Food & Drinks", "Housing & Utilities", "Entertainment", "Shopping", "Transport", "Subscriptions"];
        await expect(spending.locator("li a")).toHaveText(spendingNames);
        for (const name of spendingNames) {
          await expect(spending.locator("li", { has: page.getByRole("link", drawerName(name)) })).toContainText(yen(spentBy(name)));
        }
        await expect(spending.locator("li").first()).toContainText("36.30%");
        const other = spending.locator("li").last();
        await expect(other).toContainText("Other");
        await expect(other).toContainText("5 categories");
        await expect(other).toContainText("¥18,500");
        await expect(other.locator("a")).toHaveCount(0);
        const donut = spending.locator('svg[viewBox="0 0 100 100"]');
        await expect(donut.locator("circle")).toHaveCount(8);
        await expect(donut.locator("circle").nth(1)).toHaveAttribute("stroke", "var(--color-tint-green)");
        await expect(spending).toContainText("¥131k");
        await expect(spending).toContainText("Largest category");
        await expect(spending).toContainText("Food & Drinks · 36.30%");
        const more = spending.getByRole("link", drawerName("5 more categories"));
        await expect(more).toHaveText("5 more categories→");
        await expect(more).toHaveAttribute("href", `/categories?month=${thisMonth()}`);
        const moreBox = await more.boundingBox();
        const labelBox = await spending.getByText("Largest category", { exact: true }).boundingBox();
        assert.ok(Math.abs(moreBox.x - labelBox.x) <= 1, `the link starts at the card's left edge (${moreBox.x} and ${labelBox.x})`);

        const budget = region(page, "Budget progress");
        await expect(budget.locator("li a")).toHaveText(["Entertainment", "Food & Drinks", "Transport", "Subscriptions", "Housing & Utilities", "Shopping"]);
        const budgetRow = (name) => budget.locator("li", { has: page.getByRole("link", drawerName(name)) });
        await expect(budgetRow("Entertainment")).toContainText("114.66%");
        await expect(budgetRow("Entertainment")).toContainText("¥17,200 of ¥15,000");
        await expect(budgetRow("Entertainment")).toContainText("Over by ¥2,200");
        await expect(budgetRow("Entertainment")).not.toContainText("left");
        await expect(budgetRow("Food & Drinks")).toContainText("¥2,400 left");
        await expect(budgetRow("Transport")).toContainText("¥9,800 of ¥12,000");
        await expect(budgetRow("Transport")).toContainText("¥2,200 left");
        await expect(budget.getByRole("link", drawerName("4 more budgets"))).toBeVisible();
        assert.ok(await noSidewaysScroll(page), "no sideways scroll");

        await spending.getByRole("link", drawerName("Food & Drinks")).click();
        await expect.poll(() => new URL(page.url()).pathname).toBe("/categories");
        expect(new URL(page.url()).searchParams.get("month")).toBe(thisMonth());
        expect(new URL(page.url()).searchParams.get("open")).toBe(ids.food);
        await expect(expanderFor(page, "Food & Drinks")).toHaveAttribute("aria-expanded", "true");
        await expect(page.getByText("Breakfast", { exact: true })).toBeVisible();
        // The same parent, the same numbers on Categories. Food & Drinks also names Travel's subcategory, which is hidden; the parent is first.
        for (const name of spendingNames) {
          await expect(categoryRow(page, name).first()).toContainText(yen(spentBy(name)));
        }
        await expect(categoryRow(page, "Food & Drinks").first()).toContainText("¥50,000");
        assertNoProblems();
      });

      test("7 Dashboard: a missing rate shows no shares", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/?month=${previousMonthKey()}`);
        const spending = region(page, "Spending by category");
        await expect(spending).toBeVisible();
        const foodRow = spending.locator("li", { has: page.getByRole("link", drawerName("Food & Drinks")) });
        await expect(foodRow).toContainText("Rate missing");
        // The row shows the known part only: every posted JPY row under Food & Drinks in the previous month (the parent and its
        // subcategories, as the row adds them up), so the sum is read at test time. The USD lunch with no rate adds nothing.
        // With no such row, it shows "—".
        const knownJpy = Number(psql(`SELECT COALESCE(sum(amount), 0)::bigint FROM public.transactions WHERE user_id = '${ownerId}' AND status = 'posted' AND category_id IN (SELECT id FROM public.categories WHERE id = '${ids.food}' OR parent_id = '${ids.food}') AND currency_code = 'JPY' AND occurred_on::text LIKE '${previousMonthKey()}-%'`));
        await expect(foodRow).toContainText(knownJpy > 0 ? yen(knownJpy) : "—");
        for (const text of await spending.locator("li").allTextContents()) {
          assert.ok(!text.includes("%"), `no share while a rate is missing: ${text}`);
        }
        await expect(spending.getByText("Largest category", { exact: true }).locator("..")).toContainText("· incomplete");
        await expect(region(page, "Budget progress")).toContainText("No budgets set for this period.");
        assertNoProblems();
      });

      test("14 a press on an empty part of the drawer closes the panel", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await field(page).click();
        await expect(page.locator(".cp-panel")).toHaveCount(1);
        await page.locator(".app-drawer-head h2").click();
        await expect(page.locator(".cp-panel")).toHaveCount(0);
        await expect(addDrawer(page)).toBeVisible();
        assertNoProblems();
      });

      test("15 a correction keeps a saved subcategory", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto(`/transactions?selected=${ids.lunchTransaction}&edit=1`);
        await expect(correctDrawer(page)).toBeVisible();
        await expect(field(page)).toHaveText("Food & Drinks › Lunch");
        await expect(page.locator('input[name="categoryId"]')).toHaveValue(ids.lunch);
        await expect(page.locator("#transaction-category-hint")).toHaveCount(0);
        assertNoProblems();
      });
    });
  }

  test.describe("desktop", () => {
    test.use({ viewport: DESKTOP });

    test("8 the database refuses a parent that gained subcategories", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const transactionCount = () => psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`);
      // A leftover from an earlier failed run would collide with the names, so it is removed first.
      psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Vet'`);
      psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pets' AND parent_id IS NULL`);
      const pets = psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon) VALUES ('${ownerId}', 'expense', 'Pets', NULL, NULL) RETURNING id`);
      try {
        const before = transactionCount();
        // A page opened before the setup still offers top-level categories in its native select (#227).
        setSetUp(ownerId, false);
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await page.locator("select#transaction-category").selectOption(pets);
        await page.locator("#transaction-amount").fill("300");
        // The setup runs and the parent gains a subcategory after the page has read the categories.
        psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon) VALUES ('${ownerId}', 'expense', 'Vet', '${pets}', NULL)`);
        setSetUp(ownerId, true);
        await page.getByRole("button", drawerName("Save transaction")).click();
        await expect(page.locator("#transaction-category-error")).toHaveText("This category now has subcategories. Reload the page, then choose one of them.");
        await expect(page.locator("#transaction-category")).toBeFocused();
        assert.equal(transactionCount(), before, "no transaction was added");

        await page.goto("/transactions?create=expense");
        await field(page).click();
        await expect(page.getByRole("group", drawerName("Pets"))).toBeVisible();
        await expect(page.getByRole("option", drawerName("Vet"))).toBeVisible();
      } finally {
        setSetUp(ownerId, true);
        psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Vet'`);
        psql(`DELETE FROM public.categories WHERE id = '${pets}'`);
      }
      assertNoProblems();
    });

    test("9 before the setup the native select and the flat cards stay", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      setSetUp(ownerId, false);
      try {
        await page.goto("/transactions?create=expense");
        await expect(page.locator("select#transaction-category")).toBeVisible();
        await expect(page.locator("button#transaction-category")).toHaveCount(0);
        await expect(page.locator("select#transaction-category option", { hasText: "Food & Drinks › Lunch" })).toHaveCount(1);

        await page.goto("/");
        const spending = region(page, "Spending by category");
        await expect(spending.locator("li")).toHaveCount(6);
        await expect(spending.locator("li a")).toHaveCount(0);
        await expect(spending.locator('svg[viewBox="0 0 100 100"]')).toBeVisible();
        await expect(spending.getByText("Largest category", { exact: true })).toBeVisible();
        const budget = region(page, "Budget progress");
        await expect(budget.locator("li")).toHaveCount(3);
        await expect(budget.locator("li", { hasText: "Entertainment" })).toContainText("¥2,200 over");
        await expect(budget.locator("li", { hasText: "Food & Drinks" })).toContainText("¥2,400 left");
      } finally {
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });

    test("10 keyboard only: the field, the filter, the list and Tab out", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      await field(page).focus();
      await page.keyboard.press("Space");
      await expect(filterBox(page)).toBeFocused();
      await page.keyboard.type("lun");
      await page.keyboard.press("Enter");
      await expect(field(page)).toHaveText("Food & Drinks › Lunch");
      await expect(field(page)).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(filterBox(page)).toBeFocused();
      const lunch = listbox(page).getByRole("option", drawerName("Lunch"));
      await expect(lunch).toHaveAttribute("aria-selected", "true");
      await expect(filterBox(page)).toHaveAttribute("aria-activedescendant", (await lunch.getAttribute("id")) ?? "");
      await page.keyboard.press("End");
      const lastId = await listbox(page).getByRole("option").last().getAttribute("id");
      await expect(filterBox(page)).toHaveAttribute("aria-activedescendant", lastId ?? "");
      await page.keyboard.press("Home");
      const firstId = await listbox(page).getByRole("option").first().getAttribute("id");
      await expect(filterBox(page)).toHaveAttribute("aria-activedescendant", firstId ?? "");

      await page.keyboard.press("Tab");
      await expect(page.locator(".cp-panel")).toHaveCount(0);
      await expect(page.locator("#transaction-date")).toBeFocused();
      assertNoProblems();
    });

    test("13 one click on Save with the panel open", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      await page.locator("#transaction-amount").fill("500");
      await field(page).click();
      await expect(page.locator(".cp-panel")).toHaveCount(1);
      await page.getByRole("button", drawerName("Save transaction")).click();
      await expect(page.locator(".cp-panel")).toHaveCount(0);
      await expect(page.locator("#transaction-category-error")).toHaveText("Choose an active category.");
      assertNoProblems();
    });

    test("16 a saved correction of an archived category takes a new one", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const session = await authSession();
      // A second archived subcategory, with one transaction posted while it was active (the database refuses archived categories).
      let puzzles = psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Puzzles'`);
      if (puzzles === "") {
        puzzles = psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon) VALUES ('${ownerId}', 'expense', 'Puzzles', '${ids.entertainment}', NULL) RETURNING id`);
        const api = await playwrightRequest.newContext();
        try {
          await postTransaction(api, session.access_token, { kind: "expense", categoryId: puzzles, amount: "300", currency: "JPY", merchant: "Synthetic Puzzles", snapshot: true, occurredOn: `${previousMonthKey()}-14` });
        } finally {
          await api.dispose();
        }
        psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${puzzles}'`);
      }
      const puzzlesTransaction = psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND merchant = 'Synthetic Puzzles' ORDER BY occurred_on DESC LIMIT 1`);

      await page.goto(`/transactions?selected=${puzzlesTransaction}&edit=1`);
      await expect(correctDrawer(page)).toBeVisible();
      await expect(field(page)).toHaveText("Choose category");
      await expect(page.locator("#transaction-category-hint")).toHaveText("Entertainment › Puzzles is archived. Choose another category.");
      await expect(page.locator('input[name="categoryId"]')).toHaveValue("");
      await field(page).click();
      await filterBox(page).fill("lun");
      await filterBox(page).press("Enter");
      await page.locator("#correction-reason").fill("Synthetic correction for the test");
      await page.getByRole("button", drawerName("Save correction")).click();
      await expect(page.locator(".transaction-inspector-facts dd").first()).toHaveText("Food & Drinks › Lunch");
      assertNoProblems();
    });
  });

  test.describe("phone", () => {
    test.use({ viewport: PHONE });

    test("9b before the setup the flat legend never breaks inside a word (390, #219)", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      setSetUp(ownerId, false);
      try {
        await page.goto("/");
        const labels = region(page, "Spending by category").locator("li span.break-words");
        await expect(labels.first()).toBeVisible();
        const words = await labels.evaluateAll((nodes) => nodes.flatMap((node) => {
          const textNode = node.firstChild;
          return [...textNode.data.matchAll(/\S+/g)].map((match) => {
            const range = document.createRange();
            range.setStart(textNode, match.index);
            range.setEnd(textNode, match.index + match[0].length);
            return { word: match[0], lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size };
          });
        }));
        assert.ok(words.some(({ word }) => word.length >= 12), "the list has a long word to check");
        assert.deepEqual(words.filter(({ lines }) => lines > 1), []);
      } finally {
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });
  });

  test.describe("phone", () => {
    test.use({ viewport: PHONE });

    test("11 Escape closes only the panel", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      const url = page.url();
      await field(page).click();
      await expect(page.locator(".cp-panel")).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(page.locator(".cp-panel")).toHaveCount(0);
      await expect(addDrawer(page)).toBeVisible();
      await expect(field(page)).toBeFocused();
      assert.equal(page.url(), url);
      assertNoProblems();
    });

    test("17 the panel clears the pinned row, 44px targets, no page jump", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      await settled(page);
      const before = await page.evaluate(() => window.scrollY);
      await field(page).click();
      await expect(page.locator(".cp-panel")).toBeVisible();
      assert.equal(await page.evaluate(() => window.scrollY), before, "the page did not jump");
      const edges = await page.evaluate(() => ({
        panelBottom: document.querySelector(".cp-panel")?.getBoundingClientRect().bottom ?? null,
        actionsTop: document.querySelector(".transaction-drawer-actions")?.getBoundingClientRect().top ?? null,
      }));
      assert.ok(edges.panelBottom !== null && edges.actionsTop !== null, "the panel and the pinned action row are on the page");
      assert.ok(edges.panelBottom <= edges.actionsTop, "the panel ends above the pinned action row");
      const option = await page.locator(".cp-option").first().boundingBox();
      assert.ok(option.height >= 44, `an option is at least 44px high, measured ${option.height}px`);
      const mint = await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.style.color = "var(--color-mint)";
        document.body.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      });
      assert.equal(await field(page).evaluate((element) => getComputedStyle(element).borderTopColor), mint, "the open field has the mint border");

      await filterBox(page).fill("snacks");
      await filterBox(page).press("Enter");
      await expect(field(page)).toHaveText("Food & Drinks › Snacks & Convenience Food");
      const fieldBox = await field(page).boundingBox();
      assert.ok(Math.abs(fieldBox.height - 44) <= 1, `the field stays 44px high, measured ${fieldBox.height}px`);
      const sideways = await page.locator(".app-drawer-body").evaluate((element) => element.scrollWidth > element.clientWidth);
      assert.equal(sideways, false, "the drawer body has no sideways scroll");
      assertNoProblems();
    });
  });

  test.describe("touch phone", () => {
    test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

    test("12 touch: the filter does not take focus on open, a tap on it does", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      const coarse = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
      assert.equal(coarse, true, "the touch project has a coarse pointer");
      await field(page).tap();
      await expect(page.locator(".cp-panel")).toBeVisible();
      await expect(filterBox(page)).not.toBeFocused();
      await filterBox(page).tap();
      await expect(filterBox(page)).toBeFocused();
      assert.equal(await filterBox(page).evaluate((element) => getComputedStyle(element).fontSize), "16px");
      assertNoProblems();
    });
  });
});
