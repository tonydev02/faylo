import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "artifacts/issue-35");

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftMonthStart(value, months) {
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function dayInMonth(monthStart, day = 8) {
  return `${monthStart.slice(0, 7)}-${String(day).padStart(2, "0")}`;
}

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(body === undefined ? {} : { Prefer: "return=representation" }),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  const text = await response.text();
  let value;
  try {
    value = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    value = text;
  }
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

async function capture(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ fullPage: true, path: path.join(ARTIFACTS, filename) });
}

async function createAccount(page, { name, kind, currency = "JPY", balance, openingDate }) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption(kind);
  await page.getByLabel("Currency code").selectOption(currency);
  await page.getByLabel("Opening balance").fill(balance);
  await page.getByLabel("Opening effective date").fill(openingDate);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}

async function createCategory(page, { name, kind = "expense" }) {
  await page.goto("/categories?create=category");
  await page.getByLabel("Kind").selectOption(kind);
  await page.getByLabel("Category name").fill(name);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

async function createPaymentMethod(page, { name, accountName, currency }) {
  await page.goto("/settings");
  await page.getByLabel("Method type").selectOption("debit_card");
  await page.getByLabel("Method name").fill(name);
  await page.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · ${currency}` });
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
}

async function createTransaction(page, { kind, amount, category, method, merchant, date }) {
  await page.goto(`/transactions?create=${kind}`);
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await page.getByLabel("Transaction date").fill(date);
  await page.getByLabel("Category").selectOption({ label: category });
  const methodLabels = {
    "Everyday debit": "Everyday debit · debit card · Everyday account",
    "Travel debit": "Travel debit · debit card · Travel wallet",
  };
  await page.getByLabel("Payment method and account").selectOption({ label: methodLabels[method] });
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("created");
}

async function createBudget(page, { categoryId, month, name, limit }) {
  await page.goto(`/categories?month=${month.slice(0, 7)}&selected=${categoryId}`);
  const inspector = page.getByRole("complementary", { name: "Category inspector" });
  await inspector.getByLabel("Monthly limit · JPY").fill(limit);
  await inspector.getByRole("button", { name: "Add budget" }).click();
  await expect(inspector.getByLabel(`${name} monthly limit in JPY`)).toHaveValue(limit);
}

async function postUnavailableFxExpense(request, token, { categoryId, occurredOn }) {
  const transactionId = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: "46.80",
    p_currency_code: "USD",
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: "Dinner while travelling",
    p_note: "Synthetic local Dashboard visual fixture.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "unavailable",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: new Date().toISOString(),
    p_provider_metadata: { fixture: "unavailable_fx" },
    p_resolution_reason: "No synthetic historical quote was supplied for this visual fixture.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
}

test("Dashboard hierarchy and financial states render with local synthetic fixtures", async ({ page, browser, request }) => {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  const currentMonth = `${today.slice(0, 7)}-01`;
  const openingDate = shiftMonthStart(currentMonth, -8);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No transactions yet" })).toBeVisible();
  await capture(page, "dashboard-empty-desktop.png");

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/");
  await expect(mobile.getByRole("heading", { name: "No transactions yet" })).toBeVisible();
  await capture(mobile, "dashboard-empty-mobile.png");

  await createAccount(page, { name: "Everyday account", kind: "bank", balance: "3000000", openingDate });
  await createAccount(page, { name: "Travel wallet", kind: "cash", currency: "USD", balance: "2500.00", openingDate });
  await createAccount(page, { name: "VND wallet", kind: "cash", currency: "VND", balance: "30000000", openingDate });
  await createAccount(page, { name: "Brokerage ledger", kind: "investment", balance: "800000", openingDate });

  for (const name of ["Food", "Housing", "Transport", "Health", "Travel"]) await createCategory(page, { name });
  await createCategory(page, { name: "Salary", kind: "income" });
  await createPaymentMethod(page, { name: "Everyday debit", accountName: "Everyday account", currency: "JPY" });
  await createPaymentMethod(page, { name: "Travel debit", accountName: "Travel wallet", currency: "USD" });

  const october = shiftMonthStart(currentMonth, -2);
  const november = shiftMonthStart(currentMonth, -1);
  const transactions = [
    { kind: "income", amount: "420000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(october, 5) },
    { kind: "expense", amount: "132000", category: "Housing", method: "Everyday debit", merchant: "Apartment rent", date: dayInMonth(october, 2) },
    { kind: "income", amount: "420000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(november, 5) },
    { kind: "expense", amount: "18400", category: "Food", method: "Everyday debit", merchant: "Neighbourhood grocer", date: dayInMonth(november, 8) },
    { kind: "expense", amount: "132000", category: "Housing", method: "Everyday debit", merchant: "Apartment rent", date: dayInMonth(currentMonth, 2) },
    { kind: "income", amount: "425000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(currentMonth, 3) },
    { kind: "expense", amount: "22460", category: "Food", method: "Everyday debit", merchant: "Market and groceries", date: dayInMonth(currentMonth, 5) },
    { kind: "expense", amount: "9800", category: "Transport", method: "Everyday debit", merchant: "Rail pass", date: dayInMonth(currentMonth, 7) },
    { kind: "expense", amount: "14200", category: "Health", method: "Everyday debit", merchant: "Clinic visit", date: dayInMonth(currentMonth, 9) },
  ];
  for (const transaction of transactions) await createTransaction(page, transaction);

  const categoryRows = await apiJson(request, "/rest/v1/categories?select=id,name,kind", token);
  for (const [name, limit] of [["Food", "60000"], ["Housing", "140000"], ["Transport", "20000"], ["Health", "15000"], ["Travel", "30000"]]) {
    const category = categoryRows.find((row) => row.name === name && row.kind === "expense");
    assert.ok(category, `synthetic category ${name} must exist`);
    await createBudget(page, { categoryId: category.id, month: currentMonth, name, limit });
  }

  await page.goto("/");
  const dashboardCategoryPreview = page.getByRole("region", { name: "Category budgets" });
  await expect(dashboardCategoryPreview.getByRole("link", { name: "Manage categories" })).toHaveAttribute("href", `/categories?month=${currentMonth.slice(0, 7)}`);
  await expect(dashboardCategoryPreview.locator("input, select, button")).toHaveCount(0);
  await expect(page.getByText("Latest posted activity · all months", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Current Tracked Assets" })).toContainText("USD");
  await expect(page.getByRole("region", { name: "Current Tracked Assets" })).toContainText("VND");
  await capture(page, "dashboard-populated-desktop.png");
  await mobile.goto("/");
  await expect(mobile.getByRole("heading", { name: "Spending", exact: true })).toBeVisible();
  await expect(mobile.getByRole("heading", { name: "Current Tracked Assets" })).toBeVisible();
  await capture(mobile, "dashboard-populated-mobile.png");

  const travel = categoryRows.find((row) => row.name === "Travel" && row.kind === "expense");
  assert.ok(travel);
  await postUnavailableFxExpense(request, token, { categoryId: travel.id, occurredOn: today });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Spending report" }).getByText(/Incomplete reference · 1 included transaction has no resolved JPY conversion/)).toBeVisible();
  await expect(page.getByText("JPY conversion unavailable · no eligible historical rate", { exact: true })).toBeVisible();
  await capture(page, "dashboard-incomplete-fx-desktop.png");
  await mobile.goto("/");
  await expect(mobile.getByRole("region", { name: "Spending report" }).getByText(/Incomplete reference · 1 included transaction has no resolved JPY conversion/)).toBeVisible();
  await capture(mobile, "dashboard-incomplete-fx-mobile.png");

  await page.goto("/?month=2010-01");
  await expect(page.getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await capture(page, "dashboard-insufficient-history-desktop.png");
  await mobile.goto("/?month=2010-01");
  await expect(mobile.getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("region", { name: "Current Tracked Assets" })).toContainText("¥3,936,140");
  await capture(mobile, "dashboard-insufficient-history-mobile.png");

  const dimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `mobile Dashboard overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  await mobileContext.close();
});
