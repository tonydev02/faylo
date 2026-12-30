// #195: the polish round. Each lettered item is checked at 1440x900 and 390x844 against synthetic owner data created
// through the API. Items: H (thousands separators, B3 and B4 amounts), B2 (budget fields typed key by key), C (missing-rate
// wording), B5 (form field standard), B7 (amber Rate missing on the period card), G (empty search, login line), B (category icons
// in Recent activity), I (small fixes), A (one form look).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { chooseAccount } from "./account-chooser.mjs";
import { waitForHydration } from "./hydration.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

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

// Rows this spec posts are voided at the end of their test, so later specs on the same owner (Recent activity lists
// posted rows only) see the fixture they expect. Voiding keeps the row in history; nothing is deleted.
async function voidSyntheticRows(request, token, ids) {
  for (const id of ids) {
    await apiJson(request, "/rest/v1/rpc/void_transaction", token, { p_transaction_id: id, p_reason: "Synthetic #195 fixture, excluded from later reports." });
  }
}

function drawer(page) {
  return page.getByRole("dialog");
}

// The drawn chevron's pixels: the right 40px of the select, inside its 1px border, away from the rounded corners. Light pixels
// are the arrow (stone grey is 499 on the sum scale; text is lighter). Returns the lit box in the select's own pixels.
async function chevronBox(page, select) {
  const png = (await select.screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data: px } = context.getImageData(0, 0, canvas.width, canvas.height);
    const lit = [];
    for (let x = canvas.width - 41; x < canvas.width - 2; x += 1) {
      for (let y = 11; y < canvas.height - 11; y += 1) {
        const i = (y * canvas.width + x) * 4;
        if (px[i] + px[i + 1] + px[i + 2] > 240) lit.push([x, y]);
      }
    }
    const xs = lit.map(([x]) => x);
    const ys = lit.map(([, y]) => y);
    return {
      count: lit.length,
      left: lit.length ? Math.min(...xs) : 0,
      right: lit.length ? Math.max(...xs) : 0,
      top: lit.length ? Math.min(...ys) : 0,
      bottom: lit.length ? Math.max(...ys) : 0,
      width: canvas.width,
      height: canvas.height,
    };
  }, png);
}

// The path and query the page is on now, so a link check compares the destination after the click, not the page before it.
function pathAndSearch(page) {
  const url = new URL(page.url());
  return url.pathname + url.search;
}

// Presses Tab until the locator's element has focus, so a control is reached the way the owner reaches it (no script focus).
async function tabUntil(page, locator, limit = 80) {
  for (let presses = 0; presses < limit; presses += 1) {
    if (await locator.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`the Tab key did not reach the element in ${limit} presses`);
}

async function openAdd(page, query = "create=expense") {
  await page.goto(`/transactions?${query}`);
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(drawer(page)).toBeVisible();
  await drawer(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)).catch(() => {}));
}

async function createAccount(request, token, { name, currency = "JPY", opening = 100000 }) {
  const [row] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name, account_kind: "bank", currency_code: currency, opening_balance: opening, opening_as_of: shiftDate(tokyoToday(), -90),
  }]);
  return row;
}

async function createCategories(request, token, rows) {
  return apiJson(request, "/rest/v1/categories", token, rows.map(([kind, name, icon]) => ({ user_id: OWNER_ID, kind, name, icon })));
}

// B2 cleanup: remove the category budgets this spec set on its own "B2 groceries" categories (synthetic test data), so the
// monthly budget test is not refused by a sum left by an earlier run.
async function clearB2CategoryBudgets(request, token) {
  const categories = await apiJson(request, "/rest/v1/categories?select=id&name=like.B2%20groceries*", token);
  for (const category of categories) {
    const response = await request.fetch(`${SUPABASE_URL}/rest/v1/category_budgets?category_id=eq.${category.id}`, {
      method: "DELETE",
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
    });
    if (!response.ok()) throw new Error(`category_budgets delete failed (${response.status()})`);
  }
}

// H (P-003): the amount field takes correctly grouped thousands separators. The stored value has none.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`H: thousands separators in the Add transaction amount (${label})`, () => {
    test.use({ viewport });

    test("\"1,200.50\" saves as 1200.50 and \"1,2,3\" is refused with the amount message", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      await createAccount(request, token, { name: `H195 account ${suffix}`, currency: "USD" });
      const [groceries] = await createCategories(request, token, [["expense", `H195 groceries ${suffix}`, "basket"]]);

      await openAdd(page);
      const dialog = drawer(page);
      await dialog.getByLabel("Amount", { exact: true }).fill("1,2,3");
      await dialog.getByLabel("Category", { exact: true }).selectOption(groceries.id);
      await dialog.getByRole("button", { name: "Save transaction", exact: true }).click();
      // T14: the refusal says what to type, word for word.
      await expect(page.locator("#transaction-amount-error")).toHaveText("Enter a positive amount with digits, such as 1,200 or 1,200.50.");

      const merchant = `H195 merchant ${suffix}`;
      await dialog.getByLabel("Currency", { exact: true }).selectOption("USD");
      await dialog.getByLabel("Amount", { exact: true }).fill("1,200.50");
      await dialog.getByLabel(/^Merchant or source/).fill(merchant);
      await dialog.getByRole("button", { name: "Save transaction", exact: true }).click();
      await expect(page).toHaveURL(/notice=created$/);
      const [row] = await apiJson(request, `/rest/v1/transactions?select=id,amount,merchant&merchant=eq.${encodeURIComponent(merchant)}`, token);
      assert.equal(String(row.amount), "1200.5");
      await voidSyntheticRows(request, token, [row.id]);
    });
  });
}

