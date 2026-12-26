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
  await settled(page);
}

// The drawer slides in for 180ms; a box read during the slide is shifted, so layout reads wait for it to finish.
async function settled(page) {
  await drawer(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)).catch(() => {}));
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


// Asserts the refused form's values and that the amount, the first invalid field, has focus and is inside the drawer body.
async function expectRefusedAmountInView(page, dialog) {
  const amount = dialog.getByLabel("Amount", { exact: true });
  await expect(page.locator("#transaction-amount-error")).toBeVisible();
  await expect(amount).toBeFocused();
  const body = await dialog.locator(".app-drawer-body").boundingBox();
  const box = await amount.boundingBox();
  assert.ok(box && body, "the amount and the drawer body are laid out");
  assert.ok(box.y >= body.y && box.y + box.height <= body.y + body.height, `the amount is inside the drawer body (${JSON.stringify({ box, body })})`);
}

// A JPY amount with decimals is refused by the server (whole units). Every other typed value must survive the refusal.
async function refusedExpenseKeepsValues(page) {
  const { groceries } = { groceries: categoryId(state.expenseCategories, `Groceries 133 ${state.suffix}`) };
  const threeDaysAgo = shiftDate(state.today, -3);
  await openAdd(page);
  const dialog = drawer(page);
  await dialog.getByLabel("Amount", { exact: true }).fill("1.5");
  await dialog.getByLabel("Transaction date", { exact: true }).fill(threeDaysAgo);
  await dialog.getByLabel("Category", { exact: true }).selectOption(groceries);
  await dialog.getByLabel(/^Merchant or source/).fill(`Refused 133 ${state.suffix}`);
  await dialog.getByLabel(/^Note/).fill("Keep me 133");
  await dialog.getByRole("button", { name: "Save transaction", exact: true }).click();
  await expectRefusedAmountInView(page, dialog);
  await expect(page).not.toHaveURL(/notice=/);
  await expect(dialog.getByLabel("Amount", { exact: true })).toHaveValue("1.5");
  await expect(dialog.getByLabel("Transaction date", { exact: true })).toHaveValue(threeDaysAgo);
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(groceries);
  await expect(dialog.getByLabel(/^Merchant or source/)).toHaveValue(`Refused 133 ${state.suffix}`);
  await expect(dialog.getByLabel(/^Note/)).toHaveValue("Keep me 133");
}

async function refusedCorrectionKeepsValues(page) {
  const threeDaysAgo = shiftDate(state.today, -3);
  await page.goto(`/transactions?selected=${state.expenseId}&edit=1`);
  await expect(page.locator("header.app-header")).toHaveCount(1);
  const dialog = drawer(page);
  await expect(dialog.getByRole("heading", { name: "Correct transaction", exact: true })).toBeVisible();
  await dialog.getByLabel("Amount", { exact: true }).fill("1.5");
  await dialog.getByLabel("Transaction date", { exact: true }).fill(threeDaysAgo);
  await dialog.getByLabel(/^Merchant or source/).fill(`Corrected 133 ${state.suffix}`);
  await dialog.getByLabel(/^Note/).fill("Keep the note 133");
  await dialog.getByLabel(/Why is this being corrected/).fill("Correction 133");
  await dialog.getByRole("button", { name: "Save correction", exact: true }).click();
  await expectRefusedAmountInView(page, dialog);
  await expect(dialog.getByLabel("Amount", { exact: true })).toHaveValue("1.5");
  await expect(dialog.getByLabel("Transaction date", { exact: true })).toHaveValue(threeDaysAgo);
  await expect(dialog.getByLabel(/^Merchant or source/)).toHaveValue(`Corrected 133 ${state.suffix}`);
  await expect(dialog.getByLabel(/^Note/)).toHaveValue("Keep the note 133");
  await expect(dialog.getByLabel(/Why is this being corrected/)).toHaveValue("Correction 133");
}

test.describe.configure({ mode: "serial" });

