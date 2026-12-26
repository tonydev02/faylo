import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH, TEST_OWNER_ID } from "./constants.mjs";
import { formatMoney } from "../../src/lib/accounts/money.ts";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? TEST_OWNER_ID;
// Set by the browser runner from the guarded project; there is deliberately no default container name.
function dbContainer() {
  const container = process.env.FAYLO_DB_CONTAINER;
  if (!container) throw new Error("FAYLO_DB_CONTAINER is unset; run browser tests with `npm run test:browser`.");
  return container;
}
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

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

async function captureScreenshot(page, filename, regionName = null) {
  const outputDirectory = process.env.SAVE_BROWSER_SCREENSHOTS === "1" ? "docs/screenshots" : "test-results";
  const outputPath = path.resolve(process.cwd(), outputDirectory, filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  const target = regionName ? page.getByRole("region", { name: regionName }) : page.locator("main");
  await target.screenshot({ path: outputPath });
}
async function captureIssue36(page, filename, fullPage = true) {
  const outputPath = path.resolve(process.cwd(), "artifacts/issue-36", filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await page.screenshot({ fullPage, path: outputPath });
}

function automaticSnapshot(transactionId, today, rate) {
  return {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: rate,
    p_source_kind: "frankfurter_blended",
    p_provider_code: "frankfurter",
    p_rate_effective_on: today,
    p_fetched_at: new Date().toISOString(),
    p_provider_metadata: { providers: ["ECB"] },
    p_resolution_reason: null,
    p_cache_rates: [{ effective_on: today, rate, providers: ["ECB"] }],
    p_cache_requested_from: shiftDate(today, -7),
    p_cache_requested_through: today,
  };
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
    p_note: "Synthetic local browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

function timestampEpochMicros(value) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  assert.ok(match, `expected a PostgreSQL ISO timestamp, got ${value}`);
  const wholeSecondMillis = Date.parse(`${match[1]}${match[3]}`);
  assert.ok(Number.isSafeInteger(wholeSecondMillis), `invalid timestamp ${value}`);
  return BigInt(wholeSecondMillis) * 1000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

function psqlQuery(sql) {
  const result = spawnSync("docker", [
    "exec", dbContainer(), "psql", "-X", "-A", "-t", "-U", "postgres", "-d", "postgres", "-c", sql,
  ], { encoding: "utf8" });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `PostgreSQL query failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function startPsqlSession(applicationName, ownerId) {
  const child = spawn("docker", [
    "exec", "-i", "-e", `PGAPPNAME=${applicationName}`, dbContainer(),
    "psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-U", "postgres", "-d", "postgres",
  ], { stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const waitForText = (text, timeoutMs = 10000) => new Promise((resolve, reject) => {
    if (stdout.includes(text)) return resolve();
    const timeout = setTimeout(() => {
      child.stdout.off("data", onData);
      reject(new Error(`Timed out waiting for ${text}; stdout=${stdout}; stderr=${stderr}`));
    }, timeoutMs);
    const onData = () => {
      if (!stdout.includes(text)) return;
      clearTimeout(timeout);
      child.stdout.off("data", onData);
      resolve();
    };
    child.stdout.on("data", onData);
    child.once("close", (code) => {
      if (stdout.includes(text)) return;
      clearTimeout(timeout);
      child.stdout.off("data", onData);
      reject(new Error(`psql exited ${code} before ${text}; stdout=${stdout}; stderr=${stderr}`));
    });
  });
  child.on("error", (error) => { stderr += error.message; });
  const authenticate = `SET request.jwt.claim.sub = '${ownerId}';\nSET request.jwt.claims = '{"sub":"${ownerId}","role":"authenticated"}';\n`;
  return {
    child,
    get stdout() { return stdout; },
    get stderr() { return stderr; },
    authenticate,
    waitForText,
    send: (sql) => child.stdin.write(sql),
    end: (sql = "") => child.stdin.end(sql),
    exit: () => new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal, stdout, stderr }))),
  };
}

async function waitForPostgresLock(applicationName) {
  const sql = `SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity WHERE application_name = '${applicationName}' AND wait_event_type = 'Lock');`;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (psqlQuery(sql) === "t") return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`PostgreSQL session ${applicationName} never blocked on a row lock`);
}

function pgTimestampLe(left, right) {
  return psqlQuery(`SELECT '${left.replaceAll("'", "''")}'::timestamptz <= '${right.replaceAll("'", "''")}'::timestamptz;`) === "t";
}

async function listFxRevisions(request, token, transactionId) {
  const query = new URLSearchParams({
    select: "id,revision,status,source_kind,rate_to_jpy,converted_amount_jpy,override_note,created_at",
    transaction_id: `eq.${transactionId}`,
    order: "revision.asc",
  });
  return apiJson(request, `/rest/v1/transaction_reporting_fx_snapshots?${query.toString()}`, token);
}

test("Issue 8 historical FX reporting is authenticated, exact, auditable, and responsive", async ({ page, browser, request }) => {
  const supabaseOrigin = new URL(SUPABASE_URL).origin;
  assert.ok(LOOPBACK_HOSTS.has(new URL(supabaseOrigin).hostname), "FX browser tests must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");

  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "authenticated local browser session cookie must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  const currentMonthStart = `${today.slice(0, 7)}-01`;
  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Synthetic FX browser account ${OWNER_ID.slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftDate(today, -1),
  }]);
  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Synthetic trend coverage account ${OWNER_ID.slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftMonthStart(currentMonthStart, -5),
  }]);
  const incomeName = `Synthetic FX income ${OWNER_ID.slice(0, 8)}`;
  const expenseName = `Synthetic FX expense ${OWNER_ID.slice(0, 8)}`;
  const categories = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "income", name: incomeName },
    { user_id: OWNER_ID, kind: "expense", name: expenseName },
  ]);
  const incomeCategoryId = categories.find((category) => category.kind === "income")?.id;
  const expenseCategoryId = categories.find((category) => category.kind === "expense")?.id;
  assert.ok(incomeCategoryId && expenseCategoryId, "synthetic test categories must be created");

  const resolvedId = await postSyntheticTransaction(request, token, {
    categoryId: incomeCategoryId,
    kind: "income",
    amount: "10.01",
    currency: "USD",
    occurredOn: today,
    merchant: "Synthetic resolved income",
  });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, automaticSnapshot(resolvedId, today, "150.25"));

  const unavailableId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "4.00",
    currency: "USD",
    occurredOn: today,
    merchant: "Synthetic unavailable expense",
  });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: unavailableId,
    p_idempotency_key: randomUUID(),
    p_status: "unavailable",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: new Date().toISOString(),
    p_provider_metadata: { failure: "synthetic_no_rate" },
    p_resolution_reason: "No synthetic provider observation was supplied for this test transaction.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
  const trendDates = [
    shiftDate(shiftMonthStart(currentMonthStart, -2), 9),
    shiftDate(shiftMonthStart(currentMonthStart, -1), 9),
  ];
  for (const [index, occurredOn] of trendDates.entries()) {
    const trendIncomeId = await postSyntheticTransaction(request, token, {
      categoryId: incomeCategoryId,
      kind: "income",
      amount: "10.00",
      currency: "USD",
      occurredOn,
      merchant: `Synthetic trend income ${index}`,
    });
    await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, automaticSnapshot(trendIncomeId, occurredOn, "150.00"));
    const trendExpenseId = await postSyntheticTransaction(request, token, {
      categoryId: expenseCategoryId,
      kind: "expense",
      amount: "5.00",
      currency: "USD",
      occurredOn,
      merchant: `Synthetic trend spending ${index}`,
    });
    await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, automaticSnapshot(trendExpenseId, occurredOn, "150.00"));
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/transactions/${resolvedId}`);
  await expect(page.getByRole("heading", { name: "Synthetic resolved income" })).toBeVisible();
  await expect(page.getByText("JPY equivalent · the original USD amount remains primary.", { exact: true })).toHaveCount(0);
  const reportingPanel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(reportingPanel.getByText("¥1,504", { exact: true }).first()).toBeVisible();
  await page.getByText("Edit rate", { exact: true }).click();
  await page.getByLabel("Rate · JPY per $1").fill("151.25");
  await page.getByLabel("Rate effective date").fill(today);
  await page.getByLabel("Explanation · required").fill("Synthetic browser override; not a real transfer or settlement rate.");
  await expect(page.getByText(/Preview · 10\.01 USD × 151\.25 = ¥1,514 JPY/)).toBeVisible();
  await page.getByRole("button", { name: "Save rate" }).click();
  await expect(page).toHaveURL(new RegExp(`/transactions\\?selected=${resolvedId}&fx=updated$`));
  await expect(page.getByRole("status")).toContainText("Manual reporting rate saved as a new immutable FX revision.");
  await expect(reportingPanel.getByText("¥1,514", { exact: true }).first()).toBeVisible();

  const concurrentA = {
    p_transaction_id: resolvedId,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: "152.25",
    p_rate_effective_on: today,
    p_override_note: "Synthetic concurrent manual revision A.",
  };
  const concurrentB = {
    ...concurrentA,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: "152.50",
    p_override_note: "Synthetic concurrent manual revision B.",
  };
  const [revisionA, revisionB] = await Promise.all([
    apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, concurrentA),
    apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, concurrentB),
  ]);
  assert.notEqual(revisionA, revisionB, "different concurrent manual edits must create distinct audited revisions");
  assert.deepEqual((await listFxRevisions(request, token, resolvedId)).map((row) => row.revision), [1, 2, 3, 4]);

  const [replayedA, replayedB] = await Promise.all([
    apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, concurrentA),
    apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, concurrentA),
  ]);
  assert.equal(replayedA, revisionA);
  assert.equal(replayedB, revisionA);
  const changedReplay = await request.post(`${SUPABASE_URL}/rest/v1/rpc/override_transaction_reporting_fx`, {
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    data: { ...concurrentA, p_rate_to_jpy: "152.26" },
  });
  assert.equal(changedReplay.ok(), false, "reusing an override key with changed content must be rejected");

  const revisionsBeforeAutomatic = await listFxRevisions(request, token, resolvedId);
  const latestManualId = revisionsBeforeAutomatic.at(-1).id;
  const automaticReplay = automaticSnapshot(resolvedId, today, "150.25");
  assert.equal(await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, automaticReplay), latestManualId);
  assert.equal((await listFxRevisions(request, token, resolvedId)).length, 4, "automatic resolution must not append over a manual revision");

  await page.goto(`/transactions/${resolvedId}`);
  await expect(page.getByText("Manual override", { exact: true })).toBeVisible();
  await page.getByText("Revision history (4)", { exact: true }).click();
  await expect(page.getByText(/Explanation: Synthetic browser override; not a real transfer or settlement rate\./)).toBeVisible();
  await expect(page.getByText(/Explanation: Synthetic concurrent manual revision A\./)).toBeVisible();
  await expect(page.getByText(/Explanation: Synthetic concurrent manual revision B\./)).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await captureScreenshot(page, "issue-8-resolved-desktop.png", "Reporting conversion");

  const futureDate = shiftDate(today, 1);
  const pendingId = await postSyntheticTransaction(request, token, {
    categoryId: expenseCategoryId,
    kind: "expense",
    amount: "999.00",
    currency: "USD",
    occurredOn: futureDate,
    merchant: "Synthetic future-effective expense",
  });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: pendingId,
    p_idempotency_key: randomUUID(),
    p_status: "pending_future",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: null,
    p_rate_effective_on: null,
    p_fetched_at: null,
    p_provider_metadata: {},
    p_resolution_reason: "Synthetic future event remains ineligible until its Tokyo economic date.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
  await page.goto(`/transactions/${pendingId}`);
  await expect(page.getByRole("region", { name: "Reporting conversion" }).getByText("Rate pending · future-effective", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(new RegExp(`does not affect today(?:'|&apos;)s JPY totals or unresolved counts`))).toBeVisible();
  await captureScreenshot(page, "issue-8-pending-desktop.png", "Reporting conversion");

  await page.goto("/");
  const monthlyTotals = await apiJson(request, "/rest/v1/rpc/transaction_totals", token, {
    p_month_start: currentMonthStart,
  });
  const monthlyIncome = monthlyTotals.find((row) => row.transaction_kind === "income" && row.resolved_total_jpy !== null);
  assert.ok(monthlyIncome, "synthetic resolved income must contribute a monthly JPY subtotal");
  const expectedJpyTotal = formatMoney(String(monthlyIncome.resolved_total_jpy), "JPY");
  const summary = page.getByRole("region", { name: "Monthly summary" });
  const incompleteLabel = /^Incomplete · \d+ included transactions? (?:has|have) no resolved JPY conversion(?: in [A-Z]{3}(?:, [A-Z]{3})*)?\. Figures use resolved amounts only; unknown conversions are not treated as zero\.$/;
  await expect(summary.getByText(/^\d+ rates? missing$/)).toBeVisible();
  await expect(summary.getByText(expectedJpyTotal, { exact: true })).toBeVisible();
  await summary.getByText("Details", { exact: true }).click();
  await expect(summary.getByText(incompleteLabel)).toBeVisible();
  await expect(summary.getByText(/^[A-Z][a-z]{2} 1 – [A-Z][a-z]{2} \d+$/)).toBeVisible();
  await expect(page.getByText("No rate available · no eligible historical rate", { exact: true })).toBeVisible(); // #195 (P-029)
  await captureScreenshot(page, "issue-8-incomplete-desktop.png");
  const cashFlowRegion = page.getByRole("region", { name: "Cash flow" });
  await expect(cashFlowRegion.getByRole("group", { name: /Daily cash flow/ })).toBeVisible();
  await cashFlowRegion.getByText("Read daily running totals", { exact: true }).click();
  await expect(cashFlowRegion).toContainText("rate missing on this day");
  await expect(cashFlowRegion).toContainText("rate missing · excluded");
  await captureScreenshot(page, "issue-9-cash-flow-desktop.png", "Cash flow");

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions/${resolvedId}`);
  await expect(mobile.locator(".reporting-conversion-amount").first()).toBeVisible();
  await mobile.getByText(/Revision history \(4\)/).click();
  await captureScreenshot(mobile, "issue-8-resolved-mobile.png", "Reporting conversion");

  await mobile.goto(`/transactions/${pendingId}`);
  await expect(mobile.getByRole("region", { name: "Reporting conversion" }).getByText("Rate pending · future-effective", { exact: true }).first()).toBeVisible();
  await captureScreenshot(mobile, "issue-8-pending-mobile.png", "Reporting conversion");

  await mobile.goto("/");
  await mobile.getByRole("region", { name: "Monthly summary" }).getByText("Details", { exact: true }).click();
  await expect(mobile.getByRole("region", { name: "Monthly summary" }).getByText(incompleteLabel)).toBeVisible();
  await expect(mobile.getByRole("region", { name: "Monthly summary" }).getByText(/^[A-Z][a-z]{2} 1 – [A-Z][a-z]{2} \d+$/)).toBeVisible();
  const mobileCashFlow = mobile.getByRole("region", { name: "Cash flow" });
  await expect(mobileCashFlow.getByRole("group", { name: /Daily cash flow/ })).toBeVisible();
  const dailyTotalsSummary = mobileCashFlow.getByText("Read daily running totals", { exact: true });
  await dailyTotalsSummary.focus();
  await dailyTotalsSummary.press("Enter");
  const chartBounds = await mobileCashFlow.getByRole("group", { name: /Daily cash flow/ }).boundingBox();
  assert.ok(chartBounds && chartBounds.width <= 390, "the cash flow chart must fit the 390px viewport");
  await expect(mobileCashFlow).toContainText("rate missing on this day");
  await captureScreenshot(mobile, "issue-9-cash-flow-mobile.png", "Cash flow");
  const dimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `mobile dashboard overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  await captureScreenshot(mobile, "issue-8-incomplete-mobile.png", "Monthly summary");

  await apiJson(request, "/rest/v1/category_budgets", token, [{
    user_id: OWNER_ID,
    category_id: expenseCategoryId,
    month_start: currentMonthStart,
    limit_jpy: "25000",
  }]);
  await page.goto(`/categories?month=${currentMonthStart.slice(0, 7)}`);
  const incompleteBudgetSummary = page.getByRole("region", { name: "Monthly budget summary", exact: true });
  const incompleteTotalSpent = incompleteBudgetSummary.locator(".cat-stat").filter({ hasText: "Total spent" });
  const incompleteRemaining = incompleteBudgetSummary.locator(".cat-stat").filter({ hasText: "Remaining" });
  // The total is stated only as far as it is converted, with the rate note; no remaining amount is shown (as in the mockup).
  await expect(incompleteTotalSpent.locator(".cat-stat-value")).toHaveText(/^(Rate missing|At least ¥)/);
  await expect(incompleteTotalSpent.locator(".cat-stat-foot")).toContainText(/rate missing · no % shown/);
  await expect(incompleteRemaining.locator(".cat-stat-value")).toHaveText("—");
  await expect(incompleteBudgetSummary.getByRole("progressbar", { name: "Budget used", exact: true })).toHaveCount(0);
  await expect(incompleteBudgetSummary).not.toContainText(/¥[\d,]+ remaining/);
  await page.locator(".cat-row").filter({ has: page.locator(".cat-row-name", { hasText: expenseName }) }).click();
  const incompleteDrawer = page.getByRole("dialog", { name: expenseName, exact: true });
  await expect(incompleteDrawer).toBeVisible();
  // The drawer's rate note: no percentage and no remaining amount until the rate is known.
  await expect(incompleteDrawer.getByText("No % or remaining shown", { exact: true })).toBeVisible();
  await captureIssue36(page, "categories-budget-incomplete-desktop.png");

  await mobile.goto(`/categories?month=${currentMonthStart.slice(0, 7)}`);
  const incompleteMobileBudgetSummary = mobile.getByRole("region", { name: "Monthly budget summary", exact: true });
  await expect(incompleteMobileBudgetSummary).toContainText(/rate missing · no % shown/);
  await expect(incompleteMobileBudgetSummary.getByRole("progressbar", { name: "Budget used", exact: true })).toHaveCount(0);
  await captureIssue36(mobile, "categories-budget-incomplete-summary-mobile.png", false);
  await mobile.locator(".cat-row").filter({ has: mobile.locator(".cat-row-name", { hasText: expenseName }) }).click();
  const incompleteMobileDrawer = mobile.getByRole("dialog", { name: expenseName, exact: true });
  await expect(incompleteMobileDrawer).toBeVisible();
  await expect(incompleteMobileDrawer.getByText("No % or remaining shown", { exact: true })).toBeVisible();
  await incompleteMobileDrawer.locator(".cat-budget-toggle").scrollIntoViewIfNeeded();
  await captureIssue36(mobile, "categories-budget-incomplete-mobile.png", false);
  const incompleteMobileDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(incompleteMobileDimensions.scrollWidth <= incompleteMobileDimensions.viewportWidth, `incomplete budget mobile layout overflows by ${incompleteMobileDimensions.scrollWidth - incompleteMobileDimensions.viewportWidth}px`);
  await mobileContext.close();
});

