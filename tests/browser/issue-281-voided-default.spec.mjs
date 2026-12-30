import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";
import { tokyoDate } from "./transactions-flow.mjs";

// #281: the Transactions list opens with posted entries only; voided ones are hidden until asked for, and a quiet line says
// how many. Fixture: synthetic rows created through the API in this run's own owner's data (local Supabase only).
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const NOTE = "Synthetic Issue 281 browser fixture; not real financial data.";

function month(offset) {
  const date = new Date(`${tokyoDate().slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

// Past months, so no row is future-dated.
const MIXED = month(-1); // 13 posted (one of them a correction) and 2 voided entries
const CLEAN = month(-2); // 1 posted entry
const ONLY_VOIDED = month(-3); // 1 voided entry
const TO_VOID = month(-4); // 1 posted entry, voided by the last test

const state = {};

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

const hiddenLine = (page) => page.locator(".tx-hidden-voided");
const showLink = (page) => page.getByRole("link", { name: "Show voided entries", exact: true });
const countLine = (page) => page.locator(".tx-count");
const rows = (page) => page.locator(".tx-row");
const voidedRows = (page) => page.locator(".tx-row.is-void");
const chips = (page) => page.getByRole("group", { name: "Active transaction filters" }).getByRole("button", { name: /^Remove / });
const params = (page) => Object.fromEntries(new URL(page.url()).searchParams);

async function openFilters(page) {
  await waitForHydration(page.locator("#filter-btn"));
  await page.locator("#filter-btn").click();
  await expect(page.getByRole("dialog", { name: "Filter transactions" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname), "browser fixtures must use local Supabase only");
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const [account] = await apiJson(request, "/rest/v1/accounts", token, [{ user_id: OWNER_ID, name: "Issue 281 account", account_kind: "bank", currency_code: "JPY", opening_balance: "100000", opening_as_of: `${month(-5)}-01` }]);
  const [method] = await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name: "Issue 281 debit", method_kind: "debit_card", linked_account_id: account.id }]);
  const [category] = await apiJson(request, "/rest/v1/categories", token, [{ user_id: OWNER_ID, kind: "expense", name: "Issue 281 food" }]);
  const fields = (occurredOn, merchant, amount) => ({
    p_idempotency_key: randomUUID(), p_transaction_kind: "expense", p_occurred_on: occurredOn, p_amount: amount, p_currency_code: "JPY",
    p_category_id: category.id, p_payment_method_id: method.id, p_entries: [{ account_id: account.id, amount: `-${amount}`, currency_code: "JPY" }],
    p_merchant: merchant, p_note: NOTE, p_occurred_at: null,
  });
  const post = (...values) => apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...fields(...values), p_source: "manual", p_adjustment_reason: null });
  const voidEntry = (id) => apiJson(request, "/rest/v1/rpc/void_transaction", token, { p_transaction_id: id, p_reason: "Synthetic duplicate" });

  for (let day = 1; day <= 12; day += 1) await post(`${MIXED}-${String(day).padStart(2, "0")}`, `Coffee ${day}`, String(300 + day));
  const lunch = await post(`${MIXED}-13`, "Lunch", "900");
  await apiJson(request, "/rest/v1/rpc/correct_transaction", token, { ...fields(`${MIXED}-13`, "Lunch", "1200"), p_transaction_id: lunch, p_reason: "Synthetic wrong amount" });
  state.voided = await post(`${MIXED}-14`, "Umbrella", "700");
  await voidEntry(state.voided);
  await post(`${CLEAN}-05`, "Market", "500");
  await voidEntry(await post(`${ONLY_VOIDED}-05`, "Mistake", "400"));
  await post(`${TO_VOID}-05`, "Double bill", "800");
});

test("the list opens without voided entries, keeps the correction's marker and says how many are hidden", async ({ page }) => {
  // An old bookmark with status=posted is the same view as no status.
  for (const query of [`period=${MIXED}`, `period=${MIXED}&status=posted`]) {
    await page.goto(`/transactions?${query}`);
    await expect(countLine(page)).toHaveText("Showing 1–10 of 13 transactions");
    await expect(rows(page)).toHaveCount(10);
    await expect(voidedRows(page)).toHaveCount(0);
    await expect(rows(page).filter({ hasText: "Lunch" })).toHaveCount(1);
    await expect(rows(page).filter({ hasText: "Lunch" })).toContainText("Correction · replaces a voided entry");
    await expect(hiddenLine(page)).toContainText("2 voided entries hidden");
    await expect(chips(page)).toHaveCount(0);
    await expect(page.locator(".tx-filter-count")).toHaveCount(0);
    await expect(page.getByText(/filters not applied/)).toHaveCount(0);
  }
});

test("the hidden line is absent when nothing that matches is hidden", async ({ page }) => {
  await page.goto(`/transactions?period=${CLEAN}`);
  await expect(countLine(page)).toHaveText("1 transaction");
  await expect(hiddenLine(page)).toHaveCount(0);
  await page.goto(`/transactions?period=${MIXED}&q=Coffee`);
  await expect(countLine(page)).toHaveText("Showing 1–10 of 12 transactions");
  await expect(hiddenLine(page)).toHaveCount(0);
  await page.goto(`/transactions?period=${MIXED}&kind=income`);
  await expect(page.getByRole("heading", { name: "No matching transactions", exact: true })).toBeVisible();
  await expect(hiddenLine(page)).toHaveCount(0);
  await page.goto(`/transactions?from=${MIXED}-14&to=${MIXED}-14`);
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");
});

test("Show reveals the hidden entries, keeps the search, the type and the period, and focus goes to Filters", async ({ page }) => {
  await page.goto(`/transactions?period=${MIXED}&q=Lunch&kind=expense`);
  await expect(countLine(page)).toHaveText("Showing 1 of 13 transactions");
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");
  await waitForHydration(showLink(page));
  await showLink(page).click();
  await expect(countLine(page)).toHaveText("Showing 2 of 15 transactions");
  assert.deepEqual(params(page), { q: "Lunch", kind: "expense", status: "all", period: MIXED });
  await expect(voidedRows(page)).toHaveCount(1);
  await expect(voidedRows(page)).toContainText("Voided · corrected");
  await expect(hiddenLine(page)).toHaveCount(0);
  await expect(chips(page)).toHaveCount(2);
  await expect(page.locator("#filter-btn")).toBeFocused();

  // Removing the Status chip returns to posted entries only.
  await page.getByRole("button", { name: "Remove Status: All filter", exact: true }).click();
  await expect(countLine(page)).toHaveText("Showing 1 of 13 transactions");
  assert.deepEqual(params(page), { q: "Lunch", kind: "expense", period: MIXED });
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");
});

test("Filters offers All statuses and Voided, and Clear all returns to posted only", async ({ page }) => {
  await page.goto(`/transactions?period=${MIXED}`);
  await openFilters(page);
  await expect(page.locator("#transaction-status-filter")).toHaveValue("posted");
  await page.locator("#transaction-status-filter").selectOption({ label: "Voided" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(countLine(page)).toHaveText("Showing 2 of 15 transactions");
  assert.deepEqual(params(page), { status: "voided", period: MIXED });
  await expect(voidedRows(page)).toHaveCount(2);
  await expect(hiddenLine(page)).toHaveCount(0);

  await openFilters(page);
  await page.locator("#transaction-status-filter").selectOption({ label: "All statuses" });
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(countLine(page)).toHaveText("Showing 1–10 of 15 transactions");
  assert.deepEqual(params(page), { status: "all", period: MIXED });
  await expect(page.locator(".tx-filter-count")).toHaveText("1");

  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect(countLine(page)).toHaveText("Showing 1–10 of 13 transactions");
  assert.deepEqual(params(page), { period: MIXED });
});

test("the pager, a period change and a search keep All statuses", async ({ page }) => {
  await page.goto(`/transactions?period=${MIXED}&status=all`);
  await expect(countLine(page)).toHaveText("Showing 1–10 of 15 transactions");
  await page.getByRole("navigation", { name: "Transaction history pages" }).getByRole("link", { name: "Next" }).click();
  await expect(countLine(page)).toHaveText("Showing 11–15 of 15 transactions");
  assert.equal(params(page).status, "all");

  await page.getByRole("link", { name: "Previous period" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("period") === CLEAN);
  assert.equal(params(page).status, "all");

  await page.goto(`/transactions?period=${MIXED}&status=all`);
  await waitForHydration(page.locator("#header-search-input"));
  await page.locator("#header-search-input").fill("Lunch");
  await page.locator("#header-search-input").press("Enter");
  await expect(countLine(page)).toHaveText("Showing 2 of 15 transactions");
  assert.equal(params(page).status, "all");
});

test("a voided entry's own address opens its drawer over the default list", async ({ page }) => {
  await page.goto(`/transactions/${state.voided}`);
  const drawer = page.getByRole("dialog", { name: "Umbrella" });
  await expect(drawer.getByRole("heading", { name: "Voiding audit" })).toBeVisible();
  await expect(drawer.getByText("Synthetic duplicate", { exact: true })).toBeVisible();
  assert.deepEqual(params(page), { selected: state.voided });
  await expect(voidedRows(page)).toHaveCount(0);
});

test("a month with only voided entries says so and shows them on request", async ({ page }) => {
  await page.goto(`/transactions?period=${ONLY_VOIDED}`);
  await expect(page.getByRole("heading", { name: "No posted transactions", exact: true })).toBeVisible();
  await expect(countLine(page)).toHaveCount(0);
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");
  await waitForHydration(showLink(page));
  await showLink(page).click();
  await expect(countLine(page)).toHaveText("1 transaction");
  await expect(voidedRows(page)).toContainText("Mistake");
});

for (const width of [390, 320]) {
  test(`at ${width}px the hidden line sits under Filters, inside the page, with a 44px Show`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/transactions?period=${MIXED}`);
    await expect(hiddenLine(page)).toBeVisible();
    const filters = await page.locator("#filter-btn").boundingBox();
    const show = await showLink(page).boundingBox();
    const card = await page.locator(".tx-list-card").boundingBox();
    assert.ok(filters && show && card, "Filters, Show and the list must have layout boxes");
    assert.ok(show.width >= 44 && show.height >= 44, `Show must be a 44px target, got ${show.width}x${show.height}`);
    assert.ok(show.y + show.height / 2 > filters.y + filters.height, "the line sits under Filters");
    assert.ok(show.y + show.height <= card.y + 1, "the line sits above the list");
    assert.ok(show.x + show.width <= width, "the line stays inside the page");
    assert.ok(Math.abs(show.x + show.width - (card.x + card.width)) <= 1, "Show ends at the list's right edge");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "no sideways scroll");
  });
}