// H (P-003) for transfers and balance adjustments: the typed "1,200" is taken like every other amount field. The review and
// the stored entries carry no separators; a badly grouped amount is refused before the review.
async function movementEntries(request, token, accountIds) {
  const ids = accountIds.join(",");
  return apiJson(request, `/rest/v1/account_entries?select=transaction_id,account_id,amount&account_id=in.(${ids})`, token);
}

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`H: thousands separators in transfers and balance adjustments (${label})`, () => {
    test.use({ viewport });

    test("T1: a transfer of \"1,200\" reviews as 1,200 and stores -1200 and 1200; \"1,5\" is refused before the review", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const from = await createAccount(request, token, { name: `H195 transfer from ${suffix}` });
      const to = await createAccount(request, token, { name: `H195 transfer to ${suffix}` });

      await page.goto("/transactions?create=transfer");
      const dialog = drawer(page);
      await chooseAccount(dialog, "From account", from.id);
      await chooseAccount(dialog, "To account", to.id);
      await page.locator("#transfer-sent-amount").fill("1,5");
      await page.locator("#transfer-received-amount").fill("1,5");
      await dialog.getByRole("button", { name: "Review transfer", exact: true }).click();
      await expect(page.locator("#transfer-sent-error")).toBeVisible();
      await expect(dialog.getByRole("heading", { name: "Review transfer", exact: true })).toHaveCount(0);

      await page.locator("#transfer-sent-amount").fill("1,200");
      await page.locator("#transfer-received-amount").fill("1,200");
      await dialog.getByRole("button", { name: "Review transfer", exact: true }).click();
      await expect(dialog.getByRole("heading", { name: "Review transfer", exact: true })).toBeVisible();
      await expect(dialog.locator("dd").first()).toContainText(/−.*1,200/);
      await expect(dialog.locator("dd").nth(1)).toContainText(/\+.*1,200/);
      await dialog.getByRole("button", { name: "Confirm and post transfer", exact: true }).click();
      await expect(page).toHaveURL(/notice=transferred$/);

      const entries = await movementEntries(request, token, [from.id, to.id]);
      const amounts = entries.map((entry) => Number(entry.amount)).sort((a, b) => a - b);
      assert.deepEqual(amounts, [-1200, 1200]);
      await voidSyntheticRows(request, token, [...new Set(entries.map((entry) => entry.transaction_id))]);
    });

    test("T2: a balance adjustment of \"-1,200\" reviews and stores -1200; \"+1,200\" is refused with the amount message", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const account = await createAccount(request, token, { name: `H195 adjust ${suffix}` });

      await page.goto("/transactions?create=adjustment");
      const dialog = drawer(page);
      await chooseAccount(dialog, "Account", account.id);
      await page.locator("#adjustment-amount").fill("+1,200");
      await dialog.getByLabel("Why is the balance changing?", { exact: true }).fill(`H195 correction ${suffix}`);
      await dialog.getByRole("button", { name: "Review adjustment", exact: true }).click();
      await expect(page.locator("#adjustment-amount-error")).toBeVisible();
      await expect(dialog.getByRole("heading", { name: "Review balance adjustment", exact: true })).toHaveCount(0);

      await page.locator("#adjustment-amount").fill("-1,200");
      await dialog.getByRole("button", { name: "Review adjustment", exact: true }).click();
      await expect(dialog.getByRole("heading", { name: "Review balance adjustment", exact: true })).toBeVisible();
      await expect(dialog.locator("dd").first()).toContainText(/−.*1,200/);
      await dialog.getByRole("button", { name: "Confirm and post adjustment", exact: true }).click();
      await expect(page).toHaveURL(/notice=adjusted$/);

      const entries = await movementEntries(request, token, [account.id]);
      assert.deepEqual(entries.map((entry) => Number(entry.amount)), [-1200]);
      await voidSyntheticRows(request, token, entries.map((entry) => entry.transaction_id));
    });
  });
}

// B2 (#195, P-003): the budget fields take keys as typed. The form regroups as the owner types, so this types key by key
// (fill() would hide the fault: it sets the whole text at once). The stored limit is the whole yen.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B2: budget fields accept keys as typed (${label})`, () => {
    test.use({ viewport });

    test("a category budget typed as 12000 saves 12000; deleting inside it regroups; a typed wrong comma is refused and stores nothing", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const name = `B2 groceries ${suffix}`;
      const [category] = await createCategories(request, token, [["expense", name, "basket"]]);
      await page.goto("/categories");
      await page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name", { hasText: name }) }).click();
      const dialog = page.getByRole("dialog", { name, exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
      const input = dialog.locator(".cat-budget-yen input");
      await expect(input).toBeVisible();
      await input.click();
      await input.pressSequentially("12000");
      await expect(input).toHaveValue("12,000");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
      const saved = await apiJson(request, `/rest/v1/category_budgets?select=limit_jpy&category_id=eq.${category.id}`, token);
      assert.equal(Number(saved[0].limit_jpy), 12000);

      // Delete the last digit with the caret at the end: "12,000" becomes "12,00" and regroups to 1,200.
      await input.click();
      await input.press("End");
      await input.press("Backspace");
      await expect(input).toHaveValue("1,200");

      // A comma typed in the wrong place is refused and does not change the stored limit.
      await input.fill("1,5");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.locator(".cat-budget-message")).toBeVisible();
      const after = await apiJson(request, `/rest/v1/category_budgets?select=limit_jpy&category_id=eq.${category.id}`, token);
      assert.equal(Number(after[0].limit_jpy), 12000);
      await clearB2CategoryBudgets(request, token);
    });

    test("a budget edited in the middle keeps the caret where the owner is; a pasted 1,200 is kept and saved as 1200", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const name = `B2 groceries caret ${suffix}`;
      const [category] = await createCategories(request, token, [["expense", name, "basket"]]);
      await page.goto("/categories");
      await page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name", { hasText: name }) }).click();
      const dialog = page.getByRole("dialog", { name, exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
      const input = dialog.locator(".cat-budget-yen input");
      await expect(input).toBeVisible();
      try {
        await input.click();
        await input.pressSequentially("12000");
        await expect(input).toHaveValue("12,000");
        // Caret after "12," (three keys left of the end), then type 5: the number is 125,000 and the caret stays after the 5.
        await input.press("ArrowLeft");
        await input.press("ArrowLeft");
        await input.press("ArrowLeft");
        await input.pressSequentially("5");
        await expect(input).toHaveValue("125,000");
        expect(await input.evaluate((element) => element.selectionStart)).toBe(3);
        // Backspace after "12" deletes the 2 next to the caret: 1,000, and the caret stays after the 1.
        await input.fill("12,000");
        await input.evaluate((element) => element.setSelectionRange(2, 2));
        await input.press("Backspace");
        await expect(input).toHaveValue("1,000");
        expect(await input.evaluate((element) => element.selectionStart)).toBe(1);
        // A pasted 1,200 is kept as the grouped number and saved as 1200.
        await input.fill("1,200");
        await expect(input).toHaveValue("1,200");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
        const saved = await apiJson(request, `/rest/v1/category_budgets?select=limit_jpy&category_id=eq.${category.id}`, token);
        assert.equal(Number(saved[0].limit_jpy), 1200);
      } finally {
        await clearB2CategoryBudgets(request, token);
      }
    });

    test("one digit typed over three selected digits regroups and saves the number shown (#219)", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const name = `B2 groceries replace ${suffix}`;
      const [category] = await createCategories(request, token, [["expense", name, "basket"]]);
      await page.goto("/categories");
      await page.locator(".cat-row-open").filter({ has: page.locator(".cat-row-name", { hasText: name }) }).click();
      const dialog = page.getByRole("dialog", { name, exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
      const input = dialog.locator(".cat-budget-yen input");
      await expect(input).toBeVisible();
      try {
        await input.click();
        await input.pressSequentially("12500");
        await expect(input).toHaveValue("12,500");
        for (let step = 0; step < 3; step += 1) await input.press("Shift+ArrowLeft");
        await input.pressSequentially("7");
        await expect(input).toHaveValue("127");
        expect(await input.evaluate((element) => element.selectionStart)).toBe(3);
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
        const saved = await apiJson(request, `/rest/v1/category_budgets?select=limit_jpy&category_id=eq.${category.id}`, token);
        assert.equal(Number(saved[0].limit_jpy), 127);
      } finally {
        await clearB2CategoryBudgets(request, token);
      }
    });

    test("a subcategory budget typed as 12000 in its drawer saves 12000", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const [parent] = await createCategories(request, token, [["expense", `B2 groceries parent ${suffix}`, "basket"]]);
      const name = `B2 groceries sub ${suffix}`;
      const [sub] = await apiJson(request, "/rest/v1/categories", token, [{ user_id: OWNER_ID, kind: "expense", name, parent_id: parent.id }]);
      try {
        await page.goto(`/categories?selected=${sub.id}&open=${parent.id}`);
        const dialog = page.getByRole("dialog", { name, exact: true });
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
        const input = dialog.locator(".cat-budget-yen input");
        await expect(input).toBeVisible();
        await input.click();
        await input.pressSequentially("12000");
        await expect(input).toHaveValue("12,000");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
        const saved = await apiJson(request, `/rest/v1/category_budgets?select=limit_jpy&category_id=eq.${sub.id}`, token);
        assert.equal(Number(saved[0].limit_jpy), 12000);
      } finally {
        await clearB2CategoryBudgets(request, token);
      }
    });

    test("the monthly budget typed as 12000 saves 12000 and is removed again", async ({ page, request }) => {
      const token = await authToken();
      const periodStart = `${tokyoToday().slice(0, 7)}-01`;
      const monthlyRows = () => apiJson(request, `/rest/v1/monthly_budgets?select=limit_jpy&period_key=eq.${periodStart}`, token);
      await clearB2CategoryBudgets(request, token);
      await page.goto("/categories?selected=monthly");
      const dialog = page.getByRole("dialog", { name: "Monthly budget", exact: true });
      await expect(dialog).toBeVisible();
      try {
        await dialog.getByRole("button", { name: /^(Set|Edit) budget$/ }).click();
        const input = dialog.getByLabel("Monthly limit · JPY");
        await expect(input).toBeVisible();
        await input.fill("");
        await input.pressSequentially("12000");
        await expect(input).toHaveValue("12,000");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog.getByRole("status")).toHaveText("Monthly budget saved.");
        const saved = await monthlyRows();
        assert.equal(Number(saved[0].limit_jpy), 12000);
      } finally {
        // Leave the month as it was: remove the budget the test set (the category test needs no monthly budget).
        if (await dialog.getByRole("button", { name: "Remove budget", exact: true }).isVisible()) {
          await dialog.getByRole("button", { name: "Remove budget", exact: true }).click();
          await expect.poll(async () => (await monthlyRows()).length).toBe(0);
        }
      }
    });
  });
}

