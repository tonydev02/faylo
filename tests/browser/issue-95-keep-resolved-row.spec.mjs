import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// #131: the count line reads "N transactions", or "Showing N of M transactions" while a filter or search narrows the list.
const transactionCount = (count) => new RegExp(`^(Showing ${count} of \\d+|${count}) transactions?$`);


const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "artifacts/issue-95");
const PROVIDERS = ["ECB", "BOJ"];

// Each scenario uses its own currency and search token, so cached rates and list matches never leak between scenarios.
// Browser runs set FAYLO_FX_PROVIDER_REFRESH=disabled: a suggestion exists only when the test seeds the rate cache first.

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

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// A date in the current Tokyo month, so the rows are within the historical window of the seeded cache.
function dayInCurrentMonth(daysBack) {
  const today = tokyoToday();
  const day = Math.max(1, Number(today.slice(8)) - daysBack);
  return `${today.slice(0, 8)}${String(day).padStart(2, "0")}`;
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

// Full-viewport captures only. The Next.js dev indicator is hidden for the capture only.
async function capturePage(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  // The inspector focuses its heading after it opens. Let that settle, then blur so no focus ring is drawn.
  await page.waitForTimeout(200);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(ARTIFACTS, filename) });
}

async function postSyntheticExpense(request, token, { categoryId, currency, amount, occurredOn, merchant }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 95 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

// Seeds the owner's Frankfurter rate cache for one currency through a resolved seed snapshot (same shape as issue 94).
async function seedCachedRates(request, token, { categoryId, currency, occurredOn, rows }) {
  const seedId = await postSyntheticExpense(request, token, {
    categoryId,
    currency,
    amount: "1.00",
    occurredOn,
    merchant: `Issue 95 cache seed ${currency} ${randomUUID().slice(0, 8)}`,
  });
  const latest = rows.at(-1);
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: seedId,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: latest.rate,
    p_source_kind: "frankfurter_blended",
    p_provider_code: "frankfurter",
    p_rate_effective_on: latest.effectiveOn,
    p_fetched_at: "2026-12-19T00:41:00.000Z",
    p_provider_metadata: { providers: PROVIDERS },
    p_resolution_reason: null,
    p_cache_rates: rows.map((row) => ({ effective_on: row.effectiveOn, rate: row.rate, providers: PROVIDERS })),
    p_cache_requested_from: shiftDate(occurredOn, -7),
    p_cache_requested_through: occurredOn,
  });
}

// Resolves a transaction through the API with a manual override, as another tab would.
async function resolveElsewhere(request, token, transactionId, rate, effectiveOn) {
  await apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: rate,
    p_rate_effective_on: effectiveOn,
    p_override_note: "Synthetic Issue 95 other-tab override; not an executed rate.",
  });
}

async function authToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function setup(request) {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");
  const token = await authToken();
  const today = tokyoToday();
  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Synthetic Issue 95 account ${randomUUID().slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftDate(today, -90),
  }]);
  const categories = await apiJson(request, "/rest/v1/categories", token, [{
    user_id: OWNER_ID,
    kind: "expense",
    name: `Synthetic Issue 95 expense ${randomUUID().slice(0, 8)}`,
  }]);
  const categoryId = categories.find((category) => category.kind === "expense")?.id;
  assert.ok(categoryId, "a synthetic expense category must be created");
  return { token, categoryId };
}

async function phoneContext(page) {
  return page.context().browser().newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
}

// Waits for React to attach to the control, so a click before hydration cannot submit a plain HTML form.
async function clickHydrated(locator) {
  await locator.evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("the control did not hydrate");
  });
  await locator.click();
}

// A list with one unique search token, so only this scenario's rows match.
function missingListUrl(token) {
  return `/transactions?missingJpy=1&q=${encodeURIComponent(token)}`;
}

const keptRow = (page, merchant) => page.locator(".tx-row").filter({ hasText: merchant });
const listCount = (page) => page.locator(".tx-count");

