import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { chooseAccount, chooserRows, openChooser } from "./account-chooser.mjs";
import { APP_ORIGIN, AUTH_STATE_PATH } from "./constants.mjs";

// #234: the account choosers of the money-entry forms. Synthetic fixtures are seeded through the REST API of the local stack
// only. The "shots" tests save the states at 1440x900 and 390x844 when FAYLO_234_SHOTS names a folder. The "payloads" test
// writes the entries of every money-entry field, offered and chosen, when FAYLO_234_PAYLOADS names a file. Both run on the
// old code (native selects) and on the new code (the chooser).
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = process.env.FAYLO_234_SHOTS ?? "";
const PAYLOADS = process.env.FAYLO_234_PAYLOADS ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const HIDE_COOKIE = "faylo_hide_amounts";
const PMA = "Payment method and account";

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

const state = {};

const URL_OF = {
  adjustment: "/transactions?create=adjustment",
  transfer: "/transactions?create=transfer",
  expense: "/transactions?create=expense",
  income: "/transactions?create=income",
  settlement: "/transactions?create=settlement",
};

// The field of each state: its id as the old native select had it, and its label.
const FIELD = {
  adjustment: { id: "adjustment-account", label: "Account" },
  source: { id: "transfer-source", label: "From account" },
  destination: { id: "transfer-destination", label: "To account" },
  method: { id: "transaction-payment-method", label: PMA },
  settlement: { id: "settlement-account", label: "Pay from funded account" },
};

// The fixed names that replace every id in the payload file, so that two owners' runs compare.
const NAMED_STATE = [
  ["mainBank", "Main bank"],
  ["savings", "Savings"],
  ["usdAccount", "USD account"],
  ["longBank", "Shared household savings for the long summer trip and home repairs"],
  ["wallet", "Wallet"],
  ["brokerage", "Brokerage"],
  ["newFund", "New fund"],
  ["goldBars", "Gold bars"],
  ["closedBank", "Closed bank"],
  ["everydayDebit", "Everyday debit"],
  ["salaryTransfer", "Salary transfer"],
  ["usdDebit", "USD debit"],
  ["pocketCash", "Pocket cash"],
  ["fundTransfer", "Fund transfer"],
  ["everydayCard", "Everyday card"],
  ["closedDebit", "Closed debit"],
  ["oldCard", "Old card"],
  ["groceries", "Groceries"],
  ["salary", "Salary"],
  ["expenseId", "Posted expense"],
];

function fixedNames() {
  return Object.fromEntries(NAMED_STATE.filter(([key]) => state[key]).map(([key, name]) => [state[key], name]));
}

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function authorised() {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0);
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function api(request, method, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  assert.ok(response.ok(), `${method} ${pathName} failed: ${response.status()} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

async function insertAccount(request, token, { status, ...row }) {
  const [created] = await api(request, "POST", "/rest/v1/accounts", token, [{ user_id: OWNER_ID, include_in_assets: true, ...row }]);
  if (status) await api(request, "PATCH", `/rest/v1/accounts?id=eq.${created.id}`, token, { status });
  return created.id;
}

async function insertMethod(request, token, name, methodKind, linkedAccountId) {
  const [created] = await api(request, "POST", "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name, method_kind: methodKind, linked_account_id: linkedAccountId }]);
  return created.id;
}

function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

function recordGold(request, token, accountId, entry) {
  return api(request, "POST", "/rest/v1/rpc/record_gold_entry", token, {
    p_account_id: accountId,
    p_kind: entry.kind,
    p_occurred_on: entry.occurredOn,
    p_grams: entry.grams === undefined ? null : String(entry.grams),
    p_price_per_gram: entry.pricePerGram === undefined ? null : String(entry.pricePerGram),
    p_total_paid: entry.totalPaid === undefined ? null : String(entry.totalPaid),
  });
}

function recordValuation(request, token, accountId, valuedOn, value) {
  return api(request, "POST", "/rest/v1/rpc/record_investment_valuation", token, { p_account_id: accountId, p_valued_on: valuedOn, p_value: String(value) });
}

// A yen expense posted through the app's own RPC, as the #228 fixture does. Returns its id.
async function postExpense(request, token, { categoryId, paymentMethodId, amount, occurredOn, merchant }) {
  const id = await api(request, "POST", "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: "JPY",
    p_category_id: categoryId,
    p_payment_method_id: paymentMethodId,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic #234 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: new Date(Date.parse(`${occurredOn}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString(),
  });
  await api(request, "POST", "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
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
  return id;
}

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