// B5 (#195, A/P-006, review 2): every form field the owner types into follows the field standard. The label sits 6px
// above its field and is 400; the fields are 44px with a 14px inset and 15px text (16px on phone). The note is a textarea,
// so only its label is checked.
const fieldMetrics = (field) => field.evaluate((node) => {
  const label = node.id ? document.querySelector(`label[for="${CSS.escape(node.id)}"]`) : null;
  const box = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const labelBox = label ? label.getBoundingClientRect() : null;
  return {
    hasLabel: label !== null,
    labelWeight: label ? getComputedStyle(label).fontWeight : null,
    gap: labelBox ? box.top - labelBox.bottom : null,
    height: box.height,
    paddingLeft: Number.parseFloat(style.paddingLeft),
    fontSize: Number.parseFloat(style.fontSize),
  };
});

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B5: the form field standard (${label})`, () => {
    test.use({ viewport });

    test("labels sit 6px above their fields; fields are 44px with a 14px inset and 15px text (16px on phone)", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      // An account opened before the posting date: an unassigned expense needs one (the database refuses it otherwise).
      await createAccount(request, token, { name: `B5 account ${suffix}` });
      const [groceries] = await createCategories(request, token, [["expense", `B5 groceries ${suffix}`, "basket"]]);
      const merchant = `B5 usd ${suffix}`;
      const ids = [await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: tokyoToday(), amount: "4.20", categoryId: groceries.id, merchant }))];
      const fontSize = viewport === PHONE ? 16 : 15;
      const problems = [];
      const check = (metrics, name, { control = true } = {}) => {
        if (!metrics.hasLabel) problems.push(`${name}: has a label`);
        if (metrics.labelWeight !== "400") problems.push(`${name}: label weight ${metrics.labelWeight} is 400`);
        if (metrics.gap === null || Math.abs(metrics.gap - 6) > 1) problems.push(`${name}: label gap ${metrics.gap}px is 6 ±1`);
        if (!control) return;
        if (Math.abs(metrics.height - 44) > 0.5) problems.push(`${name}: height ${metrics.height}px is 44 ±0.5`);
        if (metrics.paddingLeft !== 14) problems.push(`${name}: padding-left ${metrics.paddingLeft}px is 14px`);
        if (metrics.fontSize !== fontSize) problems.push(`${name}: font-size ${metrics.fontSize}px is ${fontSize}px`);
      };

      await page.goto("/transactions?create=expense");
      await expect(drawer(page)).toBeVisible();
      check(await fieldMetrics(page.locator("#transaction-type")), "Transaction type");
      check(await fieldMetrics(page.locator("#transaction-note")), "Note", { control: false });

      await page.goto("/accounts?create=account");
      await expect(drawer(page)).toBeVisible();
      check(await fieldMetrics(drawer(page).getByLabel("Account name", { exact: true })), "Add account, name field");

      await page.goto("/settings");
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "Add payment method", exact: true }).first().click();
      await expect(drawer(page)).toBeVisible();
      await drawer(page).getByLabel("Method type").selectOption("debit_card");
      check(await fieldMetrics(drawer(page).getByLabel("Method name")), "Add payment method, name field");

      await page.goto(`/transactions?q=${suffix}`);
      await page.locator(".tx-row").filter({ hasText: merchant }).click();
      await expect(drawer(page)).toBeVisible();
      // The sandbox has no rate provider, so the lookup fails and the drawer offers the manual rate ("Enter my own").
      await drawer(page).getByRole("button", { name: "Enter my own", exact: true }).click();
      await expect(page.locator('[id^="fx-rate-"]')).toBeVisible();
      check(await fieldMetrics(page.locator('[id^="fx-rate-"]')), "Reporting rate");

      await voidSyntheticRows(request, token, ids);
      assert.deepEqual(problems, [], "every field follows the standard");
    });
  });
}

// B7 (#195, C/P-029, review 2): a period whose only expense is a foreign amount with no rate reads Rate missing in amber
// on the Transactions period card, as on the other pages.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B7: Rate missing on the Transactions period card is amber (${label})`, () => {
    test.use({ viewport });

    test("the Expenses figure reads Rate missing in amber when nothing is resolved", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      await createAccount(request, token, { name: `B7 account ${suffix}` });
      const [groceries] = await createCategories(request, token, [["expense", `B7 groceries ${suffix}`, "basket"]]);
      // A past date after the synthetic accounts' opening (90 days back), in the month that date falls in.
      const occurredOn = shiftDate(tokyoToday(), -75);
      const monthStart = occurredOn.slice(0, 7);
      const merchant = `B7 usd ${suffix}`;
      const ids = [await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn, amount: "9.99", categoryId: groceries.id, merchant }))];
      try {
        await page.goto(`/transactions?period=${monthStart}`);
        await expect(page.locator("#v-expense")).toHaveText("Rate missing");
        await expect(page.locator("#v-expense")).toHaveCSS("color", AMBER);
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}

