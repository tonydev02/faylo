import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { holdAppJavaScript, isHydrated, waitForHydration } from "./hydration.mjs";

// #131: the count line reads "N transactions", or "Showing N of M transactions" while a filter or search narrows the list.
const transactionCount = (count) => new RegExp(`^(Showing ${count} of \\d+|${count}) transactions?$`);


const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SCREENSHOTS = path.resolve(process.cwd(), "artifacts/issue-92");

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

function shiftMonthStart(value, months) {
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function monthEnd(start) {
  const date = new Date(`${start.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

// Synthetic months: A is the newer month, B the older one. Both are in the past, so no status is future-dated.
const MONTH_A = shiftMonthStart(`${tokyoToday().slice(0, 7)}-01`, -3);
const MONTH_A_END = monthEnd(MONTH_A);
const MONTH_B = shiftMonthStart(MONTH_A, -1);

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

async function ownerAccessToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function postSyntheticTransaction(request, token, { categoryId, kind, amount, currency, occurredOn, merchant }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: kind,
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 92 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

// Fixture: five synthetic rows in months B and A. USD and VND rows have no JPY conversion (Missing JPY);
// the JPY row is resolved by an identity snapshot, so it is the non-missing control row.
test.beforeAll(async ({ request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost" || new URL(SUPABASE_URL).hostname === "[::1]", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");
  const token = await ownerAccessToken();
  const accountName = `Issue 92 filter account ${OWNER_ID.slice(0, 8)}`;
  // A failed test recycles the worker and reruns this hook, so seed only once per owner.
  const existing = await apiJson(request, `/rest/v1/accounts?select=id&name=eq.${encodeURIComponent(accountName)}`, token);
  if (existing.length > 0) return;
  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: accountName,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftMonthStart(MONTH_B, -1),
  }]);
  const categories = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "income", name: "Issue 92 filter income" },
    { user_id: OWNER_ID, kind: "expense", name: "Issue 92 filter expense" },
  ]);
  const incomeCategoryId = categories.find((row) => row.kind === "income")?.id;
  const expenseCategoryId = categories.find((row) => row.kind === "expense")?.id;
  assert.ok(incomeCategoryId && expenseCategoryId, "synthetic filter categories must exist");
  const rows = [
    { categoryId: expenseCategoryId, kind: "expense", amount: "1.00", currency: "USD", occurredOn: `${MONTH_A.slice(0, 7)}-05`, merchant: "Issue 92 cafe" },
    { categoryId: expenseCategoryId, kind: "expense", amount: "2.00", currency: "USD", occurredOn: `${MONTH_A.slice(0, 7)}-10`, merchant: "Issue 92 ledger" },
    { categoryId: incomeCategoryId, kind: "income", amount: "30000", currency: "VND", occurredOn: `${MONTH_A.slice(0, 7)}-06`, merchant: "Issue 92 salary" },
    { categoryId: expenseCategoryId, kind: "expense", amount: "3.00", currency: "USD", occurredOn: `${MONTH_B.slice(0, 7)}-05`, merchant: "Issue 92 transit" },
    { categoryId: expenseCategoryId, kind: "expense", amount: "1200", currency: "JPY", occurredOn: `${MONTH_A.slice(0, 7)}-07`, merchant: "Issue 92 jpy lunch" },
  ];
  for (const row of rows) {
    const transactionId = await postSyntheticTransaction(request, token, row);
    // A JPY row needs no conversion: an identity snapshot resolves it, so it is not "missing".
    if (row.currency === "JPY") {
      await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
        p_transaction_id: transactionId,
        p_idempotency_key: randomUUID(),
        p_status: "resolved",
        p_rate_to_jpy: 1,
        p_source_kind: "identity",
        p_provider_code: null,
        p_rate_effective_on: row.occurredOn,
        p_fetched_at: null,
        p_provider_metadata: { fixture: "issue_92_identity" },
        p_resolution_reason: "",
        p_cache_rates: [],
        p_cache_requested_from: null,
        p_cache_requested_through: null,
      });
    }
  }
});

function listCount(page) {
  return page.locator(".tx-count");
}

function chipGroup(page) {
  return page.getByRole("group", { name: "Active transaction filters" });
}

function chipButtons(page) {
  return chipGroup(page).getByRole("button").filter({ hasNotText: "Clear all" });
}

function filterBadge(page) {
  return page.locator(".tx-filter-count");
}

// Full-viewport capture (1440×900 or 390×844). The Next.js dev indicator is hidden for the capture only.
async function capture(page, name) {
  await mkdir(SCREENSHOTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(SCREENSHOTS, `${name}.png`) });
}

function searchParams(page) {
  return Object.fromEntries(new URL(page.url()).searchParams);
}

// Applied URL values that the chip tests start from: type, status, date range and Missing JPY.
const COMBINED = `kind=expense&status=all&from=${MONTH_B}&to=${MONTH_A_END}&missingJpy=1`;
// The chosen period (#196) is kept in every URL the toolbar builds.
const PERIOD = MONTH_A.slice(0, 7);

test("Issue 92 Missing JPY conversion is a 44px switch row below the date fields", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?from=${MONTH_A}&to=${MONTH_A_END}`);
  await waitForHydration(page.getByRole("button", { name: /Filters/ }));
  await page.getByRole("button", { name: /Filters/ }).click();
  const dialog = page.getByRole("dialog", { name: "Filter transactions" });
  const toggle = dialog.getByRole("switch", { name: "Missing JPY conversion" });
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();

  const row = dialog.locator("label.tx-switch-row");
  const rowBox = await row.boundingBox();
  const fromBox = await dialog.getByLabel("From").boundingBox();
  const throughBox = await dialog.getByLabel("Through").boundingBox();
  assert.ok(rowBox && fromBox && throughBox, "row and date fields must have layout boxes");
  assert.ok(rowBox.height >= 44, `switch row must be at least 44px tall, got ${rowBox.height}`);
  assert.ok(rowBox.y >= Math.max(fromBox.y + fromBox.height, throughBox.y + throughBox.height) - 1, "switch row must sit below the date fields");
  assert.ok(rowBox.width >= 300, `switch row should span the popover width, got ${rowBox.width}`);

  // Off and on look different: the track colour changes with the switch state.
  const track = row.locator(".tx-switch-track");
  const offColour = await track.evaluate((element) => getComputedStyle(element).backgroundColor);
  await row.getByText("Missing JPY conversion", { exact: true }).click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => track.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe(offColour);
  await capture(page, "desktop-01-filters");
});

