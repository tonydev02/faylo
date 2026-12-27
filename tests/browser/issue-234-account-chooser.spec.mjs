import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { chooseAccount, chooserField, chooserRows, openChooser } from "./account-chooser.mjs";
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
const LONG_NAME = "Shared household savings for the long summer trip and home repairs";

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

const chooserOf = (page, key) => chooserField(drawer(page), FIELD[key].label);

async function hiddenValue(page, name) {
  return drawer(page).locator(`form.transaction-drawer-form input[type="hidden"][name="${name}"]`).inputValue();
}

// Every entry of the form shown in the drawer, the idempotency key included.
function formEntries(page) {
  return drawer(page).locator("form.transaction-drawer-form").evaluate((form) => [...new FormData(form).entries()].map(([name, value]) => [name, String(value)]));
}

// Opens a chooser that may have no row to show (the empty list has no listbox), repeating the press until it is open (#154).
async function openFieldUntilShown(field) {
  await expect(async () => {
    if ((await field.getAttribute("aria-expanded")) !== "true") await field.click();
    await expect(field).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

// The rows of a field as the list shows them, in order, then the list is closed again.
async function rowsOf(page, key) {
  const { list } = await openChooser(drawer(page), FIELD[key].label);
  const rows = await chooserRows(list);
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  return rows;
}

const namesOf = (rows) => rows.map((row) => row.name);

// The submitted id of each row as its seed name: a method is named by its own name, Unassigned by its empty id.
const idNamesOf = (rows) => rows.map((row) => (row.id === "" ? "Unassigned" : nameOfId(row.id)));

// The name of an id of this run's seeds (the owner's ids differ between runs).
function nameOfId(id) {
  return fixedNames()[id] ?? id;
}

async function atSizes(page, check) {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await check(viewport);
  }
}

// One state at both sizes. newOnly states exist only on the new code and are skipped on the old one.
async function shot(page, name, run, { newOnly = false, oldCode = false } = {}) {
  if (newOnly && oldCode) return;
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await run();
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
  }
}

test("seed: a credit card and no account", async ({ request }) => {
  const token = await authorised();
  state.token = token;
  state.everydayCard = await insertMethod(request, token, "Everyday card", "credit_card", null);
});

test("0: a card payment with no account is refused", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.settlement);
  const field = chooserOf(page, "settlement");
  expect(await hiddenValue(page, "accountId")).toBe("");
  await openFieldUntilShown(field);
  await expect(field).toHaveAccessibleDescription("No active account is available.");
  await page.keyboard.press("Escape");
  await expect(field).toHaveAttribute("aria-expanded", "false");
  await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: state.everydayCard });
  await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("1000");
  await drawer(page).getByRole("button", { name: "Record card settlement", exact: true }).click();
  await expect(page.locator("#settlement-account-error")).toHaveText("Choose an active bank or cash account.");
  await expect(field).toBeFocused();
  expect(page.url()).not.toContain("notice=");
  expect(errors).toEqual([]);
});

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

test("1: one account", async ({ page }) => {
  const errors = watchErrors(page);
  await atSizes(page, async () => {
    await goto(page, URL_OF.adjustment);
    const { list } = await openChooser(drawer(page), FIELD.adjustment.label);
    expect(namesOf(await chooserRows(list))).toEqual(["Main bank"]);
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    expect(await hiddenValue(page, "accountId")).toBe(state.mainBank);
  });
  await atSizes(page, async () => {
    await goto(page, URL_OF.transfer);
    const to = chooserOf(page, "destination");
    await expect(to).toContainText("Choose destination account");
    const { list } = await openChooser(drawer(page), FIELD.destination.label);
    const rows = await chooserRows(list);
    expect(rows.map((row) => [row.name, row.disabled, row.side])).toEqual([["Main bank", true, "Chosen in From"]]);
    await page.keyboard.press("ArrowDown");
    await expect(to).not.toHaveAttribute("aria-activedescendant");
    await expect(drawer(page).getByRole("button", { name: "Review transfer", exact: true })).toBeDisabled();
  });
  expect(errors).toEqual([]);
});