// B3 (#195, H, review 2): a card settlement and an opening balance take "1,200" and store 1200; "1,5" is refused.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B3: settlement and opening balance amounts (${label})`, () => {
    test.use({ viewport });

    test("a settlement of 1,200 stores -1200 and 1,5 is refused; an opening balance of 1,200 is stored and 1,5 creates no account", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const main = await createAccount(request, token, { name: `B3 funded ${suffix}` });
      const [card] = await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name: `B3 card ${suffix}`, method_kind: "credit_card", linked_account_id: null }]);

      await page.goto("/transactions?create=settlement");
      await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: card.id });
      await chooseAccount(drawer(page), "Pay from funded account", main.id);
      await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("1,5");
      await drawer(page).getByRole("button", { name: "Record card settlement", exact: true }).click();
      await expect(drawer(page).getByText("Enter a positive amount with digits, such as 1,200 or 1,200.50.")).toBeVisible();
      assert.deepEqual((await movementEntries(request, token, [main.id])), [], "a refused settlement stores nothing");

      await page.goto("/transactions?create=settlement");
      await drawer(page).getByLabel("Credit card", { exact: true }).selectOption({ value: card.id });
      await chooseAccount(drawer(page), "Pay from funded account", main.id);
      await drawer(page).getByLabel("Settlement amount", { exact: true }).fill("1,200");
      await drawer(page).getByRole("button", { name: "Record card settlement", exact: true }).click();
      await expect(page).toHaveURL(/notice=settled$/);
      const entries = await movementEntries(request, token, [main.id]);
      assert.deepEqual(entries.map((entry) => Number(entry.amount)), [-1200]);
      await voidSyntheticRows(request, token, entries.map((entry) => entry.transaction_id));

      // An opening balance of 1,200 is stored as 1200.
      const openingName = `B3 opening ${suffix}`;
      await page.goto("/accounts?create=account");
      await page.getByLabel("Account name").fill(openingName);
      await page.getByLabel("Account type").selectOption("bank");
      await page.getByLabel("Currency code").selectOption("JPY");
      await page.getByLabel("Opening balance").fill("1,200");
      await page.getByLabel("Opening effective date").fill(shiftDate(tokyoToday(), -90));
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL(/notice=created/);
      const stored = await apiJson(request, `/rest/v1/accounts?select=opening_balance&name=eq.${encodeURIComponent(openingName)}`, token);
      assert.equal(Number(stored[0].opening_balance), 1200);

      // "1,5" is refused with the field's message and creates no account.
      const refusedName = `B3 refused ${suffix}`;
      await page.goto("/accounts?create=account");
      await page.getByLabel("Account name").fill(refusedName);
      await page.getByLabel("Account type").selectOption("bank");
      await page.getByLabel("Currency code").selectOption("JPY");
      await page.getByLabel("Opening balance").fill("1,5");
      await page.getByLabel("Opening effective date").fill(shiftDate(tokyoToday(), -90));
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page.getByText("Use a decimal amount such as 1,200 or 1,200.50, without spaces or exponent notation.")).toBeVisible();
      const none = await apiJson(request, `/rest/v1/accounts?select=id&name=eq.${encodeURIComponent(refusedName)}`, token);
      assert.equal(none.length, 0, "the refused account is not created");
    });
  });
}

// B4 (#195, H/P-003, review 2): investment amounts take grouped thousands; "1,5" is refused and stores nothing.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B4: investment amounts (${label})`, () => {
    test.use({ viewport });

    test("the first value and the update accept grouped amounts; \"1,5\" in Update value is refused and the value stays", async ({ page }) => {
      const suffix = randomUUID().slice(0, 6);
      await page.goto("/accounts?create=account");
      await page.getByLabel("Account name").fill(`B4 invest ${suffix}`);
      await page.getByLabel("Account type").selectOption("investment");
      await page.getByLabel("Currency code").selectOption("JPY");
      await page.getByLabel("Opening balance").fill("0");
      await page.getByLabel("Opening effective date").fill(shiftDate(tokyoToday(), -90));
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL(/notice=created/);
      const accountId = new URL(page.url()).searchParams.get("selected");

      await page.goto(`/accounts?selected=${accountId}`);
      await page.getByLabel("Date", { exact: true }).fill(shiftDate(tokyoToday(), -30));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1,182,400");
      await page.getByLabel("Invested so far (JPY)").fill("1,000,000");
      await page.getByRole("button", { name: "Save first value" }).click();
      await expect(page).toHaveURL(/notice=value-saved/);
      await expect(page.getByRole("region", { name: "Current account value" })).toContainText("¥1,182,400");

      await page.goto(`/accounts?selected=${accountId}`);
      await page.getByRole("button", { name: "Update value", exact: true }).click();
      await page.getByLabel("Date", { exact: true }).fill(shiftDate(tokyoToday(), -10));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1,200,000");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("region", { name: "Current account value" })).toContainText("¥1,200,000");

      await page.getByRole("button", { name: "Update value", exact: true }).click();
      await page.getByLabel("Date", { exact: true }).fill(shiftDate(tokyoToday(), -5));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1,5");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Use digits only, for example 1182400.")).toBeVisible();
      await expect(page.getByRole("region", { name: "Current account value" })).toContainText("¥1,200,000");
    });
  });
}

