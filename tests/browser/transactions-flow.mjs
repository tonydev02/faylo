import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Shared by the transaction flow spec files (transactions*.spec.mjs). run.mjs gives every spec file its own synthetic owner,
// so each file starts from an empty ledger. The fixtures below write that owner's starting state through the REST API and
// RPCs (local Supabase only), so a file never depends on another file's writes or on test order.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";

export async function capture(page, filename, fullPage = true) {
  const outputDirectory = (filename.startsWith("issue-6-") || filename.startsWith("issue-7-")) && process.env.SAVE_BROWSER_SCREENSHOTS === "1" ? "docs/screenshots" : "test-results";
  const outputPath = path.resolve(process.cwd(), outputDirectory, filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await page.screenshot({ fullPage, path: outputPath });
}

export async function captureIssue36(page, filename, fullPage = true) {
  const outputPath = path.resolve(process.cwd(), "artifacts/issue-36", filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await page.screenshot({ fullPage, path: outputPath });
}

export async function expectAccountCreated(page) {
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/accounts"
      && /^[0-9a-f-]{36}$/i.test(url.searchParams.get("selected") ?? "")
      && url.searchParams.get("notice") === "created";
  }).toBe(true);
}

export async function expectWorkspaceAction(page, key, value, expectedQuery = {}) {
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/transactions" && url.searchParams.get(key) === value && url.searchParams.has("selected");
  }).toBe(true);
  const url = new URL(page.url());
  assert.match(url.searchParams.get("selected") ?? "", /^[0-9a-f-]{36}$/i);
  for (const [name, expected] of Object.entries(expectedQuery)) {
    assert.equal(url.searchParams.get(name), expected, `${name} should survive the action redirect`);
  }
  return url.toString();
}

// The Tokyo calendar date, offset by whole days (the owner's local date, as the app shows it).
export function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function authToken() {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0, "the local publishable key and the synthetic owner id are required");
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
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

// The owner's starting state for a flow file: the three accounts the flow names (a JPY cash account, a JPY investment account
// with contributions and no value, and a VND cash account), an optional cash payment method on the JPY cash account, and the
// categories named in `categories` ({ name: kind }). Returns the token and the ids by name.
export async function seedFlowOwner(request, { categories = {}, pocketCash = true } = {}) {
  const token = await authToken();
  const today = tokyoDate();
  const [cash] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: "Browser cash account", account_kind: "cash", currency_code: "JPY", opening_balance: "100000", opening_as_of: today, include_in_assets: true,
  }]);
  const [investment] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: "Browser investment account", account_kind: "investment", currency_code: "JPY", opening_balance: "50000", opening_as_of: today, include_in_assets: true,
  }]);
  const [vnd] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: "Browser VND account", account_kind: "cash", currency_code: "VND", opening_balance: "0", opening_as_of: today, include_in_assets: true,
  }]);
  const ids = { accounts: { cash: cash.id, investment: investment.id, vnd: vnd.id }, categories: {}, pocketCash: null };
  if (pocketCash) {
    const [method] = await apiJson(request, "/rest/v1/payment_methods", token, [{
      user_id: OWNER_ID, name: "Pocket cash", method_kind: "cash", linked_account_id: cash.id,
    }]);
    ids.pocketCash = method.id;
  }
  for (const [name, kind] of Object.entries(categories)) {
    const [category] = await apiJson(request, "/rest/v1/categories", token, [{ user_id: OWNER_ID, kind, name }]);
    ids.categories[name] = category.id;
  }
  return { token, ids };
}

export async function seedExpense(request, token, { categoryId, paymentMethodId, accountId, occurredOn, amount, merchant }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: crypto.randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: "JPY",
    p_category_id: categoryId,
    p_payment_method_id: paymentMethodId,
    p_entries: [{ account_id: accountId, amount: `-${amount}`, currency_code: "JPY" }],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic browser smoke entry",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

export async function seedBudget(request, token, { categoryId, monthStart, limitJpy }) {
  await apiJson(request, "/rest/v1/category_budgets", token, [{
    user_id: OWNER_ID, category_id: categoryId, month_start: monthStart, limit_jpy: limitJpy,
  }]);
}