test("seed: the other accounts and methods", async ({ request }) => {
  const token = state.token ?? (await authorised());
  state.token = token;
  const opened = tokyoDate(-60);
  state.groceries = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'expense', 'Groceries') RETURNING id`);
  state.salary = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'income', 'Salary') RETURNING id`);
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
  state.closedDebit = await insertMethod(request, token, "Closed debit", "debit_card", state.closedBank);
  state.oldCard = await insertMethod(request, token, "Old card", "credit_card", null);
  state.oldCardExpenseId = await postExpense(request, token, { categoryId: state.groceries, paymentMethodId: state.oldCard, amount: "800", occurredOn: tokyoDate(-5), merchant: "Synthetic store" });
  await api(request, "PATCH", `/rest/v1/payment_methods?id=eq.${state.oldCard}`, token, { archived_at: new Date().toISOString() });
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
    await pick(page, "destination", s.savings);
    await openField(page, "destination");
  }, { newOnly: true, oldCode });
  await shot(page, "error", async () => {
    await goto(page, URL_OF.transfer);
    await pick(page, "source", s.savings);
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
    await pick(page, "adjustment", s.mainBank);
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
    await pick(page, "destination", s.savings);
    await openField(page, "destination");
  }, { newOnly: true, oldCode });
  await shot(page, "selected-no-balances", async () => {
    await goto(page, URL_OF.adjustment, { hidden: true });
    await pick(page, "adjustment", s.mainBank);
  }, { newOnly: true, oldCode });
  // A long account name keeps its method in sight. The method is archived again, so the offered rows stay as the payload file has them.
  if (!oldCode) {
    const longDebit = await insertMethod(page.request, s.token, "Trip debit", "debit_card", s.longBank);
    await shot(page, "expense-long", async () => {
      await goto(page, URL_OF.expense);
      await pick(page, "method", longDebit);
      await scrollTo(page, "method");
    }, { newOnly: true, oldCode });
    await api(page.request, "PATCH", `/rest/v1/payment_methods?id=eq.${longDebit}`, s.token, { archived_at: new Date().toISOString() });
  }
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

// Phase B (#234, review 1): the browser tests of the account chooser, in the order the file runs them.
const FIVE = ["Main bank", "Savings", LONG_NAME, "USD account", "Wallet"];
const EIGHT = ["Main bank", "Savings", LONG_NAME, "USD account", "Wallet", "Brokerage", "New fund", "Gold bars"];

test("2: groups, balances and tiles", async ({ page }) => {
  const errors = watchErrors(page);
  await atSizes(page, async () => {
    await goto(page, URL_OF.adjustment);
    const { list } = await openChooser(drawer(page), FIELD.adjustment.label);
    expect(await list.locator(".cp-heading").allTextContents()).toEqual(["Bank", "Cash", "Investment", "Gold"]);
    const rows = await chooserRows(list);
    expect(Object.fromEntries(rows.map((row) => [row.name, row.side]))).toEqual({
      "Main bank": "¥250,000",
      Savings: "¥1,200,000",
      [LONG_NAME]: "₫1,250,000,000",
      "USD account": "$3,200.00",
      Wallet: "¥15,000",
      Brokerage: "¥800,000",
      "New fund": "No value yet",
      "Gold bars": "No price yet",
    });
    expect(rows.map((row) => row.name)).not.toContain("Closed bank");
    for (const [key, tint] of [[state.mainBank, "blue"], [state.savings, "pink"], [state.wallet, "clay"], [state.longBank, "indigo"]]) {
      await expect(list.locator(`[data-option-id="${key}"] .account-tile`)).toHaveAttribute("data-tint", tint);
    }
    await page.keyboard.press("Escape");
  });
  expect(errors).toEqual([]);
});

test("3: the balances are the Accounts list's", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.adjustment);
  const { list } = await openChooser(drawer(page), FIELD.adjustment.label);
  const sides = Object.fromEntries((await chooserRows(list)).map((row) => [row.name, row.side]));
  await page.keyboard.press("Escape");
  await page.goto("/accounts");
  await expect(page.locator("a.account-workspace-row").first()).toBeVisible();
  const listed = {};
  for (const row of await page.locator("a.account-workspace-row").all()) {
    const name = (await row.locator(".account-workspace-row-name").textContent()) ?? "";
    listed[name.trim()] = ((await row.locator(".account-balance-main, .account-balance-none").first().textContent()) ?? "").trim();
  }
  for (const [name, side] of Object.entries(sides)) expect(listed[name], name).toBe(side);
  expect(errors).toEqual([]);
});

test("4: the offered rows, literal, in this order, with the greyed row", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.expense);
  expect(idNamesOf(await rowsOf(page, "method"))).toEqual(["Unassigned", "Everyday debit", "Salary transfer", "USD debit", "Pocket cash", "Everyday card"]);
  await goto(page, URL_OF.income);
  expect(idNamesOf(await rowsOf(page, "method"))).toEqual(["Unassigned", "Everyday debit", "Salary transfer", "USD debit", "Pocket cash", "Fund transfer"]);
  await goto(page, URL_OF.settlement);
  expect(idNamesOf(await rowsOf(page, "settlement"))).toEqual(FIVE);
  await goto(page, URL_OF.adjustment);
  expect(idNamesOf(await rowsOf(page, "adjustment"))).toEqual(EIGHT);
  await goto(page, URL_OF.transfer);
  const from = await rowsOf(page, "source");
  expect(idNamesOf(from)).toEqual(EIGHT);
  expect(from.some((row) => row.disabled)).toBe(false);
  await pick(page, "source", state.mainBank);
  const to = await rowsOf(page, "destination");
  expect(idNamesOf(to)).toEqual(EIGHT);
  expect(to.filter((row) => row.disabled)).toEqual([expect.objectContaining({ name: "Main bank", side: "Chosen in From" })]);
  expect(errors).toEqual([]);
});