// C (P-029): a foreign amount with no JPY reference reads Rate missing, a future date reads Rate pending, both amber
// (--color-amber, #e2d2a3) on Transactions. Rate missing also reads so on the Dashboard; future rows are not in its Recent
// activity (#231). Synthetic USD rows, created through the API.
const AMBER = "rgb(226, 210, 163)";
const TRANSACTION_POST = (row) => ({
  p_idempotency_key: randomUUID(),
  p_transaction_kind: "expense",
  p_occurred_on: row.occurredOn,
  p_amount: row.amount,
  p_currency_code: "USD",
  p_category_id: row.categoryId,
  p_payment_method_id: null,
  p_entries: [],
  p_source: "manual",
  p_merchant: row.merchant,
  p_note: null,
  p_adjustment_reason: null,
  p_occurred_at: null,
});

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`C: one wording and colour for a missing rate (${label})`, () => {
    test.use({ viewport });

    test("Rate missing reads the same on Transactions and Dashboard; Rate pending on Transactions, both in amber", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const [groceries] = await createCategories(request, token, [["expense", `C195 groceries ${suffix}`, "basket"]]);
      const today = tokyoToday();
      const missing = `C195 missing ${suffix}`;
      const pending = `C195 pending ${suffix}`;
      const ids = [
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: today, amount: "12.50", categoryId: groceries.id, merchant: missing })),
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: shiftDate(today, 5), amount: "7.25", categoryId: groceries.id, merchant: pending })),
      ];

      await page.goto(`/transactions?q=${suffix}`);
      const missingRow = page.locator(".tx-row").filter({ hasText: missing });
      const pendingRow = page.locator(".tx-row").filter({ hasText: pending });
      await expect(missingRow.getByText("Rate missing", { exact: true })).toBeVisible();
      await expect(missingRow.getByText("Rate missing", { exact: true })).toHaveCSS("color", AMBER);
      await expect(pendingRow.getByText("Rate pending", { exact: true })).toHaveCSS("color", AMBER);

      // Dashboard: Recent activity stops at today (#231), so the future row is not in it. The row that has happened
      // (Rate missing, today) is: the same label, visible, in amber (the note on desktop, the short marker on phone).
      // T7: that row is matched by its own merchant, not by the first amber label on the page.
      await page.goto("/");
      const recent = page.getByRole("region", { name: "Recent activity", exact: true });
      const pendingItem = recent.getByRole("listitem").filter({ hasText: pending });
      await expect(pendingItem).toHaveCount(0);
      const missingItem = recent.getByRole("listitem").filter({ hasText: missing });
      await expect(missingItem).toHaveCount(1);
      const visibleLabel = missingItem.locator(".text-amber", { hasText: "Rate missing" }).filter({ visible: true });
      await expect(visibleLabel).toHaveCount(1);
      await expect(visibleLabel).toHaveCSS("color", AMBER);
      await voidSyntheticRows(request, token, ids);
    });

    // T6: a foreign currency with no rate reads Rate missing on its Accounts row, in amber; the drawer of a future expense
    // reads "Rate pending · future-effective" in the same amber.
    test("T6: Rate missing on an Accounts row and Rate pending · future-effective in a drawer share the amber colour", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const usd = await createAccount(request, token, { name: `C195 usd ${suffix}`, currency: "USD" });
      const [groceries] = await createCategories(request, token, [["expense", `C195 groceries ${suffix}`, "basket"]]);
      const pending = `C195 future ${suffix}`;
      const ids = [await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: shiftDate(tokyoToday(), 5), amount: "7.25", categoryId: groceries.id, merchant: pending }))];

      await page.goto("/accounts");
      const row = page.locator("li").filter({ hasText: usd.name });
      await expect(row.locator(".account-balance-line.is-amber", { hasText: "Rate missing" })).toHaveCount(1);
      await expect(row.locator(".account-balance-line.is-amber", { hasText: "Rate missing" })).toHaveCSS("color", AMBER);

      await page.goto(`/transactions?q=${suffix}`);
      const pendingRow = page.locator(".tx-row").filter({ hasText: pending });
      await pendingRow.click();
      const status = page.locator(".reporting-conversion-status", { hasText: "Rate pending · future-effective" });
      await expect(status).toBeVisible();
      await expect(status).toHaveCSS("color", AMBER);
      await voidSyntheticRows(request, token, ids);
    });
  });
}

// G (P-039, P-031, approved parts only): an empty Transactions search names the search and offers Clear search (the Categories
// part moved to #200); a failed transaction-list load says the data has not changed and offers Try again;
// the login card says who can sign in. The void wording is not approved and is not changed here.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`G: empty search, login line (${label})`, () => {
    test.use({ viewport });

    test("T5: an empty Transactions search names the search and offers Clear search, or Clear all with other filters; a chosen period is kept", async ({ page }) => {
      const term = `zzz195${randomUUID().slice(0, 6)}`;
      await page.goto(`/transactions?q=${term}`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await expect(page.getByText("Change or clear the filters", { exact: false })).toHaveCount(0);
      // The search-only empty state says what the link does, between the heading and the link.
      await expect(page.getByText("Clear the search to see all transactions in this period.", { exact: true })).toBeVisible();
      const linkBox = await page.getByRole("link", { name: "Clear search", exact: true }).evaluate((node) => ({ parent: node.parentElement.tagName, inLinksDiv: node.parentElement.classList.contains("tx-empty-links") }));
      assert.equal(linkBox.parent, "DIV", "the links sit in a div, so the empty-state paragraph margin does not apply to them");
      assert.ok(linkBox.inLinksDiv, "the links are in the tx-empty-links block");
      await page.getByRole("link", { name: "Clear search", exact: true }).click();
      await expect.poll(() => pathAndSearch(page)).toBe("/transactions");
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toHaveCount(0);

      // A chosen period is not a filter: with only the search set, the link is Clear search and keeps the period.
      const period = tokyoToday().slice(0, 7);
      await page.goto(`/transactions?period=${period}&q=${term}`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Clear all", exact: true })).toHaveCount(0);
      await page.getByRole("link", { name: "Clear search", exact: true }).click();
      await expect.poll(() => pathAndSearch(page)).toBe(`/transactions?period=${period}`);

      // With another filter set, the link is Clear all and goes to the bare list.
      await page.goto(`/transactions?q=${term}&kind=expense`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Clear search", exact: true })).toHaveCount(0);
      await page.getByRole("link", { name: "Clear all", exact: true }).click();
      await expect.poll(() => pathAndSearch(page)).toBe("/transactions");
    });

    test("T3: the login card says only the owner's Google account can sign in, once, under the title and above the sign-in button", async ({ page }) => {
      await page.context().clearCookies();
      await page.goto("/login");
      const line = page.getByText("Only the owner's Google account can sign in.", { exact: true });
      await expect(line).toHaveCount(1);
      await expect(line).toBeVisible();
      const title = await page.locator("h1#login-title").boundingBox();
      const sentence = await line.boundingBox();
      const button = await page.getByRole("button", { name: "Continue with Google", exact: true }).boundingBox();
      assert.ok(title && sentence && button, "the title, the sentence and the sign-in button are measurable");
      assert.ok(sentence.y >= title.y + title.height - 1, `the sentence (top ${sentence.y}px) sits below the title (bottom ${title.y + title.height}px)`);
      assert.ok(sentence.y + sentence.height <= button.y + 1, `the sentence (bottom ${sentence.y + sentence.height}px) sits above the sign-in button (top ${button.y}px)`);
      await expect(page.getByText("Continue with the Google account approved", { exact: false })).toHaveCount(0);
      await expect(page.getByText("Supabase", { exact: false })).toHaveCount(0);
    });
  });
}