test("Issue 95 Use this rate keeps the only match in the list as Resolved until reload, then the empty state shows", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const token95 = `Issue 95 only ${randomUUID().slice(0, 8)}`;
  const occurredOn = dayInCurrentMonth(3);
  await seedCachedRates(request, token, { categoryId, currency: "EUR", occurredOn, rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "178.40" }] });
  const merchant = `${token95} cafe`;
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "EUR", amount: "10.01", occurredOn, merchant });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(missingListUrl(token95));
  await expect(keptRow(page, merchant)).toHaveCount(1);
  await clickHydrated(keptRow(page, merchant));
  await expect(page).toHaveURL(new RegExp(`selected=${targetId}`), { timeout: 30_000 });
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=suggested/, { timeout: 30_000 });

  // The row stays in its place, marked Resolved as text; the list is not the empty state; the count still includes it.
  const kept = keptRow(page, merchant);
  await expect(kept).toHaveCount(1);
  await expect(kept).toHaveAttribute("aria-current", "true");
  await expect(kept.locator(".transaction-row-resolved")).toHaveText("Resolved");
  await expect(kept).toContainText("Posted · Resolved");
  await expect(kept).not.toContainText("Missing JPY conversion");
  await expect(page.getByRole("heading", { name: /^No (matching transactions|transactions match|transactions yet)/ })).toHaveCount(0);
  await expect(listCount(page)).toHaveText(transactionCount(1));
  await expect(page.locator(".transaction-kept-announcement")).toContainText(merchant);
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥1,786");
  await capturePage(page, "desktop-kept-resolved-1440x900.png");

  // A reload is a fresh load: the row leaves the list and the empty state shows.
  await page.reload();
  await expect(keptRow(page, merchant)).toHaveCount(0);
  // #195 (P-039): the list is searched by this scenario's token, so the empty state names the search.
  await expect(page.getByRole("heading", { name: `No transactions match “${token95}”`, exact: true })).toBeVisible();
  // An empty list shows no count line (#131 mockup); the message in the list card is the empty state.
  await expect(listCount(page)).toHaveCount(0);
});

test("Issue 95 Enter my own then Save rate keeps the row as Resolved, and a new search drops it", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const token95 = `Issue 95 manual ${randomUUID().slice(0, 8)}`;
  const occurredOn = dayInCurrentMonth(5);
  const merchant = `${token95} bistro`;
  const otherMerchant = `${token95} other`;
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "SGD", amount: "14.50", occurredOn, merchant });
  await postSyntheticExpense(request, token, { categoryId, currency: "SGD", amount: "3.00", occurredOn, merchant: otherMerchant });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${missingListUrl(token95)}&selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Enter my own", exact: true }));
  await panel.getByLabel(/^Rate · JPY per/).fill("110.00");
  await panel.getByLabel("Rate effective date").fill(shiftDate(occurredOn, -1));
  await panel.getByLabel("Explanation · required").fill("Synthetic Issue 95 manual rate; not an executed rate.");
  await clickHydrated(panel.getByRole("button", { name: "Save rate", exact: true }));
  await expect(page).toHaveURL(/fx=updated/, { timeout: 30_000 });

  await expect(keptRow(page, merchant).locator(".transaction-row-resolved")).toHaveText("Resolved");
  await expect(keptRow(page, otherMerchant)).toHaveCount(1);
  await expect(listCount(page)).toHaveText(transactionCount(2));

  // #132: the drawer is modal, so the list's chip is reached after its Close control. Closing keeps the kept row.
  await clickHydrated(page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }));
  await expect(keptRow(page, merchant).locator(".transaction-row-resolved")).toHaveText("Resolved");
  // Removing the filter is a new list: the kept row is dropped and the count is the server's.
  await page.getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("missingJpy"), { timeout: 30_000 });
  await expect(page.locator(".transaction-row-resolved")).toHaveCount(0);
  await expect(page.locator(".transaction-kept-announcement")).toBeEmpty();
});

