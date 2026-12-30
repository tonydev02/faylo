import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #130: the Income tab lists each income category with the amount it received this period, converted with the stored
// rates. A category with an unconverted amount reads Rate missing (with the foreign amount beneath), never zero, and the
// period total reads At least with the rate count. The Income tab has one Received card, no footnote and no old block.
// Fixtures are synthetic and written through the REST API for this run's own owner (run this file alone).
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.resolve(process.cwd(), "test-results/issue-130");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1920, height: 1000 };

test.describe.configure({ mode: "serial" });

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftMonthStart(value, months) {
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function tokyoMidnight(date) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString();
}

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    data: body,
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

async function session() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const value = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(value.user.id, OWNER_ID);
  return value.access_token;
}

async function postIncome(request, token, { categoryId, amount, currency, occurredOn, merchant }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "income",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 130 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: tokyoMidnight(occurredOn),
  });
}

async function apiPatch(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "PATCH",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text;
}

// A JPY amount is converted at 1 (the identity snapshot the app records for yen).
async function addIdentitySnapshot(request, token, transactionId, occurredOn) {
  return apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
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

function rowFor(page, name) {
  return page.locator(".cat-row").filter({ has: page.locator(".cat-row-name", { hasText: name }) });
}

function summary(page) {
  return page.getByRole("region", { name: "Income summary" });
}

function listPanel(page) {
  return page.getByRole("tabpanel", { name: /^Income/ });
}

async function capture(page, filename) {
  await mkdir(SHOTS, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS, filename), fullPage: false });
}

// The owner starts empty, so this runs first. Income this period (current month): Salary 412,000 (wallet, green), Freelance
// 58,000 (laptop, blue), Interest 1,240 (percent), Gifts received 20,000 (gift, violet), Refunds 120 USD with no rate
// (teal). Side project is an archived income category with nothing received.
test.describe("Income fixtures", () => {
  test.use({ viewport: DESKTOP });

  test("the synthetic income categories and receipts are created", async ({ request }) => {
    const token = await session();
    const today = tokyoToday();
    const currentMonth = `${today.slice(0, 7)}-01`;
    const occurredOn = currentMonth;
    const accounts = await apiJson(request, "/rest/v1/accounts", token, [{
      user_id: OWNER_ID,
      name: `Issue 130 synthetic account ${OWNER_ID.slice(0, 8)}`,
      account_kind: "bank",
      currency_code: "JPY",
      opening_balance: "0",
      opening_as_of: shiftMonthStart(currentMonth, -6),
    }]);
    assert.ok(accounts.length === 1, "the synthetic account must be created");
    const categories = await apiJson(request, "/rest/v1/categories", token, [
      { user_id: OWNER_ID, kind: "income", name: "Salary", icon: "wallet" },
      { user_id: OWNER_ID, kind: "income", name: "Freelance", icon: "laptop" },
      { user_id: OWNER_ID, kind: "income", name: "Interest", icon: "percent" },
      { user_id: OWNER_ID, kind: "income", name: "Refunds", icon: "refund" },
      { user_id: OWNER_ID, kind: "income", name: "Gifts received", icon: "gift" },
      { user_id: OWNER_ID, kind: "income", name: "Side project", icon: "briefcase" },
    ]);
    // Archiving is an update of archived_at, as the app does it (the insert grant does not cover that column).
    await apiPatch(request, `/rest/v1/categories?id=eq.${categories.find((row) => row.name === "Side project").id}`, token, { archived_at: new Date().toISOString() });
    const idOf = (name) => categories.find((row) => row.name === name)?.id;
    const receipts = [
      { name: "Salary", amount: "412000", currency: "JPY", merchant: "Synthetic employer" },
      { name: "Freelance", amount: "58000", currency: "JPY", merchant: "Synthetic client" },
      { name: "Interest", amount: "1240", currency: "JPY", merchant: "Synthetic bank" },
      { name: "Gifts received", amount: "20000", currency: "JPY", merchant: "Synthetic relative" },
    ];
    for (const receipt of receipts) {
      const id = await postIncome(request, token, { categoryId: idOf(receipt.name), amount: receipt.amount, currency: receipt.currency, occurredOn, merchant: receipt.merchant });
      await addIdentitySnapshot(request, token, id, occurredOn);
    }
    // No snapshot: the USD amount is unconverted, so Refunds reads Rate missing.
    await postIncome(request, token, { categoryId: idOf("Refunds"), amount: "120", currency: "USD", occurredOn, merchant: "Synthetic refund" });
  });
});