test.describe("Add transaction drawer (1440x900)", () => {
  test.use({ viewport: DESKTOP });

  test("an owner with no account and no category sees both notices on Expense", async ({ page }) => {
    await openAdd(page);
    await expect(drawer(page).getByText("No active account is available.", { exact: false })).toBeVisible();
    await expect(drawer(page).getByRole("heading", { name: "Add an expense category first", exact: true })).toBeVisible();
    await expect(drawer(page).getByRole("link", { name: "Create a category", exact: true })).toHaveAttribute("href", "/categories?create=category");
    await screenshot(page, "add-no-account-no-category", DESKTOP);
    // The same notices on the phone sheet (the owner has nothing yet, so the notices are the same at both sizes).
    await page.setViewportSize(PHONE);
    await settled(page);
    await expect(drawer(page).getByText("No active account is available.", { exact: false })).toBeVisible();
    await expect(drawer(page).getByRole("heading", { name: "Add an expense category first", exact: true })).toBeVisible();
    await expect(drawer(page).getByRole("link", { name: "Create a category", exact: true })).toBeVisible();
    await screenshot(page, "add-no-account-no-category", PHONE);
    await page.setViewportSize(DESKTOP);
    await settled(page);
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
    state.expenseId = new URL(page.url()).searchParams.get("selected");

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

  test("a refused expense keeps every typed value and focuses the amount in view (1440x900)", async ({ page }) => {
    await refusedExpenseKeepsValues(page);
  });

  test("a refused correction keeps every typed value and focuses the amount in view (1440x900)", async ({ page }) => {
    await refusedCorrectionKeepsValues(page);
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

test.describe("Add transaction drawer (390x844)", () => {
  test.use({ viewport: PHONE });

  test("on the phone sheet a refused expense keeps every typed value and brings the amount into view", async ({ page }) => {
    await refusedExpenseKeepsValues(page);
    await screenshot(page, "refused-expense", PHONE);
  });
});

// Measured boxes of the drawer's controls.
async function boxOf(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, "the element is laid out");
  return box;
}

async function inViewport(locator, viewport) {
  const box = await boxOf(locator);
  return box.y >= 0 && box.y + box.height <= viewport.height + 0.5;
}

test.describe("Add transaction drawer layout (1440x900)", () => {
  test.use({ viewport: DESKTOP });

  test("one action row: Cancel with a border on the left of the mint Save, both 44px, right aligned", async ({ page }) => {
    await openAdd(page);
    const dialog = drawer(page);
    const row = dialog.locator(".transaction-drawer-actions");
    const cancel = row.getByRole("link", { name: "Cancel", exact: true });
    const save = row.getByRole("button", { name: "Save transaction", exact: true });
    const cancelBox = await boxOf(cancel);
    const saveBox = await boxOf(save);
    const form = await boxOf(dialog.locator("form.transaction-drawer-form"));
    assert.ok(cancelBox.x + cancelBox.width <= saveBox.x, `Cancel is left of Save ${JSON.stringify({ cancelBox, saveBox })}`);
    assert.equal(Math.round(cancelBox.height), 44);
    assert.equal(Math.round(saveBox.height), 44);
    assert.ok(Math.abs(saveBox.x + saveBox.width - (form.x + form.width)) <= 1, "Save is flush with the form's right edge");
    await expect(cancel).toHaveCSS("border-top-width", "1px");
    await expect(save).toHaveCSS("background-color", "rgb(128, 199, 162)");
  });

  test("Manage categories and Manage payment methods sit above the action row, at 13px with 44px targets", async ({ page }) => {
    await openAdd(page);
    const dialog = drawer(page);
    const row = await boxOf(dialog.locator(".transaction-drawer-actions"));
    for (const name of ["Manage categories", "Manage payment methods"]) {
      const link = dialog.getByRole("link", { name, exact: true });
      await expect(link).toHaveCSS("font-size", "13px");
      const box = await boxOf(link);
      assert.equal(Math.round(box.height), 44, `${name} is a 44px target`);
      assert.ok(box.y + box.height <= row.y, `${name} is above the action row`);
    }
  });

  test("the amount is 20px, the note has its padding (P-007), and the form's fields are 44px tall", async ({ page }) => {
    await openAdd(page);
    const dialog = drawer(page);
    await expect(dialog.getByLabel("Amount", { exact: true })).toHaveCSS("font-size", "20px");
    await expect(dialog.getByLabel("Amount", { exact: true })).toHaveCSS("font-weight", "500");
    await expect(dialog.getByLabel(/^Note/)).toHaveCSS("padding-left", "12px");
    await expect(dialog.getByLabel(/^Note/)).toHaveCSS("padding-top", "10px");
    const amount = await boxOf(dialog.getByLabel("Amount", { exact: true }));
    assert.equal(Math.round(amount.height), 44);
  });

  test("changing the transaction type asks before it discards an unsaved draft, and a declined change keeps the draft", async ({ page }) => {
    await openAdd(page);
    const dialog = drawer(page);
    await dialog.getByLabel("Amount", { exact: true }).fill("77");
    let asked = 0;
    page.once("dialog", (prompt) => { asked += 1; prompt.dismiss(); });
    await dialog.getByLabel("Transaction type", { exact: true }).selectOption("transfer");
    await expect.poll(() => asked).toBe(1);
    await expect(page).toHaveURL(/create=expense/);
    await expect(dialog.getByLabel("Amount", { exact: true })).toHaveValue("77");
    await expect(dialog.getByLabel("Transaction type", { exact: true })).toHaveValue("expense");
    page.once("dialog", (prompt) => { asked += 1; prompt.accept(); });
    await dialog.getByLabel("Transaction type", { exact: true }).selectOption("transfer");
    await expect(page).toHaveURL(/create=transfer/);
    await expect.poll(() => asked).toBe(2);
  });

  test("the help lines are 13px and the list behind keeps its place when the drawer opens", async ({ page }) => {
    await page.goto("/transactions");
    await expect(page.locator("header.app-header")).toHaveCount(1);
    const closed = await boxOf(page.locator(".master-detail-list"));
    await openAdd(page);
    await expect(drawer(page).locator(".transaction-drawer-help")).toHaveCSS("font-size", "13px");
    await expect(drawer(page).locator(".account-field-help").first()).toHaveCSS("font-size", "13px");
    const open = await boxOf(page.locator(".master-detail-list"));
    for (const key of ["x", "y", "width", "height"]) {
      assert.ok(Math.abs(closed[key] - open[key]) <= 0.5, `the list's ${key} does not change when the drawer opens (${closed[key]} vs ${open[key]})`);
    }
  });

  test("the old add URLs open the drawer in their form, and the edit URL opens the correction", async ({ page }) => {
    const cases = [
      ["/transactions/new", "Add expense", /create=expense/],
      ["/transactions/new?kind=income", "Add income", /create=income/],
      ["/transactions/transfer", "Transfer between accounts", /create=transfer/],
      ["/transactions/settlement", "Settle a credit card", /create=settlement/],
      ["/transactions/adjustment", "Adjust account balance", /create=adjustment/],
    ];
    for (const [url, heading, pattern] of cases) {
      await page.goto(url);
      await expect(page).toHaveURL(pattern);
      await expect(drawer(page).getByRole("heading", { name: heading, exact: true })).toBeVisible();
    }
    await page.goto(`/transactions/${state.expenseId}/edit`);
    await expect(page).toHaveURL(/edit=1/);
    await expect(drawer(page).getByRole("heading", { name: "Correct transaction", exact: true })).toBeVisible();
  });

  test("Add transaction from another page opens Transactions with the drawer open, by the button and by Alt+N", async ({ page }) => {
    await page.goto("/accounts");
    await expect(page.locator("header.app-header")).toHaveCount(1);
    await page.locator("header.app-header").getByRole("link", { name: "Add transaction", exact: true }).click();
    await expect(page).toHaveURL(/\/transactions\?create=expense$/);
    await expect(drawer(page).getByRole("heading", { name: "Add expense", exact: true })).toBeVisible();
    await page.goto("/categories");
    await expect(page.locator("header.app-header")).toHaveCount(1);
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Alt+n");
    await expect(page).toHaveURL(/\/transactions\?create=expense$/);
    await expect(drawer(page).getByRole("heading", { name: "Add expense", exact: true })).toBeVisible();
  });

  test("a refused void (a reason of spaces) keeps the reason and moves focus to the server's message", async ({ page, request }) => {
    const token = await authToken();
    const groceries = categoryId(state.expenseCategories, `Groceries 133 ${state.suffix}`);
    const transactionId = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
      p_idempotency_key: randomUUID(), p_transaction_kind: "expense", p_occurred_on: state.today, p_amount: "310", p_currency_code: "JPY",
      p_category_id: groceries, p_payment_method_id: state.debit.id, p_entries: [{ account_id: state.main.id, amount: "-310", currency_code: "JPY" }],
      p_source: "manual", p_merchant: `Void 133 ${state.suffix}`, p_note: null, p_adjustment_reason: null, p_occurred_at: null,
    });
    await page.goto(`/transactions?selected=${transactionId}`);
    await expect(page.locator("header.app-header")).toHaveCount(1);
    const dialog = drawer(page);
    await dialog.locator("summary", { hasText: "Void transaction" }).click();
    await dialog.getByLabel("Reason for voiding").fill("   ");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Void transaction", exact: true }).click();
    const message = page.locator("[data-refusal-message]");
    await expect(message).toBeVisible();
    await expect(message).toBeFocused();
    await expect(dialog.getByLabel("Reason for voiding")).toHaveValue("   ");
    await expect(dialog.getByRole("checkbox")).toBeChecked();
  });
});

test.describe("Add transaction drawer on the phone (390x844 and 390x667)", () => {
  test.use({ viewport: PHONE });

  test("the phone sheet is near full height and Amount and Currency share one row", async ({ page }) => {
    await openAdd(page);
    const dialog = drawer(page);
    const sheet = await boxOf(dialog);
    assert.ok(sheet.height >= PHONE.height * 0.8, `the sheet is near full height (${sheet.height})`);
    const amount = await boxOf(dialog.getByLabel("Amount", { exact: true }));
    const currency = await boxOf(dialog.getByLabel("Currency", { exact: true }));
    assert.ok(Math.abs(amount.y - currency.y) <= 1, "Amount and Currency are on one row");
    await screenshot(page, "add-expense", PHONE);
  });

  test("Save stays on screen at the bottom of the sheet while the form scrolls, and both action buttons stretch", async ({ page }) => {
    await openAdd(page);
    const dialog = drawer(page);
    const save = dialog.getByRole("button", { name: "Save transaction", exact: true });
    const cancel = dialog.getByRole("link", { name: "Cancel", exact: true });
    assert.ok(await inViewport(save, PHONE), "Save is on screen when the drawer opens");
    const saveBox = await boxOf(save);
    const cancelBox = await boxOf(cancel);
    // Both buttons stretch across the row, as Settings does (flex: 1 1 auto): the row spans the form's width.
    const form = await boxOf(dialog.locator("form.transaction-drawer-form"));
    assert.ok(Math.abs(cancelBox.x - form.x) <= 1 && Math.abs(saveBox.x + saveBox.width - (form.x + form.width)) <= 1, `the two buttons span the form width ${JSON.stringify({ saveBox, cancelBox, form })}`);
    assert.equal(Math.round(saveBox.height), 44);
    for (const position of ["middle", "bottom", "top"]) {
      await dialog.locator(".app-drawer-body").evaluate((element, where) => {
        element.scrollTop = where === "top" ? 0 : where === "middle" ? element.scrollHeight / 2 : element.scrollHeight;
      }, position);
      assert.ok(await inViewport(save, PHONE), `Save is on screen after scrolling to the ${position}`);
    }
    await expect(dialog.locator(".transaction-drawer-actions")).toHaveCSS("position", "sticky");
  });

  test("on the shorter 390x667 phone Save is on screen, and a refused amount is brought into view", async ({ page }) => {
    await page.setViewportSize(PHONE_SHORT);
    await openAdd(page);
    const dialog = drawer(page);
    const save = dialog.getByRole("button", { name: "Save transaction", exact: true });
    await expect(save).toBeVisible();
    assert.ok(await inViewport(save, PHONE_SHORT), "Save is on screen at 390x667");
    await dialog.getByLabel("Amount", { exact: true }).fill("2.5");
    await dialog.getByLabel("Category", { exact: true }).selectOption(categoryId(state.expenseCategories, `Groceries 133 ${state.suffix}`));
    await save.click();
    await expect(page.locator("#transaction-amount-error")).toBeVisible();
    await expect(dialog.getByLabel("Amount", { exact: true })).toBeFocused();
    assert.ok(await inViewport(dialog.getByLabel("Amount", { exact: true }), PHONE_SHORT), "the refused amount is on screen at 390x667");
    await screenshot(page, "refused-expense-short", PHONE_SHORT);
  });
});

// Round 2 (#133 review): the sheet's action row is its last element, pinned to the bottom edge; the scrolling body
// ends above it; nothing shows below or behind it. Checked for every state of the sheet at both phone heights.
async function rowGeometry(page) {
  return page.evaluate(() => {
    const sheet = document.querySelector("dialog.app-drawer[open]");
    const body = sheet.querySelector(".app-drawer-body");
    const row = [...sheet.querySelectorAll(".transaction-drawer-actions")].find((element) => element.getClientRects().length > 0);
    const rowBox = row.getBoundingClientRect();
    const sheetBox = sheet.getBoundingClientRect();
    const point = document.elementFromPoint(rowBox.left + rowBox.width / 2, rowBox.top + rowBox.height / 2);
    let lowestAbove = 0;
    for (const element of body.querySelectorAll("*")) {
      if (element.contains(row) || row.contains(element)) continue;
      if (element.getClientRects().length === 0) continue;
      const box = element.getBoundingClientRect();
      if (box.height > 0) lowestAbove = Math.max(lowestAbove, box.bottom);
    }
    const clipping = [];
    for (let node = row.parentElement; node && node !== sheet; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.overflowY !== "visible" || style.overflowX !== "visible") clipping.push(`${node.tagName.toLowerCase()}.${node.className}:${style.overflowY}`);
    }
    return {
      clipping,
      debug: { position: getComputedStyle(row).position, bottom: getComputedStyle(row).bottom, parent: row.parentElement.tagName + "." + row.parentElement.className, parentBox: row.parentElement.getBoundingClientRect().bottom, grand: row.parentElement.parentElement.tagName + "." + row.parentElement.parentElement.className, grandBox: row.parentElement.parentElement.getBoundingClientRect().bottom, bodyBox: sheet.querySelector(".app-drawer-body").getBoundingClientRect().bottom, scrollTop: sheet.querySelector(".app-drawer-body").scrollTop, scrollH: sheet.querySelector(".app-drawer-body").scrollHeight, clientH: sheet.querySelector(".app-drawer-body").clientHeight },
      rowBottom: rowBox.bottom, rowTop: rowBox.top, sheetBottom: sheetBox.bottom,
      pointInRow: row.contains(point), lowestAbove, rows: sheet.querySelectorAll(".transaction-drawer-actions:not([hidden])").length,
    };
  });
}

async function expectActionRowAtSheetBottom(page, label) {
  const body = drawer(page).locator(".app-drawer-body");
  const atStart = await rowGeometry(page);
  expect(atStart.rows, `${label}: one action row`).toBeGreaterThan(0);
  expect(Math.abs(atStart.rowBottom - atStart.sheetBottom), `${label}: row bottom at start (${JSON.stringify(atStart)})`).toBeLessThanOrEqual(1);
  expect(atStart.pointInRow, `${label}: the point at the row's centre is the row at start`).toBe(true);
  await body.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const atEnd = await rowGeometry(page);
  expect(Math.abs(atEnd.rowBottom - atEnd.sheetBottom), `${label}: row bottom at end (${JSON.stringify(atEnd)})`).toBeLessThanOrEqual(1);
  expect(atEnd.pointInRow, `${label}: the point at the row's centre is the row at end`).toBe(true);
  expect(atEnd.lowestAbove, `${label}: content ends above the row (${JSON.stringify(atEnd)})`).toBeLessThanOrEqual(atEnd.rowTop + 1);
}

for (const viewport of [PHONE, PHONE_SHORT]) {
  test.describe(`Phone action row (${viewport.width}x${viewport.height})`, () => {
    test.use({ viewport });

    test("every state: the row is pinned to the sheet's bottom edge, the body ends above it, and nothing shows below it", async ({ page }) => {
      for (const query of ["create=expense", "create=income", "create=settlement", "create=transfer", "create=adjustment"]) {
        await openAdd(page, query);
        await expectActionRowAtSheetBottom(page, query);
      }
      await page.goto(`/transactions?selected=${state.expenseId}&edit=1`);
      await expect(drawer(page).getByRole("heading", { name: "Correct transaction", exact: true })).toBeVisible();
      await settled(page);
      await expectActionRowAtSheetBottom(page, "correct");
      await page.goto(`/transactions?selected=${state.expenseId}`);
      await expect(drawer(page)).toBeVisible();
      await settled(page);
      await drawer(page).locator("summary", { hasText: "Void transaction" }).click();
      await expect(drawer(page).getByRole("button", { name: "Void transaction", exact: true })).toBeVisible();
      await expectActionRowAtSheetBottom(page, "void");
    });

    test("each of the five types saves end to end on the phone, with the same notice as on desktop", async ({ page }) => {
      const { main, usd, card, expenseCategories, suffix } = state;
      await openAdd(page);
      await drawer(page).getByLabel("Amount", { exact: true }).fill("4403");
      await drawer(page).getByLabel("Category", { exact: true }).selectOption(categoryId(expenseCategories, `Groceries 133 ${suffix}`));
      await drawer(page).getByLabel("Merchant or source", { exact: false }).fill(`Phone expense 133 ${suffix}`);
      await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
      await expect(page).toHaveURL(/notice=created$/);

      await openAdd(page, "create=income");
      await drawer(page).getByLabel("Amount", { exact: true }).fill("5000");
      await drawer(page).getByLabel("Category", { exact: true }).selectOption({ index: 1 });
      await drawer(page).getByLabel("Merchant or source", { exact: false }).fill(`Phone income 133 ${suffix}`);
      await drawer(page).getByRole("button", { name: "Save transaction", exact: true }).click();
      await expect(page).toHaveURL(/notice=created$/);

      await openAdd(page, "create=settlement");
      await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: card.id });
      await drawer(page).getByLabel("Pay from funded account", { exact: true }).selectOption({ value: main.id });
      await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("25000");
      await drawer(page).getByRole("button", { name: "Record card settlement", exact: true }).click();
      await expect(page).toHaveURL(/notice=settled$/);

      await openAdd(page, "create=transfer");
      await drawer(page).getByLabel("From account", { exact: true }).selectOption({ value: main.id });
      await drawer(page).getByLabel("To account", { exact: true }).selectOption({ value: usd.id });
      await drawer(page).getByLabel(/Amount sent/).fill("10000");
      await drawer(page).getByLabel(/Amount received/).fill("66.40");
      await drawer(page).getByRole("button", { name: "Review transfer", exact: true }).click();
      await drawer(page).getByRole("button", { name: "Confirm and post transfer", exact: true }).click();
      await expect(page).toHaveURL(/notice=transferred$/);

      await openAdd(page, "create=adjustment");
      await drawer(page).getByLabel("Account", { exact: true }).selectOption({ value: usd.id });
      await drawer(page).getByLabel(/Signed amount/).fill("-5");
      await drawer(page).getByLabel("Why is the balance changing?", { exact: true }).fill(`Phone adjustment 133 ${suffix}`);
      await drawer(page).getByRole("button", { name: "Review adjustment", exact: true }).click();
      await drawer(page).getByRole("button", { name: "Confirm and post adjustment", exact: true }).click();
      await expect(page).toHaveURL(/notice=adjusted$/);
    });
  });
}