test("5: payload, expense: several choices without a reload keep the same entries", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.expense);
  await drawer(page).getByLabel("Amount", { exact: true }).fill("1200");
  await drawer(page).getByLabel(/^Merchant or source/).fill("Synthetic shop");
  await drawer(page).getByLabel(/^Note/).fill("n");
  const key = (await formEntries(page)).find(([name]) => name === "idempotencyKey")[1];
  expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const expected = (method, currency) => [
    ["returnTo", "/transactions"],
    ["returnScrollTop", "0"],
    ["idempotencyKey", key],
    ["transactionKind", "expense"],
    ["amount", "1200"],
    ["currencyCode", currency],
    ["occurredOn", tokyoDate(0)],
    ["categoryId", ""],
    ["paymentMethodId", method],
    ["merchant", "Synthetic shop"],
    ["note", "n"],
  ];
  for (const [method, currency] of [[state.usdDebit, "USD"], [state.pocketCash, "JPY"], ["", "JPY"], [state.everydayDebit, "JPY"]]) {
    await pick(page, "method", method);
    expect(await formEntries(page)).toEqual(expected(method, currency));
  }
  expect(errors).toEqual([]);
});

test("5b: a correction whose method is archived shows Unassigned and sends nothing for it", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, `/transactions?selected=${state.oldCardExpenseId}&edit=1`);
  await expect(chooserOf(page, "method")).toContainText("Unassigned");
  expect(namesOf(await rowsOf(page, "method"))).not.toContain("Old card");
  expect(await hiddenValue(page, "paymentMethodId")).toBe("");
  await expect(drawer(page).getByLabel("Amount", { exact: true })).toHaveValue("800");
  await expect(drawer(page).getByLabel("Currency", { exact: true })).toHaveValue("JPY");
  expect(errors).toEqual([]);
});

test("6: payload, transfer: the details and the review step send exactly the fields", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.transfer);
  await pick(page, "source", state.mainBank);
  await pick(page, "destination", state.usdAccount);
  await drawer(page).getByLabel(/Amount sent/).fill("1000");
  await drawer(page).getByLabel(/Amount received/).fill("7.5");
  await drawer(page).getByLabel(/^Note/).fill("n");
  const key = (await formEntries(page)).find(([name]) => name === "idempotencyKey")[1];
  await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
  await expect(drawer(page).getByRole("heading", { name: "Review transfer", exact: true })).toBeVisible();
  expect(await formEntries(page)).toEqual([
    ["returnTo", "/transactions"],
    ["returnScrollTop", "0"],
    ["idempotencyKey", key],
    ["sourceAccountId", state.mainBank],
    ["destinationAccountId", state.usdAccount],
    ["sentAmount", "1000"],
    ["receivedAmount", "7.5"],
    ["occurredOn", tokyoDate(0)],
    ["note", "n"],
  ]);
  expect(errors).toEqual([]);
});

test("7: payload, settlement and adjustment: the entries are exact", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.settlement);
  await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: state.everydayCard });
  await pick(page, "settlement", state.usdAccount);
  await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("1000");
  await drawer(page).getByLabel(/^Note/).fill("n");
  const settlementKey = (await formEntries(page)).find(([name]) => name === "idempotencyKey")[1];
  expect(await formEntries(page)).toEqual([
    ["returnTo", "/transactions"],
    ["returnScrollTop", "0"],
    ["idempotencyKey", settlementKey],
    ["currencyCode", "USD"],
    ["paymentMethodId", state.everydayCard],
    ["accountId", state.usdAccount],
    ["amount", "1000"],
    ["occurredOn", tokyoDate(0)],
    ["note", "n"],
  ]);
  await goto(page, URL_OF.adjustment);
  await pick(page, "adjustment", state.wallet);
  await drawer(page).getByLabel(/Signed amount/).fill("-5");
  await drawer(page).getByLabel("Why is the balance changing?", { exact: true }).fill("r");
  const adjustmentKey = (await formEntries(page)).find(([name]) => name === "idempotencyKey")[1];
  await drawer(page).getByRole("button", { name: "Review adjustment", exact: true }).click();
  expect(await formEntries(page)).toEqual([
    ["returnTo", "/transactions"],
    ["returnScrollTop", "0"],
    ["idempotencyKey", adjustmentKey],
    ["accountId", state.wallet],
    ["amount", "-5"],
    ["occurredOn", tokyoDate(0)],
    ["reason", "r"],
  ]);
  expect(errors).toEqual([]);
});

