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
      const [row] = await apiJson(request, `/rest/v1/transactions?select=amount,merchant&merchant=eq.${encodeURIComponent(merchant)}`, token);
      assert.equal(String(row.amount), "1200.5");
    });
  });
}