function drawer(page) {
  return page.getByRole("dialog");
}

async function isNative(page, fieldId) {
  return (await page.locator(`select#${fieldId}`).count()) > 0;
}

// Opens a form in the drawer at the owner's current balances, or with amounts hidden (the Dashboard's setting, #234).
async function goto(page, url, { hidden = false } = {}) {
  await page.context().clearCookies({ name: HIDE_COOKIE });
  if (hidden) await page.context().addCookies([{ name: HIDE_COOKIE, value: "1", url: APP_ORIGIN }]);
  await page.goto(url);
  await expect(drawer(page)).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
}

// Chooses an option of a field: the native select on the old code, the chooser on the new one.
async function pick(page, key, id) {
  const field = FIELD[key];
  if (await isNative(page, field.id)) await page.locator(`select#${field.id}`).selectOption(id);
  else await chooseAccount(drawer(page), field.label, id);
}

// Opens a field's list. The old code has no list to open: its native select stays closed.
async function openField(page, key) {
  const field = FIELD[key];
  if (await isNative(page, field.id)) return;
  await openChooser(drawer(page), field.label);
}

async function scrollTo(page, key) {
  await page.locator(`#${FIELD[key].id}`).scrollIntoViewIfNeeded();
}

// One state at both sizes. newOnly states exist only on the new code and are skipped on the old one.
async function shot(page, name, run, { newOnly = false, oldCode = false } = {}) {
  if (newOnly && oldCode) return;
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await run();
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
  }
}

test("seed: one account", async ({ request }) => {
  const token = await authorised();
  state.token = token;
  state.mainBank = await insertAccount(request, token, { name: "Main bank", account_kind: "bank", currency_code: "JPY", opening_balance: "250000", opening_as_of: tokyoDate(-60), icon: "landmark", tint: "blue" });
});

test("shots: after seed one, the adjustment with one account and the transfer with an empty To", async ({ page }) => {
  test.skip(SHOTS === "", "FAYLO_234_SHOTS is not set");
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  await goto(page, URL_OF.adjustment);
  const oldCode = await isNative(page, FIELD.adjustment.id);
  // The one row, opened: Enter keeps it (no shot of that choice).
  await shot(page, "one", async () => {
    await goto(page, URL_OF.adjustment);
    await openField(page, "adjustment");
  }, { oldCode });
  await shot(page, "empty", async () => {
    await goto(page, URL_OF.transfer);
  }, { oldCode });
  expect(errors).toEqual([]);
});

test("seed: the other accounts and methods", async ({ request }) => {
  const token = state.token ?? (await authorised());
  state.token = token;
  const opened = tokyoDate(-60);
  const account = (row) => insertAccount(request, token, { opening_as_of: opened, ...row });
  state.savings = await account({ name: "Savings", account_kind: "bank", currency_code: "JPY", opening_balance: "1200000", icon: "piggy-bank", tint: "pink" });
  state.usdAccount = await account({ name: "USD account", account_kind: "bank", currency_code: "USD", opening_balance: "3200" });
  state.longBank = await account({ name: "Shared household savings for the long summer trip and home repairs", account_kind: "bank", currency_code: "VND", opening_balance: "1250000000", icon: "house", tint: "indigo" });
  state.wallet = await account({ name: "Wallet", account_kind: "cash", currency_code: "JPY", opening_balance: "15000", icon: "wallet", tint: "clay" });
  state.brokerage = await account({ name: "Brokerage", account_kind: "investment", currency_code: "JPY", opening_balance: "500000" });
  await recordValuation(request, token, state.brokerage, tokyoDate(-5), 800000);
  state.newFund = await account({ name: "New fund", account_kind: "investment", currency_code: "JPY", opening_balance: "100000" });
  state.goldBars = await account({ name: "Gold bars", account_kind: "gold", currency_code: "JPY", opening_balance: "0" });
  // A starting holding of 10 g with no total paid and no price: the gold row reads "No price yet".
  await recordGold(request, token, state.goldBars, { kind: "starting", occurredOn: opened, grams: 10 });
  state.closedBank = await insertAccount(request, token, { name: "Closed bank", account_kind: "bank", currency_code: "JPY", opening_balance: "1000", opening_as_of: opened, status: "archived" });

  state.everydayDebit = await insertMethod(request, token, "Everyday debit", "debit_card", state.mainBank);
  state.salaryTransfer = await insertMethod(request, token, "Salary transfer", "bank_transfer", state.mainBank);
  state.usdDebit = await insertMethod(request, token, "USD debit", "debit_card", state.usdAccount);
  state.pocketCash = await insertMethod(request, token, "Pocket cash", "cash", state.wallet);
  state.fundTransfer = await insertMethod(request, token, "Fund transfer", "bank_transfer", state.brokerage);
  state.everydayCard = await insertMethod(request, token, "Everyday card", "credit_card", null);
  state.closedDebit = await insertMethod(request, token, "Closed debit", "debit_card", state.closedBank);
  state.oldCard = await insertMethod(request, token, "Old card", "credit_card", null);
  await api(request, "PATCH", `/rest/v1/payment_methods?id=eq.${state.oldCard}`, token, { archived_at: new Date().toISOString() });

  state.groceries = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'expense', 'Groceries') RETURNING id`);
  state.salary = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'income', 'Salary') RETURNING id`);
  // A posted manual expense on the credit card: a card moves no balance, so the balances above stay as they are.
  state.expenseId = await postExpense(request, token, { categoryId: state.groceries, paymentMethodId: state.everydayCard, amount: "1200", occurredOn: tokyoDate(-5), merchant: "Synthetic shop" });
});

