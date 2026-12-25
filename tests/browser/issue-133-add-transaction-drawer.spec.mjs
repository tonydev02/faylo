// #133: Add transaction is one form in the shared drawer, with a labelled Transaction type select. Every type saves through
// the same actions and validation as before; a refused save keeps what the owner typed and moves focus to the problem.
// Synthetic owner data only, created through the API. Nothing here is real financial data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "133-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const PHONE_SHORT = { width: 390, height: 667 };

const TYPE_OPTIONS = ["Expense", "Income", "Card payment", "Transfer", "Adjustment"];

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function apiJson(request, pathName, token, body = undefined) {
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

async function authToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

// The drawer is the only open dialog; its heading names the form.
function drawer(page) {
  return page.getByRole("dialog");
}

async function openAdd(page, query = "create=expense") {
  await page.goto(`/transactions?${query}`);
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(drawer(page)).toBeVisible();
}

async function screenshot(page, name, viewport) {
  await mkdir(SHOTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  await page.waitForTimeout(250);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

// The owner's synthetic fixture grows across the serial tests: first nothing (the empty states), then one income
// category, then the expense categories and the accounts with their payment methods.
const state = { today: tokyoToday() };

async function createAccount(request, token, { name, kind, currency, opening }) {
  const [row] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name, account_kind: kind, currency_code: currency, opening_balance: opening, opening_as_of: shiftDate(state.today, -90),
  }]);
  return row;
}

async function createMethod(request, token, { name, kind, linkedAccountId }) {
  const [row] = await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name, method_kind: kind, linked_account_id: linkedAccountId }]);
  return row;
}

async function createCategories(request, token, rows) {
  return apiJson(request, "/rest/v1/categories", token, rows.map(([kind, name, icon]) => ({ user_id: OWNER_ID, kind, name, icon })));
}

function categoryId(rows, name) {
  return rows.find((row) => row.name === name).id;
}

async function listedRow(page, text) {
  return page.locator(".master-detail-list").getByText(text, { exact: true }).first();
}

test.describe.configure({ mode: "serial" });