test.describe("Refused transfer, settlement and adjustment keep their values (1440x900)", () => {
  test.use({ viewport: DESKTOP });

  test("each refused save keeps every typed value, the date included, and marks the field", async ({ page }) => {
    const { main, usd, card, suffix } = state;
    const threeDaysAgo = shiftDate(state.today, -3);

    // Transfer: the same account on both sides is refused at the review step.
    await openAdd(page, "create=transfer");
    let dialog = drawer(page);
    await dialog.getByLabel("From account", { exact: true }).selectOption({ value: main.id });
    await dialog.getByLabel("To account", { exact: true }).selectOption({ value: main.id });
    await dialog.getByLabel(/Amount sent/).fill("1000");
    await dialog.getByLabel(/Amount received/).fill("1000");
    await dialog.getByLabel("Economic date", { exact: true }).fill(threeDaysAgo);
    await dialog.getByLabel(/^Note/).fill(`Transfer refused 133 ${suffix}`);
    await dialog.getByRole("button", { name: "Review transfer", exact: true }).click();
    await expect(dialog.locator('[aria-invalid="true"]').first()).toBeVisible();
    await expect(dialog.getByLabel("From account", { exact: true })).toHaveValue(main.id);
    await expect(dialog.getByLabel("To account", { exact: true })).toHaveValue(main.id);
    await expect(dialog.getByLabel(/Amount sent/)).toHaveValue("1000");
    await expect(dialog.getByLabel(/Amount received/)).toHaveValue("1000");
    await expect(dialog.getByLabel("Economic date", { exact: true })).toHaveValue(threeDaysAgo);
    await expect(dialog.getByLabel(/^Note/)).toHaveValue(`Transfer refused 133 ${suffix}`);

    // Card payment: a JPY amount with decimals is refused by the server.
    await openAdd(page, "create=settlement");
    dialog = drawer(page);
    await dialog.getByLabel("Credit card", { exact: true }).selectOption({ value: card.id });
    await dialog.getByLabel("Pay from funded account", { exact: true }).selectOption({ value: main.id });
    await dialog.getByLabel("Settlement amount", { exact: true }).fill("1.5");
    await dialog.getByLabel("Payment date", { exact: true }).fill(threeDaysAgo);
    await dialog.getByLabel(/^Note/).fill(`Settlement refused 133 ${suffix}`);
    await dialog.getByRole("button", { name: "Record card settlement", exact: true }).click();
    await expect(dialog.locator('[aria-invalid="true"], [data-refusal-message]').first()).toBeVisible();
    await expect(page).not.toHaveURL(/notice=/);
    await expect(dialog.getByLabel("Credit card", { exact: true })).toHaveValue(card.id);
    await expect(dialog.getByLabel("Pay from funded account", { exact: true })).toHaveValue(main.id);
    await expect(dialog.getByLabel("Settlement amount", { exact: true })).toHaveValue("1.5");
    await expect(dialog.getByLabel("Payment date", { exact: true })).toHaveValue(threeDaysAgo);
    await expect(dialog.getByLabel(/^Note/)).toHaveValue(`Settlement refused 133 ${suffix}`);

    // Adjustment: a zero signed amount is refused at the review step.
    await openAdd(page, "create=adjustment");
    dialog = drawer(page);
    await dialog.getByLabel("Account", { exact: true }).selectOption({ value: usd.id });
    await dialog.getByLabel(/Signed amount/).fill("0");
    await dialog.getByLabel("Economic date", { exact: true }).fill(threeDaysAgo);
    await dialog.getByLabel("Why is the balance changing?", { exact: true }).fill(`Adjustment refused 133 ${suffix}`);
    await dialog.getByRole("button", { name: "Review adjustment", exact: true }).click();
    await expect(dialog.locator('[aria-invalid="true"], [data-refusal-message]').first()).toBeVisible();
    await expect(dialog.getByLabel("Account", { exact: true })).toHaveValue(usd.id);
    await expect(dialog.getByLabel(/Signed amount/)).toHaveValue("0");
    await expect(dialog.getByLabel("Economic date", { exact: true })).toHaveValue(threeDaysAgo);
    await expect(dialog.getByLabel("Why is the balance changing?", { exact: true })).toHaveValue(`Adjustment refused 133 ${suffix}`);
  });

  // Wrap-up S12: the From account error is read with its field, not only shown beside it.
  test("a transfer with no From account describes the error on the From account field", async ({ page }) => {
    const { usd, suffix } = state;
    await openAdd(page, "create=transfer");
    const dialog = drawer(page);
    // The native required check would stop the review first, so the browser's check is lifted for this one field.
    await dialog.getByLabel("From account", { exact: true }).evaluate((element) => element.removeAttribute("required"));
    // The drawer preselects an account, so the empty choice is picked explicitly.
    await dialog.getByLabel("From account", { exact: true }).selectOption({ value: "" });
    await dialog.getByLabel("To account", { exact: true }).selectOption({ value: usd.id });
    await dialog.getByLabel(/Amount sent/).fill("1000");
    await dialog.getByLabel(/Amount received/).fill("1000");
    await dialog.getByLabel(/^Note/).fill(`From error 133 ${suffix}`);
    await dialog.getByRole("button", { name: "Review transfer", exact: true }).click();
    const from = dialog.getByLabel("From account", { exact: true });
    await expect(from).toHaveAttribute("aria-invalid", "true");
    await expect(from).toHaveAccessibleDescription("Choose two active accounts.");
  });
});

