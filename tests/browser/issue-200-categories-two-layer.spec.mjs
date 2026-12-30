import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// Issue #200: the two-layer Categories page. Parents are collapsed by default; the far-left expander is the only expander;
// the rest of a row opens its drawer. The fixture is synthetic yen, seeded through the local database container (psql) and
// the owner's own transaction RPC, so every expected figure below is written out here. Console errors and page errors fail
// every test. Transactions are immutable in the database, so the categories they use are never deleted once they exist:
// the not-set-up describe runs first (no transactions yet), and the main describe seeds once and restores what it changes.

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [["desktop", DESKTOP], ["phone", PHONE]];
const FOOD = "Food & Drinks";
const HOUSING = "Housing & Utilities";
const TRANSPORT = "Transport";
const EMPLOYMENT = "Employment";
const PARENTS = Array.from({ length: 11 }, (_, index) => `Parent ${String(index + 1).padStart(2, "0")}`);

// The review shots (#200 round 3). Runs only when FAYLO_200_SHOTS names a folder, one viewport per run:
// FAYLO_200_SHOTS=<folder> ... --grep "review shots desktop". Each state is captured after its animations finish.
const SHOT_DIR = process.env.FAYLO_200_SHOTS ?? "";

// Waits for the drawer's slide-in (180ms) to finish, so a measurement is taken on the settled layout.
async function settled(page) {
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
    p_note: "Synthetic Issue 200 browser fixture; not real financial data.",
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

// The owner's categories. Parents are collapsed by default. Food & Drinks has its own budget and an archived Snacks with a
// budget; Housing has no budget; Transport has no budget of its own, so it shows the sum of Train's; Employment is income.
// Eleven more expense parents, each with one subcategory, make the eleven-parent save (T3). Flat: no subcategories.
function seedCategories(ownerId, { flat = false } = {}) {
  const month = currentMonthStart();
  psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}'`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IS NOT NULL`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}'`);
  psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  const insert = (kind, name, parentSql, icon, tint) => psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon, tint) VALUES ('${ownerId}', '${kind}', '${name}', ${parentSql}, ${icon ? `'${icon}'` : "NULL"}, ${tint ? `'${tint}'` : "NULL"}) RETURNING id`);
  const ids = {};
  ids.food = insert("expense", FOOD, "NULL", "fork", "green");
  ids.lunch = insert("expense", "Lunch", `'${ids.food}'`, "cup", null);
  ids.dinner = insert("expense", "Dinner", `'${ids.food}'`, "fork", null);
  ids.otherFood = insert("expense", `Other ${FOOD}`, `'${ids.food}'`, "fork", null);
  ids.snacks = insert("expense", "Snacks", `'${ids.food}'`, "basket", null);
  ids.housing = insert("expense", HOUSING, "NULL", "house", "blue");
  ids.rent = insert("expense", "Rent payment", `'${ids.housing}'`, "house", null);
  ids.otherHousing = insert("expense", `Other ${HOUSING}`, `'${ids.housing}'`, "house", null);
  ids.rentParent = insert("expense", "Rent", "NULL", null, null);
  ids.transport = insert("expense", TRANSPORT, "NULL", null, "sky");
  ids.train = insert("expense", "Train", `'${ids.transport}'`, "train", null);
  ids.otherTransport = insert("expense", `Other ${TRANSPORT}`, `'${ids.transport}'`, "train", null);
  ids.employment = insert("income", EMPLOYMENT, "NULL", "briefcase", "green");
  ids.salary = insert("income", "Salary", `'${ids.employment}'`, "wallet", null);
  ids.parents = PARENTS.map((name) => ({ name, id: insert("expense", name, "NULL", "tag", null) }));
  for (const parent of ids.parents) insert("expense", `Item ${parent.name.slice(-2)}`, `'${parent.id}'`, "tag", null);
  if (flat) {
    psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IS NOT NULL`);
    return ids;
  }
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.food}', '${month}', 50000), ('${ownerId}', '${ids.lunch}', '${month}', 9000), ('${ownerId}', '${ids.dinner}', '${month}', 12000), ('${ownerId}', '${ids.snacks}', '${month}', 2000), ('${ownerId}', '${ids.train}', '${month}', 6000)`);
  return ids;
}

// The owner's categories by name (the ids a later run needs once the transactions exist).
function idsFromDatabase(ownerId) {
  const byName = new Map(psql(`SELECT name, id FROM public.categories WHERE user_id = '${ownerId}'`).split("\n").filter(Boolean).map((row) => row.split("|")));
  const get = (name) => {
    assert.ok(byName.has(name), `the seeded category ${name} exists`);
    return byName.get(name);
  };
  return {
    food: get(FOOD),
    lunch: get("Lunch"),
    dinner: get("Dinner"),
    otherFood: get(`Other ${FOOD}`),
    snacks: get("Snacks"),
    housing: get(HOUSING),
    rent: get("Rent payment"),
    otherHousing: get(`Other ${HOUSING}`),
    rentParent: get("Rent"),
    transport: get(TRANSPORT),
    train: get("Train"),
    otherTransport: get(`Other ${TRANSPORT}`),
    employment: get(EMPLOYMENT),
    salary: get("Salary"),
    parents: PARENTS.map((name) => ({ name, id: get(name) })),
  };
}

// Undoes what a test changes, so the next test starts from the seeded state. Categories are never deleted here: transactions
// reference them. Tests that add a category use names of their own, and those are removed here.
function restoreBaseline(ownerId, ids) {
  psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.transport}'`);
  psql(`UPDATE public.categories SET parent_id = '${ids.food}', name = 'Lunch', tint = NULL WHERE id = '${ids.lunch}'`);
  psql(`UPDATE public.categories SET name = '${PARENTS[0]}' WHERE id = '${ids.parents[0].id}'`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IN (SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name LIKE 'Pets %')`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND name LIKE 'Pets %'`);
}

// The period's spending: Lunch 8,400 and a dollar amount with no rate (its row shows the note under the amount), Dinner over
// its budget, the archived Snacks, Rent, Train 2,000 and Salary.
async function seedTransactions(ownerId, ids) {
  // A transaction with no payment method must fall on or after an account's opening date (the posting rule), so the owner
  // gets one synthetic cash account opened a year back.
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) SELECT '${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE user_id = '${ownerId}')`);
  const session = await authSession();
  assert.equal(session.user.id, ownerId);
  const token = session.access_token;
  const api = await playwrightRequest.newContext();
  try {
    await postTransaction(api, token, { kind: "expense", categoryId: ids.lunch, amount: "8400", currency: "JPY", merchant: "Synthetic lunch", snapshot: true });
    // The review shots leave out the unconverted dollar amount, so their rows show no "rate missing" line (#200 round 4).
    if (!process.env.FAYLO_200_SHOTS) await postTransaction(api, token, { kind: "expense", categoryId: ids.lunch, amount: "12.50", currency: "USD", merchant: "Synthetic lunch abroad", snapshot: false });
    await postTransaction(api, token, { kind: "expense", categoryId: ids.dinner, amount: "13000", currency: "JPY", merchant: "Synthetic dinner", snapshot: true });
    await postTransaction(api, token, { kind: "expense", categoryId: ids.snacks, amount: "1500", currency: "JPY", merchant: "Synthetic snacks", snapshot: true });
    await postTransaction(api, token, { kind: "expense", categoryId: ids.rent, amount: "80000", currency: "JPY", merchant: "Synthetic rent", snapshot: true });
    await postTransaction(api, token, { kind: "expense", categoryId: ids.train, amount: "2000", currency: "JPY", merchant: "Synthetic train", snapshot: true });
    await postTransaction(api, token, { kind: "income", categoryId: ids.salary, amount: "412000", currency: "JPY", merchant: "Synthetic salary", snapshot: true });
    // Last month's train fare: it gives the period control a previous period to move to (#200 round 4 period test).
    await postTransaction(api, token, { kind: "expense", categoryId: ids.train, amount: "1000", currency: "JPY", merchant: "Synthetic train last month", snapshot: true, occurredOn: `${previousMonthKey()}-15` });
    // Archived after its spending: an archived category takes no new transaction.
    psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${ids.snacks}'`);
  } finally {
    await api.dispose();
  }
}

