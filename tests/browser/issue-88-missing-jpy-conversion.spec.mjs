import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// #131: the count line reads "N transactions", or "Showing N of M transactions" while a filter or search narrows the list.
const transactionCount = (count) => new RegExp(`^(Showing ${count} of \\d+|${count}) transactions?$`);
// A paged list (#161, 10 rows per page): "Showing 41–50 of 50 transactions".
const pagedCount = (first, last, count) => new RegExp(`^Showing ${first}–${last} of ${count} transactions$`);


const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "test-results/issue-88");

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

function tokyoMidnight(date) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString();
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

async function capture(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(ARTIFACTS, filename) });
}

async function postSyntheticTransaction(request, token, { categoryId, kind, amount, currency, occurredOn, merchant, occurredAt = null }) {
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
    p_note: "Synthetic Issue 88 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: occurredAt,
  });
}

async function addSnapshot(request, token, transactionId, status) {
  return apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: status,
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: status === "unavailable" ? "frankfurter" : null,
    p_rate_effective_on: null,
    p_fetched_at: status === "unavailable" ? new Date().toISOString() : null,
    p_provider_metadata: { fixture: `issue_88_${status}` },
    p_resolution_reason: `Synthetic Issue 88 ${status} fixture; no live provider is used.`,
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
}

async function overrideRate(request, token, transactionId, occurredOn, note) {
  return apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: "150.00",
    p_rate_effective_on: occurredOn,
    p_override_note: note,
  });
}

function filteredUrl(value) {
  const url = new URL(value);
  assert.equal(url.pathname, "/transactions");
  assert.equal(url.searchParams.get("missingJpy"), "1");
  return url;
}

