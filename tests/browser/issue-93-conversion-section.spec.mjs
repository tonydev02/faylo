import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "artifacts/issue-93");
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

// Full-viewport captures only (1440×900 or 390×844), never cropped elements. The Next.js dev indicator is hidden for the capture only.
async function capturePage(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  // Capture only: the programmatic focus that opens the detail (and any field focus) would draw a ring the mockup does not show.
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(ARTIFACTS, filename) });
}

// Full-screen phone/tablet detail: the frame covers the viewport at (0, 0) and the page does not scroll or overflow.
async function expectFullViewportFrame(page, width, height, label) {
  const frame = page.locator(".master-detail-frame.is-inspector-open");
  const box = await frame.boundingBox();
  assert.ok(box, `${label}: the detail frame must be rendered`);
  assert.equal(Math.round(box.x), 0, `${label}: frame starts at x=0`);
  assert.equal(Math.round(box.y), 0, `${label}: frame starts at y=0`);
  assert.equal(Math.round(box.width), width, `${label}: frame spans the full viewport width`);
  const metrics = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.equal(metrics.innerHeight, height, `${label}: viewport height`);
  assert.equal(metrics.scrollHeight, metrics.innerHeight, `${label}: the page must not scroll past the viewport`);
  assert.ok(metrics.scrollWidth <= metrics.innerWidth, `${label}: no horizontal overflow`);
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
  // Display only: no extra status line or explanatory line under the resolved amount.
  await expect(panel.getByText("Resolved reference conversion", { exact: true })).toHaveCount(0);
  await expect(panel.getByText(/JPY equivalent/)).toHaveCount(0);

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
  await panel.getByText("Sources (12)", { exact: true }).click();
  await expect(panel.locator(".reporting-conversion-body", { hasText: "ECB, BOJ" })).toBeVisible();
  await capturePage(page, "desktop-resolved-sources-open.png");

  // The manual override form keeps its fields and opens from the "Edit rate" link.
  await panel.getByText("Edit rate", { exact: true }).click();
  await expect(panel.getByLabel("Rate · JPY per $1")).toBeVisible();
  await expect(panel.getByLabel("Rate effective date")).toBeVisible();
  await expect(panel.getByLabel("Explanation · required")).toBeVisible();
  await panel.getByLabel("Explanation · required").scrollIntoViewIfNeeded();
  const saveRate = panel.getByRole("button", { name: "Save rate", exact: true });
  await expect(saveRate).toBeVisible();
  assert.equal(await saveRate.evaluate((element) => getComputedStyle(element).fontWeight), "500", "the override save button uses secondary weight");
  await panel.getByLabel("Rate · JPY per $1").fill("150.25");
  await panel.getByLabel("Rate effective date").fill(today);
  await expect(page.getByText(/Preview · 10\.01 USD × 150\.25 = ¥1,504 JPY/)).toBeVisible();
  await panel.getByLabel("Explanation · required").scrollIntoViewIfNeeded();
  await capturePage(page, "desktop-override.png");

  // Cancel closes the form and returns focus to the "Edit rate" control that opened it.
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByLabel("Rate · JPY per $1")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Edit rate", exact: true })).toBeFocused();
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥1,514");

  // Revision history heading reads "Revision history (N)"; its revision title uses the revision-title class.
  await panel.getByText("Revision history (1)", { exact: true }).click();
  const revisionTitle = panel.locator(".reporting-conversion-revision-title");
  await expect(revisionTitle).toHaveText(/^Revision 1 · /);
  const titleStyle = await revisionTitle.evaluate((element) => {
    const style = getComputedStyle(element);
    return { fontSize: style.fontSize, fontWeight: style.fontWeight };
  });
  assert.deepEqual(titleStyle, { fontSize: "12px", fontWeight: "500" }, "the revision title must use the revision-title class type scale");
  const revisionTimes = await panel.locator(".reporting-conversion-history li").innerText();
  assert.doesNotMatch(revisionTimes, /\d{4}-\d{2}-\d{2}/, "revision history shows formatted times, not ISO timestamps");
  assert.match(revisionTimes, /Fetched [A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s(AM|PM)/, "revision times read as a formatted date and time");
  // Desktop has no Back control; the close link stays.
  await expect(page.getByRole("link", { name: "Back to transactions" })).toBeHidden();

  // Clear all with a dirty override form asks first; dismissing keeps the URL and the typed rate.
  await page.goto(`/transactions?kind=expense&selected=${resolvedId}`);
  await panel.getByText("Edit rate", { exact: true }).click();
  await panel.getByLabel("Rate · JPY per $1").fill("151.00");
  let dialogMessage = "";
  page.once("dialog", (dialog) => {
    dialogMessage = dialog.message();
    void dialog.dismiss();
  });
  const urlBeforeClearAll = page.url();
  await page.getByRole("button", { name: "Clear all", exact: true }).click();
  await expect.poll(() => dialogMessage).toBe("Discard your unsaved changes and continue?");
  expect(page.url()).toBe(urlBeforeClearAll);
  await expect(panel.getByLabel("Rate · JPY per $1")).toHaveValue("151.00");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();

  // Override explanation stays visible when present.
  await page.goto(`/transactions?selected=${overriddenId}`);
  await expect(panel.getByText("Manual override", { exact: true }).first()).toBeVisible();
  await expect(panel.locator(".reporting-conversion-note")).toContainText("Synthetic Issue 93 override explanation; not an executed rate.");

  // Unavailable keeps today's wording and buttons.
  await page.goto(`/transactions?selected=${unavailableId}`);
  // Issue 94: the unavailable state names its window and offers Enter rate (primary) and Try lookup again.
  await expect(panel.locator(".reporting-conversion-lead")).toHaveText(/^No Frankfurter rate within 7 days of /);
  await expect(panel.getByRole("button", { name: "Enter rate", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Try lookup again", exact: true })).toBeVisible();
  await expect(panel.getByText("Resolved reference conversion", { exact: true })).toHaveCount(0);
  await capturePage(page, "desktop-unavailable.png");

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
  // Full screen: the app header and bottom navigation step aside, the close X is hidden, and only Back remains.
  await expect(mobile.locator(".app-header")).toBeHidden();
  await expect(mobile.locator(".mobile-nav-shell")).toBeHidden();
  await expect(mobile.getByRole("link", { name: "Close transaction inspector" })).toBeHidden();
  await expectFullViewportFrame(mobile, 390, 844, "phone resolved detail");
  await expect(mobilePanel.locator(".reporting-conversion-amount")).toHaveText("¥1,514");
  await capturePage(mobile, "phone-resolved.png");
  await mobile.getByText("Edit rate", { exact: true }).click();
  await expect(mobilePanel.getByLabel("Rate · JPY per $1")).toBeVisible();
  await expectFullViewportFrame(mobile, 390, 844, "phone override detail");
  await mobilePanel.getByLabel("Explanation · required").scrollIntoViewIfNeeded();
  await capturePage(mobile, "phone-override.png");
  await mobile.goto(`/transactions?selected=${unavailableId}`);
  await expect(mobile.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-lead")).toHaveText(/^No Frankfurter rate within 7 days of /);
  await expectFullViewportFrame(mobile, 390, 844, "phone unavailable detail");
  // The unavailable lead reads as one line on a phone (the date is part of it).
  const unavailableLead = await mobile.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-lead").boundingBox();
  assert.ok(unavailableLead && unavailableLead.height < 24, `the phone unavailable lead must read as one line, got ${unavailableLead?.height}px`);
  await capturePage(mobile, "phone-unavailable.png");
  // A manual override's rate line stays on one line on a phone.
  await mobile.goto(`/transactions?selected=${overriddenId}`);
  const manualRateLine = await mobile.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-line").boundingBox();
  assert.ok(manualRateLine && manualRateLine.height < 30, `the phone manual rate line must read as one line, got ${manualRateLine?.height}px`);
  await mobile.goto(`/transactions?selected=${resolvedId}`);
  await back.click();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("selected"));
  await mobileContext.close();

  // Tablet width (800×1024) is also full screen with no page scroll.
  const tabletContext = await browser.newContext({
    viewport: { width: 800, height: 1024 },
    deviceScaleFactor: 1,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const tablet = await tabletContext.newPage();
  await tablet.goto(`/transactions?selected=${resolvedId}`);
  await expect(tablet.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-amount")).toHaveText("¥1,514");
  await expectFullViewportFrame(tablet, 800, 1024, "tablet resolved detail");
  await tabletContext.close();
});
