import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "test-results/issue-93");
const PROVIDERS = ["ECB", "BOJ", "BOE", "RBA", "BOK", "RBI", "SNB", "NBP", "BCB", "CBR", "CNB", "NBS"];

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

// Collapses whitespace, including the narrow no-break space ICU puts before AM/PM.
function squash(value) {
  return value.replace(/\s+/g, " ").trim();
}

async function capture(locator, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await locator.screenshot({ path: path.join(ARTIFACTS, filename) });
}

async function capturePage(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, filename) });
}

async function postSyntheticExpense(request, token, { categoryId, amount, occurredOn, merchant }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: "USD",
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 93 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

function automaticSnapshot(transactionId, occurredOn, rate, fetchedAt) {
  return {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: rate,
    p_source_kind: "frankfurter_blended",
    p_provider_code: "frankfurter",
    p_rate_effective_on: occurredOn,
    p_fetched_at: fetchedAt,
    p_provider_metadata: { providers: PROVIDERS },
    p_resolution_reason: null,
    p_cache_rates: [{ effective_on: occurredOn, rate, providers: PROVIDERS }],
    p_cache_requested_from: shiftDate(occurredOn, -7),
    p_cache_requested_through: occurredOn,
  };
}

test("Issue 93 reporting conversion section shows JPY first, one rate line, closed sources and owner-zone times", async ({ page, browser, request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");

  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  const preferences = await apiJson(request, `/rest/v1/user_preferences?select=timezone&user_id=eq.${OWNER_ID}`, token);
  const ownerZone = typeof preferences[0]?.timezone === "string" && preferences[0].timezone.trim() ? preferences[0].timezone : "Asia/Tokyo";

  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Synthetic Issue 93 account ${OWNER_ID.slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftDate(today, -30),
  }]);
  const categoryName = `Synthetic Issue 93 expense ${OWNER_ID.slice(0, 8)}`;
  const categories = await apiJson(request, "/rest/v1/categories", token, [{ user_id: OWNER_ID, kind: "expense", name: categoryName }]);
  const categoryId = categories.find((category) => category.kind === "expense")?.id;
  assert.ok(categoryId, "a synthetic expense category must be created");

  const resolvedId = await postSyntheticExpense(request, token, { categoryId, amount: "10.01", occurredOn: today, merchant: "Issue 93 resolved expense" });
  const fetchedAt = "2026-12-19T00:41:00.000Z";
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, automaticSnapshot(resolvedId, today, "151.25", fetchedAt));

  const overriddenId = await postSyntheticExpense(request, token, { categoryId, amount: "2.00", occurredOn: today, merchant: "Issue 93 overridden expense" });
  await apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, {
    p_transaction_id: overriddenId,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: "150.00",
    p_rate_effective_on: today,
    p_override_note: "Synthetic Issue 93 override explanation; not an executed rate.",
  });

  const unavailableId = await postSyntheticExpense(request, token, { categoryId, amount: "4.00", occurredOn: today, merchant: "Issue 93 unavailable expense" });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: unavailableId,
    p_idempotency_key: randomUUID(),
    p_status: "unavailable",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: new Date().toISOString(),
    p_provider_metadata: { fixture: "issue_93_unavailable" },
    p_resolution_reason: "Synthetic Issue 93 unavailable fixture; no live provider is used.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });

    await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${resolvedId}`);
  const inspector = page.locator(".master-detail-inspector");
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.getByRole("heading", { name: "Reporting conversion" })).toBeVisible();
  await expect(panel.getByText("Resolved reference conversion", { exact: true })).toBeVisible();

  // JPY amount first, then one rate line: "1 USD = <rate> JPY · <rate date> · <source>".
  const jpyAmount = panel.locator(".reporting-conversion-amount");
  await expect(jpyAmount).toHaveText("¥1,514");
  const rateLine = panel.locator(".reporting-conversion-line");
  await expect(rateLine).toHaveText(new RegExp(`^1 USD = 151\\.25 JPY · ${new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${today}T00:00:00Z`)).replace(/[.]/g, "\\.")} · Frankfurter$`));
  const amountBox = await jpyAmount.boundingBox();
  const lineBox = await rateLine.boundingBox();
  assert.ok(amountBox && lineBox && amountBox.y < lineBox.y, "the JPY amount must come before the rate line");

  // Time is shown in the owner's zone, in a readable format.
  const expectedFetched = `Fetched ${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: ownerZone }).format(new Date(fetchedAt))}`;
  assert.equal(squash(await panel.locator(".reporting-conversion-meta", { hasText: "Fetched" }).first().innerText()), expectedFetched);

  // No raw ISO timestamps or dates in the inspector, and the full source list stays behind the closed disclosure.
  assert.doesNotMatch(await inspector.innerText(), /\d{4}-\d{2}-\d{2}/);
  await expect(panel.getByText("Sources (12)", { exact: true })).toBeVisible();
  await expect(panel.locator(".reporting-conversion-body", { hasText: "ECB" })).toBeHidden();
  await capturePage(page, "desktop-resolved-1440x900.png");
  await capture(inspector, "desktop-resolved-sources-closed.png");
  await panel.getByText("Sources (12)", { exact: true }).click();
  await expect(panel.locator(".reporting-conversion-body", { hasText: "ECB, BOJ" })).toBeVisible();
  await capture(inspector, "desktop-resolved-sources-open.png");

  // The manual override form keeps its fields and opens from the "Edit rate" link.
  await panel.getByText("Edit rate", { exact: true }).click();
  await expect(panel.getByLabel("JPY per 1 USD")).toBeVisible();
  await expect(panel.getByLabel("Rate effective date")).toBeVisible();
  await expect(panel.getByLabel("Why are you overriding the reporting rate?")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save manual reporting rate" })).toBeVisible();
  await panel.getByLabel("JPY per 1 USD").fill("150.25");
  await panel.getByLabel("Rate effective date").fill(today);
  await expect(page.getByText(/Preview · 10\.01 USD × 150\.25 = ¥1,504 JPY/)).toBeVisible();
  await capture(inspector, "desktop-override.png");

  // Override explanation stays visible when present.
  await page.goto(`/transactions?selected=${overriddenId}`);
  await expect(panel.getByText("Manual reporting override", { exact: true }).first()).toBeVisible();
  await expect(panel.locator(".reporting-conversion-note")).toContainText("Synthetic Issue 93 override explanation; not an executed rate.");

  // Unavailable keeps today's wording and buttons.
  await page.goto(`/transactions?selected=${unavailableId}`);
  await expect(panel.locator(".reporting-conversion-status")).toHaveText("Unavailable · no eligible historical rate");
  await expect(panel.getByRole("button", { name: "Retry historical lookup" })).toBeVisible();
  await expect(panel.getByText("Edit reporting rate", { exact: true })).toBeVisible();
  await capture(inspector, "desktop-unavailable.png");

  // Phone: the transaction detail is full screen with a Back control.
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions?selected=${resolvedId}`);
  const mobilePanel = mobile.getByRole("region", { name: "Reporting conversion" });
  await expect(mobilePanel.locator(".reporting-conversion-amount")).toHaveText("¥1,514");
  const back = mobile.getByRole("link", { name: "Back to transactions" });
  await expect(back).toBeVisible();
  const backBox = await back.boundingBox();
  assert.ok(backBox && backBox.width >= 44 && backBox.height >= 44, "the phone Back target must be at least 44×44px");
  await capturePage(mobile, "phone-resolved.png");
  await mobile.getByText("Edit rate", { exact: true }).click();
  await expect(mobilePanel.getByLabel("JPY per 1 USD")).toBeVisible();
  await capturePage(mobile, "phone-override.png");
  await mobile.goto(`/transactions?selected=${unavailableId}`);
  await expect(mobile.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-status")).toHaveText("Unavailable · no eligible historical rate");
  await capturePage(mobile, "phone-unavailable.png");
  await mobile.goto(`/transactions?selected=${resolvedId}`);
  await back.click();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("selected"));
  await mobileContext.close();
});