// B (P-016): Recent activity on the Dashboard draws each row's tile the way Transactions does (the category icon in the
// 40px, 10px-radius tile). The check compares the Dashboard tile with the Transactions tile for the same posted row.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B: category icons in Recent activity (${label})`, () => {
    test.use({ viewport });

    test("a Recent activity row shows the Transactions tile for its category", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      // An account with an opening balance before today: an unassigned posting must not predate the first opening balance.
      await createAccount(request, token, { name: `B195 account ${suffix}` });
      const [groceries] = await createCategories(request, token, [["expense", `B195 groceries ${suffix}`, "basket"]]);
      const merchant = `B195 merchant ${suffix}`;
      // A second category with another icon, so the variety of icons is checked and not only one icon's rendering.
      const [trains] = await createCategories(request, token, [["expense", `B195 trains ${suffix}`, "train"]]);
      const otherMerchant = `B195 merchant two ${suffix}`;
      const ids = [
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: tokyoToday(), amount: "4.20", categoryId: groceries.id, merchant })),
      ];
      ids.push(await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: tokyoToday(), amount: "7.30", categoryId: trains.id, merchant: otherMerchant })));
      try {
        await page.goto(`/transactions?q=${suffix}`);
        const listTile = page.locator(".tx-row").filter({ hasText: merchant }).locator(".tx-tile");
        await expect(listTile).toHaveCount(1);
        const tint = await listTile.getAttribute("data-tint");
        const listIcon = await listTile.locator("svg").innerHTML();

        await page.goto("/");
        const dashboardRow = page.getByRole("region", { name: "Recent activity", exact: true }).locator("li").filter({ hasText: merchant });
        await expect(dashboardRow).toHaveCount(1);
        const dashTile = dashboardRow.locator(".tx-tile");
        await expect(dashTile).toHaveCount(1);
        await expect(dashTile).toHaveAttribute("data-tint", tint);
        await expect(dashTile.locator("svg")).toHaveCount(1);
        // The same icon as the Transactions tile of the same row.
        expect(await dashTile.locator("svg").innerHTML()).toBe(listIcon);
        // The other category's row draws its own icon.
        const otherTile = page.getByRole("region", { name: "Recent activity", exact: true }).locator("li").filter({ hasText: otherMerchant }).locator(".tx-tile");
        await expect(otherTile).toHaveCount(1);
        expect(await otherTile.locator("svg").innerHTML()).not.toBe(listIcon);
        await expect(dashTile).toHaveCSS("width", "40px");
        await expect(dashTile).toHaveCSS("height", "40px");
        await expect(dashTile).toHaveCSS("border-top-left-radius", "10px");
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}

// I (P-027, P-028, P-034, P-037): the archive disclosure sits 20px below the fields; the reporting period in Settings has a
// top rule; a budget at 80% or more is in the near-limit colour (79.99% is not); Income spent is a definition row whose
// bar is aria-hidden inside its value.
// The app records a JPY posting's reporting rate as an identity snapshot after it posts (fx-service.ts); the fixture does the same.
async function recordJpyIdentity(request, token, transactionId, occurredOn) {
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: 1,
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
  return transactionId;
}

async function cssColor(page, value) {
  return page.evaluate((cssValue) => {
    const probe = document.createElement("i");
    probe.style.color = cssValue;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, value);
}

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`I: archive gap, reporting-period rule, 80% colour, Monthly summary rows (${label})`, () => {
    test.use({ viewport });

    test("P-027: the archive disclosure of a payment method sits 20px below its fields", async ({ page, request }) => {
      const token = await authToken();
      const name = `I195 card ${randomUUID().slice(0, 6)}`;
      await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name, method_kind: "credit_card", linked_account_id: null }]);
      await page.goto("/settings");
      await waitForHydration(page.locator("#transactions .settings-method-row").filter({ hasText: name }));
      await page.locator("#transactions .settings-method-row").filter({ hasText: name }).click();
      const drawer = page.getByRole("dialog", { name, exact: true });
      await expect(drawer).toBeVisible();
      await expect(drawer.locator(".settings-archive")).toHaveCount(1);
      await expect(drawer.locator(".settings-archive")).toHaveCSS("margin-top", "20px");
      // The drawer slides in on phone; the boxes are read once its animations have finished (as openAdd does).
      await drawer.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)).catch(() => {}));
      // The distance is measured between the boxes: from the Rename button's bottom to the archive's top, 20px.
      const rename = await drawer.getByRole("button", { name: "Rename", exact: true }).boundingBox();
      const archive = await drawer.locator(".settings-archive").boundingBox();
      assert.ok(rename && archive, "the Rename button and the archive disclosure are drawn");
      const gap = archive.y - (rename.y + rename.height);
      assert.ok(Math.abs(gap - 20) <= 1, `the archive sits ${gap}px below the Rename button, not 20px`);
    });

    test("P-028: the reporting period in Settings has a top rule in the border colour", async ({ page }) => {
      await page.goto("/settings");
      const period = page.locator(".settings-card .reporting-period");
      await expect(period).toHaveCount(1);
      await expect(period).toHaveCSS("border-top-style", "solid");
      await expect(period).toHaveCSS("border-top-width", "1px");
      await expect(period).toHaveCSS("border-top-color", await cssColor(page, "var(--color-border)"));
    });

    test("P-034: 80.00% and 80.01% of a budget are near-limit apricot, 79.99% stays mint", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const today = tokyoToday();
      const account = await createAccount(request, token, { name: `I195 account ${suffix}`, currency: "JPY" });
      const month = `${today.slice(0, 8)}01`;
      const cases = [["80.00", 10000, 8000], ["79.99", 10000, 7999], ["80.01", 10000, 8001]];
      const ids = [];
      try {
        for (const [share, limit, spent] of cases) {
          const [category] = await createCategories(request, token, [["expense", `I195 ${share} ${suffix}`, "basket"]]);
          await apiJson(request, "/rest/v1/category_budgets", token, [{ user_id: OWNER_ID, category_id: category.id, month_start: month, limit_jpy: limit }]);
          // An account entry makes the JPY spending count toward the budget; an entry-less posting has no rate.
          const id = await apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...TRANSACTION_POST({ occurredOn: today, amount: String(spent), categoryId: category.id, merchant: `I195 spend ${share} ${suffix}` }), p_currency_code: "JPY", p_entries: [{ account_id: account.id, amount: `-${spent}`, currency_code: "JPY" }] });
          ids.push(await recordJpyIdentity(request, token, id, today));
        }
        await page.goto("/");
        const budgets = page.getByRole("region", { name: "Budget progress", exact: true });
        const apricot = await cssColor(page, "var(--color-apricot)");
        const mint = await cssColor(page, "var(--color-mint)");
        for (const [share] of cases) {
          const item = budgets.locator("li").filter({ hasText: `I195 ${share} ${suffix}` });
          const value = item.getByText(`${share}%`, { exact: true });
          await expect(value).toHaveCount(1);
          await expect(value).toHaveCSS("color", share === "79.99" ? mint : apricot);
        }
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });

    test("P-037: Income spent is a definition row, and its bar is aria-hidden inside the value", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const today = tokyoToday();
      const account = await createAccount(request, token, { name: `I195 account ${suffix}`, currency: "JPY" });
      const [income] = await createCategories(request, token, [["income", `I195 pay ${suffix}`, "basket"]]);
      const [spend] = await createCategories(request, token, [["expense", `I195 spend ${suffix}`, "basket"]]);
      const ids = [
        await recordJpyIdentity(request, token, await apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...TRANSACTION_POST({ occurredOn: today, amount: "1000", categoryId: income.id, merchant: `I195 pay ${suffix}` }), p_transaction_kind: "income", p_currency_code: "JPY", p_entries: [{ account_id: account.id, amount: "1000", currency_code: "JPY" }] }), today),
        await recordJpyIdentity(request, token, await apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...TRANSACTION_POST({ occurredOn: today, amount: "300", categoryId: spend.id, merchant: `I195 spend ${suffix}` }), p_currency_code: "JPY", p_entries: [{ account_id: account.id, amount: "-300", currency_code: "JPY" }] }), today),
      ];
      try {
        await page.goto("/");
        const summary = page.locator('[aria-labelledby="monthly-summary-title"]');
        await expect(summary).toHaveCount(1);
        // Every list in the summary holds only row groups: each row is a div whose direct children are one dt and one dd.
        const lists = await summary.locator("dl").evaluateAll((nodes) => nodes.map((list) => [...list.children].every((row) => row.tagName === "DIV" && [...row.children].map((child) => child.tagName).join() === "DT,DD")));
        assert.ok(lists.length >= 2, "the summary has its definition lists");
        assert.ok(lists.every(Boolean), "every summary row is a div holding one dt and one dd");
        const row = summary.locator("dt", { hasText: "Income spent" }).locator("xpath=..");
        await expect(row).toHaveCSS("display", "grid");
        await expect(row.locator("dd")).toContainText("30");
        await expect(row.locator("dd [aria-hidden='true']")).toHaveCount(1);
        // The bar is a 7px track across the full row width, 4px under the 44px label row (before #195 the bar was a separate line under the row).
        const track = await row.locator("dd [aria-hidden='true']").boundingBox();
        const rowBox = await row.boundingBox();
        assert.ok(track && rowBox, "the row and its bar are measurable");
        assert.ok(Math.abs(track.width - rowBox.width) <= 1, `bar width ${track.width}px equals the row width ${rowBox.width}px`);
        assert.ok(Math.abs(track.height - 7) <= 1, `bar is 7px tall (${track.height}px)`);
        assert.ok(Math.abs(track.y - (rowBox.y + 48)) <= 1, `bar top ${track.y}px is 4px under the 44px label row (row top ${rowBox.y}px)`);
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}