// Review shots only (FAYLO_200_SHOTS): the mockup's own categories, budgets and amounts for this month (artifacts/categories-two-layer),
// so each built screen can be set beside its mockup shot (#200 round 4, 2.3). Rows are [name, icon, spent, budget]. The normal
// tests keep their own seed.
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

async function openCategories(page, query = "") {
  await page.goto(`/categories${query}`);
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
  await waitForHydration(page.getByRole("heading", { name: "Categories", exact: true }));
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`);

// The name of one row, matched exactly (so "Food & Drinks" does not match "Other Food & Drinks"), and the row's link.
function nameCell(page, name) {
  return page.locator(".cat-row-name").filter({ hasText: new RegExp(`^${escapeRe(name)}$`) });
}

function rowLink(page, name) {
  return page.locator(".cat-row-open").filter({ has: nameCell(page, name) });
}

function expanderFor(page, name) {
  return page.getByRole("button", { name: new RegExp(`^(Expand|Collapse) ${escapeRe(name)}$`) });
}

// The names of the subcategories that are shown (a closed parent's list stays in the DOM, hidden).
function shownSubNames(page) {
  return page.locator(".cat-subs:not([hidden]) .cat-row-name");
}

// The left and right edges of a row's columns (the layout tests compare them before and after a drawer).
async function rowEdges(page, name) {
  return rowLink(page, name).evaluate((link) => {
    const edge = (selector) => {
      const box = link.querySelector(selector)?.getBoundingClientRect();
      return box ? { left: Math.round(box.left), right: Math.round(box.right) } : null;
    };
    return { spent: edge(".cat-row-spent"), budget: edge(".cat-row-budget"), usage: edge(".cat-row-usage") };
  });
}

// One worker runs the tests in file order; they share state, so they are not parallel. A failure does not skip the rest.

// Before the one-time setup (#198) the list is flat. This runs first, before any transaction exists, because the flat seed
// deletes subcategories.
test.describe("Categories two layers before the one-time setup", () => {
  let ownerId;

  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    seedCategories(ownerId, { flat: true });
    setSetUp(ownerId, false);
  });

  for (const [label, viewport] of VIEWPORTS) {
    test.describe(label, () => {
      test.use({ viewport });

      test("a quiet line says subcategories come later, the list has no expander, and every row has a separator except the last", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        await expect(page.getByText("Subcategories are available once your categories are set up.")).toBeVisible();
        // The shell's "Collapse sidebar" button shares the wording, so the check is on the list's own expander class.
        await expect(page.locator(".cat-expander")).toHaveCount(0);
        const borders = await page.locator(".cat-rows > li > .cat-row").evaluateAll((rows) => rows.map((row) => getComputedStyle(row).borderBottomWidth));
        assert.ok(borders.length > 2, "the flat seed lists several parents");
        expect(borders.slice(0, -1).every((width) => width === "1px")).toBe(true);
        expect(borders.at(-1)).toBe("0px");
        assertNoProblems();
      });

      test("before the setup, Add category offers no Subcategory choice and no Under field", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, "?create=category");
        const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
        await expect(drawer).toBeVisible();
        await expect(drawer.getByRole("radio", { name: "Subcategory", exact: true })).toHaveCount(0);
        await expect(drawer.getByLabel("Under")).toHaveCount(0);
        assertNoProblems();
      });

      // Review shot (FAYLO_200_SHOTS): the Categories page before the owner has run the one-time setup.
      test("review shot not-set-up", async ({ page }) => {
        test.skip(SHOT_DIR === "", "review shots only");
        await openCategories(page);
        await snap(page, viewport, "not-set-up");
      });
    });
  }
});

// The main describe seeds once, before its first test: the categories, then the period's spending.
test.describe("Categories two layers", () => {
  let ownerId;
  let ids;

  // Playwright runs this again in a new worker after a failed test, so the seed runs only while the owner has no transactions.
  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    const seeded = psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`) !== "0";
    if (seeded) {
      ids = idsFromDatabase(ownerId);
      restoreBaseline(ownerId, ids);
    } else {
      ids = seedCategories(ownerId);
      await seedTransactions(ownerId, ids);
    }
    setSetUp(ownerId, true);
  });

  for (const [label, viewport] of VIEWPORTS) {
    test.describe(label, () => {
      test.use({ viewport });

      test("parents are collapsed by default, and the far-left expander is the only expander", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "false");
        await expect(nameCell(page, "Lunch")).toBeHidden();
        // The rest of the row opens the drawer and does not expand the parent.
        await rowLink(page, FOOD).click();
        await expect(page).toHaveURL(/selected=/);
        await expect(page.getByRole("dialog", { name: FOOD, exact: true })).toBeVisible();
        assertNoProblems();
      });

      test("one expander opens its subcategories, Expand all opens every parent, and Collapse all closes them", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        await expanderFor(page, FOOD).click();
        await expect(page).toHaveURL(new RegExp(`open=${ids.food}`));
        await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "true");
        await expect(nameCell(page, "Lunch")).toBeVisible();
        await expect(nameCell(page, "Rent payment")).toBeHidden();
        await page.getByRole("link", { name: "Expand all", exact: true }).click();
        await expect(nameCell(page, "Rent payment")).toBeVisible();
        await page.getByRole("link", { name: "Collapse all", exact: true }).click();
        await expect(nameCell(page, "Rent payment")).toBeHidden();
        assertNoProblems();
      });

      test("the list columns do not move when a parent expands or a drawer opens, and the page width stays the same", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        const foodBefore = await rowEdges(page, FOOD);
        const housingBefore = await rowEdges(page, HOUSING);
        const widthBefore = await page.evaluate(() => document.documentElement.scrollWidth);
        await expanderFor(page, FOOD).click();
        await expect(nameCell(page, "Lunch")).toBeVisible();
        expect(await rowEdges(page, FOOD)).toEqual(foodBefore);
        expect(await rowEdges(page, HOUSING)).toEqual(housingBefore);
        await rowLink(page, HOUSING).click();
        await expect(page.getByRole("dialog", { name: HOUSING, exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(widthBefore);
        expect(await rowEdges(page, FOOD)).toEqual(foodBefore);
        assertNoProblems();
      });

      test("the expanded state survives a drawer, a close and a period change", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        await expanderFor(page, FOOD).click();
        await expect(page).toHaveURL(new RegExp(`open=${ids.food}`));
        await rowLink(page, "Lunch").click();
        await expect(page.getByRole("dialog", { name: "Lunch", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Close", exact: true }).click();
        await expect(nameCell(page, "Lunch")).toBeVisible();
        // The period control moves to last month; the open list must come with it.
        const before = new URL(page.url()).searchParams.get("month");
        await page.getByRole("link", { name: "Previous period" }).click();
        await expect(page).toHaveURL(new RegExp(`month=${previousMonthKey()}`));
        const after = new URL(page.url()).searchParams;
        expect(after.get("month")).not.toBe(before);
        expect(after.get("open")?.split(",")).toContain(ids.food);
        await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "true");
        assertNoProblems();
      });

      // Opened by a click, so the drawer mounts in the browser; Transport is not the first parent in the Move select.
      test("an untouched subcategory of a later parent closes without a discard prompt", async ({ page }) => {
        await openCategories(page, `?open=${ids.transport}`);
        const messages = [];
        page.on("dialog", (prompt) => {
          messages.push(prompt.message());
          void prompt.accept();
        });
        await rowLink(page, "Train").click();
        const drawer = page.getByRole("dialog", { name: "Train", exact: true });
        await expect(drawer).toBeVisible();
        await drawer.getByRole("button", { name: "Close", exact: true }).click();
        await expect(drawer).toBeHidden();
        expect(messages).toEqual([]);
      });

      test("the parent drawer shows the subcategory line and Category transactions with the period", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
        await expect(drawer).toBeVisible();
        await expect(drawer.getByText("3 subcategories · ¥23,000 budgeted across them")).toBeVisible();
        const link = drawer.getByRole("link", { name: /Category transactions/ });
        await expect(link).toHaveAttribute("href", new RegExp(`/transactions\\?category=${ids.food}&period=\\d{4}-\\d{2}$`));
        assertNoProblems();
      });

      test("the subcategory drawer offers Move to another category in its settings", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Category settings" }).click();
        await expect(drawer.getByLabel("Move to another category")).toBeVisible();
        assertNoProblems();
      });

      test("a parent budget below its subcategories is refused with the real numbers on the field", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
        await drawer.getByRole("button", { name: "Edit budget" }).click();
        const field = drawer.getByLabel("Monthly limit · JPY").first();
        await field.fill("15,000");
        await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
        await expect(drawer.getByRole("alert")).toContainText("Food & Drinks has ¥23,000 in subcategory budgets. Set at least ¥23,000, or lower a subcategory first.");
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("15,000");
        assertNoProblems();
      });

      test("a refused budget keeps the other parents open, and the review link lands on the parent's expander with no dialog", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?open=${ids.housing}`);
        await rowLink(page, FOOD).click();
        const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
        await drawer.getByRole("button", { name: "Edit budget" }).click();
        await drawer.getByLabel("Monthly limit · JPY").first().fill("15,000");
        await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
        await drawer.getByRole("link", { name: "Review subcategory budgets", exact: true }).click();
        await expect(page.getByRole("dialog", { name: FOOD, exact: true })).toHaveCount(0);
        await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "true");
        await expect(expanderFor(page, HOUSING)).toHaveAttribute("aria-expanded", "true");
        await expect(expanderFor(page, FOOD)).toBeFocused();
        assertNoProblems();
      });

      test("a subcategory that takes the sum over its parent is refused with the real numbers, and the link opens the parent", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Edit budget" }).click();
        const field = drawer.getByLabel("Monthly limit · JPY").first();
        await field.fill("40,000");
        await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
        // Lunch 40,000 + Dinner 12,000 + archived Snacks 2,000 = 54,000, which is 4,000 over the parent's 50,000.
        await expect(drawer.getByRole("alert")).toHaveText("Food & Drinks’ subcategory budgets would add up to ¥54,000, more than its ¥50,000 budget. Lower another subcategory by ¥4,000, or raise Food & Drinks’ budget to ¥54,000 first.");
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("40,000");
        await drawer.getByRole("link", { name: "Open Food & Drinks", exact: true }).click();
        await expect(page.getByRole("dialog", { name: FOOD, exact: true })).toBeVisible();
        assertNoProblems();
      });

      test("the budget form focuses its field, Cancel returns focus to its button, and an empty amount is a field error", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
        const edit = drawer.getByRole("button", { name: "Edit budget", exact: true });
        await edit.click();
        const field = drawer.getByLabel("Monthly limit · JPY").first();
        await expect(field).toBeFocused();
        await expect(edit).toBeHidden();
        await drawer.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(edit).toBeVisible();
        await expect(edit).toBeFocused();
        await edit.click();
        await drawer.getByLabel("Monthly limit · JPY").first().fill("");
        await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
        await expect(drawer.getByRole("alert")).toContainText("Enter a non-negative whole-yen budget.");
        await expect(drawer.getByLabel("Monthly limit · JPY").first()).toHaveAttribute("aria-invalid", "true");
        await expect(drawer.getByLabel("Monthly limit · JPY").first()).toBeFocused();
        assertNoProblems();
      });

      test("a subcategory is added under a parent, and a name already used there is refused on its field", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?create=category&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
        await expect(drawer.getByRole("radio", { name: "Subcategory", exact: true })).toHaveAttribute("aria-checked", "true");
        await drawer.getByLabel("Under").selectOption({ label: FOOD });
        await drawer.getByLabel("Name", { exact: true }).fill("lunch");
        await drawer.getByRole("button", { name: "Save", exact: true }).click();
        await expect(drawer.getByRole("alert")).toContainText("already used");
        await expect(drawer.getByLabel("Name", { exact: true })).toBeFocused();
        assertNoProblems();
      });

      test("a refused name keeps the chosen parent in Under, the name and its focus", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?create=category&open=${ids.housing}`);
        const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
        const under = drawer.getByLabel("Under");
        await under.selectOption({ label: HOUSING });
        await drawer.getByLabel("Name", { exact: true }).fill("rent payment");
        await drawer.getByRole("button", { name: "Save", exact: true }).click();
        await expect(drawer.getByRole("alert")).toHaveText("This name is already used here. Names ignore capitals.");
        await expect(under).toHaveValue(ids.housing);
        await expect(drawer.getByLabel("Name", { exact: true })).toHaveValue("rent payment");
        await expect(drawer.getByLabel("Name", { exact: true })).toBeFocused();
        assertNoProblems();
      });

      test("a new subcategory starts with the icon of its parent, even when the parent has no stored icon", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?create=category&open=${ids.rentParent}`);
        const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
        await drawer.getByLabel("Under").selectOption({ label: "Rent" });
        await expect(drawer.getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-pressed", "true");
        assertNoProblems();
      });

      test("adding a category creates its Other subcategory with it", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const name = `Pets ${label}`;
        await openCategories(page, "?create=category");
        const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
        await drawer.getByRole("radio", { name: "Category", exact: true }).click();
        await drawer.getByLabel("Name", { exact: true }).fill(name);
        await drawer.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText("Category added.", { exact: true })).toBeVisible();
        await expanderFor(page, name).click();
        await expect(shownSubNames(page)).toHaveText([`Other ${name}`]);
        const counts = psql(`SELECT count(*), count(DISTINCT kind) FROM public.categories WHERE user_id = '${ownerId}' AND (name = '${name}' OR parent_id = (SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${name}' AND parent_id IS NULL))`);
        expect(counts).toBe("2|1");
        assertNoProblems();
      });

      test("the Lunch subcategory moves under Transport: Move is disabled until a change, and the new parent opens", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Category settings" }).click();
        const move = drawer.getByRole("button", { name: "Move", exact: true });
        await expect(move).toBeDisabled();
        await expect(move).toHaveCSS("opacity", "0.6");
        await drawer.getByLabel("Move to another category").selectOption({ label: TRANSPORT });
        await expect(move).toBeEnabled();
        await expect(move).toHaveCSS("opacity", "1");
        await move.click();
        await expect(page.getByText("Subcategory moved. Past months’ totals for both categories change.", { exact: true })).toBeVisible();
        await expect(expanderFor(page, TRANSPORT)).toHaveAttribute("aria-expanded", "true");
        await expect(nameCell(page, "Lunch")).toBeVisible();
        // Put Lunch back under Food for the tests that follow.
        psql(`UPDATE public.categories SET parent_id = '${ids.food}' WHERE id = '${ids.lunch}'`);
        assertNoProblems();
      });

      test("a move refused by the parent's budget names the amount needed, and the field keeps its choice", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const month = currentMonthStart();
        // Transport has its own budget of 6,000 (Train holds 6,000), so Lunch (9,000) cannot join it: 15,000 is needed.
        psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.transport}', '${month}', 6000)`);
        try {
          await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
          const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
          await drawer.getByRole("button", { name: "Category settings" }).click();
          const select = drawer.getByLabel("Move to another category");
          await select.selectOption({ label: TRANSPORT });
          await drawer.getByRole("button", { name: "Move", exact: true }).click();
          await expect(drawer.getByRole("alert")).toContainText("Set at least ¥15,000");
          await expect(select).toBeFocused();
          await expect(select).toHaveValue(ids.transport);
          await openCategories(page, `?open=${ids.food}`);
          await expect(nameCell(page, "Lunch")).toBeVisible();
          await expect(page.locator(".cat-subs:not([hidden])").filter({ has: nameCell(page, "Lunch") })).toHaveCount(1);
        } finally {
          psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.transport}'`);
        }
        assertNoProblems();
      });

      test("a subcategory's name change saves and keeps the list state", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Category settings" }).click();
        await drawer.getByLabel("Name", { exact: true }).fill("Lunch out");
        await drawer.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page.getByText("Category name updated.", { exact: true })).toBeVisible();
        await expect(nameCell(page, "Lunch out")).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`open=${ids.food}`));
        psql(`UPDATE public.categories SET name = 'Lunch' WHERE id = '${ids.lunch}'`);
        assertNoProblems();
      });

      test("the subcategory colour preview changes the header tile before saving, and a discarded pick is not kept", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Category settings" }).click();
        // A subcategory shows its swatches after "Choose a colour" (its default is "Same as Food & Drinks").
        await drawer.getByRole("radio", { name: "Choose a colour", exact: true }).click();
        await drawer.getByRole("radio", { name: "Blue", exact: true }).click();
        await expect(page.locator(".cat-tile-lg").first()).toHaveAttribute("data-tint", "blue");
        // "Same as" puts the parent's colour back on the header tile before saving (#200 round 4, P1).
        await drawer.getByRole("radio", { name: "Same as Food & Drinks", exact: true }).click();
        await expect(page.locator(".cat-tile-lg").first()).toHaveAttribute("data-tint", "green");
        await drawer.getByRole("radio", { name: "Choose a colour", exact: true }).click();
        await drawer.getByRole("radio", { name: "Blue", exact: true }).click();
        await expect(page.locator(".cat-tile-lg").first()).toHaveAttribute("data-tint", "blue");
        page.once("dialog", (dialog) => dialog.accept());
        await drawer.getByRole("button", { name: "Close", exact: true }).click();
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        await expect(page.locator(".cat-tile-lg").first()).toHaveAttribute("data-tint", "green");
        assertNoProblems();
      });

      // Wrap-up S13: each two-option radio group is one tab stop, and an arrow key switches between its options.
      test("Same as and Choose a colour are one tab stop, and an arrow key switches between them", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Category settings" }).click();
        const same = drawer.getByRole("radio", { name: "Same as Food & Drinks", exact: true });
        const choose = drawer.getByRole("radio", { name: "Choose a colour", exact: true });
        await expect(same).toHaveAttribute("aria-checked", "true");
        await expect(same).toHaveAttribute("tabindex", "0");
        await expect(choose).toHaveAttribute("tabindex", "-1");
        await same.focus();
        await page.keyboard.press("ArrowRight");
        await expect(choose).toHaveAttribute("aria-checked", "true");
        await expect(choose).toBeFocused();
        await expect(choose).toHaveAttribute("tabindex", "0");
        await expect(same).toHaveAttribute("tabindex", "-1");
        await page.keyboard.press("ArrowLeft");
        await expect(same).toHaveAttribute("aria-checked", "true");
        await expect(same).toBeFocused();
        assertNoProblems();
      });

      test("What to add is one tab stop, and an arrow key switches between Subcategory and Category", async ({ page }) => {
        await page.goto("/categories?create=category");
        const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
        const subcategory = dialog.getByRole("radio", { name: "Subcategory", exact: true });
        const category = dialog.getByRole("radio", { name: "Category", exact: true });
        await expect(subcategory).toHaveAttribute("aria-checked", "true");
        await expect(subcategory).toHaveAttribute("tabindex", "0");
        await expect(category).toHaveAttribute("tabindex", "-1");
        await subcategory.focus();
        await page.keyboard.press("ArrowDown");
        await expect(category).toHaveAttribute("aria-checked", "true");
        await expect(category).toBeFocused();
        await page.keyboard.press("ArrowUp");
        await expect(subcategory).toHaveAttribute("aria-checked", "true");
        await expect(subcategory).toBeFocused();
      });

      test("an unsaved budget draft asks before Category transactions leaves the page, and a clean form goes to the period's transactions", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
        await drawer.getByRole("button", { name: "Edit budget", exact: true }).click();
        await drawer.getByLabel("Monthly limit · JPY").first().fill("7,000");
        let asked = false;
        page.once("dialog", (dialog) => {
          asked = true;
          dialog.dismiss();
        });
        await drawer.getByRole("link", { name: /Category transactions/ }).click();
        await expect.poll(() => asked).toBe(true);
        await expect(page).toHaveURL(new RegExp(`/categories\\?selected=${ids.lunch}`));
        await expect(drawer.getByLabel("Monthly limit · JPY").first()).toHaveValue("7,000");
        await drawer.getByRole("button", { name: "Cancel", exact: true }).click();
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        await page.getByRole("dialog", { name: FOOD, exact: true }).getByRole("link", { name: /Category transactions/ }).click();
        await expect(page).toHaveURL(new RegExp(`/transactions\\?category=${ids.food}&period=\\d{4}-\\d{2}$`));
        await expect(page.getByText("Synthetic lunch", { exact: true }).first()).toBeVisible();
        await expect(page.getByText("Synthetic dinner", { exact: true }).first()).toBeVisible();
        assertNoProblems();
      });

      test("search finds a subcategory, shows its parent with it, and hides it again when cleared", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        const search = page.getByRole("searchbox", { name: "Search categories" });
        await search.fill("lunch");
        await expect(nameCell(page, "Lunch")).toBeVisible();
        await expect(nameCell(page, "Dinner")).toHaveCount(0);
        await search.fill("");
        await expect(nameCell(page, "Lunch")).toBeHidden();
        assertNoProblems();
      });

      test("the Transport budget is the sum of its subcategories and has no Remove; Food's own budget has one", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.transport}&open=${ids.transport}`);
        const transport = page.getByRole("dialog", { name: TRANSPORT, exact: true });
        await transport.getByRole("button", { name: "Edit budget", exact: true }).click();
        await expect(transport.getByLabel("Monthly limit · JPY").first()).toHaveValue("6,000");
        await expect(transport.getByRole("button", { name: "Remove budget", exact: true })).toHaveCount(0);
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const food = page.getByRole("dialog", { name: FOOD, exact: true });
        await food.getByRole("button", { name: "Edit budget", exact: true }).click();
        await expect(food.getByRole("button", { name: "Remove budget", exact: true })).toHaveCount(1);
        assertNoProblems();
      });

      test("the archive note counts the income parent's subcategories", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.employment}&tab=income&open=${ids.employment}`);
        const drawer = page.getByRole("dialog", { name: EMPLOYMENT, exact: true });
        await drawer.getByRole("button", { name: "Category settings" }).click();
        await expect(drawer.getByText("Archiving this also archives its 1 subcategory.", { exact: false })).toBeVisible();
        await expect(drawer.getByText("0 subcategories", { exact: false })).toHaveCount(0);
        assertNoProblems();
      });

      test("the income tab lists parents with Received in the right-hand column and no budgets, and Expand all opens Employment", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, "?tab=income");
        await expect(page.getByRole("tab", { name: /Income/ })).toHaveAttribute("aria-selected", "true");
        await expect(nameCell(page, EMPLOYMENT)).toBeVisible();
        const head = page.locator(".cat-table-head");
        await expect(head.getByText("Received", { exact: true })).toBeVisible();
        if (label === "desktop") {
          const card = await page.locator(".cat-list-card").boundingBox();
          const received = await head.getByText("Received", { exact: true }).boundingBox();
          const amount = await rowLink(page, EMPLOYMENT).locator(".cat-row-amount").boundingBox();
          expect(Math.abs(received.x + received.width - (amount.x + amount.width))).toBeLessThanOrEqual(4);
          expect(card.x + card.width - (received.x + received.width)).toBeLessThanOrEqual(30);
          await expect(page.locator(".cat-row-budget")).toHaveCount(0);
          await expect(head.getByText("Budget", { exact: true })).toHaveCount(0);
        }
        await page.getByRole("link", { name: "Expand all", exact: true }).click();
        await expect(nameCell(page, "Salary")).toBeVisible();
        assertNoProblems();
      });

      test("a phone row shows its budget as of the amount, from subcategories, and No budget where there is none", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        if (label === "phone") {
          await expect(rowLink(page, TRANSPORT).locator(".cat-row-src-phone")).toHaveText("from subcategories");
          await expect(rowLink(page, TRANSPORT)).toContainText("of ¥6,000");
          await expect(rowLink(page, HOUSING)).toContainText("No budget");
          await expect(page.locator(".cat-row").filter({ hasText: "of No budget" })).toHaveCount(0);
        } else {
          await expect(rowLink(page, HOUSING).locator(".cat-row-budget")).toContainText("No budget");
          await expect(rowLink(page, TRANSPORT).locator(".cat-row-budget .cat-row-src")).toHaveText("from subcategories");
        }
        assertNoProblems();
      });

      test("a subcategory row and its amount note have their own styles, and match the parent's surface", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?open=${ids.food}`);
        const lunch = rowLink(page, "Lunch");
        await expect(lunch.locator(".cat-row-sub")).toBeVisible();
        const noteMinHeight = await lunch.locator(".cat-row-sub").evaluate((node) => getComputedStyle(node).minHeight);
        expect(noteMinHeight).not.toBe("52px");
        const surfaces = await page.evaluate(() => {
          const child = [...document.querySelectorAll(".cat-row-child")].find((item) => item.querySelector(".cat-row-name")?.textContent === "Lunch");
          const parent = [...document.querySelectorAll(".cat-row")].find((item) => item.querySelector(".cat-row-name")?.textContent === "Food & Drinks");
          return {
            child: child ? getComputedStyle(child).backgroundColor : null,
            parent: parent ? getComputedStyle(parent).backgroundColor : null,
          };
        });
        expect(surfaces.child).not.toBeNull();
        expect(surfaces.child).toBe(surfaces.parent);
        assertNoProblems();
      });

      test("the Other catch-all is listed last under its parent", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?open=${ids.food}`);
        const names = await shownSubNames(page).allTextContents();
        expect(names.at(-1)).toBe(`Other ${FOOD}`);
        assertNoProblems();
      });

      test("the last parent's subcategory list has a separator line above it when it is open", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        // Searching for one subcategory leaves one group, so it is the last child of the list and its list is open.
        await page.getByPlaceholder("Search categories").fill("Item 11");
        await expect(page.locator(".cat-rows > li")).toHaveCount(1);
        const subs = page.locator(".cat-rows > li:last-child > .cat-subs");
        await expect(subs).toBeVisible();
        expect(await subs.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe("1px");
        assertNoProblems();
      });

      test("keyboard: Tab from the expander reaches its row, Enter toggles and keeps focus on the expander, Escape returns focus to the row", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page);
        await expanderFor(page, FOOD).focus();
        await page.keyboard.press("Tab");
        await expect(rowLink(page, FOOD)).toBeFocused();
        await expanderFor(page, FOOD).focus();
        await page.keyboard.press("Enter");
        await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "true");
        await expect(expanderFor(page, FOOD)).toBeFocused();
        await rowLink(page, "Lunch").click();
        await expect(page.getByRole("dialog", { name: "Lunch", exact: true })).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name: "Lunch", exact: true })).toHaveCount(0);
        await expect(rowLink(page, "Lunch")).toBeFocused();
        assertNoProblems();
      });

      test("Add category, the budget form and the settings keep their Save button on screen on a phone", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?create=category&open=${ids.food}`);
        const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
        await expect(drawer).toBeVisible();
        await settled(page);
        const addSave = await drawer.getByRole("button", { name: "Save", exact: true }).boundingBox();
        if (label === "phone") expect(addSave.y + addSave.height).toBeLessThanOrEqual(PHONE.height);
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const food = page.getByRole("dialog", { name: FOOD, exact: true });
        await food.getByRole("button", { name: "Edit budget", exact: true }).click();
        await settled(page);
        const budgetSave = await food.getByRole("button", { name: "Save", exact: true }).first().boundingBox();
        if (label === "phone") expect(budgetSave.y + budgetSave.height).toBeLessThanOrEqual(PHONE.height);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const lunch = page.getByRole("dialog", { name: "Lunch", exact: true });
        await lunch.getByRole("button", { name: "Category settings" }).click();
        await settled(page);
        const settingsSave = await lunch.getByRole("button", { name: "Save", exact: true }).boundingBox();
        if (label === "phone") expect(settingsSave.y + settingsSave.height).toBeLessThanOrEqual(PHONE.height);
        assertNoProblems();
      });

      if (label === "desktop") {
        test("a save keeps the list state with eleven parents open", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await openCategories(page);
          await page.getByRole("link", { name: "Expand all", exact: true }).click();
          await expect(nameCell(page, "Item 11")).toBeVisible();
          const before = new URL(page.url()).searchParams;
          const beforeIds = (before.get("open") ?? "").split(",");
          expect(beforeIds.length).toBeGreaterThanOrEqual(11);
          await rowLink(page, "Parent 01").click();
          const drawer = page.getByRole("dialog", { name: "Parent 01", exact: true });
          await drawer.getByRole("button", { name: "Category settings" }).click();
          await drawer.getByLabel("Name", { exact: true }).fill("Parent 01 renamed");
          await drawer.getByRole("button", { name: "Save", exact: true }).click();
          await expect(page).toHaveURL(/categorySaved=1/);
          const after = new URL(page.url()).searchParams;
          expect(after.get("month")).toBe(before.get("month"));
          expect(after.get("selected")).toBe(ids.parents[0].id);
          const afterIds = (after.get("open") ?? "").split(",");
          for (const id of beforeIds) expect(afterIds).toContain(id);
          psql(`UPDATE public.categories SET name = '${PARENTS[0]}' WHERE id = '${ids.parents[0].id}'`);
          assertNoProblems();
        });

        test("Category transactions from the parent drawer goes to the period's transactions with no date chip", async ({ page }) => {
          const assertNoProblems = guardConsole(page);
          await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
          const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
          await drawer.getByRole("link", { name: /Category transactions/ }).click();
          await expect(page).toHaveURL(/\/transactions\?/);
          const params = new URL(page.url()).searchParams;
          expect(params.get("from")).toBeNull();
          expect(params.get("to")).toBeNull();
          // No date chip: no active filter chip reads as a date or a period range.
          const chips = page.getByRole("group", { name: "Active transaction filters" }).locator(".tx-chip");
          await expect(chips.filter({ hasText: /Date|From|To |\d{4}-\d{2}|\d{4}年/ })).toHaveCount(0);
          assertNoProblems();
        });
      }
    });
  }
});

// Round 4 checks (#200): measured on the settled layout (see settled()), at both sizes unless the test says otherwise.
test.describe("Categories two layers round 4", () => {
  let ownerId;
  let ids;

  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    const seeded = psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`) !== "0";
    if (seeded) {
      ids = idsFromDatabase(ownerId);
      restoreBaseline(ownerId, ids);
    } else {
      ids = seedCategories(ownerId);
      await seedTransactions(ownerId, ids);
    }
    setSetUp(ownerId, true);
  });

  const box = async (locator) => {
    const value = await locator.boundingBox();
    expect(value, "the element has a box").toBeTruthy();
    return value;
  };

  for (const [label, viewport] of VIEWPORTS) {
    test.describe(label, () => {
      test.use({ viewport });

      test("P2 pinned action rows sit flush with the bottom of the sheet, with nothing showing below them", async ({ page }) => {
        test.skip(label !== "phone", "the rows are pinned on the phone only");
        const assertNoProblems = guardConsole(page);
        const expectFlush = async (dialog, selector) => {
          await dialog.locator(".app-drawer-body").evaluate((node) => { node.scrollTop = 0; });
          await settled(page);
          const sheet = await box(dialog);
          const row = await box(dialog.locator(selector));
          const sheetBottom = sheet.y + sheet.height;
          expect(Math.abs(row.y + row.height - sheetBottom)).toBeLessThanOrEqual(1);
          // The last visible line of the sheet belongs to the row, so no form content is painted under it.
          const covered = await page.evaluate(([x, y, wanted]) => Boolean(document.elementFromPoint(x, y)?.closest(wanted)), [sheet.x + sheet.width / 2, sheetBottom - 3, selector]);
          expect(covered).toBe(true);
        };
        await openCategories(page, "?create=category");
        await expectFlush(page.getByRole("dialog", { name: "Add category", exact: true }), ".transaction-drawer-actions");
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const lunch = page.getByRole("dialog", { name: "Lunch", exact: true });
        await lunch.getByRole("button", { name: "Category settings" }).click();
        await expectFlush(lunch, ".cat-settings-form .cat-settings-actions");
        // The budget form is short: its row is pinned only on a short phone.
        await page.setViewportSize({ width: 390, height: 560 });
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const food = page.getByRole("dialog", { name: FOOD, exact: true });
        await food.getByRole("button", { name: "Edit budget", exact: true }).click();
        await expectFlush(food, ".cat-budget-actions");
        assertNoProblems();
      });

      test("P3 the settings label sits 6px above its input", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const dialog = page.getByRole("dialog", { name: "Lunch", exact: true });
        await dialog.getByRole("button", { name: "Category settings" }).click();
        await settled(page);
        const label = await box(dialog.locator("label.cat-field-label", { hasText: "Name" }).first());
        const input = await box(dialog.locator(`#category-name-${ids.lunch}`));
        expect(Math.abs(input.y - (label.y + label.height) - 6)).toBeLessThanOrEqual(1);
        assertNoProblems();
      });

      test("P4 text fields are 16px on the phone", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const fontSize = (locator) => locator.evaluate((node) => getComputedStyle(node).fontSize);
        await openCategories(page);
        if (label === "phone") expect(await fontSize(page.getByPlaceholder("Search categories"))).toBe("16px");
        await openCategories(page, "?create=category");
        const add = page.getByRole("dialog", { name: "Add category", exact: true });
        if (label === "phone") expect(await fontSize(add.getByLabel("Name", { exact: true }))).toBe("16px");
        if (label === "phone") expect(await fontSize(add.getByPlaceholder("Search icons"))).toBe("16px");
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const food = page.getByRole("dialog", { name: FOOD, exact: true });
        await food.getByRole("button", { name: "Edit budget", exact: true }).click();
        if (label === "phone") expect(await fontSize(food.locator(".cat-budget-yen input").first())).toBe("16px");
        assertNoProblems();
      });

      test("P6 Under has its chevron, and its text is 15px on the desktop and 16px on the phone", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, "?create=category");
        const add = page.getByRole("dialog", { name: "Add category", exact: true });
        const under = add.locator("#new-category-parent");
        await expect(under).toBeVisible();
        expect(await under.evaluate((node) => getComputedStyle(node).backgroundImage)).not.toBe("none");
        expect(await under.evaluate((node) => getComputedStyle(node).fontSize)).toBe(label === "phone" ? "16px" : "15px");
        expect(await under.evaluate((node) => getComputedStyle(node).paddingLeft)).toBe("14px");
        assertNoProblems();
      });

      test("P7 a refused name in settings stays on its field, marked invalid", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        const dialog = page.getByRole("dialog", { name: "Lunch", exact: true });
        await dialog.getByRole("button", { name: "Category settings" }).click();
        const field = dialog.locator(`#category-name-${ids.lunch}`);
        await field.fill("dinner");
        await dialog.getByRole("button", { name: "Save", exact: true }).first().click();
        const alert = dialog.locator(".cat-field-error");
        await expect(alert).toHaveText("This name is already used here. Names ignore capitals.");
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("dinner");
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(field).toHaveCSS("border-color", "rgb(194, 109, 109)");
        assertNoProblems();
      });

      test("P9 spending and budget are separate blocks, the second with the subcategory line", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        const dialog = page.getByRole("dialog", { name: FOOD, exact: true });
        await expect(dialog.locator(".cat-drawer-block")).toHaveCount(4);
        const second = dialog.locator(".cat-drawer-block").nth(1);
        expect(await second.evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe("1px");
        await expect(second).toContainText("3 subcategories");
        assertNoProblems();
      });

      test("P10 a refused move shows its box under the select, above the history note", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const month = currentMonthStart();
        psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.transport}', '${month}', 6000)`);
        try {
          await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
          const dialog = page.getByRole("dialog", { name: "Lunch", exact: true });
          await dialog.getByRole("button", { name: "Category settings" }).click();
          await dialog.getByLabel("Move to another category").selectOption({ label: TRANSPORT });
          await dialog.getByRole("button", { name: "Move", exact: true }).click();
          const alert = dialog.getByRole("alert");
          await expect(alert).toHaveText("Moving Lunch under Transport would leave Transport’s budget of ¥6,000 below its subcategory budgets of ¥15,000. Set at least ¥15,000, or lower a subcategory first.");
          const select = await box(dialog.getByLabel("Move to another category"));
          const message = await box(alert);
          const note = await box(dialog.getByText("Its whole history moves with it."));
          expect(message.y).toBeGreaterThanOrEqual(select.y + select.height);
          expect(message.y + message.height).toBeLessThanOrEqual(note.y);
        } finally {
          psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.transport}' AND month_start = '${month}'`);
        }
        assertNoProblems();
      });

      test("P5 the refusal link keeps the list where it was", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        test.skip(label !== "desktop", "desktop scroll position");
        await openCategories(page);
        await page.getByRole("link", { name: "Expand all", exact: true }).click();
        await page.evaluate(() => window.scrollTo(0, 400));
        const before = await page.evaluate(() => window.scrollY);
        expect(before).toBeGreaterThan(100);
        await rowLink(page, "Lunch").click();
        const dialog = page.getByRole("dialog", { name: "Lunch", exact: true });
        await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
        await dialog.getByLabel("Monthly limit · JPY").first().fill("40,000");
        await dialog.getByRole("button", { name: "Save", exact: true }).first().click();
        await expect(dialog.getByRole("alert")).toBeVisible();
        await dialog.getByRole("link", { name: /Food & Drinks/ }).click();
        await expect(page.getByRole("dialog", { name: FOOD, exact: true })).toBeVisible();
        const after = await page.evaluate(() => window.scrollY);
        expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
        assertNoProblems();
      });

      test("P8 parent rows are 65px, subcategory rows at least 52px, and Archived starts at the name's left edge", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        test.skip(label !== "desktop", "desktop heights");
        await openCategories(page, `?open=${ids.food}`);
        const parentRow = await box(page.locator(".cat-row", { has: rowLink(page, FOOD) }).first());
        expect(Math.abs(parentRow.height - 65)).toBeLessThanOrEqual(1);
        const childRow = await box(page.locator(".cat-row-child", { has: page.locator(".cat-row-name", { hasText: "Snacks" }) }).first());
        expect(childRow.height).toBeGreaterThanOrEqual(52);
        const archivedLeft = await page.locator(".cat-row-child", { has: page.locator(".cat-row-name", { hasText: "Snacks" }) }).first().locator(".cat-row-context").evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().left;
        });
        const nameLeft = await page.locator(".cat-row-child", { has: page.locator(".cat-row-name", { hasText: "Snacks" }) }).first().locator(".cat-row-name").evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().left;
        });
        expect(Math.abs(archivedLeft - nameLeft)).toBeLessThanOrEqual(1);
        assertNoProblems();
      });

      test("P13 Spent, Budget and Usage line up in the header, a parent row and a subcategory row", async ({ page }) => {
        test.skip(label !== "desktop", "the header row is desktop only");
        const assertNoProblems = guardConsole(page);
        await openCategories(page, `?open=${ids.food}`);
        const head = page.locator(".cat-table-head");
        const spent = await box(head.getByText("Spent", { exact: true }));
        const budget = await box(head.getByText("Budget", { exact: true }));
        const usage = await box(head.getByText("Usage", { exact: true }));
        for (const name of [FOOD, "Lunch"]) {
          const edges = await rowEdges(page, name);
          expect(Math.abs(edges.spent.right - (spent.x + spent.width))).toBeLessThanOrEqual(1);
          expect(Math.abs(edges.budget.right - (budget.x + budget.width))).toBeLessThanOrEqual(1);
          expect(Math.abs(edges.usage.left - usage.x)).toBeLessThanOrEqual(1);
        }
        assertNoProblems();
      });

      test("P11 archiving a parent archives its subcategories too", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        test.skip(label !== "desktop", "one archive run is enough");
        await openCategories(page, "?create=category");
        const add = page.getByRole("dialog", { name: "Add category", exact: true });
        await add.getByRole("radio", { name: "Category", exact: true }).click();
        await add.getByLabel("Name", { exact: true }).fill("Pets archive");
        await add.getByRole("button", { name: "Save", exact: true }).click();
        await expect(page).toHaveURL(/categoryCreated=1/);
        const parentId = psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Pets archive' AND parent_id IS NULL`);
        await openCategories(page, `?selected=${parentId}`);
        const dialog = page.getByRole("dialog", { name: "Pets archive", exact: true });
        await dialog.getByRole("button", { name: "Category settings" }).click();
        await dialog.getByRole("checkbox").first().check();
        page.once("dialog", (confirm) => confirm.accept());
        await dialog.getByRole("button", { name: "Archive category", exact: true }).click();
        await expect(page).toHaveURL(/categoryArchived=1/);
        const archived = psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}' AND (id = '${parentId}' OR parent_id = '${parentId}') AND archived_at IS NOT NULL`);
        expect(archived).toBe("2");
        assertNoProblems();
      });

      test("P12 the phone has no sideways scroll at 320 and 359 wide, in the list and in a colour choice", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        test.skip(label !== "phone", "phone widths only");
        for (const width of [320, 359]) {
          await page.setViewportSize({ width, height: 700 });
          await openCategories(page);
          await page.getByRole("link", { name: "Expand all", exact: true }).click();
          await expect(page.getByRole("link", { name: "Collapse all", exact: true })).toBeVisible();
          const overflow = () => page.evaluate(() => {
            const body = document.querySelector(".app-drawer-body");
            const wide = body ? Array.from(body.querySelectorAll("*")).filter((node) => node.getBoundingClientRect().right > body.getBoundingClientRect().right + 1).slice(0, 3).map((node) => `${node.tagName}.${String(node.className)}`) : [];
            return [document.documentElement.scrollWidth <= document.documentElement.clientWidth, body ? body.scrollWidth <= body.clientWidth : true, wide];
          });
          const result = await overflow();
          expect(result.slice(0, 2), `wider than the sheet: ${result[2].join(" | ")}`).toEqual([true, true]);
          await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
          const dialog = page.getByRole("dialog", { name: "Lunch", exact: true });
          await dialog.getByRole("button", { name: "Category settings" }).click();
          await dialog.getByRole("radio", { name: "Choose a colour", exact: true }).click();
          const second = await overflow();
          expect(second.slice(0, 2), `wider than the sheet: ${second[2].join(" | ")}`).toEqual([true, true]);
        }
        assertNoProblems();
      });
    });
  }
});