test("shots: the states with the seeds, at 1440x900 and 390x844", async ({ page }) => {
  test.skip(SHOTS === "", "FAYLO_234_SHOTS is not set");
  test.setTimeout(900_000);
  const errors = watchErrors(page);
  await goto(page, URL_OF.adjustment);
  const oldCode = await isNative(page, FIELD.adjustment.id);
  const s = state;

  await shot(page, "selected", async () => {
    await goto(page, URL_OF.adjustment);
    await pick(page, "adjustment", s.mainBank);
  }, { oldCode });
  await shot(page, "open", async () => {
    await goto(page, URL_OF.adjustment);
    await pick(page, "adjustment", s.mainBank);
    await openField(page, "adjustment");
  }, { newOnly: true, oldCode });
  await shot(page, "focus", async () => {
    await goto(page, URL_OF.adjustment);
    await pick(page, "adjustment", s.mainBank);
    await page.locator(`#${FIELD.adjustment.id}`).focus();
    // A letter opens the list and marks the first row that starts with it: Wallet.
    await page.keyboard.press("w");
    await expect(page.locator(`#${FIELD.adjustment.id}-list`)).toBeVisible();
  }, { newOnly: true, oldCode });
  await shot(page, "transfer", async () => {
    await goto(page, URL_OF.transfer);
    await pick(page, "source", s.mainBank);
    await pick(page, "destination", s.savings);
  }, { oldCode });
  await shot(page, "transfer-to-disabled", async () => {
    await goto(page, URL_OF.transfer);
    await pick(page, "source", s.mainBank);
    await openField(page, "destination");
  }, { newOnly: true, oldCode });
  await shot(page, "error", async () => {
    await goto(page, URL_OF.transfer);
    await pick(page, "destination", s.mainBank);
    await pick(page, "source", s.mainBank);
    await drawer(page).getByLabel(/Amount sent/).fill("1000");
    await drawer(page).getByLabel(/Amount received/).fill("1000");
    await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
    await expect(drawer(page).getByText("Choose a different destination account.")).toBeVisible();
  }, { oldCode });
  await shot(page, "long", async () => {
    await goto(page, URL_OF.adjustment);
    await pick(page, "adjustment", s.longBank);
    await openField(page, "adjustment");
  }, { oldCode });
  await shot(page, "foreign", async () => {
    await goto(page, URL_OF.adjustment);
    await pick(page, "adjustment", s.usdAccount);
    await openField(page, "adjustment");
  }, { oldCode });
  await shot(page, "settlement", async () => {
    await goto(page, URL_OF.settlement);
    await pick(page, "settlement", s.wallet);
    await openField(page, "settlement");
  }, { newOnly: true, oldCode });
  await shot(page, "expense", async () => {
    await goto(page, URL_OF.expense);
    await pick(page, "method", s.everydayDebit);
    await openField(page, "method");
  }, { newOnly: true, oldCode });
  await shot(page, "settlement-closed", async () => {
    await goto(page, URL_OF.settlement);
    await pick(page, "settlement", s.wallet);
    await scrollTo(page, "settlement");
  }, { oldCode });
  await shot(page, "expense-closed", async () => {
    await goto(page, URL_OF.expense);
    await pick(page, "method", s.everydayDebit);
    await scrollTo(page, "method");
  }, { oldCode });
  await shot(page, "income-closed", async () => {
    await goto(page, URL_OF.income);
    await scrollTo(page, "method");
  }, { oldCode });
  await shot(page, "correct-closed", async () => {
    await goto(page, `/transactions?selected=${s.expenseId}&edit=1`);
    await scrollTo(page, "method");
  }, { oldCode });
  await shot(page, "open-no-balances", async () => {
    await goto(page, URL_OF.adjustment, { hidden: true });
    await openField(page, "adjustment");
  }, { newOnly: true, oldCode });
  await shot(page, "expense-no-balances", async () => {
    await goto(page, URL_OF.expense, { hidden: true });
    await pick(page, "method", s.everydayDebit);
    await openField(page, "method");
  }, { newOnly: true, oldCode });
  await shot(page, "transfer-to-disabled-no-balances", async () => {
    await goto(page, URL_OF.transfer, { hidden: true });
    await pick(page, "source", s.mainBank);
    await openField(page, "destination");
  }, { newOnly: true, oldCode });
  await shot(page, "selected-no-balances", async () => {
    await goto(page, URL_OF.adjustment, { hidden: true });
    await pick(page, "adjustment", s.mainBank);
  }, { newOnly: true, oldCode });
  expect(errors).toEqual([]);
});

