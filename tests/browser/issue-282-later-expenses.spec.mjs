import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";
import { sessionCookie } from "./session.mjs";

// #282, changed by #296: the expenses dated later in the period are set aside from the Daily allowance card at once. The line
// names them, and the figure, the budget left and the warnings count them. The local proxy answers two reads with fixed
// values, as in the #279 file: the current period ends in 2 days, and the exchange rates (yen, dong and, for the dollar
// case, a dollar rate). Everything else is real rows of this file's own synthetic owner.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const SHOTS = "test-results/later-expenses";
const DESKTOP = { width: 1440, height: 900 };
const MUTED = "rgb(163, 170, 166)";
const TOKYO = "Asia/Tokyo";
const PLENTY = [["Savings", "bank", "JPY", "620000"], ["Everyday bank", "bank", "JPY", "372000"], ["Wallet", "cash", "JPY", "48000"], ["Dong account", "bank", "VND", "31990000"]];
const LOW = [["Savings", "bank", "JPY", "10000"], ["Everyday bank", "bank", "JPY", "8000"], ["Wallet", "cash", "JPY", "6000"]];
// The line under the figure (#296): what is set aside, and which part of it comes from the budget only.
const SET_ASIDE = (amounts, tail = "") => `Already set aside: ${amounts} of expenses later this period${tail}`;
const BUDGET_ONLY = ", from the budget only";
const DONG_ESTIMATE = " (at today’s rate)";

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

let token;
let period;
let categoryId;
let incomeCategoryId;
let creditCardId;
let zone = TOKYO;
const later = [];
let spentToday;