test("9: keyboard, open and move: Alt+Down, Alt+Up, Page Down and Page Up", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.adjustment);
  await pick(page, "adjustment", state.mainBank);
  const field = chooserOf(page, "adjustment");
  const list = page.locator(`#${FIELD.adjustment.id}-list`);
  const activeOf = (id) => `${FIELD.adjustment.id}-option-${id}`;
  await field.focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(list).toBeVisible();
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.mainBank));
  await page.keyboard.press("ArrowDown");
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.savings));
  await page.keyboard.press("Alt+ArrowUp");
  await expect(list).toBeHidden();
  await expect(field).toBeFocused();
  expect(await hiddenValue(page, "accountId")).toBe(state.savings);
  await page.keyboard.press("Alt+ArrowDown");
  await expect(list).toBeVisible();
  const body = drawer(page).locator(".app-drawer-body");
  const scrolled = await body.evaluate((node) => node.scrollTop);
  await page.keyboard.press("PageDown");
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.goldBars));
  expect(await body.evaluate((node) => node.scrollTop)).toBe(scrolled);
  await page.keyboard.press("PageUp");
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.mainBank));
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  expect(await hiddenValue(page, "accountId")).toBe(state.savings);
  expect(errors).toEqual([]);
});

test("10: keyboard, letters: one letter pressed again after a pause goes to the next match", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.adjustment);
  const before = await hiddenValue(page, "accountId");
  const field = chooserOf(page, "adjustment");
  const list = page.locator(`#${FIELD.adjustment.id}-list`);
  const activeOf = (id) => `${FIELD.adjustment.id}-option-${id}`;
  await field.focus();
  await page.keyboard.press("s");
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.savings));
  await page.waitForTimeout(700);
  await page.keyboard.press("s");
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.longBank));
  await page.waitForTimeout(700);
  await page.keyboard.type("main b", { delay: 50 });
  await expect(field).toHaveAttribute("aria-activedescendant", activeOf(state.mainBank));
  await expect(list).toBeVisible();
  expect(await hiddenValue(page, "accountId")).toBe(before);
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("11: Escape closes only the list, a second Escape asks once, and Tab closes and chooses nothing", async ({ page }) => {
  const errors = watchErrors(page);
  const prompts = [];
  page.on("dialog", (prompt) => {
    prompts.push(prompt.type());
    prompt.dismiss();
  });
  await goto(page, URL_OF.adjustment);
  await drawer(page).getByLabel(/Signed amount/).fill("5");
  const before = await hiddenValue(page, "accountId");
  const field = chooserOf(page, "adjustment");
  await openChooser(drawer(page), FIELD.adjustment.label);
  await page.keyboard.press("Escape");
  await expect(page.locator(`#${FIELD.adjustment.id}-list`)).toBeHidden();
  await expect(drawer(page)).toBeVisible();
  await expect(field).toBeFocused();
  expect(prompts).toEqual([]);
  await page.keyboard.press("Escape");
  await expect.poll(() => prompts.length).toBe(1);
  await expect(drawer(page)).toBeVisible();
  await openChooser(drawer(page), FIELD.adjustment.label);
  await page.keyboard.press("Tab");
  await expect(page.locator(`#${FIELD.adjustment.id}-list`)).toBeHidden();
  await expect(field).not.toBeFocused();
  expect(await hiddenValue(page, "accountId")).toBe(before);
  expect(prompts).toEqual(["confirm"]);
  expect(errors).toEqual([]);
});

test("12: screen reader wiring: roles, names, groups and the chosen row", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.transfer);
  await pick(page, "source", state.mainBank);
  const from = chooserOf(page, "source");
  await expect(from).toHaveAttribute("role", "combobox");
  await expect(from).toHaveAttribute("aria-haspopup", "listbox");
  await expect(from).toHaveAttribute("aria-expanded", "false");
  await expect(from).toHaveAccessibleName("From account Main bank ¥250,000");
  await openChooser(drawer(page), FIELD.source.label);
  const controls = await from.getAttribute("aria-controls");
  const list = page.locator(`#${controls}`);
  await expect(list).toBeVisible();
  const groups = list.locator('[role="group"]');
  await expect(groups).toHaveCount(4);
  for (const [index, heading] of ["Bank", "Cash", "Investment", "Gold"].entries()) {
    const labelledBy = await groups.nth(index).getAttribute("aria-labelledby");
    await expect(page.locator(`[id="${labelledBy}"]`)).toHaveText(heading);
  }
  await expect(list.locator('[aria-selected="true"]')).toHaveCount(1);
  await expect(list.locator('[aria-selected="true"]')).toHaveAttribute("data-option-id", state.mainBank);
  await page.keyboard.press("Escape");
  await drawer(page).locator('label[for="transfer-source"]').click();
  await expect(from).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(from).toHaveAttribute("aria-expanded", "false");
  await pick(page, "source", state.mainBank);
  await pick(page, "destination", state.usdAccount);
  const toList = await openChooser(drawer(page), FIELD.destination.label);
  await expect(toList.list.locator(`[data-option-id="${state.mainBank}"]`)).toHaveAccessibleName(/Chosen in From/);
  await page.keyboard.press("Escape");
  await goto(page, URL_OF.expense);
  await pick(page, "method", state.everydayDebit);
  await expect(chooserOf(page, "method")).toHaveAccessibleName("Payment method and account Main bank · Everyday debit · Debit card ¥250,000");
  expect(errors).toEqual([]);
});