test("the field labels and the header spacing match the Categories drawer (1440x900)", async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize(DESKTOP);
  await openAdd(page);
  const dialog = drawer(page);
  const label = dialog.locator("label.account-field-label").first();
  const measure = async (element) => element.evaluate((node) => {
    const style = getComputedStyle(node);
    const head = node.closest("dialog").querySelector(".app-drawer-head").getBoundingClientRect();
    return { color: style.color, weight: style.fontWeight, size: style.fontSize, lineHeight: style.lineHeight, gapFromHead: node.getBoundingClientRect().top - head.bottom };
  });
  await expect(label, `the Transaction type label is shown at ${page.url()}`).toBeVisible();
  const transaction = { label: await measure(label) };

  // The mockup's first label sits 20px below the header's bottom edge; the drawer header is shared, so this is the
  // header-to-body spacing the sheet keeps. (The Categories drawer starts with a button group, not a label.)
  const labelBox = await dialog.locator("label.account-field-label").first().evaluate((node) => {
    const head = node.closest("dialog").querySelector(".app-drawer-head").getBoundingClientRect();
    return node.getBoundingClientRect().top - head.bottom;
  });
  expect(Math.round(labelBox)).toBe(20);

  await page.goto("/categories?create=category");
  await expect(page.locator("header.app-header")).toHaveCount(1);
  const categoryDrawer = drawer(page);
  await expect(categoryDrawer).toBeVisible();
  await settled(page);
  const categoryLabel = categoryDrawer.locator("label.cat-field-label").first();
  const categories = { label: await measure(categoryLabel) };

  // One comparison, so a failure prints every measured value side by side.
  expect({
    labelColor: transaction.label.color,
    labelWeight: transaction.label.weight,
    labelSize: transaction.label.size,
  }).toEqual({
    labelColor: categories.label.color,
    labelWeight: categories.label.weight,
    labelSize: categories.label.size,
  });

});