test("Issue 92 applying the switch filters the list and the badge counts the applied chips", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?from=${MONTH_A}&to=${MONTH_A_END}`);
  await expect(listCount(page)).toHaveText(transactionCount(4));

  await waitForHydration(page.getByRole("button", { name: /Filters/ }));
  await page.getByRole("button", { name: /Filters/ }).click();
  const dialog = page.getByRole("dialog", { name: "Filter transactions" });
  await dialog.getByRole("switch", { name: "Missing JPY conversion" }).check();
  await dialog.getByRole("button", { name: "Apply filters" }).click();

  await expect(page).toHaveURL((url) => url.searchParams.get("missingJpy") === "1");
  await expect(listCount(page)).toHaveText(transactionCount(3));
  await expect(chipButtons(page)).toHaveCount(2);
  await expect(filterBadge(page)).toHaveText("2");
  await expect(chipGroup(page).getByRole("button", { name: "Remove Missing JPY conversion filter" })).toBeVisible();
});

test("Issue 92 each chip removes only its own filter and the list and badge follow", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?${COMBINED}`);
  await expect(chipButtons(page)).toHaveCount(4);
  await expect(filterBadge(page)).toHaveText("4");
  await expect(listCount(page)).toHaveText(transactionCount(3));
  await capture(page, "desktop-02-chips");

  const expensesChip = chipGroup(page).getByRole("button", { name: "Remove Type: Expenses filter" });
  await waitForHydration(expensesChip);
  await expensesChip.click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("kind"));
  assert.deepEqual(searchParams(page), { status: "all", from: MONTH_B, to: MONTH_A_END, missingJpy: "1" });
  await expect(listCount(page)).toHaveText(transactionCount(4));
  await expect(chipButtons(page)).toHaveCount(3);
  await expect(filterBadge(page)).toHaveText("3");

  await chipGroup(page).getByRole("button", { name: "Remove Status: All filter" }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("status"));
  assert.deepEqual(searchParams(page), { from: MONTH_B, to: MONTH_A_END, missingJpy: "1" });
  await expect(chipButtons(page)).toHaveCount(2);
  await expect(filterBadge(page)).toHaveText("2");

  await chipGroup(page).getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("missingJpy"));
  assert.deepEqual(searchParams(page), { from: MONTH_B, to: MONTH_A_END });
  await expect(listCount(page)).toHaveText(transactionCount(5));
  await expect(chipButtons(page)).toHaveCount(1);
  await expect(filterBadge(page)).toHaveText("1");

  // The date range chip is the first chip; it removes both bounds.
  await chipButtons(page).first().click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("from") && !url.searchParams.has("to"));
  assert.deepEqual(searchParams(page), {});
  await expect(chipGroup(page)).toHaveCount(0);
  await expect(filterBadge(page)).toHaveCount(0);
});