test("Issue 88 links the selected month to owner-scoped missing-conversion history and repair", async ({ page, browser, request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost" || new URL(SUPABASE_URL).hostname === "[::1]", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");

  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  const currentMonth = `${today.slice(0, 7)}-01`;
  const reportMonth = shiftMonthStart(currentMonth, -1);
  const reportEnd = monthEnd(reportMonth);
  const futureDate = shiftDate(today, 1);
  const futureMonth = `${futureDate.slice(0, 7)}-01`;

  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Issue 88 synthetic account ${OWNER_ID.slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftMonthStart(currentMonth, -6),
  }]);
  const categories = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "income", name: "Issue 88 synthetic income" },
    { user_id: OWNER_ID, kind: "expense", name: "Issue 88 synthetic expense" },
  ]);
  const incomeCategoryId = categories.find((row) => row.kind === "income")?.id;
  const expenseCategoryId = categories.find((row) => row.kind === "expense")?.id;
  assert.ok(incomeCategoryId && expenseCategoryId, "synthetic transaction categories must exist");

  const noSnapshotDate = `${reportMonth.slice(0, 7)}-05`;
  const unavailableDate = `${reportMonth.slice(0, 7)}-10`;
  const unresolvedDate = `${reportMonth.slice(0, 7)}-15`;
  const noSnapshotId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "8.12",
    currency: "USD",
    occurredOn: noSnapshotDate,
    merchant: "Issue 88 no-snapshot expense",
  });
  const unavailableId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "20.00",
    currency: "USD",
    occurredOn: unavailableDate,
    merchant: "Issue 88 unavailable expense",
  });
  await addSnapshot(request, token, unavailableId, "unavailable");
  const unresolvedIncomeId = await postSyntheticTransaction(request, token, {
    categoryId: incomeCategoryId,
    kind: "income",
    amount: "30000",
    currency: "VND",
    occurredOn: unresolvedDate,
    merchant: "Issue 88 unresolved income",
  });
  await addSnapshot(request, token, unresolvedIncomeId, "unresolved");

  const resolvedId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "5.00",
    currency: "USD",
    occurredOn: `${reportMonth.slice(0, 7)}-18`,
    merchant: "Issue 88 resolved control",
  });
  await overrideRate(request, token, resolvedId, `${reportMonth.slice(0, 7)}-18`, "Synthetic resolved-control rate.");
  const voidedId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "6.00",
    currency: "USD",
    occurredOn: `${reportMonth.slice(0, 7)}-20`,
    merchant: "Issue 88 voided control",
  });
  await apiJson(request, "/rest/v1/rpc/void_transaction", token, {
    p_transaction_id: voidedId,
    p_reason: "Synthetic Issue 88 control; excluded from reports.",
  });
  const adjacentId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "7.00",
    currency: "USD",
    occurredOn: `${shiftMonthStart(reportMonth, -1).slice(0, 7)}-20`,
    merchant: "Issue 88 adjacent-month control",
  });
  assert.ok(noSnapshotId && resolvedId && voidedId && adjacentId);

  const futureId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "9.00",
    currency: "USD",
    occurredOn: futureDate,
    occurredAt: tokyoMidnight(futureDate),
    merchant: "Issue 88 future-effective control",
  });
  await addSnapshot(request, token, futureId, "pending_future");

  await page.setViewportSize({ width: 1440, height: 900 });
  const dashboardPath = `/?month=${reportMonth.slice(0, 7)}`;
  await page.goto(dashboardPath);
  const summary = page.getByRole("region", { name: "Monthly summary" });
  const warning = summary.getByRole("link", { name: /3 rates missing.*matching Transactions/i });
  await expect(warning).toBeVisible();
  const warningHref = await warning.getAttribute("href");
  assert.ok(warningHref);
  const destination = filteredUrl(new URL(warningHref, page.url()).toString());
  assert.equal(destination.searchParams.get("from"), reportMonth, "Dashboard link uses the selected month start");
  assert.equal(destination.searchParams.get("to"), reportEnd, "Dashboard link uses the full selected month end");
  await warning.focus();
  await expect(warning).toBeFocused();
  await capture(page, "dashboard-missing-rate-desktop.png");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1");
  let activeUrl = filteredUrl(page.url());
  assert.equal(activeUrl.searchParams.get("from"), reportMonth);
  assert.equal(activeUrl.searchParams.get("to"), reportEnd);
  await expect(page.locator(".tx-count")).toHaveText(transactionCount(3));
  await expect(page.getByRole("button", { name: "Remove Missing JPY conversion filter" })).toBeVisible();
  const historyRows = page.locator(".tx-row");
  await expect(historyRows).toHaveCount(3);
  const noSnapshotRow = historyRows.filter({ hasText: "Issue 88 no-snapshot expense" });
  const unavailableRow = historyRows.filter({ hasText: "Issue 88 unavailable expense" });
  const unresolvedIncomeRow = historyRows.filter({ hasText: "Issue 88 unresolved income" });
  await expect(noSnapshotRow).toContainText("$8.12");
  await expect(noSnapshotRow).toContainText("JPY conversion unresolved");
  await expect(unavailableRow).toContainText("$20.00");
  await expect(unavailableRow).toContainText("JPY conversion unavailable");
  await expect(unresolvedIncomeRow).toContainText("₫30,000");
  await expect(unresolvedIncomeRow).toContainText("JPY conversion unresolved");
  await expect(historyRows.filter({ hasText: "Issue 88 resolved control" })).toHaveCount(0);
  await expect(historyRows.filter({ hasText: "Issue 88 voided control" })).toHaveCount(0);
  await expect(historyRows.filter({ hasText: "Issue 88 adjacent-month control" })).toHaveCount(0);
  await capture(page, "transactions-missing-rate-desktop.png");

  await page.reload();
  await expect(page.locator(".tx-count")).toHaveText(transactionCount(3));
  const removeFilterButton = page.getByRole("button", { name: "Remove Missing JPY conversion filter" });
  await expect(removeFilterButton).toBeVisible();
  await removeFilterButton.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("missingJpy"));
  await expect(page.getByRole("button", { name: /Filters/ })).toBeFocused();
  assert.equal(new URL(page.url()).searchParams.get("from"), reportMonth);
  assert.equal(new URL(page.url()).searchParams.get("to"), reportEnd);
  await expect(page.locator(".tx-row").filter({ hasText: "Issue 88 resolved control" })).toBeVisible();

  await page.getByRole("button", { name: /Filters/ }).click();
  const filterDialog = page.getByRole("dialog", { name: "Filter transactions" });
  const missingSwitch = filterDialog.getByRole("switch", { name: "Missing JPY conversion" });
  await missingSwitch.check();
  await filterDialog.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && url.searchParams.get("from") === reportMonth && url.searchParams.get("to") === reportEnd);
  activeUrl = filteredUrl(page.url());
  assert.equal(activeUrl.searchParams.get("page"), null, "applying a filter starts on page one");
  await expect(page.locator(".tx-count")).toHaveText(transactionCount(3));
  await page.locator("#header-search-input").fill("Issue 88 unresolved income");
  await page.locator("#header-search-input").press("Enter");
  await expect(page.locator(".tx-count")).toHaveText(transactionCount(1));
  await expect(page.locator(".tx-row")).toContainText("Issue 88 unresolved income");
  await page.locator("#header-search-input").fill("");
  await page.locator("#header-search-input").press("Enter");
  await expect(page.locator(".tx-count")).toHaveText(transactionCount(3));

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto(dashboardPath);
  const mobileWarning = mobile.getByRole("region", { name: "Monthly summary" }).getByRole("link", { name: /3 rates missing.*matching Transactions/i });
  await expect(mobileWarning).toBeVisible();
  const warningTarget = await mobileWarning.boundingBox();
  assert.ok(warningTarget && warningTarget.width >= 44 && warningTarget.height >= 44, "the Dashboard warning must have a 44px mobile tap target");
  await capture(mobile, "dashboard-missing-rate-mobile.png");
  await mobileWarning.click();
  await expect(mobile.locator(".tx-count")).toHaveText(transactionCount(3));
  const mobileRemoveFilter = mobile.getByRole("button", { name: "Remove Missing JPY conversion filter" });
  await expect(mobileRemoveFilter).toBeVisible();
  const removeTarget = await mobileRemoveFilter.boundingBox();
  assert.ok(removeTarget && removeTarget.width >= 44 && removeTarget.height >= 44, "the active-filter removal must have a 44px mobile tap target");
  const mobileDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(mobileDimensions.scrollWidth <= mobileDimensions.viewportWidth, `mobile missing-conversion results overflow by ${mobileDimensions.scrollWidth - mobileDimensions.viewportWidth}px`);
  await capture(mobile, "transactions-missing-rate-mobile.png");
  await mobile.locator(".tx-row").filter({ hasText: "Issue 88 unavailable expense" }).click();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.has("selected"));
  filteredUrl(mobile.url());
  assert.ok(new URL(mobile.url()).searchParams.has("selected"), "opening a result preserves the active missing-conversion context");
  await expect(mobile.getByRole("region", { name: "Reporting conversion" })).toBeVisible();
  await mobile.getByRole("link", { name: "Back to transactions" }).click();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && !url.searchParams.has("selected"));
  filteredUrl(mobile.url());
  await expect(mobile.locator(".tx-count")).toHaveText(transactionCount(3));
  await mobile.locator(".tx-row").filter({ hasText: "Issue 88 unavailable expense" }).click();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && url.searchParams.has("selected"));
  await expect(mobile.getByRole("region", { name: "Reporting conversion" })).toBeVisible();
  await mobile.goBack();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && !url.searchParams.has("selected"));
  filteredUrl(mobile.url());
  await expect(mobile.locator(".tx-count")).toHaveText(transactionCount(3));
  await mobileRemoveFilter.click();
  await expect(mobile).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("missingJpy"));
  await mobileContext.close();

  await page.locator(".tx-row").filter({ hasText: "Issue 88 unavailable expense" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && url.searchParams.has("selected"));
  filteredUrl(page.url());
  const reportingPanel = page.getByRole("region", { name: "Reporting conversion" });
  // Issue 94: a stored unavailable conversion shows its window and the Enter rate / Try lookup again actions.
  await expect(reportingPanel.locator(".reporting-conversion-lead").filter({ hasText: /^No Frankfurter rate within 7 days of / })).toBeVisible();
  await expect(reportingPanel.getByRole("button", { name: "Try lookup again", exact: true })).toBeVisible();
  await capture(page, "transaction-missing-rate-detail-desktop.png");
  await reportingPanel.getByRole("button", { name: "Enter rate", exact: true }).click();
  await reportingPanel.getByLabel("Rate · JPY per $1").fill("150.00");
  await reportingPanel.getByLabel("Rate effective date").fill(unavailableDate);
  await reportingPanel.getByLabel("Explanation · required").fill("Synthetic Issue 88 browser override; not an executed rate.");
  await reportingPanel.getByRole("button", { name: "Save rate" }).click();
  await expect(page).toHaveURL(new RegExp(`missingJpy=1.*selected=${unavailableId}.*fx=updated`));
  await expect(reportingPanel.getByText("Manual override", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Issue 88 unavailable expense" })).toBeVisible();
  // Issue 95: the resolved row stays in the list, marked Resolved, until reload; the count includes it.
  await expect(page.locator(".tx-count")).toHaveText(transactionCount(3));
  await expect(page.locator(".tx-row").filter({ hasText: "Issue 88 unavailable expense" }).locator(".transaction-row-resolved")).toHaveText("Resolved");
  await capture(page, "transaction-resolved-detail-desktop.png");

  await page.goto(dashboardPath);
  const updatedSummary = page.getByRole("region", { name: "Monthly summary" });
  await expect(updatedSummary.getByRole("link", { name: /2 rates missing.*matching Transactions/i })).toBeVisible();
  await overrideRate(request, token, noSnapshotId, noSnapshotDate, "Synthetic Issue 88 no-snapshot repair.");
  await overrideRate(request, token, unresolvedIncomeId, unresolvedDate, "Synthetic Issue 88 unresolved repair.");
  await page.goto(dashboardPath);
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByRole("link", { name: /rates? missing.*matching Transactions/i })).toHaveCount(0);

  await page.goto(warningHref);
  await expect(page.getByRole("heading", { name: "No matching transactions" })).toBeVisible();
  await expect(page.locator(".tx-page").getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Missing JPY conversion filter" })).toBeVisible();
  await capture(page, "transactions-no-missing-matches-desktop.png");
  await page.getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("missingJpy"));
  await expect(page.getByRole("heading", { name: "No matching transactions" })).toHaveCount(0);

  await page.goto(`/?month=${currentMonth.slice(0, 7)}`);
  const currentSummary = page.getByRole("region", { name: "Monthly summary" });
  await expect(currentSummary.getByText("No posted income or spending this period.", { exact: true })).toBeVisible();
  await expect(currentSummary.getByRole("link", { name: /rates? missing.*matching Transactions/i })).toHaveCount(0);
  await page.goto(`/transactions?missingJpy=1&from=${futureMonth}&to=${monthEnd(futureMonth)}`);
  await expect(page.getByRole("heading", { name: "No matching transactions" })).toBeVisible();
  await expect(page.locator(".tx-row").filter({ hasText: "Issue 88 future-effective control" })).toHaveCount(0);

  const pageTwoDate = `${reportMonth.slice(0, 7)}-22`;
  let pageTwoSelectedId = "";
  let pageTwoMerchant = "";
  for (let index = 1; index <= 51; index += 1) {
    const merchant = `Issue 88 pagination fixture ${String(index).padStart(2, "0")}`;
    const transactionId = await postSyntheticTransaction(request, token, {
      categoryId: expenseCategoryId,
      kind: "expense",
      amount: "1.00",
      currency: "USD",
      occurredOn: pageTwoDate,
      merchant,
    });
    await addSnapshot(request, token, transactionId, "unavailable");
  }
  await page.goto(`/transactions?missingJpy=1&from=${reportMonth}&to=${reportEnd}&page=6`);
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(51, 51, 51));
  await expect(page.getByRole("navigation", { name: "Transaction history pages" }).getByRole("link", { name: "Previous" })).toBeVisible();
  const pageTwoRows = page.locator(".tx-row").filter({ hasText: "Issue 88 pagination fixture" });
  await expect(pageTwoRows).toHaveCount(1);
  pageTwoMerchant = (await pageTwoRows.locator(".transaction-row-title").innerText()).trim();
  await pageTwoRows.click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.has("selected"));
  pageTwoSelectedId = new URL(page.url()).searchParams.get("selected") ?? "";
  assert.ok(pageTwoSelectedId, "the sole page-two record remains selected in the inspector");
  const pageTwoPanel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(pageTwoPanel.locator(".reporting-conversion-lead").filter({ hasText: /^No Frankfurter rate within 7 days of / })).toBeVisible();
  await pageTwoPanel.getByRole("button", { name: "Enter rate", exact: true }).click();
  await pageTwoPanel.getByLabel("Rate · JPY per $1").fill("150.00");
  await pageTwoPanel.getByLabel("Rate effective date").fill(pageTwoDate);
  await pageTwoPanel.getByLabel("Explanation · required").fill("Synthetic Issue 88 page-two override; not an executed rate.");
  await pageTwoPanel.getByRole("button", { name: "Save rate" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && url.searchParams.get("selected") === pageTwoSelectedId && url.searchParams.get("fx") === "updated" && url.searchParams.get("page") === "6");
  await expect(pageTwoPanel.getByText("Manual override", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: pageTwoMerchant })).toBeVisible();
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(41, 50, 50));
  await expect(page.locator(".tx-row")).toHaveCount(10);
  await expect(page.getByRole("heading", { name: "No matching transactions" })).toHaveCount(0);
  await capture(page, "transactions-page-two-resolution-fallback-desktop.png");
  await page.getByRole("link", { name: "Close transaction inspector" }).click();
  // Closing returns to the same page: the last page the resolved row left (#161), not page one.
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("missingJpy") === "1" && url.searchParams.get("page") === "5" && !url.searchParams.has("selected"));
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(41, 50, 50));
  await expect(page.locator(".tx-row")).toHaveCount(10);
  await expect(page.getByRole("heading", { name: "No matching transactions" })).toHaveCount(0);
  await capture(page, "transactions-page-two-resolution-list-desktop.png");

  // #161: a resolved row stays in its place on the page it was on. The range and the total come from the server's rows
  // only, so a page that shows the kept row still reads "Showing 11–20 of 49" and the pager counts the same total.
  await page.goto(`/transactions?missingJpy=1&from=${reportMonth}&to=${reportEnd}&page=2`);
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(11, 20, 50));
  await expect(page.locator(".tx-row")).toHaveCount(10);
  const keptRowTarget = page.locator(".tx-row").filter({ hasText: "Issue 88 pagination fixture" }).first();
  const keptRowMerchant = (await keptRowTarget.locator(".transaction-row-title").innerText()).trim();
  await keptRowTarget.click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.has("selected"));
  const keptRowPanel = page.getByRole("region", { name: "Reporting conversion" });
  await keptRowPanel.getByRole("button", { name: "Enter rate", exact: true }).click();
  await keptRowPanel.getByLabel("Rate · JPY per $1").fill("150.00");
  await keptRowPanel.getByLabel("Rate effective date").fill(pageTwoDate);
  await keptRowPanel.getByLabel("Explanation · required").fill("Synthetic Issue 88 page-two kept-row override; not an executed rate.");
  await keptRowPanel.getByRole("button", { name: "Save rate" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && url.searchParams.get("fx") === "updated" && url.searchParams.get("page") === "2");
  await expect(page.getByRole("heading", { name: keptRowMerchant })).toBeVisible();
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(11, 20, 49));
  await expect(page.locator(".tx-row")).toHaveCount(11);
  await expect(page.locator(".tx-row").filter({ has: page.locator(".transaction-row-resolved") })).toHaveCount(1);

  await page.goto(`/transactions?missingJpy=1&q=${encodeURIComponent("Issue 88 synthetic failure query")}&from=${reportMonth}&to=${reportEnd}`);
  await expect(page.locator(".tx-page").getByRole("alert")).toContainText("Transaction history is unavailable.", { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "No matching transactions" })).toHaveCount(0);
  await capture(page, "transactions-missing-rate-load-failure-desktop.png");
});