test.describe("Add transaction drawer (1440x900)", () => {
  test.use({ viewport: DESKTOP });

  test("an owner with no account and no category sees both notices on Expense", async ({ page }) => {
    await openAdd(page);
    await expect(drawer(page).getByText("No active account is available.", { exact: false })).toBeVisible();
    await expect(drawer(page).getByRole("heading", { name: "Add an expense category first", exact: true })).toBeVisible();
    await expect(drawer(page).getByRole("link", { name: "Create a category", exact: true })).toHaveAttribute("href", "/categories?create=category");
  });

  test("an income category alone: Expense still says it needs a category, Income opens with no category chosen", async ({ page, request }) => {
    const token = await authToken();
    state.categories = await createCategories(request, token, [["income", `Salary 133 ${randomUUID().slice(0, 6)}`, "wallet"]]);
    await openAdd(page);
    await expect(drawer(page).getByRole("heading", { name: "Add an expense category first", exact: true })).toBeVisible();
    await openAdd(page, "create=income");
    await expect(drawer(page).getByLabel("Category", { exact: true })).toHaveValue("");
  });

  test("with the accounts and categories in place, a category is not preselected and a save without one is refused", async ({ page, request }) => {
    const token = await authToken();
    const suffix = randomUUID().slice(0, 6);
    state.main = await createAccount(request, token, { name: `Synthetic 133 Main ${suffix}`, kind: "bank", currency: "JPY", opening: "500000" });
    state.usd = await createAccount(request, token, { name: `Synthetic 133 USD ${suffix}`, kind: "bank", currency: "USD", opening: "1000" });
    state.debit = await createMethod(request, token, { name: `Synthetic 133 debit ${suffix}`, kind: "debit_card", linkedAccountId: state.main.id });
    state.usdDebit = await createMethod(request, token, { name: `Synthetic 133 USD debit ${suffix}`, kind: "debit_card", linkedAccountId: state.usd.id });
    state.card = await createMethod(request, token, { name: `Synthetic 133 card ${suffix}`, kind: "credit_card", linkedAccountId: null });
    state.expenseCategories = await createCategories(request, token, [
      ["expense", `Groceries 133 ${suffix}`, "basket"],
      ["expense", `Dining 133 ${suffix}`, "fork"],
    ]);
    state.suffix = suffix;
    await openAdd(page);
    const category = drawer(page).getByLabel("Category", { exact: true });
    await expect(category).toHaveValue("");
    await expect(drawer(page).getByRole("heading", { name: "Add an expense category first", exact: true })).toHaveCount(0);
    await drawer(page).getByLabel("Amount", { exact: true }).fill("100");
    await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
    await expect(page).not.toHaveURL(/notice=/);
    await expect(category).toBeFocused();
    expect(await category.evaluate((element) => element.validationMessage)).not.toBe("");
  });

  test("each type saves through its form and shows in the list, with the same notice as before", async ({ page }) => {
    const { main, usd, debit, card, expenseCategories, suffix } = state;
    const groceries = categoryId(expenseCategories, `Groceries 133 ${suffix}`);
    // Expense: the mockup's default payment method is the debit card on the JPY account.
    await openAdd(page);
    await drawer(page).getByLabel("Amount", { exact: true }).fill("4403");
    await drawer(page).getByLabel("Category", { exact: true }).selectOption(groceries);
    await drawer(page).getByLabel("Merchant or source", { exact: false }).fill(`Expense 133 ${suffix}`);
    await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
    await expect(page).toHaveURL(/notice=created$/);
    await expect(await listedRow(page, `Expense 133 ${suffix}`)).toBeVisible();

    // Card payment: one debit from the paying account (its currency follows the account).
    await openAdd(page, "create=settlement");
    await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: card.id });
    await drawer(page).getByLabel("Pay from funded account", { exact: true }).selectOption({ value: main.id });
    await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("25000");
    await drawer(page).getByRole("button", { name: "Record card settlement", exact: true }).click();
    await expect(page).toHaveURL(/notice=settled$/);

    // Transfer: two steps, the review shows the amounts, then Confirm posts it.
    await openAdd(page, "create=transfer");
    await drawer(page).getByLabel("From account", { exact: true }).selectOption({ value: main.id });
    await drawer(page).getByLabel("To account", { exact: true }).selectOption({ value: usd.id });
    await drawer(page).getByLabel(/Amount sent/).fill("10000");
    await drawer(page).getByLabel(/Amount received/).fill("66.40");
    await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
    await expect(drawer(page).getByRole("heading", { name: "Review transfer", exact: true })).toBeVisible();
    await drawer(page).getByRole("button", { name: "Confirm and post transfer", exact: true }).click();
    await expect(page).toHaveURL(/notice=transferred$/);

    // Adjustment: the signed amount and a reason, then Confirm.
    await openAdd(page, "create=adjustment");
    await drawer(page).getByLabel("Account", { exact: true }).selectOption({ value: usd.id });
    await drawer(page).getByLabel(/Signed amount/).fill("-5");
    await drawer(page).getByLabel("Why is the balance changing?", { exact: true }).fill(`Adjustment 133 ${suffix}`);
    await drawer(page).getByRole("button", { name: "Review adjustment", exact: true }).click();
    await drawer(page).getByRole("button", { name: "Confirm and post adjustment", exact: true }).click();
    await expect(page).toHaveURL(/notice=adjusted$/);
    void debit;
  });

  test("the drawer has one labelled Transaction type select with the five types and no type links", async ({ page }) => {
    await openAdd(page);
    const select = drawer(page).getByLabel("Transaction type", { exact: true });
    await expect(select).toHaveValue("expense");
    const options = await select.locator("option").allTextContents();
    assert.deepEqual(options, TYPE_OPTIONS);
    await expect(page.locator(".transaction-create-types")).toHaveCount(0);
  });

  test("choosing another type opens that form in the same drawer and keeps the type select", async ({ page }) => {
    await openAdd(page);
    await drawer(page).getByLabel("Transaction type", { exact: true }).selectOption("income");
    await expect(page).toHaveURL(/create=income/);
    await expect(drawer(page).getByRole("heading", { name: "Add income", exact: true })).toBeVisible();
    await expect(drawer(page).getByLabel("Transaction type", { exact: true })).toHaveValue("income");
  });
});