// The forms whose entries the payload file records. Each one is loaded again for every choice.
function payloadForms() {
  return [
    { key: "expense", url: URL_OF.expense, field: "method", keepUnassigned: true },
    { key: "income", url: URL_OF.income, field: "method", keepUnassigned: true },
    { key: "correct", url: `/transactions?selected=${state.expenseId}&edit=1`, field: "method", keepUnassigned: true },
    { key: "settlement", url: URL_OF.settlement, field: "settlement", keepUnassigned: false },
    { key: "adjustment", url: URL_OF.adjustment, field: "adjustment", keepUnassigned: false },
    { key: "transfer-from", url: URL_OF.transfer, field: "source", keepUnassigned: false },
    // From is set first to Main bank: the account chosen in From is the one To cannot take (#234).
    { key: "transfer-to", url: URL_OF.transfer, field: "destination", keepUnassigned: false, fromFirst: state.mainBank },
  ];
}

async function load(page, url, fromFirst) {
  await goto(page, url);
  if (fromFirst) await pick(page, "source", fromFirst);
}

// The submitted entries of the form that holds the field, without the idempotency key, with ids replaced by their fixed names.
async function entries(page, fieldId, nameOf) {
  const raw = await page.locator(`#${fieldId}`).evaluate((node) => [...new FormData(node.form).entries()]
    .filter(([name]) => name !== "idempotencyKey")
    .map(([name, value]) => [name, String(value)]));
  return raw.map(([name, value]) => [name, nameOf(value)]);
}

// The rows a field offers: the native options (the empty account option is left out, Unassigned is kept) or the chooser's rows.
async function offeredRows(page, form) {
  const fieldId = FIELD[form.field].id;
  if (await isNative(page, fieldId)) {
    const options = await page.locator(`select#${fieldId} option`).evaluateAll((nodes) => nodes.map((node) => ({ id: node.value, disabled: node.disabled })));
    return options.filter((option) => form.keepUnassigned || option.id !== "");
  }
  const { list } = await openChooser(drawer(page), FIELD[form.field].label);
  return (await chooserRows(list)).map((row) => ({ id: row.id, disabled: row.disabled }));
}

test("payloads: the entries of every money-entry field, offered and chosen", async ({ page }) => {
  test.skip(PAYLOADS === "", "FAYLO_234_PAYLOADS is not set");
  test.setTimeout(900_000);
  const errors = watchErrors(page);
  const names = fixedNames();
  const nameOf = (value) => names[value] ?? value;
  const result = {};
  for (const form of payloadForms()) {
    const fieldId = FIELD[form.field].id;
    await load(page, form.url, form.fromFirst);
    const initial = await entries(page, fieldId, nameOf);
    const offered = await offeredRows(page, form);
    const chosen = {};
    for (const row of offered) {
      // The greyed To row is listed but cannot be chosen, so it has no entry on the new code.
      if (row.disabled) continue;
      await load(page, form.url, form.fromFirst);
      await pick(page, form.field, row.id);
      chosen[nameOf(row.id)] = await entries(page, fieldId, nameOf);
    }
    result[form.key] = { offered: offered.map((row) => nameOf(row.id)).sort(), initial, chosen };
  }
  await writeFile(PAYLOADS, `${JSON.stringify(result, null, 2)}\n`);
  expect(errors).toEqual([]);
});