test("Issue 92 Clear all removes every chip filter and keeps the search text", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?q=cafe&${COMBINED}`);
  await expect(chipButtons(page)).toHaveCount(4);
  await expect(page.locator("#header-search-input")).toHaveValue("cafe");

  await waitForHydration(chipGroup(page).getByRole("button", { name: "Clear all" }));
  await chipGroup(page).getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "cafe" && url.searchParams.size === 1);
  assert.deepEqual(searchParams(page), { q: "cafe" });
  await expect(chipGroup(page)).toHaveCount(0);
  await expect(filterBadge(page)).toHaveCount(0);
  await expect(page.locator("#header-search-input")).toHaveValue("cafe");
  await expect(listCount(page)).toHaveText(transactionCount(1));
});

test("Issue 92 badge count equals the chip count in every combination tested", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  // [query, chip count]. The search text is not a chip, so it does not count.
  const combinations = [
    ["", 0],
    [`from=${MONTH_A}&to=${MONTH_A_END}`, 1],
    ["kind=income", 1],
    ["status=posted", 0],
    ["status=voided", 1],
    ["missingJpy=1", 1],
    ["kind=expense&missingJpy=1", 2],
    [`from=${MONTH_B}&status=all&missingJpy=1`, 3],
    [`q=issue&${COMBINED}`, 4],
  ];
  for (const [query, expected] of combinations) {
    await page.goto(`/transactions${query ? `?${query}` : ""}`);
    await expect(chipButtons(page), `chips for "${query}"`).toHaveCount(expected);
    if (expected === 0) {
      await expect(filterBadge(page), `no badge for "${query}"`).toHaveCount(0);
    } else {
      await expect(filterBadge(page), `badge for "${query}"`).toHaveText(String(expected));
    }
  }
});

test("Issue 92 removing a chip after unapplied popover edits applies only the chip removal", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?kind=expense&from=${MONTH_B}&to=${MONTH_A_END}&missingJpy=1`);
  await waitForHydration(page.getByRole("button", { name: /Filters/ }));
  await page.getByRole("button", { name: /Filters/ }).click();
  const dialog = page.getByRole("dialog", { name: "Filter transactions" });
  await dialog.getByLabel("Type").selectOption("income");
  await dialog.getByLabel("From").fill(MONTH_A);
  await dialog.getByRole("switch", { name: "Missing JPY conversion" }).uncheck();
  await dialog.getByRole("button", { name: "Close filters" }).click();
  await expect(dialog).toBeHidden();
  await page.locator("#header-search-input").fill("unapplied search");

  await chipGroup(page).getByRole("button", { name: "Remove Type: Expenses filter" }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("kind"));
  assert.deepEqual(searchParams(page), { from: MONTH_B, to: MONTH_A_END, missingJpy: "1" });
  await expect(page.locator("#header-search-input")).toHaveValue("");
  await expect(chipButtons(page)).toHaveCount(2);

  await chipGroup(page).getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("missingJpy"));
  assert.deepEqual(searchParams(page), { from: MONTH_B, to: MONTH_A_END });
});

