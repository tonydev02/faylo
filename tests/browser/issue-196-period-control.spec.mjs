import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #196: the period control (year and month grid, arrows, bounds) on Dashboard, Categories and Transactions, and the
// Monthly summary card rework. Every figure is seeded synthetic JPY, so the expected values below are written out here.

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 640 };

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// The month key (first day) n months from a month key.
function monthKey(base, months) {
  const date = new Date(`${base.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function dayIn(monthStart, day) {
  return `${monthStart.slice(0, 7)}-${String(day).padStart(2, "0")}`;
}

function monthName(key) {
  return `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

function grouped(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function yen(value) {
  return `¥${grouped(value)}`;
}

// Synthetic history (default start day 1, so periods are calendar months). The earliest transaction is in December three
// years before the current year, so December of that year is the earliest reachable period.
function buildFixture(today) {
  const currentMonth = `${today.slice(0, 7)}-01`;
  const earliest = `${Number(today.slice(0, 4)) - 3}-12-01`;
  const offset = (key) => {
    const a = new Date(`${key.slice(0, 7)}-01T00:00:00.000Z`);
    const b = new Date(`${earliest.slice(0, 7)}-01T00:00:00.000Z`);
    return (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + a.getUTCMonth() - b.getUTCMonth();
  };
  const months = {};
  // Income and expense per month, in yen. Months not listed have no transactions (dimmed in the grid).
  const plan = [
    { at: earliest, income: [[10, 268000]], expense: [[12, 201340]] },
    { at: monthKey(earliest, 1), income: [[5, 236000]], expense: [[9, 201200], [20, 14000]] },
    { at: monthKey(earliest, 4), expense: [[6, 45000]] },
    { at: monthKey(earliest, 6), income: [[4, 241000]], expense: [[8, 187650]] },
    { at: monthKey(currentMonth, -2), income: [[3, 260000]], expense: [[11, 230000]] },
    { at: monthKey(currentMonth, -1), income: [[5, 284000]], expense: [[7, 40740], [18, 12000]] },
    { at: currentMonth, income: [[3, 312000]], expense: [[9, 44860]] },
  ];
  const rows = [];
  for (const entry of plan) {
    const key = entry.at.slice(0, 7);
    months[key] = { income: 0, expense: 0 };
    for (const [day, amount] of entry.income ?? []) {
      months[key].income += amount;
      rows.push({ kind: "income", amount, day: dayIn(entry.at, day), category: "salary" });
    }
    for (const [day, amount] of entry.expense ?? []) {
      months[key].expense += amount;
      rows.push({ kind: "expense", amount, day: dayIn(entry.at, day), category: "groceries" });
    }
  }
  return { currentMonth, earliest, months, rows, offset };
}

function authSession() {
  return readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8").then((text) => {
    const authState = JSON.parse(text);
    const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
    assert.ok(cookie, "the local synthetic owner session must exist");
    return JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  });
}

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { data: body }),
  });
  const text = await response.text();
  const value = text.length > 0 ? JSON.parse(text) : null;
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

async function createAccount(page, { name, openingDate }) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption("bank");
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill("100000");
  await page.getByLabel("Opening effective date").fill(openingDate);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}

async function createCategory(page, { name, kind }) {
  await page.goto("/categories?create=category");
  await page.getByRole("radiogroup", { name: "Type", exact: true }).getByRole("radio", { name: kind === "income" ? "Income" : "Expense", exact: true }).click();
  await page.getByLabel("Category name").fill(name);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

// Seeds the fixture through the owner's session: one account before the earliest month, two categories, and the rows.
async function seedHistory(page, request) {
  const session = await authSession();
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const fixture = buildFixture(tokyoToday());
  const openingDate = `${Number(fixture.earliest.slice(0, 4)) - 1}-01-01`;
  await createAccount(page, { name: "Period control account", openingDate });
  await createCategory(page, { name: "Period salary", kind: "income" });
  await createCategory(page, { name: "Period groceries", kind: "expense" });
  const categories = await apiJson(request, "/rest/v1/categories?select=id,name,kind", token);
  const categoryId = (name) => {
    const category = categories.find((row) => row.name === name);
    assert.ok(category, `synthetic category ${name} must exist`);
    return category.id;
  };
  const ids = { salary: categoryId("Period salary"), groceries: categoryId("Period groceries") };
  for (const row of fixture.rows) {
    const transactionId = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
      p_idempotency_key: randomUUID(),
      p_transaction_kind: row.kind,
      p_occurred_on: row.day,
      p_amount: String(row.amount),
      p_currency_code: "JPY",
      p_category_id: ids[row.category],
      p_payment_method_id: null,
      p_entries: [],
      p_source: "manual",
      p_merchant: "Synthetic period row",
      p_note: "Synthetic fixture for the period control.",
      p_adjustment_reason: null,
      p_occurred_at: null,
    });
    // A JPY row is reported at rate one, as the app records it on save (the identity snapshot).
    await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
      p_transaction_id: transactionId,
      p_idempotency_key: randomUUID(),
      p_status: "resolved",
      p_rate_to_jpy: 1,
      p_source_kind: "identity",
      p_provider_code: null,
      p_rate_effective_on: row.day,
      p_fetched_at: null,
      p_provider_metadata: {},
      p_resolution_reason: null,
      p_cache_rates: [],
      p_cache_requested_from: null,
      p_cache_requested_through: null,
    });
  }
  return fixture;
}

function periodPanel(page) {
  return page.getByRole("dialog", { name: "Choose a period" });
}

function periodName(page) {
  return page.getByRole("group", { name: "Reporting period" }).getByRole("button", { name: /^(?!Previous|Next)/ }).first();
}

async function openPeriodPanel(page) {
  await page.getByRole("group", { name: "Reporting period" }).getByRole("button", { name: /·|^[A-Z][a-z]+ \d{4}$/ }).first().click();
  await expect(periodPanel(page)).toBeVisible();
}

test.describe("Dashboard period control and Monthly summary (#196)", () => {
  test.describe.configure({ mode: "serial" });

  test("seeded history: the control, the bounds and the card figures", async ({ page, request }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
    const fixture = await seedHistory(page, request);
    const earliestKey = fixture.earliest;
    const currentKey = fixture.currentMonth;

    await page.goto(`/?month=${currentKey.slice(0, 7)}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await expect(card.getByRole("group", { name: "Reporting period" })).toBeVisible();
    await expect(card.getByRole("button", { name: `${monthName(currentKey)} · so far` })).toBeVisible();

    // Previous arrow walks back one month and the URL carries the month parameter.
    await card.getByRole("link", { name: "Previous period" }).click();
    const previousKey = monthKey(currentKey, -1).slice(0, 7);
    await expect(page).toHaveURL(new RegExp(`month=${previousKey}`));
    await expect(card.getByRole("button", { name: monthName(monthKey(currentKey, -1)) })).toBeVisible();

    // The Monthly summary shows the seeded income and expenses of the period.
    const lastMonth = fixture.months[previousKey];
    await expect(card.getByText(yen(lastMonth.income), { exact: true })).toBeVisible();
    await expect(card.getByText(yen(lastMonth.expense), { exact: true })).toBeVisible();

    // The earliest transaction's period has no earlier period to compare.
    await page.goto(`/?month=${earliestKey.slice(0, 7)}`);
    await expect(card.getByText("No earlier period to compare", { exact: true })).toBeVisible();
    await expect(card.getByRole("link", { name: "Previous period" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Previous period" })).toBeDisabled();
  });
});