function defineSuite(name, viewport) {
  const size = `${viewport.width}x${viewport.height}`;
  test.describe(`income tab at ${size}`, () => {
    test.use({ viewport });

    test("the income tab has one Received card, the received amounts and no old block or footnote", async ({ page }) => {
      await page.goto("/categories?tab=income");
      await expect(page).toHaveURL(/tab=income/);
      await expect(summary(page)).toBeVisible();
      await expect(summary(page)).toContainText("Received");
      await expect(summary(page)).toContainText("At least ¥491,240");
      await expect(summary(page)).toContainText("5 income categories · not budgeted · 1 rate missing");
      // The old block, its coverage line and the footnote are not shown.
      await expect(page.getByText("Received this period", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Income is shown as a total. Income categories are not budgeted.", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Not budgeted", { exact: true })).toHaveCount(0);
      // The expense cards are hidden on this tab.
      await expect(page.getByRole("region", { name: "Monthly budget summary" })).toHaveCount(0);
      // Each row carries its received amount, converted with the stored rates.
      await expect(rowFor(page, "Salary").locator(".cat-row-amount")).toHaveText("¥412,000");
      await expect(rowFor(page, "Freelance").locator(".cat-row-amount")).toHaveText("¥58,000");
      await expect(rowFor(page, "Interest").locator(".cat-row-amount")).toHaveText("¥1,240");
      await expect(rowFor(page, "Gifts received").locator(".cat-row-amount")).toHaveText("¥20,000");
      // The unconverted row never reads ¥0; it names the foreign amount that is not converted.
      const refunds = rowFor(page, "Refunds");
      await expect(refunds.locator(".cat-row-amount")).toHaveText("Rate missing");
      await expect(refunds.locator(".cat-row-sub")).toHaveText("$120.00 not converted");
      await expect(refunds).not.toContainText("¥0");
      // The table header names the two columns.
      await expect(page.locator(".cat-table-head")).toContainText("Category");
      await expect(page.locator(".cat-table-head")).toContainText("Received");
      await expect(page.locator(".cat-table-head")).not.toContainText("Spent");
      await capture(page, `income-${size}.png`);
    });

    test("an archived income category sits under Archived and shows its received amount", async ({ page }) => {
      await page.goto("/categories?tab=income");
      const disclosure = page.locator(".cat-archived");
      await expect(disclosure).toBeVisible();
      await waitForHydration(disclosure.getByRole("button").first());
      await disclosure.getByRole("button").first().click();
      const archived = rowFor(page, "Side project");
      await expect(archived).toBeVisible();
      await expect(archived).toContainText("Archived");
      await expect(archived.locator(".cat-row-amount")).toHaveText("¥0");
    });

    test("a period with no income shows ¥0 for every income category", async ({ page }) => {
      const previous = shiftMonthStart(`${tokyoToday().slice(0, 7)}-01`, -1).slice(0, 7);
      await page.goto(`/categories?tab=income&month=${previous}`);
      await expect(summary(page)).toContainText("¥0");
      await expect(summary(page)).not.toContainText("At least");
      await expect(summary(page)).not.toContainText("rate missing");
      await expect(rowFor(page, "Salary").locator(".cat-row-amount")).toHaveText("¥0");
      await expect(rowFor(page, "Refunds").locator(".cat-row-amount")).toHaveText("¥0");
      await capture(page, `income-no-income-${size}.png`);
    });

    test("searching the income tab narrows the list and keeps the amounts", async ({ page }) => {
      await page.goto("/categories?tab=income");
      await waitForHydration(page.getByPlaceholder("Search categories"));
      await page.getByPlaceholder("Search categories").fill("fre");
      await expect(rowFor(page, "Freelance")).toBeVisible();
      await expect(rowFor(page, "Salary")).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: "Showing 1 of 5 active categories" })).toBeVisible();
      await expect(rowFor(page, "Freelance").locator(".cat-row-amount")).toHaveText("¥58,000");
      await capture(page, `income-search-${size}.png`);
    });

    test("an income category opens its drawer from the Income tab", async ({ page }) => {
      await page.goto("/categories?tab=income");
      await rowFor(page, "Freelance").click();
      const dialog = page.getByRole("dialog", { name: "Freelance", exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator(".app-drawer-sub")).toContainText("Income ·");
      await expect(dialog.getByText("Income categories are not budgeted.", { exact: true })).toBeVisible();
      await expect(dialog.getByText("Income is shown as a total", { exact: false })).toHaveCount(0);
      // Let the drawer finish sliding in before the screenshot.
      await page.waitForTimeout(600);
      await capture(page, `income-drawer-${size}.png`);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(/tab=income/);
      await expect(listPanel(page)).toContainText("Salary");
    });
  });
}

defineSuite("desktop", DESKTOP);
defineSuite("wide", WIDE);
defineSuite("phone", PHONE);