test("Issue 95 resolving one of several matches keeps the others and the resolved row in place, and the next load is correct", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const token95 = `Issue 95 several ${randomUUID().slice(0, 8)}`;
  const occurredOn = dayInCurrentMonth(6);
  await seedCachedRates(request, token, { categoryId, currency: "NZD", occurredOn, rows: [{ effectiveOn: shiftDate(occurredOn, -1), rate: "91.30" }] });
  const first = `${token95} first`;
  const middle = `${token95} middle`;
  const last = `${token95} last`;
  const firstId = await postSyntheticExpense(request, token, { categoryId, currency: "NZD", amount: "5.00", occurredOn, merchant: first });
  await postSyntheticExpense(request, token, { categoryId, currency: "NZD", amount: "6.00", occurredOn, merchant: middle });
  await postSyntheticExpense(request, token, { categoryId, currency: "NZD", amount: "7.00", occurredOn, merchant: last });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${missingListUrl(token95)}&selected=${firstId}`);
  await expect(listCount(page)).toHaveText(transactionCount(3));
  const orderBefore = await page.locator(".tx-row .transaction-row-title").allInnerTexts();
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=suggested/, { timeout: 30_000 });

  const titles = () => page.locator(".tx-row .transaction-row-title").allInnerTexts();
  await expect(keptRow(page, first).locator(".transaction-row-resolved")).toHaveText("Resolved");
  await expect(keptRow(page, middle).locator(".transaction-row-resolved")).toHaveCount(0);
  // The open match keeps its current row line (issue 88/94 wording), not the Resolved marker.
  await expect(keptRow(page, middle)).toContainText("Rate missing"); // #195 (P-029)
  await expect(listCount(page)).toHaveText(transactionCount(3));
  assert.deepEqual(await titles(), orderBefore, "the resolved row keeps its place in the list");

  await page.reload();
  await expect(keptRow(page, first)).toHaveCount(0);
  await expect(keptRow(page, middle)).toHaveCount(1);
  await expect(keptRow(page, last)).toHaveCount(1);
  await expect(listCount(page)).toHaveText(transactionCount(2));
  await expect(page.locator(".transaction-row-resolved")).toHaveCount(0);
});

test("Issue 95 a row resolved in another tab is not kept: Use this rate on the stale row drops it with the already-exists notice", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const token95 = `Issue 95 elsewhere ${randomUUID().slice(0, 8)}`;
  const occurredOn = dayInCurrentMonth(7);
  const effectiveOn = shiftDate(occurredOn, -1);
  await seedCachedRates(request, token, { categoryId, currency: "THB", occurredOn, rows: [{ effectiveOn, rate: "4.40" }] });
  const merchant = `${token95} stale`;
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "THB", amount: "200.00", occurredOn, merchant });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${missingListUrl(token95)}&selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.getByRole("button", { name: "Use this rate", exact: true })).toBeVisible();
  // Another tab resolves the row after this list loaded.
  await resolveElsewhere(request, token, targetId, "4.41", effectiveOn);

  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=already/, { timeout: 30_000 });
  await expect(keptRow(page, merchant)).toHaveCount(0);
  await expect(page.locator(".transaction-row-resolved")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: `No transactions match “${token95}”`, exact: true })).toBeVisible(); // #195 (P-039): named search

  // A row resolved before the list loads never appears as kept.
  await page.goto(missingListUrl(token95));
  await expect(keptRow(page, merchant)).toHaveCount(0);
  await expect(page.locator(".transaction-row-resolved")).toHaveCount(0);
  await expect(page.locator(".transaction-kept-announcement")).toBeEmpty();
});

test("Issue 95 on a phone the kept row stays after the drawer closes, and is captured at 390x844", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const token95 = `Issue 95 phone ${randomUUID().slice(0, 8)}`;
  const occurredOn = dayInCurrentMonth(9);
  await seedCachedRates(request, token, { categoryId, currency: "KRW", occurredOn, rows: [{ effectiveOn: shiftDate(occurredOn, -3), rate: "0.1080" }] });
  const merchant = `${token95} phone`;
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "KRW", amount: "15000", occurredOn, merchant });

  const context = await phoneContext(page);
  const mobile = await context.newPage();
  await mobile.goto(`${missingListUrl(token95)}&selected=${targetId}`);
  const panel = mobile.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(mobile).toHaveURL(/fx=suggested/, { timeout: 30_000 });
  await clickHydrated(mobile.getByRole("button", { name: "Close", exact: true }));
  await expect(mobile).toHaveURL((url) => !url.searchParams.has("selected"), { timeout: 30_000 });
  await expect(keptRow(mobile, merchant).locator(".transaction-row-resolved")).toHaveText("Resolved");
  await capturePage(mobile, "phone-kept-resolved-390x844.png");
  await context.close();
});