test("voiding from All statuses returns to All statuses; from there the default hides the entry", async ({ page }) => {
  await page.goto(`/transactions?period=${TO_VOID}&status=all`);
  await waitForHydration(rows(page).first());
  await rows(page).filter({ hasText: "Double bill" }).click();
  const drawer = page.getByRole("dialog", { name: "Double bill" });
  await drawer.locator("summary", { hasText: "Void transaction" }).click();
  await drawer.getByLabel("Reason for voiding").fill("Synthetic second bill");
  await drawer.getByRole("checkbox").check();
  await drawer.getByRole("button", { name: "Void transaction" }).click();
  await expect(drawer.getByRole("status")).toContainText("Transaction voided.");
  assert.equal(params(page).status, "all");
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(voidedRows(page)).toContainText("Double bill");

  await page.getByRole("button", { name: "Remove Status: All filter", exact: true }).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");
});

test("from the default list, a void leaves the list and a correction takes the old entry's place", async ({ page }) => {
  await page.goto(`/transactions?period=${CLEAN}`);
  await waitForHydration(rows(page).first());
  await rows(page).filter({ hasText: "Market" }).click();
  let drawer = page.getByRole("dialog", { name: "Market" });
  await drawer.locator("summary", { hasText: "Void transaction" }).click();
  await drawer.getByLabel("Reason for voiding").fill("Synthetic mistake");
  await drawer.getByRole("checkbox").check();
  await drawer.getByRole("button", { name: "Void transaction" }).click();
  await expect(drawer.getByRole("status")).toContainText("Transaction voided.");
  await expect(drawer.getByRole("heading", { name: "Voiding audit" })).toBeVisible();
  assert.equal("status" in params(page), false);
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(rows(page)).toHaveCount(0);
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");

  await page.goto(`/transactions?period=${MIXED}&q=${encodeURIComponent("Coffee 12")}`);
  await waitForHydration(rows(page).first());
  await rows(page).filter({ hasText: "Coffee 12" }).click();
  await page.getByRole("dialog", { name: "Coffee 12" }).getByRole("link", { name: "Correct transaction" }).click();
  drawer = page.getByRole("dialog", { name: "Correct transaction" });
  await drawer.getByLabel("Amount", { exact: true }).fill("999");
  await drawer.getByLabel("Why is this being corrected?").fill("Synthetic wrong amount");
  await drawer.getByRole("button", { name: "Save correction" }).click();
  drawer = page.getByRole("dialog", { name: "Coffee 12" });
  await expect(drawer.getByRole("status")).toContainText("Correction saved.");
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Correction · replaces a voided entry");
  await expect(rows(page)).toContainText("999");
  await expect(hiddenLine(page)).toContainText("1 voided entry hidden");
});