test("Issue 88 missing-JPY control is a 44px switch row in the Filters popover", async ({ page }) => {
  await page.goto("/transactions");
  await page.getByRole("button", { name: /Filters/ }).click();
  const filterDialog = page.getByRole("dialog", { name: "Filter transactions" });
  // Issue 92 replaces the checkbox with a full-width switch row (label left, switch right).
  const toggle = filterDialog.getByRole("switch", { name: "Missing JPY conversion" });
  const labelText = filterDialog.getByText("Missing JPY conversion", { exact: true });
  const row = filterDialog.locator("label").filter({ hasText: "Missing JPY conversion" });
  await expect(toggle).toBeVisible();

  const text = await labelText.boundingBox();
  const rowBox = await row.boundingBox();
  const switchBox = await toggle.boundingBox();
  assert.ok(text && rowBox && switchBox, "label text, row and switch must have layout boxes");

  // The whole row is the tap target and must be at least 44px tall; the label starts near the row's left edge.
  assert.ok(rowBox.height >= 44, `missing-JPY row should be at least 44px tall, got ${rowBox.height}`);
  assert.ok(text.x - rowBox.x < 40, `label should not be pushed far right, offset ${text.x - rowBox.x}px`);
  assert.ok(switchBox.x > text.x + text.width, "switch should sit to the right of its label");

  // Size guards: a giant native checkbox or a wrong track would break these. The hit box is 44×44; the visible track is 44×26.
  assert.ok(Math.abs(switchBox.width - 44) <= 1 && Math.abs(switchBox.height - 44) <= 1, `switch hit box should be 44×44, got ${switchBox.width}×${switchBox.height}`);
  const trackBox = await toggle.evaluate((element) => {
    const track = element.parentElement?.querySelector(".tx-switch-track");
    const box = track?.getBoundingClientRect();
    return box ? { width: box.width, height: box.height } : null;
  });
  assert.ok(trackBox, "the switch must render a visible track");
  assert.ok(Math.abs(trackBox.width - 44) <= 1 && Math.abs(trackBox.height - 26) <= 1, `switch track should be 44×26, got ${trackBox.width}×${trackBox.height}`);

  // Keyboard focus must show a visible indicator on the switch track.
  await filterDialog.getByRole("button", { name: "Apply filters" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(toggle).toBeFocused();
  const outline = await toggle.evaluate((element) => {
    const track = element.parentElement?.querySelector(".tx-switch-track");
    const style = window.getComputedStyle(track ?? element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
  });
  assert.notEqual(outline.style, "none", "focused switch must have a visible outline");
  assert.ok(outline.width >= 1, `focus outline must be at least 1px, got ${outline.width}`);
});

async function ownerAccessToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

test("Issue 88 removing the Missing JPY chip applies only that removal and ignores unapplied edits", async ({ page, request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost" || new URL(SUPABASE_URL).hostname === "[::1]", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");

  const token = await ownerAccessToken();
  const today = tokyoToday();
  const currentMonth = `${today.slice(0, 7)}-01`;
  const chipMonth = shiftMonthStart(currentMonth, -4);
  const chipMonthPrefix = chipMonth.slice(0, 7);
  const chipEnd = monthEnd(chipMonth);

  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Issue 88 chip filter account ${OWNER_ID.slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftMonthStart(currentMonth, -6),
  }]);
  const categories = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "income", name: "Issue 88 chip filter income" },
    { user_id: OWNER_ID, kind: "expense", name: "Issue 88 chip filter expense" },
  ]);
  const incomeCategoryId = categories.find((row) => row.kind === "income")?.id;
  const expenseCategoryId = categories.find((row) => row.kind === "expense")?.id;
  assert.ok(incomeCategoryId && expenseCategoryId, "synthetic chip-filter categories must exist");

  // 51 expenses make page two non-empty; each is missing a JPY conversion. The income row is also missing one
  // but is excluded by the applied Type filter.
  for (let index = 1; index <= 51; index += 1) {
    await postSyntheticTransaction(request, token, {
      categoryId: expenseCategoryId,
      kind: "expense",
      amount: "1.00",
      currency: "USD",
      occurredOn: `${chipMonthPrefix}-05`,
      merchant: `Issue 88 chip filter expense ${String(index).padStart(2, "0")}`,
    });
  }
  await postSyntheticTransaction(request, token, {
    categoryId: incomeCategoryId,
    kind: "income",
    amount: "30000",
    currency: "VND",
    occurredOn: `${chipMonthPrefix}-06`,
    merchant: "Issue 88 chip filter unrelated income",
  });

  // Applied filters: Type expense, Status posted, the chip month, Missing JPY, and page two.
  await page.goto(`/transactions?kind=expense&status=posted&from=${chipMonth}&to=${chipEnd}&missingJpy=1&page=2`);
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(11, 20, 51));
  await expect(page.getByRole("navigation", { name: "Transaction history pages" }).getByRole("link", { name: "Previous" })).toBeVisible();

  // Unapplied edits in the popover (From, Type, Status) and the search field, closed without Apply.
  await page.getByRole("button", { name: /Filters/ }).click();
  const filterDialog = page.getByRole("dialog", { name: "Filter transactions" });
  await filterDialog.getByLabel("From").fill(`${chipMonthPrefix}-06`);
  await filterDialog.getByLabel("Type").selectOption("income");
  await filterDialog.getByLabel("Status").selectOption("voided");
  await filterDialog.getByRole("button", { name: "Close filters" }).click();
  await expect(filterDialog).toBeHidden();
  await page.locator("#header-search-input").fill("Issue 88 chip filter unrelated");

  await page.getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();

  // Only the Missing JPY filter is removed: the URL keeps the applied filters, drops page two and the unapplied edits.
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("missingJpy"));
  const url = new URL(page.url());
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    kind: "expense",
    status: "posted",
    from: chipMonth,
    to: chipEnd,
  });

  // The list reflects the applied filters on page one.
  await expect(page.locator(".tx-count")).toHaveText(pagedCount(1, 10, 51));
  await expect(page.getByRole("navigation", { name: "Transaction history pages" }).getByRole("link", { name: "Previous" })).toHaveCount(0);
  await expect(page.locator(".tx-row")).toHaveCount(10);
  await expect(page.locator(".tx-row").filter({ hasText: "Issue 88 chip filter unrelated income" })).toHaveCount(0);
  await expect(page.locator("#header-search-input")).toHaveValue("");

  // Focus returns to the Filters button after the chip disappears.
  await expect(page.getByRole("button", { name: /Filters/ })).toBeFocused();
});