// Design captures (not assertions): every state of the drawer at both sizes, for the side-by-side review with the mockup.
const CAPTURE_STATES = [
  ["add-expense", "/transactions?create=expense"],
  ["add-income", "/transactions?create=income"],
  ["add-settlement", "/transactions?create=settlement"],
  ["add-transfer", "/transactions?create=transfer"],
  ["add-adjustment", "/transactions?create=adjustment"],
];

for (const viewport of [DESKTOP, PHONE]) {
  test.describe(`Add transaction drawer captures (${viewport.width}x${viewport.height})`, () => {
    test.use({ viewport });

    test("every state is captured for review", async ({ page }) => {
      for (const [name, url] of CAPTURE_STATES) {
        await page.goto(url);
        await expect(page.locator("header.app-header")).toHaveCount(1);
        await expect(drawer(page)).toBeVisible();
        await settled(page);
        await screenshot(page, name, viewport);
      }
      await refusedExpenseKeepsValues(page);
      await screenshot(page, "refused-expense", viewport);
      await page.goto(`/transactions?selected=${state.expenseId}&edit=1`);
      await expect(drawer(page).getByRole("heading", { name: "Correct transaction", exact: true })).toBeVisible();
      await settled(page);
      await screenshot(page, "correct", viewport);
      await page.goto(`/transactions?selected=${state.expenseId}`);
      await expect(drawer(page)).toBeVisible();
      await settled(page);
      await screenshot(page, "details", viewport);
      await drawer(page).locator("summary", { hasText: "Void transaction" }).click();
      await screenshot(page, "void", viewport);
    });
  });
}