test("13: the account chosen in From is greyed in To", async ({ page }) => {
  const errors = watchErrors(page);
  await atSizes(page, async () => {
    await goto(page, URL_OF.transfer);
    await pick(page, "source", state.mainBank);
    // The To account is preselected as the second by name (Gold bars), so Savings is chosen here.
    await pick(page, "destination", state.savings);
    const { list } = await openChooser(drawer(page), FIELD.destination.label);
    const grey = list.locator(`[data-option-id="${state.mainBank}"]`);
    await expect(grey).toHaveAttribute("aria-disabled", "true");
    await expect(grey).toContainText("Chosen in From");
    await grey.click({ force: true });
    await expect(list).toBeVisible();
    expect(await hiddenValue(page, "destinationAccountId")).toBe(state.savings);
    await page.keyboard.press("Home");
    await expect(chooserOf(page, "destination")).toHaveAttribute("aria-activedescendant", `transfer-destination-option-${state.savings}`);
    await page.keyboard.press("Escape");
    await pick(page, "source", state.savings);
    const again = await openChooser(drawer(page), FIELD.destination.label);
    await expect(again.list.locator(`[data-option-id="${state.savings}"]`)).toHaveAttribute("aria-disabled", "true");
    await expect(again.list.locator(`[data-option-id="${state.mainBank}"]`)).not.toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");
  });
  expect(errors).toEqual([]);
});

test("14: the same account on both sides is still refused, and the refused field has its focus ring", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.transfer);
  await pick(page, "source", state.savings);
  await pick(page, "destination", state.mainBank);
  await pick(page, "source", state.mainBank);
  await drawer(page).getByLabel(/Amount sent/).fill("1000");
  await drawer(page).getByLabel(/Amount received/).fill("1000");
  await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
  const to = chooserOf(page, "destination");
  await expect(drawer(page).getByText("Choose a different destination account.", { exact: true })).toBeVisible();
  await expect(to).toBeFocused();
  await expect(to).toHaveAttribute("aria-invalid", "true");
  await expect(to).toHaveAccessibleDescription("Choose a different destination account.");
  await expect(to).toHaveCSS("outline-style", "solid");
  await expect(drawer(page).getByRole("heading", { name: "Review transfer", exact: true })).toHaveCount(0);
  expect(await hiddenValue(page, "sourceAccountId")).toBe(state.mainBank);
  expect(await hiddenValue(page, "destinationAccountId")).toBe(state.mainBank);
  expect(errors).toEqual([]);
});

test("15: the currency follows the account", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.expense);
  await pick(page, "method", state.usdDebit);
  await expect(drawer(page).getByLabel("Currency", { exact: true })).toHaveValue("USD");
  expect(await drawer(page).getByLabel("Currency", { exact: true }).locator("option").evaluateAll((nodes) => nodes.map((node) => node.value))).toEqual(["USD"]);
  await expect(drawer(page).getByText("This transaction will use USD account in USD.", { exact: true })).toBeVisible();
  await goto(page, URL_OF.transfer);
  await pick(page, "source", state.usdAccount);
  await expect(drawer(page).locator('label[for="transfer-sent-amount"]')).toHaveText("Amount sent (USD)");
  await goto(page, URL_OF.adjustment);
  await pick(page, "adjustment", state.usdAccount);
  await expect(drawer(page).locator('label[for="adjustment-amount"]')).toHaveText("Signed amount (USD)");
  expect(errors).toEqual([]);
});