function recordDialogs(page) {
  const messages = [];
  const listener = (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  };
  page.on("dialog", listener);
  return { messages, stop: () => page.off("dialog", listener) };
}

test("Issue 88 removing the Missing JPY chip from a dirty correction form asks before discarding edits", async ({ page, request }) => {
  const token = await ownerAccessToken();
  const currentMonth = `${tokyoToday().slice(0, 7)}-01`;
  const categories = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "expense", name: `Issue 88 guard expense ${OWNER_ID.slice(0, 8)}` },
  ]);
  const expenseCategoryId = categories.find((row) => row.kind === "expense")?.id;
  assert.ok(expenseCategoryId, "synthetic guard category must exist");
  const transactionId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "12.00",
    currency: "USD",
    occurredOn: currentMonth,
    merchant: "Issue 88 guard edit merchant",
  });

  await page.goto(`/transactions?missingJpy=1&selected=${transactionId}&edit=1`);
  await expect(page.getByRole("heading", { name: "Correct transaction" })).toBeVisible();
  const merchant = page.locator("#transaction-merchant");
  await expect(merchant).toHaveValue("Issue 88 guard edit merchant");
  await merchant.fill("Issue 88 guard edited merchant");
  const listUrl = page.url();

  const dialogs = recordDialogs(page);
  await page.getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();
  await expect.poll(() => dialogs.messages.length).toBe(1);
  dialogs.stop();
  assert.equal(dialogs.messages[0], "Discard your unsaved changes and continue?");

  // Dismissing the prompt keeps the URL, the chip and the unsaved correction.
  await expect(page).toHaveURL(listUrl);
  await expect(page.getByRole("button", { name: "Remove Missing JPY conversion filter" })).toBeVisible();
  await expect(merchant).toHaveValue("Issue 88 guard edited merchant");
});