test("automatic snapshot resolution racing with voiding cannot append after void completion", async ({ request }) => {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "authenticated local browser session cookie must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Synthetic FX race account ${randomUUID()}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: today,
    include_in_assets: true,
  }]);
  const [category] = await apiJson(request, "/rest/v1/categories", token, [{
    user_id: OWNER_ID,
    kind: "income",
    name: `Synthetic FX void race ${randomUUID()}`,
  }]);
  assert.ok(category?.id, "synthetic FX category must be created");

  const transactionId = await postSyntheticTransaction(request, token, {
    categoryId: category.id,
    kind: "income",
    amount: "1.00",
    currency: "USD",
    occurredOn: today,
    merchant: "Synthetic FX void race",
  });
  const originalSnapshot = automaticSnapshot(transactionId, today, "150.25");
  const originalSnapshotId = await apiJson(
    request,
    "/rest/v1/rpc/record_transaction_reporting_fx_snapshot",
    token,
    originalSnapshot,
  );

  const concurrentResolution = {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "unresolved",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: null,
    p_provider_metadata: { failure: "concurrent_void_race" },
    p_resolution_reason: "Synthetic concurrent resolver attempt.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  };
  const rpcHeaders = {
    apikey: PUBLISHABLE_KEY,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const [resolutionResponse, voidResponse] = await Promise.all([
    request.fetch(`${SUPABASE_URL}/rest/v1/rpc/record_transaction_reporting_fx_snapshot`, {
      method: "POST",
      headers: rpcHeaders,
      data: concurrentResolution,
    }),
    request.fetch(`${SUPABASE_URL}/rest/v1/rpc/void_transaction`, {
      method: "POST",
      headers: rpcHeaders,
      data: { p_transaction_id: transactionId, p_reason: "Synthetic concurrent FX void." },
    }),
  ]);
  const resolutionBody = await resolutionResponse.json().catch(() => null);
  const voidBody = await voidResponse.json().catch(() => null);

  const [transactionRows, revisions] = await Promise.all([
    apiJson(request, `/rest/v1/transactions?select=status,voided_at&id=eq.${transactionId}`, token),
    listFxRevisions(request, token, transactionId),
  ]);
  console.log("FX void race reproduction:", JSON.stringify({
    transactionId,
    resolution: { status: resolutionResponse.status(), ok: resolutionResponse.ok(), body: resolutionBody },
    void: { status: voidResponse.status(), ok: voidResponse.ok(), body: voidBody },
    transaction: transactionRows[0],
    revisions: revisions.map(({ revision, created_at }) => ({ revision, created_at })),
    stringComparisons: revisions.map((revision) => ({
      createdAt: revision.created_at,
      voidedAt: transactionRows[0]?.voided_at,
      lexicalLe: revision.created_at <= transactionRows[0]?.voided_at,
    })),
  }));
  assert.ok(voidResponse.ok(), `void RPC failed: ${JSON.stringify(voidBody)}`);
  assert.equal(voidBody, transactionId);
  if (!resolutionResponse.ok()) assert.equal(resolutionBody?.code, "23514");
  assert.equal(transactionRows[0]?.status, "voided");
  assert.equal(revisions.length, resolutionResponse.ok() ? 2 : 1);
  const firstMicrosecond = "2026-12-13T23:05:12.123456+00:00";
  const nextMicrosecond = "2026-12-13T23:05:12.123457+00:00";
  assert.equal(Date.parse(firstMicrosecond), Date.parse(nextMicrosecond), "Date.parse discards PostgreSQL microsecond precision");
  assert.ok(timestampEpochMicros(firstMicrosecond) < timestampEpochMicros(nextMicrosecond));
  assert.ok(pgTimestampLe(firstMicrosecond, nextMicrosecond), "PostgreSQL compares the same values at microsecond precision");
  assert.ok(
    revisions.every((revision) =>
      timestampEpochMicros(revision.created_at) <= timestampEpochMicros(transactionRows[0].voided_at)
      && pgTimestampLe(revision.created_at, transactionRows[0].voided_at)),
    "no FX revision may be created after the void has completed",
  );
  assert.equal(
    await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, originalSnapshot),
    originalSnapshotId,
    "an identical pre-void idempotent replay still returns its original snapshot",
  );
  assert.equal((await listFxRevisions(request, token, transactionId)).length, revisions.length);

  async function createFixture(label) {
    const id = await postSyntheticTransaction(request, token, {
      categoryId: category.id,
      kind: "income",
      amount: "1.00",
      currency: "USD",
      occurredOn: today,
      merchant: `Synthetic ${label} ${randomUUID()}`,
    });
    const initialRequest = automaticSnapshot(id, today, "150.25");
    const initialId = await apiJson(
      request,
      "/rest/v1/rpc/record_transaction_reporting_fx_snapshot",
      token,
      initialRequest,
    );
    return { id, initialRequest, initialId };
  }

  const unresolvedSql = (id) => `SELECT public.record_transaction_reporting_fx_snapshot(
    '${id}'::uuid, '${randomUUID()}'::uuid, 'unresolved', NULL, 'unresolved',
    'frankfurter', NULL, NULL, '{"failure":"deterministic_lock_order"}'::jsonb,
    'Synthetic deterministic concurrent resolver attempt.', '[]'::jsonb, NULL, NULL
  );`;
  const voidSql = (id) => `SELECT public.void_transaction('${id}'::uuid, 'Synthetic deterministic concurrent void.');`;
  const waitForRowLock = (id, appName) => {
    const holder = startPsqlSession(`${appName}_holder`, OWNER_ID);
    holder.send(`${holder.authenticate}BEGIN;\nSELECT id FROM public.transactions WHERE id = '${id}' FOR UPDATE;\nSET ROLE authenticated;\n\\echo FX44_ROW_LOCKED\n`);
    return holder.waitForText("FX44_ROW_LOCKED").then(() => holder);
  };
  const runBlockedPsql = async (appName, sql) => {
    const session = startPsqlSession(appName, OWNER_ID);
    session.send(`${session.authenticate}SET ROLE authenticated;\n${sql}\n`);
    session.end();
    await waitForPostgresLock(appName);
    return session;
  };

  const resolutionFirst = await createFixture("resolution first");
  const resolutionFirstApp = `fx44_${randomUUID().replaceAll("-", "").slice(0, 20)}_void`;
  const resolutionFirstHolder = await waitForRowLock(resolutionFirst.id, `${resolutionFirstApp}_lock`);
  let resolutionFirstVoidResult;
  try {
    const voidSession = await runBlockedPsql(resolutionFirstApp, voidSql(resolutionFirst.id));
    resolutionFirstHolder.send(`${unresolvedSql(resolutionFirst.id)}\n\\echo FX44_RESOLUTION_DONE\n`);
    await resolutionFirstHolder.waitForText("FX44_RESOLUTION_DONE");
    resolutionFirstHolder.end("COMMIT;\n");
    const [holderResult, voidResult] = await Promise.all([resolutionFirstHolder.exit(), voidSession.exit()]);
    resolutionFirstVoidResult = voidResult;
    assert.equal(holderResult.code, 0, holderResult.stderr);
    assert.equal(voidResult.code, 0, voidResult.stderr);
    assert.match(voidResult.stdout, new RegExp(resolutionFirst.id, "i"));
  } finally {
    if (resolutionFirstHolder.child.exitCode === null) {
      resolutionFirstHolder.end("ROLLBACK;\n");
      await resolutionFirstHolder.exit();
    }
  }
  const [resolutionFirstRows, resolutionFirstRevisions] = await Promise.all([
    apiJson(request, `/rest/v1/transactions?select=status,voided_at&id=eq.${resolutionFirst.id}`, token),
    listFxRevisions(request, token, resolutionFirst.id),
  ]);
  console.log("FX deterministic resolution-first:", JSON.stringify({
    resolver: { status: 0, output: resolutionFirstHolder.stdout },
    void: { status: resolutionFirstVoidResult.code, output: resolutionFirstVoidResult.stdout, error: resolutionFirstVoidResult.stderr },
    transaction: resolutionFirstRows[0],
    revisions: resolutionFirstRevisions.map(({ revision, created_at }) => ({ revision, created_at })),
  }));
  assert.equal(resolutionFirstRows[0]?.status, "voided");
  assert.equal(resolutionFirstRevisions.length, 2, "resolution-first appends revision 2 before voiding");
  assert.ok(resolutionFirstRevisions.every((revision) =>
    timestampEpochMicros(revision.created_at) <= timestampEpochMicros(resolutionFirstRows[0].voided_at)
    && pgTimestampLe(revision.created_at, resolutionFirstRows[0].voided_at)));
  assert.equal(
    await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, resolutionFirst.initialRequest),
    resolutionFirst.initialId,
    "resolution-first idempotent replay returns the original snapshot",
  );
  const resolutionFirstPostVoidResponse = await request.fetch(`${SUPABASE_URL}/rest/v1/rpc/record_transaction_reporting_fx_snapshot`, {
    method: "POST",
    headers: rpcHeaders,
    data: { ...concurrentResolution, p_transaction_id: resolutionFirst.id, p_idempotency_key: randomUUID() },
  });
  const resolutionFirstPostVoidBody = await resolutionFirstPostVoidResponse.json().catch(() => null);
  assert.equal(resolutionFirstPostVoidResponse.status(), 400);
  assert.equal(resolutionFirstPostVoidBody?.code, "23514");
  assert.equal((await listFxRevisions(request, token, resolutionFirst.id)).length, 2);

  const voidFirst = await createFixture("void first");
  const voidFirstApp = `fx44_${randomUUID().replaceAll("-", "").slice(0, 20)}_resolver`;
  const voidFirstHolder = await waitForRowLock(voidFirst.id, `${voidFirstApp}_lock`);
  let voidFirstResolverResult;
  try {
    voidFirstHolder.send(`${voidSql(voidFirst.id)}\n\\echo FX44_VOID_DONE\n`);
    await voidFirstHolder.waitForText("FX44_VOID_DONE");
    const resolverSession = await runBlockedPsql(voidFirstApp, unresolvedSql(voidFirst.id));
    voidFirstHolder.end("COMMIT;\n");
    const [holderResult, resolverResult] = await Promise.all([voidFirstHolder.exit(), resolverSession.exit()]);
    voidFirstResolverResult = resolverResult;
    assert.equal(holderResult.code, 0, holderResult.stderr);
    assert.notEqual(resolverResult.code, 0, resolverResult.stdout);
    assert.match(resolverResult.stderr, /23514/);
  } finally {
    if (voidFirstHolder.child.exitCode === null) {
      voidFirstHolder.end("ROLLBACK;\n");
      await voidFirstHolder.exit();
    }
  }
  const [voidFirstRows, voidFirstRevisions] = await Promise.all([
    apiJson(request, `/rest/v1/transactions?select=status,voided_at&id=eq.${voidFirst.id}`, token),
    listFxRevisions(request, token, voidFirst.id),
  ]);
  console.log("FX deterministic void-first:", JSON.stringify({
    void: { status: 0, output: voidFirstHolder.stdout },
    resolver: { status: voidFirstResolverResult.code, output: voidFirstResolverResult.stdout, error: voidFirstResolverResult.stderr },
    transaction: voidFirstRows[0],
    revisions: voidFirstRevisions.map(({ revision, created_at }) => ({ revision, created_at })),
  }));
  assert.equal(voidFirstRows[0]?.status, "voided");
  assert.equal(voidFirstRevisions.length, 1, "void-first rejects the blocked resolver without appending");
  assert.ok(pgTimestampLe(voidFirstRevisions[0].created_at, voidFirstRows[0].voided_at));
  const voidFirstPostVoidResponse = await request.fetch(`${SUPABASE_URL}/rest/v1/rpc/record_transaction_reporting_fx_snapshot`, {
    method: "POST",
    headers: rpcHeaders,
    data: { ...concurrentResolution, p_transaction_id: voidFirst.id, p_idempotency_key: randomUUID() },
  });
  const voidFirstPostVoidBody = await voidFirstPostVoidResponse.json().catch(() => null);
  assert.equal(voidFirstPostVoidResponse.status(), 400);
  assert.equal(voidFirstPostVoidBody?.code, "23514");
  assert.equal((await listFxRevisions(request, token, voidFirst.id)).length, 1);
});