const dateIn = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
function day(offset = 0) {
  const date = new Date(`${dateIn(zone)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function api(method, pathName, body) {
  const response = await fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${pathName} failed: ${response.status} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// The dollar rate is only given when asked: without it a dollar expense has no rate, which one test needs.
async function world({ daysLeft = 3, fail = [], dollar = false } = {}) {
  const rate = (base_currency, value) => ({ base_currency, rate: value, effective_on: day(), fetched_at: new Date().toISOString() });
  const respond = {
    "/rest/v1/rpc/get_latest_reporting_fx_rates": [rate("VND", "0.0062519537"), ...(dollar ? [rate("USD", "150")] : [])],
    "/rest/v1/rpc/reporting_periods": [{ ...period, end_on: day(daysLeft - 1) }],
  };
  const response = await fetch(`${PROXY}/__control`, { method: "POST", body: JSON.stringify({ listTransactions: "ok", fail, respond }) });
  assert.equal(response.status, 200, "the local proxy accepts the control request");
}

async function setAccounts(rows) {
  await api("DELETE", `/rest/v1/accounts?user_id=eq.${OWNER_ID}`);
  return api("POST", "/rest/v1/accounts", rows.map(([name, kind, currency, balance]) => ({
    user_id: OWNER_ID, name, account_kind: kind, currency_code: currency, opening_balance: balance, opening_as_of: day(-40),
  })));
}

async function readPeriod() {
  [period] = await api("POST", "/rest/v1/rpc/reporting_periods", { p_count: 1 });
}

async function setLimit(limit) {
  await api("DELETE", `/rest/v1/monthly_budgets?user_id=eq.${OWNER_ID}`);
  await api("POST", "/rest/v1/monthly_budgets", { user_id: OWNER_ID, period_key: period.period_key, limit_jpy: limit });
}

function post(kind, offset, fields = {}) {
  return api("POST", "/rest/v1/rpc/post_transaction", {
    p_idempotency_key: randomUUID(), p_transaction_kind: kind, p_occurred_on: day(offset), p_amount: null, p_currency_code: null, p_category_id: null,
    p_payment_method_id: null, p_entries: [], p_source: "manual", p_merchant: null, p_note: null, p_adjustment_reason: null, p_occurred_at: null, ...fields,
  });
}

const expense = (offset, amount, currency = "JPY", fields = {}) => post("expense", offset, { p_amount: amount, p_currency_code: currency, p_category_id: categoryId, p_merchant: "Sample expense", ...fields });

async function expenseLater(...values) {
  const id = await expense(...values);
  later.push(id);
  return id;
}

// An expense dated today, with the identity conversion the app records for yen.
async function expenseToday(amount) {
  const id = await expense(0, amount);
  await api("POST", "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", {
    p_transaction_id: id, p_idempotency_key: randomUUID(), p_status: "resolved", p_rate_to_jpy: "1", p_source_kind: "identity", p_provider_code: null,
    p_rate_effective_on: day(), p_fetched_at: null, p_provider_metadata: {}, p_resolution_reason: null, p_cache_rates: [], p_cache_requested_from: null, p_cache_requested_through: null,
  });
  return id;
}

const voidOne = (id) => api("POST", "/rest/v1/rpc/void_transaction", { p_transaction_id: id, p_reason: "Synthetic #282 fixture" });
async function voidLater() {
  for (const id of later.splice(0)) await voidOne(id);
}

const card = (page) => page.getByRole("region", { name: "Daily allowance", exact: true });
const figure = (page) => card(page).getByTestId("daily-allowance-figure");
const warning = (page) => card(page).getByTestId("daily-allowance-warning");
const line = (page) => card(page).getByTestId("daily-allowance-later");

async function open(page) {
  await page.goto("/");
  await expect(figure(page)).toBeVisible();
}

// Under the figure, under the warning when there is one, above the two rows; one grey line of text without a link.
async function expectLine(page, text) {
  await expect(line(page)).toHaveText(text);
  await expect(line(page)).toHaveCSS("color", MUTED);
  await expect(line(page).locator("a, button, [tabindex]")).toHaveCount(0);
  const order = await card(page).evaluate((element) => [...element.children].slice(1).map((child) => child.dataset.testid ?? child.tagName));
  const hasWarning = await warning(page).count() === 1;
  expect(order).toEqual(["daily-allowance-figure", ...(hasWarning ? ["daily-allowance-warning"] : []), "daily-allowance-later", "DL"]);
  // The card still states one daily figure.
  expect((await card(page).innerText()).match(/a day|for today/g)).toHaveLength(1);
}

async function expectFits(page) {
  const problems = await page.evaluate(() => {
    const box = document.querySelector('section[aria-labelledby="daily-allowance-title"]');
    const edge = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight);
    return [...box.querySelectorAll("*")]
      .filter((element) => !element.closest(".sr-only") && element.getClientRects().length > 0 && element.getBoundingClientRect().right > edge + 0.5)
      .map((element) => `${element.tagName} "${element.textContent.slice(0, 40)}" spills`);
  });
  expect(problems).toEqual([]);
}

// After a resize: the real font is in, and the shell's 150ms padding transition (1440 to phone) has ended.
async function settled(page) {
  await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map((animation) => animation.finished.catch(() => {}))]));
}

// The card fits at every width, and pictures for the review against the mockup go to the ignored test-results folder.
async function shots(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    await settled(page);
    await expectFits(page);
    if (width === 1024) continue;
    // Clear of the phone's bottom bar.
    await card(page).evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.screenshot({ path: path.join(SHOTS, `later-${name}-${width}.png`) });
    await card(page).screenshot({ path: path.join(SHOTS, `later-${name}-card-${width}.png`) });
  }
  await page.setViewportSize(DESKTOP);
}

test.beforeAll(async () => {
  assert.ok(PROXY && ["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname), "this file needs the local proxy and local Supabase");
  token = JSON.parse(Buffer.from((await sessionCookie()).value.slice("base64-".length), "base64url").toString("utf8")).access_token;
  await readPeriod();
  const categories = await api("POST", "/rest/v1/categories", [
    { user_id: OWNER_ID, kind: "expense", name: "Groceries" },
    { user_id: OWNER_ID, kind: "income", name: "Salary" },
  ]);
  categoryId = categories.find((row) => row.kind === "expense").id;
  incomeCategoryId = categories.find((row) => row.kind === "income").id;
  [{ id: creditCardId }] = await api("POST", "/rest/v1/payment_methods", [{ user_id: OWNER_ID, name: "Sample credit card", method_kind: "credit_card", linked_account_id: null }]);
  await setLimit(330000);
});

test.afterAll(async () => {
  await fetch(`${PROXY}/__control`, { method: "POST", body: "{}" });
});

test("an expense dated today is in the figure, so there is no line", async ({ page }) => {
  await setAccounts(PLENTY);
  spentToday = await expenseToday("280000");
  await world();
  await open(page);
  await expect(figure(page)).toHaveText("¥16,666 a day");
  await expect(line(page)).toHaveCount(0);
  await shots(page, "none");
});

test("under the apricot warning; hidden amounts keep the words", async ({ page }) => {
  await setAccounts(LOW);
  // The last day of the period counts.
  await expenseLater(2, "12000");
  await world();
  await open(page);
  await expect(figure(page)).toHaveText("¥8,000 a day");
  await expect(warning(page)).toHaveText("Balance is less than budget left, based on recorded balances");
  await expectLine(page, SET_ASIDE("¥12,000", BUDGET_ONLY));
  await shots(page, "balance");

  const toggle = page.locator('section[aria-labelledby="tracked-assets-title"]').getByRole("button", { name: "Hide amounts" });
  await waitForHydration(toggle);
  await toggle.click();
  await expectLine(page, SET_ASIDE("••••Amount hidden", BUDGET_ONLY));
  await page.reload();
  await expectLine(page, SET_ASIDE("••••Amount hidden", BUDGET_ONLY));
  expect(await card(page).innerText()).not.toMatch(/[¥₫$]\s?\d/);
  await shots(page, "hidden");
});

test("an expense paid by credit card lowers the budget left, not the balance", async ({ page }) => {
  await setAccounts(PLENTY);
  await expenseLater(1, "30000", "JPY", { p_payment_method_id: creditCardId });
  await world();
  await open(page);
  // 50,000 − 12,000 − 30,000 = 8,000, and 8,000 ÷ 3 days.
  await expect(figure(page)).toHaveText("¥2,666 a day");
  await expectLine(page, SET_ASIDE("¥42,000", BUDGET_ONLY));
  // Two lines on a phone: the part about the budget wraps under the amount.
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page);
  expect((await line(page).boundingBox()).height).toBe(40);
  await shots(page, "one");
});

test("only posted expenses up to the last day count", async ({ page }) => {
  const [savings, everyday] = await api("GET", `/rest/v1/accounts?select=id&user_id=eq.${OWNER_ID}&currency_code=eq.JPY&account_kind=eq.bank`);
  const entry = (account, amount) => ({ account_id: account.id, amount, currency_code: "JPY" });
  await post("income", 1, { p_amount: "1000", p_currency_code: "JPY", p_category_id: incomeCategoryId });
  await post("transfer", 1, { p_entries: [entry(savings, "-2000"), entry(everyday, "2000")] });
  await post("card_settlement", 1, { p_amount: "4000", p_currency_code: "JPY", p_payment_method_id: creditCardId, p_entries: [entry(savings, "-4000")] });
  await post("balance_adjustment", 1, { p_amount: "-8000", p_currency_code: "JPY", p_adjustment_reason: "Synthetic correction", p_entries: [entry(savings, "-8000")] });
  await voidOne(await expense(1, "16000"));
  // The day after the period's last day. Voided with the others: for an owner one day ahead (the last test) it is inside the period.
  await expenseLater(3, "32000");
  await world();
  await open(page);
  await expect(figure(page)).toHaveText("¥2,666 a day");
  await expectLine(page, SET_ASIDE("¥42,000", BUDGET_ONLY));
});

test("under the rose warning", async ({ page }) => {
  await setLimit(265000);
  await world();
  await open(page);
  // 265,000 − 280,000 − 42,000 = −57,000, and −57,000 ÷ 3 days. Over budget before the later expenses too, so no tail.
  await expect(figure(page)).toHaveText("−¥19,000 a day");
  await expect(warning(page)).toHaveText("Over budget by ¥57,000");
  await expectLine(page, SET_ASIDE("¥42,000", BUDGET_ONLY));
  await shots(page, "over");
  await setLimit(330000);
});

test("another currency is counted at today's rate, and named as such", async ({ page }) => {
  await expenseLater(1, "3200000", "VND");
  await world();
  await open(page);
  // 50,000 − 42,000 − 20,006 = −12,006. ₫3,200,000 × 0.0062519537 = ¥20,006.
  await expect(figure(page)).toHaveText("−¥4,002 a day");
  await expect(warning(page)).toHaveText("Over budget by ¥12,006 after expenses later this period");
  await expectLine(page, SET_ASIDE(`¥42,000 and ₫3,200,000${DONG_ESTIMATE}`, BUDGET_ONLY));
  await shots(page, "foreign");
  await expenseLater(1, "12.30", "USD");
  await expenseLater(2, "4.50", "USD");
  await world({ dollar: true });
  await open(page);
  // The dollars at 150 yen each: $16.80 is ¥2,520, in two expenses of ¥1,845 and ¥675.
  await expect(figure(page)).toHaveText("−¥4,842 a day");
  await expect(warning(page)).toHaveText("Over budget by ¥14,526 after expenses later this period");
  await expectLine(page, SET_ASIDE(`¥42,000, ₫3,200,000${DONG_ESTIMATE} and $16.80${DONG_ESTIMATE}`, BUDGET_ONLY));
  await shots(page, "three-currencies");
  await voidLater();
  await expenseLater(1, "3200000", "VND");
  await world();
  await open(page);
  await expect(figure(page)).toHaveText("¥9,998 a day");
  await expectLine(page, SET_ASIDE(`₫3,200,000${DONG_ESTIMATE}`, BUDGET_ONLY));
  await shots(page, "foreign-only");
  // A dollar expense with no rate is not named, and the budget becomes an upper limit: 29,994 ÷ 3 days.
  await expenseLater(1, "12.30", "USD");
  await world();
  await open(page);
  await expect(figure(page)).toHaveText("At most ¥9,998 a day");
  await expect(line(page)).toHaveText(SET_ASIDE(`₫3,200,000${DONG_ESTIMATE}`, BUDGET_ONLY));
  await expect(card(page).locator("dl")).toContainText("At most ¥29,9941 expense not counted · rate missing");
  await shots(page, "no-rate");
});

test("a read that fails says so, and the figure is an upper limit", async ({ page }) => {
  await world({ fail: ["/rest/v1/transactions"] });
  await open(page);
  // Nothing is set aside, so both figures are upper limits.
  await expect(figure(page)).toHaveText("At most ¥16,666 a day");
  await expectLine(page, "Expenses later this period could not be loaded, so none are set aside.");
  await shots(page, "failed");
});

test("on the last day of the period there is no line", async ({ page }) => {
  await world({ daysLeft: 1 });
  await open(page);
  await expect(figure(page)).toHaveText("¥50,000 for today");
  await expect(line(page)).toHaveCount(0);
});

test("more than 100 expenses are all counted", async ({ page }) => {
  await voidLater();
  for (let batch = 0; batch < 6; batch += 1) await Promise.all(Array.from({ length: 20 }, () => expenseLater(1, "7")));
  await world();
  await open(page);
  // 50,000 − 840 = 49,160, and 49,160 ÷ 3 days.
  await expect(figure(page)).toHaveText("¥16,386 a day");
  await expectLine(page, SET_ASIDE("¥840", BUDGET_ONLY));
});

test("very long amounts fit", async ({ page }) => {
  await voidLater();
  await expenseLater(1, "128450000");
  await expenseLater(1, "1284500000", "VND");
  await world();
  await open(page);
  // 50,000 − 128,450,000 − 8,030,635 is below zero, and its third part is rounded down.
  await expect(figure(page)).toHaveText("−¥45,476,879 a day");
  await expect(warning(page)).toHaveText("Over budget by ¥136,430,635 after expenses later this period");
  await expectLine(page, SET_ASIDE(`¥128,450,000 and ₫1,284,500,000${DONG_ESTIMATE}`, BUDGET_ONLY));
  await shots(page, "long");
});

test("today is the owner's own day, not Tokyo's", async ({ page }) => {
  await voidLater();
  await voidOne(spentToday);
  // One of the two always has another date than Tokyo: Pago Pago until 20:00 in Tokyo, Kiritimati from 19:00.
  const other = ["Pacific/Pago_Pago", "Pacific/Kiritimati"].find((candidate) => dateIn(candidate) !== dateIn(TOKYO));
  const setZone = async (value) => {
    await api("DELETE", `/rest/v1/user_preferences?user_id=eq.${OWNER_ID}`);
    await api("POST", "/rest/v1/user_preferences", { user_id: OWNER_ID, base_currency: "JPY", timezone: value });
    zone = value;
    await readPeriod();
    await setLimit(330000);
  };
  try {
    await setZone(other);
    await expenseToday("30000");
    await expenseLater(1, "7000");
    await world();
    await open(page);
    // Today's is in the figure and tomorrow's is set aside from it: (330,000 - 30,000 - 7,000) / 3.
    await expect(figure(page)).toHaveText("¥97,666 a day");
    await expectLine(page, SET_ASIDE("¥7,000", BUDGET_ONLY));
  } finally {
    await setZone(TOKYO);
  }
});