test("16: Hide amounts shows currency codes in the field and in every row", async ({ page }) => {
  const errors = watchErrors(page);
  await atSizes(page, async () => {
    await goto(page, URL_OF.adjustment, { hidden: true });
    const field = chooserOf(page, "adjustment");
    await expect(field.locator(".ac-side")).toHaveText("JPY");
    await pick(page, "adjustment", state.mainBank);
    await expect(field).toHaveAccessibleName("Account Main bank JPY");
    expect(await drawer(page).locator('[title*="¥"], [aria-label*="¥"]').count()).toBe(0);
    const { list } = await openChooser(drawer(page), FIELD.adjustment.label);
    const sides = Object.fromEntries((await chooserRows(list)).map((row) => [row.name, row.side]));
    expect(sides).toEqual({ "Main bank": "JPY", Savings: "JPY", [LONG_NAME]: "VND", "USD account": "USD", Wallet: "JPY", Brokerage: "JPY", "New fund": "JPY", "Gold bars": "JPY" });
    await page.keyboard.press("Escape");
    const html = await (await page.request.get(URL_OF.adjustment)).text();
    const buttons = html.match(/<button[^>]*role="combobox"[\s\S]*?<\/button>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      for (const shown of ["¥", "$", "₫", "No price yet", "No value yet"]) expect(button.includes(shown), shown).toBe(false);
    }
  });
  await goto(page, URL_OF.adjustment);
  await expect(chooserOf(page, "adjustment").locator(".ac-side")).toHaveText("¥800,000");
  expect(errors).toEqual([]);
});

test("17: a long account name keeps its method, its balance and the field's height", async ({ page }) => {
  const errors = watchErrors(page);
  const trip = await insertMethod(page.request, state.token, "Trip debit", "debit_card", state.longBank);
  for (const viewport of [DESKTOP, PHONE, { width: 320, height: 640 }]) {
    await page.setViewportSize(viewport);
    await goto(page, URL_OF.expense);
    await pick(page, "method", trip);
    const field = chooserOf(page, "method");
    const box = await field.boundingBox();
    expect(box.height, `height at ${viewport.width}`).toBeGreaterThanOrEqual(44);
    expect(box.height, `height at ${viewport.width}`).toBeLessThanOrEqual(46);
    // The method keeps two fifths of the name line (globals.css). At 320px that line is 80px, so the method has 32px there.
    const line = (await field.locator(".ac-name").boundingBox()).width;
    const method = (await field.locator("small").boundingBox()).width;
    expect(method, "the method keeps two fifths of the name line").toBeGreaterThanOrEqual(line * 0.4 - 1);
    if (viewport.width >= PHONE.width) expect(method, "the method is at least 40px on a phone and a desktop").toBeGreaterThanOrEqual(40);
    expect(await field.locator(".ac-side").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await expect(field.locator(".ac-side")).toContainText("1,250,000,000");
    expect(await page.locator("#transaction-payment-method-value").getAttribute("title")).toBe(`${LONG_NAME} · Trip debit · Debit card`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  }
  await api(page.request, "PATCH", `/rest/v1/payment_methods?id=eq.${trip}`, state.token, { archived_at: new Date().toISOString() });
  expect(errors).toEqual([]);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("18: a touch opens and chooses, and the last row can be scrolled to above the actions", async ({ page }) => {
    const errors = watchErrors(page);
    await goto(page, URL_OF.adjustment);
    const field = chooserOf(page, "adjustment");
    expect(await field.evaluate((node) => node.tagName)).toBe("BUTTON");
    expect((await field.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await field.tap();
    await expect(field).toHaveAttribute("aria-expanded", "true");
    const list = page.locator(`#${FIELD.adjustment.id}-list`);
    for (const row of await list.locator("[data-option-id]").all()) expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await list.locator(`[data-option-id="${state.savings}"]`).tap();
    await expect(field).toHaveAttribute("aria-expanded", "false");
    expect(await hiddenValue(page, "accountId")).toBe(state.savings);
    await field.tap();
    const gold = list.locator(`[data-option-id="${state.goldBars}"]`);
    await gold.scrollIntoViewIfNeeded();
    const rowBox = await gold.boundingBox();
    const actionsBox = await drawer(page).locator(".transaction-drawer-actions").boundingBox();
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(actionsBox.y);
    await gold.tap();
    expect(await hiddenValue(page, "accountId")).toBe(state.goldBars);
    expect(errors).toEqual([]);
  });
});

test("19: a click outside closes the open list and the click lands", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.transfer);
  const from = chooserOf(page, "source");
  const to = chooserOf(page, "destination");
  await openChooser(drawer(page), FIELD.source.label);
  await drawer(page).getByLabel(/Amount sent/).click();
  await expect(from).toHaveAttribute("aria-expanded", "false");
  await expect(drawer(page).getByLabel(/Amount sent/)).toBeFocused();
  await openChooser(drawer(page), FIELD.source.label);
  await to.click();
  await expect(from).toHaveAttribute("aria-expanded", "false");
  await expect(to).toHaveAttribute("aria-expanded", "true");
  expect(errors).toEqual([]);
});

test("20: Back asks after a choice; a declined Back keeps the drawer and the choice; accepted, it leaves", async ({ page }) => {
  const errors = watchErrors(page);
  const prompts = [];
  page.on("dialog", (prompt) => {
    prompts.push(prompt.type());
    if (prompts.length === 1) prompt.dismiss();
    else prompt.accept();
  });
  await page.goto("/transactions");
  await page.getByRole("link", { name: "Add transaction", exact: true }).click();
  await expect(drawer(page)).toBeVisible();
  await pick(page, "method", state.usdDebit);
  await page.goBack();
  await expect.poll(() => prompts.length).toBe(1);
  await expect(page).toHaveURL(/create=expense/);
  await expect(drawer(page)).toBeVisible();
  await expect(chooserOf(page, "method")).toContainText("USD account");
  await page.goBack();
  await expect.poll(() => prompts.length).toBe(2);
  await expect(page).not.toHaveURL(/create=expense/);
  expect(errors).toEqual([]);
});

test("21: a choice that changes nothing marks no draft; a change does", async ({ page }) => {
  const errors = watchErrors(page);
  const prompts = [];
  // Every prompt is counted. A declined prompt keeps the draft; the last part accepts the one that leaves the page.
  let answer = "dismiss";
  page.on("dialog", (prompt) => {
    prompts.push(prompt.type());
    if (answer === "accept") prompt.accept();
    else prompt.dismiss();
  });
  await goto(page, URL_OF.adjustment);
  await chooseAccount(drawer(page), FIELD.adjustment.label, await hiddenValue(page, "accountId"));
  await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer(page)).toBeHidden();
  expect(prompts).toEqual([]);
  await goto(page, URL_OF.adjustment);
  await openChooser(drawer(page), FIELD.adjustment.label);
  await page.keyboard.press("Escape");
  await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer(page)).toBeHidden();
  expect(prompts).toEqual([]);
  await goto(page, URL_OF.adjustment);
  await chooseAccount(drawer(page), FIELD.adjustment.label, state.savings);
  await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => prompts.length).toBe(1);
  await expect(drawer(page)).toBeVisible();
  answer = "accept";
  await goto(page, URL_OF.expense);
  answer = "dismiss";
  const beforeTypeChange = prompts.length;
  await pick(page, "method", state.usdDebit);
  await drawer(page).getByLabel("Transaction type", { exact: true }).selectOption("income");
  await expect.poll(() => prompts.length).toBe(beforeTypeChange + 1);
  await expect(page).toHaveURL(/create=expense/);
  expect(errors).toEqual([]);
});