// #268: the app's JS is held, so the chip and Clear all are pressed before React attaches to them. Pressed then, each must
// still keep every other applied value, the period and the search text (the native GET form carries them).
test("Issue 92 a chip pressed before the page is interactive keeps every other filter, the period and the search (#268)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const release = holdAppJavaScript(page);
  await page.goto(`/transactions?q=cafe&${COMBINED}&period=${PERIOD}`, { waitUntil: "commit" });
  const chip = chipGroup(page).getByRole("button", { name: "Remove Type: Expenses filter" });
  await expect(chip).toBeVisible();
  assert.equal(await isHydrated(chip), false, "the chip is pressed before React attaches to it");
  await chip.click();
  release();
  await expect(page).toHaveURL((url) => !url.searchParams.has("kind"));
  // A chosen period replaces custom From/Through dates (#196, decision 14), so they were never applied here and are not kept.
  assert.deepEqual(searchParams(page), { q: "cafe", status: "all", missingJpy: "1", period: PERIOD });
});

test("Issue 92 a chip pressed before the page is interactive keeps custom dates (#268)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const release = holdAppJavaScript(page);
  await page.goto(`/transactions?q=cafe&${COMBINED}`, { waitUntil: "commit" });
  const chip = chipGroup(page).getByRole("button", { name: "Remove Status: All filter" });
  await expect(chip).toBeVisible();
  assert.equal(await isHydrated(chip), false, "the chip is pressed before React attaches to it");
  await chip.click();
  release();
  await expect(page).toHaveURL((url) => !url.searchParams.has("status"));
  assert.deepEqual(searchParams(page), { q: "cafe", kind: "expense", from: MONTH_B, to: MONTH_A_END, missingJpy: "1" });
});

test("Issue 92 Clear all pressed before the page is interactive keeps the search and the period (#268)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const release = holdAppJavaScript(page);
  await page.goto(`/transactions?q=cafe&${COMBINED}&period=${PERIOD}`, { waitUntil: "commit" });
  const clearAll = chipGroup(page).getByRole("button", { name: "Clear all" });
  await expect(clearAll).toBeVisible();
  assert.equal(await isHydrated(clearAll), false, "Clear all is pressed before React attaches to it");
  await clearAll.click();
  release();
  await expect(page).toHaveURL((url) => !url.searchParams.has("kind") && !url.searchParams.has("missingJpy"));
  assert.deepEqual(searchParams(page), { q: "cafe", period: PERIOD });
});