// A (P-006, P-008, P-011, P-009) outside Categories: one field (44px, 10px radius, stone border, canvas fill, 13px muted
// label, 16px input text on phone), one select chevron (drawn on the native select, no element added), one drawer header
// (20px title, 40px tile, close centred on the title line, also inside Settings), and a mint focus ring on textarea and summary.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`A: one field, select, drawer header and focus ring (${label})`, () => {
    test.use({ viewport });

    test("P-006: a field in the Add transaction and Add account drawers is 44px, 10px radius, stone border, canvas fill; labels are 13px muted", async ({ page }) => {
      const expectedFont = viewport === PHONE ? "16px" : "15px";
      // The design tokens as computed colours: stone #68746e, canvas #0b0b0c, muted #a3aaa6.
      const stone = "rgb(104, 116, 110)";
      const canvas = "rgb(11, 11, 12)";
      const muted = "rgb(163, 170, 166)";
      const checkField = async (field, labelLocator) => {
        await expect(field).toHaveCSS("min-height", "44px");
        await expect(field).toHaveCSS("border-top-left-radius", "10px");
        await expect(field).toHaveCSS("border-top-color", stone);
        await expect(field).toHaveCSS("background-color", canvas);
        await expect(field).toHaveCSS("font-size", expectedFont);
        await expect(labelLocator).toHaveCSS("font-size", "13px");
        await expect(labelLocator).toHaveCSS("color", muted);
      };
      await openAdd(page);
      await checkField(page.locator("#transaction-note"), drawer(page).locator(".account-field-label").first());
      await page.goto("/accounts?create=account");
      await expect(drawer(page)).toBeVisible();
      await checkField(drawer(page).locator("input.account-field-control").first(), drawer(page).locator(".account-field-label").first());

      // Settings: the reporting period select is the same field (the Settings page is not a drawer).
      await page.goto("/settings");
      const periodSelect = page.locator("select.reporting-period-select");
      await expect(periodSelect).toHaveCount(1);
      await checkField(periodSelect, page.locator(".reporting-period-form .account-field-label, .reporting-period-form label").first());
    });

    test("P-008 (T4): every native select draws one chevron, 14px from the right, centred, and long text ends before it", async ({ page, request }) => {
      // Synthetic 80-character names, so the longest option in each select is long enough to reach the chevron.
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const longName = `T4 195 ${suffix} ${"w".repeat(80)}`.slice(0, 80);
      await createAccount(request, token, { name: longName });
      await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name: longName, method_kind: "credit_card", linked_account_id: null }]);

      // Each select shows its longest option (the one most likely to reach the chevron), is blurred so no focus ring is
      // in the picture, and is measured from its own screenshot: the drawn arrow's pixels, not its style.
      // Every select's failures are collected, so one run lists each select that breaks, not only the first.
      const problems = [];
      const checkSelects = async (selects, surface) => {
        const count = await selects.count();
        assert.ok(count >= 1, `${surface} has a select`);
        // Each pass re-reads the count: choosing a long option can re-render the drawer and remove a later select.
        for (let index = 0; index < (await selects.count()); index += 1) {
          const select = selects.nth(index);
          // The transaction-type select keeps its value: choosing another type switches the whole form, so its arrow is read as shown.
          const isType = await select.evaluate((node) => node.id === "transaction-type");
          if (!isType) {
            const longest = await select.evaluate((node) => Array.from(node.options).reduce((best, option, i, all) => (option.text.length > all[best].text.length ? i : best), 0));
            await select.selectOption({ index: longest });
          }
          await select.evaluate((node) => node.blur());
          const label = `${surface} ${await select.evaluate((node) => node.id || node.name || node.className)}`;
          const info = await select.evaluate((node) => {
            const style = getComputedStyle(node);
            return { tag: node.tagName, appearance: style.appearance, image: style.backgroundImage, paddingLeft: Number.parseFloat(style.paddingLeft), textOverflow: style.textOverflow };
          });
          if (info.tag !== "SELECT") problems.push(`${label}: a select element`);
          if (info.appearance !== "none") problems.push(`${label}: the native arrow is off`);
          if (info.image === "none") problems.push(`${label}: a drawn chevron is present`);
          if (info.textOverflow !== "ellipsis") problems.push(`${label}: long text ends in an ellipsis`);
          const box = await chevronBox(page, select);
          if (box.count === 0) {
            problems.push(`${label}: the drawn chevron has pixels in the right 40px`);
            continue;
          }
          const inset = box.width - 2 - box.right;
          if (!(Math.abs(inset - info.paddingLeft) <= 1.5)) problems.push(`${label}: chevron inset ${inset}px equals the text inset ${info.paddingLeft}px (±1.5)`);
          const span = box.right - box.left + 1;
          if (!(span >= 8 && span <= 12)) problems.push(`${label}: chevron is ${span}px wide (one arrow, 8 to 12px)`);
          if (!(Math.abs((box.top + box.bottom + 1) / 2 - box.height / 2) <= 1.5)) problems.push(`${label}: chevron is vertically centred`);
        }
        return count;
      };
      await openAdd(page);
      await checkSelects(drawer(page).locator("select"), "Add transaction (expense)");
      await openAdd(page, "create=transfer");
      await checkSelects(drawer(page).locator("select"), "Transfer");
      await openAdd(page, "create=adjustment");
      await checkSelects(drawer(page).locator("select"), "Adjust balance");
      await openAdd(page, "create=settlement");
      await checkSelects(drawer(page).locator("select"), "Card settlement");
      await page.goto("/accounts?create=account");
      await expect(drawer(page)).toBeVisible();
      await checkSelects(drawer(page).locator("select"), "Add account");
      await page.goto("/transactions");
      await waitForHydration(page.getByRole("button", { name: /^Filters/ }).first());
      await page.getByRole("button", { name: /^Filters/ }).first().click();
      await expect(page.locator(".tx-select select").first()).toBeVisible();
      await checkSelects(page.locator(".tx-select select"), "Transactions filters");
      await page.goto("/settings");
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
      await checkSelects(page.locator("select.reporting-period-select"), "Settings reporting period");
      await page.getByRole("button", { name: "Add payment method", exact: true }).first().click();
      await expect(drawer(page)).toBeVisible();
      await checkSelects(drawer(page).locator("select"), "Add payment method");
      // Categories (#219): Under and Move to another category are the same select. Both need a set-up owner.
      const [under] = await createCategories(request, token, [["expense", longName, "basket"], ["expense", `T4 195 second ${suffix}`, "basket"]]);
      const [child] = await apiJson(request, "/rest/v1/categories", token, [{ user_id: OWNER_ID, kind: "expense", name: `T4 195 child ${suffix}`, parent_id: under.id }]);
      const hadSetup = psql(`SELECT count(*) FROM public.category_setups WHERE user_id = '${OWNER_ID}'`) !== "0";
      if (!hadSetup) psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${OWNER_ID}', '{}'::jsonb)`);
      try {
        const sizes = async (select) => select.evaluate((node) => [getComputedStyle(node).fontSize, getComputedStyle(node).paddingLeft]);
        const expected = [viewport.width <= 700 ? "16px" : "15px", "14px"];
        await page.goto("/categories?create=category");
        await expect(drawer(page).locator("#new-category-parent")).toBeVisible();
        await checkSelects(drawer(page).locator("select"), "Add category");
        assert.deepEqual(await sizes(drawer(page).locator("#new-category-parent")), expected, "Under");
        await page.goto(`/categories?selected=${child.id}&open=${under.id}`);
        await drawer(page).getByRole("button", { name: "Category settings" }).click();
        const move = drawer(page).locator(`#category-move-${child.id}`);
        await expect(move).toBeVisible();
        await checkSelects(move, "Move to another category");
        assert.deepEqual(await sizes(move), expected, "Move to another category");
      } finally {
        if (!hadSetup) psql(`DELETE FROM public.category_setups WHERE user_id = '${OWNER_ID}'`);
      }
      assert.deepEqual(problems, [], "every select draws its chevron as specified");
    });

    test("P-011: the Settings drawer title is 20px, and its close button is centred on the first title line", async ({ page, request }) => {
      const token = await authToken();
      const name = `I195 drawer ${randomUUID().slice(0, 6)}`;
      await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name, method_kind: "credit_card", linked_account_id: null }]);
      await page.goto("/settings");
      await waitForHydration(page.locator("#transactions .settings-method-row").filter({ hasText: name }));
      await page.locator("#transactions .settings-method-row").filter({ hasText: name }).click();
      const drawer195 = page.getByRole("dialog", { name, exact: true });
      await expect(drawer195).toBeVisible();
      const title = drawer195.locator(".app-drawer-head h2");
      await expect(title).toHaveCSS("font-size", "20px");
      const geometry = await drawer195.evaluate((dialog) => {
        const h2 = dialog.querySelector(".app-drawer-head h2").getBoundingClientRect();
        const close = dialog.querySelector(".app-drawer-close").getBoundingClientRect();
        const lineHeight = Number.parseFloat(getComputedStyle(dialog.querySelector(".app-drawer-head h2")).lineHeight);
        return { closeCentre: close.top + close.height / 2, firstLineCentre: h2.top + lineHeight / 2 };
      });
      assert.ok(Math.abs(geometry.closeCentre - geometry.firstLineCentre) <= 3, `close centre ${geometry.closeCentre} sits on the first title line ${geometry.firstLineCentre}`);
    });

    test("T12: the drawer title is 20px and its close button is centred on the title's first line in Add transaction, Add account and an account's drawer; the account tile is 40x40", async ({ page, request }) => {
      const token = await authToken();
      const account = await createAccount(request, token, { name: `T12 account ${randomUUID().slice(0, 6)}` });
      const checkHeader = async (dialog, where) => {
        await expect(dialog.locator(".app-drawer-head h2"), where).toHaveCSS("font-size", "20px");
        const geometry = await dialog.evaluate((element) => {
          const h2 = element.querySelector(".app-drawer-head h2").getBoundingClientRect();
          const close = element.querySelector(".app-drawer-close").getBoundingClientRect();
          const lineHeight = Number.parseFloat(getComputedStyle(element.querySelector(".app-drawer-head h2")).lineHeight);
          return { closeCentre: close.top + close.height / 2, firstLineCentre: h2.top + lineHeight / 2 };
        });
        assert.ok(Math.abs(geometry.closeCentre - geometry.firstLineCentre) <= 3, `${where}: close centre ${geometry.closeCentre} sits on the first title line ${geometry.firstLineCentre}`);
      };
      await openAdd(page);
      await checkHeader(drawer(page), "Add transaction");
      await page.goto("/accounts?create=account");
      await expect(drawer(page)).toBeVisible();
      await checkHeader(drawer(page), "Add account");
      await page.goto(`/accounts?selected=${account.id}`);
      await expect(drawer(page)).toBeVisible();
      await checkHeader(drawer(page), "account drawer");
      const tile = drawer(page).locator(".app-drawer-head > .account-tile");
      await expect(tile).toHaveCount(1);
      await expect(tile).toHaveCSS("width", "40px");
      await expect(tile).toHaveCSS("height", "40px");
    });

    test("P-009: the Note box and the Dashboard's Monthly summary Details show the mint focus ring when reached with Tab", async ({ page, request }) => {
      // Details shows only when the period has a figure that needs a note: a USD expense today with no rate.
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      await createAccount(request, token, { name: `P009 account ${suffix}` });
      const [groceries] = await createCategories(request, token, [["expense", `P009 groceries ${suffix}`, "basket"]]);
      const ids = [await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: tokyoToday(), amount: "9.99", categoryId: groceries.id, merchant: `P009 usd ${suffix}` }))];
      try {
        await openAdd(page);
        const mint = await cssColor(page, "var(--color-mint)");
        // Tab only: the note is one of the drawer's fields, reached from the keyboard, not focused by script.
        await tabUntil(page, page.locator("#transaction-note"));
        const note = page.locator("#transaction-note");
        await expect(note).toHaveCSS("outline-style", "solid");
        await expect(note).toHaveCSS("outline-width", "2px");
        await expect(note).toHaveCSS("outline-color", mint);

        // The drawer is modal and traps focus, so it closes before the Dashboard is opened.
        await page.keyboard.press("Escape");
        await expect(drawer(page)).toBeHidden();
        await page.goto("/");
        const details = page.locator('[aria-labelledby="monthly-summary-title"] summary', { hasText: "Details" });
        await expect(details).toHaveCount(1);
        await tabUntil(page, details);
        await expect(details).toHaveCSS("outline-style", "solid");
        await expect(details).toHaveCSS("outline-width", "2px");
        await expect(details).toHaveCSS("outline-color", mint);
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}