test("22: a refused save keeps the account and the currency", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.expense);
  await pick(page, "method", state.usdDebit);
  await drawer(page).getByLabel("Amount", { exact: true }).fill("1.555");
  await drawer(page).getByLabel("Category", { exact: true }).selectOption(state.groceries);
  await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
  await expect(page.locator("#transaction-amount-error")).toHaveText("USD allows at most 2 decimal places.");
  expect(page.url()).not.toContain("notice=");
  await expect(drawer(page).getByLabel("Currency", { exact: true })).toHaveValue("USD");
  await expect(chooserOf(page, "method")).toContainText("USD account");
  expect(await hiddenValue(page, "paymentMethodId")).toBe(state.usdDebit);
  expect(errors).toEqual([]);
});

test("23: Edit details keeps both accounts chosen, and a choice after it works", async ({ page }) => {
  const errors = watchErrors(page);
  await goto(page, URL_OF.transfer);
  await pick(page, "source", state.mainBank);
  await pick(page, "destination", state.usdAccount);
  await drawer(page).getByLabel(/Amount sent/).fill("1000");
  await drawer(page).getByLabel(/Amount received/).fill("7.5");
  await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
  await expect(drawer(page).getByRole("heading", { name: "Review transfer", exact: true })).toBeVisible();
  await drawer(page).getByRole("button", { name: "Edit details", exact: true }).click();
  await expect(chooserOf(page, "source")).toContainText("Main bank");
  await expect(chooserOf(page, "destination")).toContainText("USD account");
  expect(await hiddenValue(page, "sourceAccountId")).toBe(state.mainBank);
  expect(await hiddenValue(page, "destinationAccountId")).toBe(state.usdAccount);
  await pick(page, "destination", state.savings);
  expect(await hiddenValue(page, "destinationAccountId")).toBe(state.savings);
  expect(errors).toEqual([]);
});