test("Issue 88 removing the Missing JPY chip from a create draft keeps the leave-page guard for the draft", async ({ page }) => {
  await page.goto("/transactions?missingJpy=1&create=expense");
  const merchant = page.locator("#transaction-merchant");
  await merchant.fill("Issue 88 guard create merchant");

  // Applying the chip removal keeps the create draft without asking, as Apply does.
  const chipDialogs = recordDialogs(page);
  await page.getByRole("button", { name: "Remove Missing JPY conversion filter" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/transactions" && !url.searchParams.has("missingJpy") && url.searchParams.get("create") === "expense");
  await expect(merchant).toHaveValue("Issue 88 guard create merchant");
  chipDialogs.stop();
  assert.deepEqual(chipDialogs.messages, []);

  // Leaving through the dashboard link still asks before discarding the draft.
  const leaveDialogs = recordDialogs(page);
  const listUrl = page.url();
  await page.getByRole("link", { name: "Faylo dashboard" }).click();
  await expect.poll(() => leaveDialogs.messages.length).toBe(1);
  leaveDialogs.stop();
  assert.equal(leaveDialogs.messages[0], "Discard your unsaved changes and continue?");
  await expect(page).toHaveURL(listUrl);
  await expect(merchant).toHaveValue("Issue 88 guard create merchant");
});