// The one review state with a rate-missing line: a dollar amount with no rate. Its own describe, so its owner is fresh (a posted
// transaction cannot be removed) and it can run alone with --grep "review shot rate-missing".
test.describe("Categories two layers review shot rate-missing", () => {
  test.skip(SHOT_DIR === "", "Set FAYLO_200_SHOTS to a folder to take the review shots");
  test.use({ viewport: DESKTOP });

  test("review shot rate-missing desktop", async ({ page }) => {
    const assertNoProblems = guardConsole(page);
    const session = await authSession();
    const ids = await seedMirror(session.user.id);
    setSetUp(session.user.id, true);
    const api = await playwrightRequest.newContext();
    try {
      await postTransaction(api, session.access_token, { kind: "expense", categoryId: ids.lunch, amount: "12.50", currency: "USD", merchant: "Synthetic lunch abroad", snapshot: false });
    } finally {
      await api.dispose();
    }
    await openCategories(page);
    await snap(page, DESKTOP, "categories-rate-missing");
    assertNoProblems();
  });
});

test.describe("Categories two layers review shots", () => {
  test.skip(SHOT_DIR === "", "Set FAYLO_200_SHOTS to a folder to take the review shots");
  let ownerId;
  let ids;

  test.beforeAll(async () => {
    mkdirSync(SHOT_DIR, { recursive: true });
    const session = await authSession();
    ownerId = session.user.id;
    ids = await seedMirror(ownerId);
    setSetUp(ownerId, true);
  });

  for (const [label, viewport] of VIEWPORTS) {
    test.describe(label, () => {
      test.use({ viewport });

      test(`review shots ${label}`, async ({ page }) => {
        test.setTimeout(420000);
        const assertNoProblems = guardConsole(page);
        const drawerNamed = (name) => page.getByRole("dialog", { name, exact: true });
        // Full-page shots take the whole list; the scrolled shots move the open drawer to its foot.
        const snapFull = async (name) => {
          await settled(page);
          await page.screenshot({ path: path.join(SHOT_DIR, `${name}-full-${viewport.width}x${viewport.height}.png`), fullPage: true });
        };
        const snapScrolled = async (name) => {
          await page.locator(".app-drawer-body").last().evaluate((node) => { node.scrollTop = node.scrollHeight; });
          await snap(page, viewport, `${name}-scrolled`);
        };

        await openCategories(page);
        await snap(page, viewport, "categories-collapsed");
        await snapFull("categories-collapsed");

        await openCategories(page, `?open=${ids.food}`);
        await snap(page, viewport, "categories-expanded-one");
        await snapFull("categories-expanded-one");

        await openCategories(page);
        await page.getByRole("link", { name: "Expand all", exact: true }).click();
        await expect(page.getByRole("link", { name: "Collapse all", exact: true })).toBeVisible();
        await snap(page, viewport, "categories-expanded-all");
        await snapFull("categories-expanded-all");

        await openCategories(page, "?tab=income");
        await expanderFor(page, EMPLOYMENT).click();
        await expect(nameCell(page, "Salary")).toBeVisible();
        await snap(page, viewport, "income-tab");

        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        await expect(drawerNamed(FOOD)).toBeVisible();
        await snap(page, viewport, "drawer-parent");

        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        await expect(drawerNamed("Lunch")).toBeVisible();
        await snap(page, viewport, "drawer-subcategory");

        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        await drawerNamed(FOOD).getByRole("button", { name: "Edit budget", exact: true }).click();
        await snap(page, viewport, "edit-parent-budget");

        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        await drawerNamed("Lunch").getByRole("button", { name: "Edit budget", exact: true }).click();
        await snap(page, viewport, "edit-subcategory-budget");

        // A refused parent budget below its subcategories (Food & Drinks has 23,000 in subcategory budgets).
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        await drawerNamed(FOOD).getByRole("button", { name: "Edit budget", exact: true }).click();
        await drawerNamed(FOOD).getByLabel("Monthly limit · JPY").first().fill("15,000");
        await drawerNamed(FOOD).getByRole("button", { name: "Save", exact: true }).first().click();
        await expect(drawerNamed(FOOD).getByRole("alert")).toBeVisible();
        await snap(page, viewport, "error-parent-below-subs");

        // A refused subcategory budget over its parent (Food & Drinks is 50,000).
        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        await drawerNamed("Lunch").getByRole("button", { name: "Edit budget", exact: true }).click();
        await drawerNamed("Lunch").getByLabel("Monthly limit · JPY").first().fill("60,000");
        await drawerNamed("Lunch").getByRole("button", { name: "Save", exact: true }).first().click();
        await expect(drawerNamed("Lunch").getByRole("alert")).toBeVisible();
        await snap(page, viewport, "error-sub-over-parent");

        await openCategories(page, `?create=category`);
        await expect(page.getByRole("dialog", { name: "Add category", exact: true })).toBeVisible();
        await snap(page, viewport, "add-subcategory");
        await snapScrolled("add-subcategory");

        await openCategories(page, `?create=category`);
        const addParent = page.getByRole("dialog", { name: "Add category", exact: true });
        await addParent.getByRole("radio", { name: "Category", exact: true }).click();
        await addParent.getByLabel("Name", { exact: true }).fill("Pets");
        await snap(page, viewport, "add-parent");

        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        await drawerNamed("Lunch").getByRole("button", { name: "Category settings" }).click();
        await snap(page, viewport, "settings-subcategory-icon");

        await drawerNamed("Lunch").getByRole("radio", { name: "Choose a colour", exact: true }).click();
        await drawerNamed("Lunch").getByRole("radio", { name: "Clay", exact: true }).click();
        await snap(page, viewport, "colour-picker");
        await snapScrolled("colour-picker");

        // Refused move: Transport's own budget cannot sit below its subcategory budgets (Commuting 8,000 and Private 4,000 make
        // 12,000), so it is set to 12,000, and moving Lunch (9,000) under it needs 21,000. The row is removed in finally.
        const month = currentMonthStart();
        psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${ids.transport}', '${month}', 12000)`);
        try {
          await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
          await drawerNamed("Lunch").getByRole("button", { name: "Category settings" }).click();
          await drawerNamed("Lunch").getByLabel("Move to another category").selectOption({ label: TRANSPORT });
          await drawerNamed("Lunch").getByRole("button", { name: "Move", exact: true }).click();
          await expect(drawerNamed("Lunch").getByRole("alert")).toContainText(/Set at least ¥\d/);
          await snap(page, viewport, "move-refused");
          await snapScrolled("move-refused");
        } finally {
          psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}' AND category_id = '${ids.transport}' AND month_start = '${month}'`);
        }

        await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
        await drawerNamed("Lunch").getByRole("button", { name: "Category settings" }).click();
        await drawerNamed("Lunch").getByRole("checkbox").first().check();
        await snap(page, viewport, "archive-confirm");
        await snapScrolled("archive-confirm");

        // Phone: the budget form's action row stays at the foot of the sheet. Desktop: the same form, for the record.
        await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
        await drawerNamed(FOOD).getByRole("button", { name: "Edit budget", exact: true }).click();
        await drawerNamed(FOOD).locator(".cat-budget-actions").first().scrollIntoViewIfNeeded();
        await snap(page, viewport, "phone-drawer-action-row-end");

        assertNoProblems();
      });
    });
  }
});