test("24: what the field shows is what is sent, after a reload and after Back", async ({ page }) => {
  const errors = watchErrors(page);
  page.on("dialog", (prompt) => prompt.accept());
  const shownMatchesSent = async () => {
    const sent = await hiddenValue(page, "accountId");
    await expect(chooserOf(page, "adjustment").locator(".ac-name-main")).toHaveText(nameOfId(sent));
  };
  await goto(page, URL_OF.adjustment);
  await pick(page, "adjustment", state.wallet);
  await page.reload();
  await expect(drawer(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shownMatchesSent();
  await pick(page, "adjustment", state.wallet);
  // The open drawer is modal and covers the sidebar, so the page is left by its address: the unsaved draft asks, and is accepted.
  await page.goto("/accounts");
  await page.goBack();
  await expect(drawer(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shownMatchesSent();
  expect(errors).toEqual([]);
});

test("8: saves: one of each type saves through the chooser, and the API reads the chosen accounts", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize(PHONE);
  const suffix = randomUUID().slice(0, 8);
  const merchant = `Save 8 expense ${suffix}`;
  await goto(page, URL_OF.expense);
  await drawer(page).getByLabel("Amount", { exact: true }).fill("1234");
  await drawer(page).getByLabel("Category", { exact: true }).selectOption(state.groceries);
  await drawer(page).getByLabel(/^Merchant or source/).fill(merchant);
  await pick(page, "method", state.pocketCash);
  await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
  await expect(page).toHaveURL(/notice=/);

  const incomeMerchant = `Save 8 income ${suffix}`;
  await goto(page, URL_OF.income);
  await drawer(page).getByLabel("Amount", { exact: true }).fill("500");
  await drawer(page).getByLabel("Category", { exact: true }).selectOption(state.salary);
  await drawer(page).getByLabel(/^Merchant or source/).fill(incomeMerchant);
  await pick(page, "method", state.salaryTransfer);
  await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
  await expect(page).toHaveURL(/notice=/);

  const settlementNote = `Save 8 settlement ${suffix}`;
  await goto(page, URL_OF.settlement);
  await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: state.everydayCard });
  await pick(page, "settlement", state.savings);
  await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("300");
  await drawer(page).getByLabel(/^Note/).fill(settlementNote);
  await drawer(page).getByRole("button", { name: "Record card settlement", exact: true }).click();
  await expect(page).toHaveURL(/notice=/);

  const reason = `Save 8 adjustment ${suffix}`;
  await goto(page, URL_OF.adjustment);
  await pick(page, "adjustment", state.wallet);
  await drawer(page).getByLabel(/Signed amount/).fill("-2");
  await drawer(page).getByLabel("Why is the balance changing?", { exact: true }).fill(reason);
  await drawer(page).getByRole("button", { name: "Review adjustment", exact: true }).click();
  await drawer(page).getByRole("button", { name: "Confirm and post adjustment", exact: true }).click();
  await expect(page).toHaveURL(/notice=adjusted$/);

  const transferNote = `Save 8 transfer ${suffix}`;
  await goto(page, URL_OF.transfer);
  await pick(page, "source", state.mainBank);
  await pick(page, "destination", state.usdAccount);
  await drawer(page).getByLabel(/Amount sent/).fill("100");
  await drawer(page).getByLabel(/Amount received/).fill("0.7");
  await drawer(page).getByLabel(/^Note/).fill(transferNote);
  await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
  await drawer(page).getByRole("button", { name: "Confirm and post transfer", exact: true }).click();
  await expect(page).toHaveURL(/notice=transferred$/);

  const find = async (filter) => (await api(page.request, "GET", `/rest/v1/transactions?select=id,payment_method_id&${filter}`, state.token));
  const entriesOf = async (id) => (await api(page.request, "GET", `/rest/v1/account_entries?select=account_id&transaction_id=eq.${id}`, state.token)).map((entry) => entry.account_id).sort();
  const [expense] = await find(`merchant=eq.${encodeURIComponent(merchant)}`);
  expect(expense.payment_method_id).toBe(state.pocketCash);
  expect(await entriesOf(expense.id)).toEqual([state.wallet]);
  const [income] = await find(`merchant=eq.${encodeURIComponent(incomeMerchant)}`);
  expect(income.payment_method_id).toBe(state.salaryTransfer);
  expect(await entriesOf(income.id)).toEqual([state.mainBank]);
  const [settlement] = await find(`note=eq.${encodeURIComponent(settlementNote)}`);
  expect(await entriesOf(settlement.id)).toEqual([state.savings]);
  const [adjustment] = await find(`adjustment_reason=eq.${encodeURIComponent(reason)}`);
  expect(await entriesOf(adjustment.id)).toEqual([state.wallet]);
  const [transfer] = await find(`note=eq.${encodeURIComponent(transferNote)}`);
  expect(await entriesOf(transfer.id)).toEqual([state.mainBank, state.usdAccount].sort());
  expect(errors).toEqual([]);
});