test("Issue 92 switch, chips and Clear all are keyboard reachable and operable, and focus returns to Filters", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?kind=expense&from=${MONTH_B}&to=${MONTH_A_END}`);

  // Open Filters from the keyboard, then reach the switch and operate it with Space.
  const filtersButton = page.getByRole("button", { name: /Filters/ });
  await waitForHydration(filtersButton);
  await filtersButton.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Filter transactions" });
  await expect(dialog).toBeVisible();
  const toggle = dialog.getByRole("switch", { name: "Missing JPY conversion" });
  await dialog.getByLabel("Type").focus();
  // Date inputs take several Tab stops, so move forward until the switch has focus.
  for (let index = 0; index < 12 && !(await toggle.evaluate((element) => element === document.activeElement)); index += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(toggle).toBeFocused();
  const focusOutline = await toggle.evaluate((element) => {
    const track = element.parentElement?.querySelector(".tx-switch-track");
    return track ? getComputedStyle(track).outlineStyle : "";
  });
  // The track carries the focus ring for the visually hidden input.
  assert.notEqual(focusOutline, "none", "focused switch must show a visible ring on its track");
  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked();
  // Sheet order is Clear, then Apply filters, so Tab reaches Clear before Apply.
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Clear", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Apply filters" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("missingJpy") === "1");

  // Chips are reachable with Tab from Filters, Clear all is the last one, and Enter removes a chip.
  await filtersButton.focus();
  await page.keyboard.press("Tab");
  await expect(chipButtons(page).first()).toBeFocused();
  for (let index = 0; index < 10; index += 1) {
    if (await chipGroup(page).getByRole("button", { name: "Clear all" }).evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(chipGroup(page).getByRole("button", { name: "Clear all" })).toBeFocused();

  // Enter on a chip removes that chip and focus lands on Filters.
  await chipGroup(page).getByRole("button", { name: "Remove Missing JPY conversion filter" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL((url) => !url.searchParams.has("missingJpy"));
  await expect(filtersButton).toBeFocused();

  // Space on Clear all clears the remaining chip filters.
  await filtersButton.focus();
  await page.keyboard.press("Tab");
  await chipGroup(page).getByRole("button", { name: "Clear all" }).focus();
  await page.keyboard.press("Space");
  await expect(page).toHaveURL((url) => !url.searchParams.has("kind") && !url.searchParams.has("from") && !url.searchParams.has("to"));
  await expect(filtersButton).toBeFocused();
});

test("Issue 92 on a 390px phone Filters opens as a full-width bottom sheet with chips under the Filters button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/transactions?${COMBINED}`);
  await expect(chipButtons(page)).toHaveCount(4);
  await expect(filterBadge(page)).toHaveText("4");
  const chipsBox = await chipGroup(page).boundingBox();
  const filtersBox = await page.locator("#filter-btn").boundingBox();
  assert.ok(chipsBox && filtersBox, "chips and the Filters button must have layout boxes");
  assert.ok(chipsBox.y >= filtersBox.y + filtersBox.height, "chips must sit below the Filters button");
  await capture(page, "phone-02-chips");

  await waitForHydration(page.getByRole("button", { name: /Filters/ }));
  await page.getByRole("button", { name: /Filters/ }).click();
  const dialog = page.getByRole("dialog", { name: "Filter transactions" });
  await expect(dialog).toBeVisible();
  const sheet = await dialog.boundingBox();
  assert.ok(sheet, "sheet must have a layout box");
  assert.ok(sheet.x <= 1 && sheet.x + sheet.width >= 389, `sheet should span the phone width, got x=${sheet.x} width=${sheet.width}`);
  assert.ok(Math.abs(sheet.y + sheet.height - 844) <= 1, `sheet should be anchored to the bottom, bottom edge at ${sheet.y + sheet.height}`);
  const toggle = dialog.getByRole("switch", { name: "Missing JPY conversion" });
  const toggleBox = await toggle.locator("xpath=ancestor::label[1]").boundingBox();
  assert.ok(toggleBox && toggleBox.height >= 44, "switch row must be a 44px target on phone");
  // Sheet actions (#131 mockup): Clear and Apply filters are compact, Clear to the left of Apply, both right-aligned.
  const clearBox = await dialog.getByRole("button", { name: "Clear", exact: true }).boundingBox();
  const applyBox = await dialog.getByRole("button", { name: "Apply filters" }).boundingBox();
  assert.ok(clearBox && applyBox, "Clear and Apply filters must have layout boxes");
  assert.ok(clearBox.x + clearBox.width <= applyBox.x, "Clear must sit to the left of Apply filters");
  assert.ok(clearBox.width < 160 && applyBox.width < 200, `sheet actions must be compact, got ${clearBox.width} and ${applyBox.width}`);
  assert.ok(Math.abs((applyBox.x + applyBox.width) - (sheet.x + sheet.width - 20)) <= 2, `Apply filters must sit at the sheet's 20px right padding, got right edge ${applyBox.x + applyBox.width} in a sheet ending at ${sheet.x + sheet.width}`);
  assert.ok(clearBox.height >= 44 && applyBox.height >= 44, `sheet actions must be 44px tall, got ${clearBox.height} and ${applyBox.height}`);
  await capture(page, "phone-01-filters");

  // A tap on the scrim above the sheet closes it.
  await page.mouse.click(195, 120);
  await expect(dialog).toBeHidden();
});
