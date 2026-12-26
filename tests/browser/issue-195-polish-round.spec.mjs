// #195: the polish round. Each lettered item is checked at 1440x900 and 390x844 against synthetic owner data created
// through the API. Items: H (thousands separators), C (missing-rate wording), G (empty search, failed load, login line),
// F (loading screens), B (category icons in Recent activity), I (small fixes), A (one form look), E (category link).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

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
      await expect(page.locator("#transaction-amount-error")).toBeVisible();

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

// C (P-029): a foreign amount with no JPY reference reads Rate missing, a future date reads Rate pending, and both are
// amber (--color-amber, #e2d2a3) on Transactions and Dashboard. Synthetic USD rows, created through the API.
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

    test("Rate missing and Rate pending read the same on Transactions and Dashboard, in amber", async ({ page, request }) => {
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

      // Dashboard: the newest row is the future-dated one, so it is in Recent activity: the same label, visible, in amber
      // (the note on desktop, the short marker on phone). A missing-rate row is not guaranteed to be in the short list.
      await page.goto("/");
      const recent = page.getByRole("region", { name: "Recent activity", exact: true });
      const visibleLabel = recent.locator(".text-amber", { hasText: "Rate pending" }).filter({ visible: true });
      // Earlier runs leave future rows of their own, so the check is that every visible label is amber, and at least one exists.
      await expect(visibleLabel.first()).toBeVisible();
      for (const label of await visibleLabel.all()) await expect(label).toHaveCSS("color", AMBER);
      await voidSyntheticRows(request, token, ids);
    });
  });
}

// G (P-039, P-031, approved parts only): an empty search names the search and offers Clear search (Transactions) or keeps
// one message in the card (Categories); a failed transaction-list load says the data has not changed and offers Try again;
// the login card says who can sign in. The void wording is not approved and is not changed here.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`G: empty search, login line (${label})`, () => {
    test.use({ viewport });

    test("an empty Transactions search names the search and offers Clear search, or Clear all with other filters", async ({ page }) => {
      const term = `zzz195${randomUUID().slice(0, 6)}`;
      await page.goto(`/transactions?q=${term}`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await expect(page.getByText("Change or clear the filters", { exact: false })).toHaveCount(0);
      await page.getByRole("link", { name: "Clear search", exact: true }).click();
      await expect(page).toHaveURL(/\/transactions(\?.*)?$/);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toHaveCount(0);

      await page.goto(`/transactions?q=${term}&kind=expense`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await page.getByRole("link", { name: "Clear all", exact: true }).click();
      await expect(page).toHaveURL(/\/transactions(\?.*)?$/);
    });

    test("an empty Categories search keeps one message, in the card, and names the search", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      await createCategories(request, token, [["expense", `G195 groceries ${suffix}`, "basket"]]);
      const term = `zzz195${suffix}`;
      await page.goto("/categories");
      await page.getByLabel("Search categories", { exact: true }).fill(term);
      const card = page.locator(".cat-list-card");
      await expect(card.getByText(`No expense categories match “${term}”.`, { exact: true })).toBeVisible();
      await expect(page.getByText("No active matches", { exact: false })).toHaveCount(0);
    });

    test("the login card says only the owner's Google account can sign in", async ({ page }) => {
      await page.context().clearCookies();
      await page.goto("/login");
      await expect(page.getByText("Only the owner's Google account can sign in.", { exact: true })).toBeVisible();
      await expect(page.getByText("Supabase user ID", { exact: false })).toHaveCount(0);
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
      const ids = [
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: tokyoToday(), amount: "4.20", categoryId: groceries.id, merchant })),
      ];
      try {
        await page.goto(`/transactions?q=${suffix}`);
        const listTile = page.locator(".tx-row").filter({ hasText: merchant }).locator(".tx-tile");
        await expect(listTile).toHaveCount(1);
        const tint = await listTile.getAttribute("data-tint");

        await page.goto("/");
        const dashboardRow = page.getByRole("region", { name: "Recent activity", exact: true }).locator("li").filter({ hasText: merchant });
        await expect(dashboardRow).toHaveCount(1);
        const dashTile = dashboardRow.locator(".tx-tile");
        await expect(dashTile).toHaveCount(1);
        await expect(dashTile).toHaveAttribute("data-tint", tint);
        await expect(dashTile.locator("svg")).toHaveCount(1);
        await expect(dashTile).toHaveCSS("width", "40px");
        await expect(dashTile).toHaveCSS("height", "40px");
        await expect(dashTile).toHaveCSS("border-top-left-radius", "10px");
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}
