import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { chooseAccount } from "./account-chooser.mjs";
import { waitForHydration } from "./hydration.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "artifacts/issue-35");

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

function dayInMonth(monthStart, day = 8) {
  return `${monthStart.slice(0, 7)}-${String(day).padStart(2, "0")}`;
}

async function apiJson(request, pathName, token, body) {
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
  await page.screenshot({ path: path.join(ARTIFACTS, filename.replace(/\.png$/, "-viewport.png")) });
  await page.screenshot({ fullPage: true, path: path.join(ARTIFACTS, filename) });
}
async function captureReview(page, filename) {
  const outputDirectory = path.resolve(process.cwd(), "artifacts/issue-40");
  await mkdir(outputDirectory, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(outputDirectory, `${filename}-viewport.png`) });
  await page.screenshot({ fullPage: true, path: path.join(outputDirectory, `${filename}-full.png`) });
}

// The daily running-totals table is a <details> whose summary toggles it: open it only when it is closed, so the
// assertions below read visible content and a second click never closes it again.
async function openDailyRunningTotals(chart) {
  const details = chart.locator("details").filter({ hasText: "Read daily running totals" });
  if (!(await details.evaluate((element) => element.open))) await details.locator("summary").click();
  await expect(details).toHaveJSProperty("open", true);
}

// Every visible money value on the Dashboard must fit: it sits inside its own box, inside the viewport and inside each
// clipping ancestor. Visually hidden text (sr-only, such as the chart tables) is not displayed and is skipped. Ancestors
// without a box (display: contents, as AmountVisibilityRoot renders) cannot clip and are skipped. Returns the count of
// amounts checked so the caller can require that the check ran at all.
async function assertDashboardAmountsFit(page, label) {
  const { checked, problems } = await page.evaluate(() => {
    const money = /[¥₫$]\s?\d/;
    const problems = [];
    let checked = 0;
    const viewportWidth = document.documentElement.clientWidth;
    const hasBox = (element) => getComputedStyle(element).display !== "contents" && element.getClientRects().length > 0;
    for (const element of document.querySelectorAll("main *")) {
      if (element.children.length > 0 || !money.test(element.textContent ?? "")) continue;
      if (element.closest(".sr-only") !== null) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue; // not rendered, e.g. inside a closed disclosure
      checked += 1;
      const text = element.textContent.trim();
      if (rect.left < -0.5 || rect.right > viewportWidth + 0.5) {
        problems.push(`"${text}" extends past the viewport`);
        continue;
      }
      if (element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1) {
        problems.push(`"${text}" overflows its own box`);
        continue;
      }
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        if (!hasBox(ancestor)) continue;
        const style = getComputedStyle(ancestor);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const box = ancestor.getBoundingClientRect();
        if (rect.left < box.left - 0.5 || rect.right > box.right + 0.5) {
          problems.push(`"${text}" is clipped by its ${ancestor.tagName.toLowerCase()}`);
          break;
        }
      }
    }
    return { checked, problems };
  });
  assert.ok(checked > 0, `${label}: no visible amounts were checked`);
  assert.deepEqual(problems, [], `${label}: amounts clipped or overflowing (${checked} checked)`);
}

async function createAccount(page, { name, kind, currency = "JPY", balance, openingDate }) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption(kind);
  await page.getByLabel("Currency code").selectOption(currency);
  await page.getByLabel("Opening balance").fill(balance);
  await page.getByLabel("Opening effective date").fill(openingDate);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}

async function createCategory(page, { name, kind = "expense" }) {
    // The type comes from the active tab (#200): an income category is added from the Income tab.
  await page.goto(kind === "income" ? "/categories?tab=income&create=category" : "/categories?create=category");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

async function createPaymentMethod(page, { name, accountName, currency }) {
  await page.goto("/settings");
  const drawer = await openAddPaymentMethod(page);
  await drawer.getByLabel("Method type").selectOption("debit_card");
  await drawer.getByLabel("Method name").fill(name);
  await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · ${currency}` });
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
}

async function createTransaction(page, { kind, amount, category, method, merchant, date }) {
  await page.goto(`/transactions?create=${kind}`);
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await page.getByLabel("Transaction date").fill(date);
  await page.getByLabel("Category").selectOption({ label: category });
  const methodRows = {
    "Everyday debit": { name: "Everyday account", detail: "Everyday debit · Debit card" },
    "Travel debit": { name: "Travel wallet", detail: "Travel debit · Debit card" },
  };
  await chooseAccount(page, "Payment method and account", methodRows[method]);
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("created");
}

function categoryRow(page, name) {
  return page.locator(".cat-row").filter({ has: page.locator(".cat-row-name", { hasText: name }) });
}

async function createBudget(page, { categoryId, month, name, limit }) {
  await page.goto(`/categories?month=${month.slice(0, 7)}&selected=${categoryId}`);
  const drawer = page.getByRole("dialog", { name, exact: true });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Set budget", exact: true }).click();
  await drawer.getByLabel("Monthly limit · JPY").fill(limit);
  await drawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(drawer.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(drawer.getByLabel("Monthly limit · JPY")).toHaveValue(Number(limit).toLocaleString("en-US"));
}

async function postUnavailableFxExpense(request, token, { categoryId, occurredOn }) {
  const transactionId = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: "46.80",
    p_currency_code: "USD",
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: "Dinner while travelling",
    p_note: "Synthetic local Dashboard visual fixture.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "unavailable",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: new Date().toISOString(),
    p_provider_metadata: { fixture: "unavailable_fx" },
    p_resolution_reason: "No synthetic historical quote was supplied for this visual fixture.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
}

// Net worth notes (#106): the open box must sit inside the viewport with no sideways scroll, and the title must not be
// covered by the period buttons at 320px. Opens the box by click (pinned) so the measurement does not depend on hover.
async function assertNotesBoxFits(page, card, width, label) {
  const button = card.getByRole("button", { name: "Net worth notes" });
  await waitForHydration(button);
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  const panel = page.locator(`[id="${await button.getAttribute("aria-controls")}"]`);
  await expect(panel).toBeVisible();
  const panelBox = await panel.boundingBox();
  assert.ok(panelBox && panelBox.x >= 0 && panelBox.x + panelBox.width <= width, `the notes box fits inside ${width}px ${label} (x ${panelBox?.x}, right ${panelBox ? panelBox.x + panelBox.width : "?"})`);
  const dimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `the notes box open at ${width}px ${label} overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
}

async function assertTitleNotCovered(card) {
  const heading = card.getByRole("heading", { name: "Estimated net worth", exact: true });
  const period = card.getByRole("group", { name: "Estimated net worth period" });
  await expect(heading).toBeVisible();
  const [headingRect, periodRect] = await Promise.all([heading.boundingBox(), period.boundingBox()]);
  assert.ok(headingRect && periodRect);
  const covered = headingRect.x < periodRect.x + periodRect.width && periodRect.x < headingRect.x + headingRect.width
    && headingRect.y < periodRect.y + periodRect.height && periodRect.y < headingRect.y + headingRect.height;
  assert.equal(covered, false, "the Estimated net worth title is not covered by the period buttons");
}

// Runs first in this file, while the owner has no accounts: the empty-state card keeps the ⚠ button beside the title.
test("the Estimated net worth notes box fits an account-less Dashboard at 390 and 320px", async ({ page }) => {
  for (const [width, height] of [[390, 844], [320, 740]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
    await expect(card.getByText("No accounts are included in net worth.", { exact: false })).toBeVisible();
    await assertNotesBoxFits(page, card, width, "account-less");
    // No period buttons in this state, so the title only has to stay visible.
    await expect(card.getByRole("heading", { name: "Estimated net worth", exact: true })).toBeVisible();
  }
});

test("Dashboard hierarchy and financial states render with local synthetic fixtures", async ({ page, browser, request }) => {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  const currentMonth = `${today.slice(0, 7)}-01`;
  // Rows of the current month are never dated after today, so the totals hold on every day of the month.
  const soFar = (day) => {
    const date = dayInMonth(currentMonth, day);
    return date > today ? today : date;
  };
  const openingDate = shiftMonthStart(currentMonth, -8);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
  await expect(page.getByText(/No posted activity yet\./)).toBeVisible();
  await capture(page, "dashboard-empty-desktop.png");
  await captureReview(page, "dashboard-empty-desktop");

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/");
  await expect(mobile.getByText(/No posted activity yet\./)).toBeVisible();
  await capture(mobile, "dashboard-empty-mobile.png");
  await captureReview(mobile, "dashboard-empty-mobile");

  await createAccount(page, { name: "Everyday account", kind: "bank", balance: "12345678", openingDate });
  await createAccount(page, { name: "Travel wallet", kind: "cash", currency: "USD", balance: "2500.00", openingDate });
  await createAccount(page, { name: "VND wallet", kind: "cash", currency: "VND", balance: "30000000", openingDate });
  const longInvestmentAccountName = "Brokerage ledger for long-term retirement investments";
  await createAccount(page, { name: longInvestmentAccountName, kind: "investment", balance: "800000", openingDate });

  const longCategoryName = "Household essentials and seasonal home maintenance";
  for (const name of ["Food", "Housing", "Transport", "Health", "Travel", longCategoryName]) await createCategory(page, { name });
  await createCategory(page, { name: "Salary", kind: "income" });
  await createPaymentMethod(page, { name: "Everyday debit", accountName: "Everyday account", currency: "JPY" });
  await createPaymentMethod(page, { name: "Travel debit", accountName: "Travel wallet", currency: "USD" });

  const october = shiftMonthStart(currentMonth, -2);
  const november = shiftMonthStart(currentMonth, -1);
  const transactions = [
    { kind: "income", amount: "420000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(october, 5) },
    { kind: "expense", amount: "132000", category: "Housing", method: "Everyday debit", merchant: "Apartment rent", date: dayInMonth(october, 2) },
    { kind: "income", amount: "420000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(november, 5) },
    { kind: "expense", amount: "18400", category: "Food", method: "Everyday debit", merchant: "Neighbourhood grocer", date: dayInMonth(november, 8) },
    { kind: "expense", amount: "132000", category: "Housing", method: "Everyday debit", merchant: "Apartment rent", date: soFar(2) },
    { kind: "income", amount: "425000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: soFar(3) },
    { kind: "expense", amount: "22460", category: "Food", method: "Everyday debit", merchant: "Market and groceries", date: soFar(5) },
    { kind: "expense", amount: "9800", category: "Transport", method: "Everyday debit", merchant: "Rail pass", date: soFar(7) },
    { kind: "expense", amount: "14200", category: "Health", method: "Everyday debit", merchant: "Clinic visit", date: soFar(9) },
    { kind: "expense", amount: "385000", category: longCategoryName, method: "Everyday debit", merchant: "Large appliance and apartment maintenance payment", date: soFar(10) },
  ];
  for (const transaction of transactions) await createTransaction(page, transaction);

  const categoryRows = await apiJson(request, "/rest/v1/categories?select=id,name,kind", token);
  for (const [name, limit] of [["Food", "60000"], ["Housing", "140000"], ["Transport", "20000"], ["Health", "15000"], ["Travel", "30000"], [longCategoryName, "450000"]]) {
    const category = categoryRows.find((row) => row.name === name && row.kind === "expense");
    assert.ok(category, `synthetic category ${name} must exist`);
    await createBudget(page, { categoryId: category.id, month: currentMonth, name, limit });
  }

  await page.goto("/");
  // Fully tracked, JPY-only current month with no comparison: the Monthly summary has no Details to show.
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("Details", { exact: true })).toHaveCount(0);
  const dashboardCategoryPreview = page.getByRole("region", { name: "Spending by category" });
  // R1.2 mockup header: the Spending card shows the period tag and no Manage categories link (Categories stays in the nav).
  await expect(dashboardCategoryPreview.getByRole("link", { name: "Manage categories" })).toHaveCount(0);
  await expect(dashboardCategoryPreview.locator("input, select, button")).toHaveCount(0);
  const trackedAssets = page.getByRole("region", { name: "Estimated net worth" });
  // No rates are cached in this fixture: USD and VND are excluded from the total, with their amounts stated.
  await expect(trackedAssets).toContainText("Excludes $2,500.00, ₫30,000,000 · rate missing");
  const accountsRegion = page.getByRole("region", { name: "Accounts" });
  // The investment account has no value yet: it is in the Investments group, counted in no figure (#108).
  await expect(accountsRegion.getByText("Investments · 1 account · 1 no value", { exact: true })).toBeVisible();
  // Accounts table (#69): Bank and Cash groups are disclosures; the USD and VND wallets have no rate, so Cash lists them as excluded.
  await expect(accountsRegion.getByText("Bank · 1 account", { exact: true })).toBeVisible();
  const cashGroup = accountsRegion.locator("details").filter({ hasText: "Cash · 2 accounts · 2 excluded" });
  await expect(cashGroup).toBeVisible();
  await expect(cashGroup).not.toHaveJSProperty("open", true);
  await cashGroup.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(cashGroup).toHaveJSProperty("open", true);
  const travelRow = cashGroup.locator("li").filter({ hasText: "Travel wallet" });
  await expect(travelRow).toContainText("$2,500.00");
  await expect(travelRow).toContainText("—");
  await expect(accountsRegion).toContainText("Estimated net worth");
  const categoryPreview = page.getByRole("region", { name: "Spending by category" });
  await expect(categoryPreview.locator("ul > li")).toHaveCount(5);
  // The legend names each category; it is not a link (the mockup legend highlights, it does not navigate).
  await expect(categoryPreview.getByText(longCategoryName, { exact: true })).toBeVisible();
  const budgetProgress = page.getByRole("region", { name: "Budget progress" });
  // Budget progress shows the three budgets with the highest share used; the other budgets stay on Categories.
  await expect(budgetProgress.locator("ul > li")).toHaveCount(3);
  const summary = page.getByRole("region", { name: "Monthly summary" });
  await expect(summary.getByText(/rates? missing/)).toHaveCount(0);
  const chart = page.getByRole("region", { name: "Cash flow" });
  await expect(chart.getByRole("group", { name: /Daily cash flow/ })).toBeVisible();
  const monthTotals = chart.locator("dl");
  await expect(monthTotals.getByText("¥425,000", { exact: true })).toBeVisible();
  await expect(monthTotals.getByText("¥563,460", { exact: true })).toBeVisible();
  // The table is the text alternative to the chart: its last row is today's running totals, which equal the month.
  await openDailyRunningTotals(chart);
  const todayRow = chart.locator("tr", { hasText: "· today" });
  await expect(todayRow).toHaveCount(1);
  await expect(todayRow).toContainText("¥425,000");
  await expect(todayRow).toContainText("¥563,460");
  // Measured in one pass: separate boundingBox calls can straddle a smooth scroll started by an earlier focus step.
  const [summaryBox, spendingBox, chartBox, assetsBox, allowanceBox] = await page.evaluate(() => ["monthly-summary-title", "category-spending-title", "cash-flow-title", "tracked-assets-title", "daily-allowance-title"].map((id) => {
    const rect = document.querySelector(`[aria-labelledby="${id}"]`).getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }));
  assert.ok(assetsBox.x < summaryBox.x, "tracked assets sit in the left desktop column beside the monthly summary");
  // The Daily allowance card (#279) sits on top of the monthly summary; together they are as tall as tracked assets.
  assert.ok(Math.abs(assetsBox.y - allowanceBox.y) <= 1 && Math.abs(allowanceBox.x - summaryBox.x) <= 1, "tracked assets and the daily allowance start the first row");
  assert.ok(Math.abs(summaryBox.y - (allowanceBox.y + allowanceBox.height + 16)) <= 1, "monthly summary is right under the daily allowance");
  assert.ok(Math.abs(assetsBox.y + assetsBox.height - (summaryBox.y + summaryBox.height)) <= 1, "both columns of the first row end together");
  assert.ok(chartBox.y >= Math.max(assetsBox.y + assetsBox.height, summaryBox.y + summaryBox.height) - 1, "the cash flow card starts below the first row");
  assert.ok(spendingBox.x > chartBox.x, "spending by category sits beside the cash flow card");
  const readingOrder = await page.evaluate(() => [
    '[aria-labelledby="tracked-assets-title"]',
    '[aria-labelledby="daily-allowance-title"]',
    '[aria-labelledby="monthly-summary-title"]',
    '[aria-labelledby="cash-flow-title"]',
    '[aria-labelledby="category-spending-title"]',
    '[aria-labelledby="recent-activity-title"]',
    '[aria-labelledby="budget-progress-title"]',
    '[aria-labelledby="accounts-title"]',
  ].map((selector) => [...document.querySelectorAll("body *")].indexOf(document.querySelector(selector))));
  assert.deepEqual(readingOrder, [...readingOrder].sort((a, b) => a - b), "DOM order follows the visual reading order");
  await expect(page.getByText("Large appliance and apartment maintenance payment", { exact: true })).toBeVisible();
  await capture(page, "dashboard-populated-desktop.png");
  await captureReview(page, "dashboard-populated-desktop");
  // Hidden amounts (R1.2, #68): with the eye toggle hidden, the month cards show no amounts or percentages.
  await waitForHydration(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Hide amounts" }));
  await page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Hide amounts" }).click();
  for (const name of ["Spending by category", "Budget progress", "Recent activity", "Cash flow", "Accounts"]) {
    const card = page.getByRole("region", { name, exact: true });
    await expect(card.getByText("Amount hidden").first()).toBeAttached();
    assert.doesNotMatch(await card.innerText(), /[¥₫$]\s?\d|\d%/, `${name} shows no amount while hidden`);
  }
  // Cash flow: the month totals, the axis labels, the open daily table and the keyboard readout hold no amounts either.
  const cashFlow = page.getByRole("region", { name: "Cash flow", exact: true });
  const cashFlowGroup = cashFlow.getByRole("group", { name: /Daily cash flow/ });
  await expect(cashFlow.locator("dl")).not.toContainText("¥");
  await openDailyRunningTotals(cashFlow);
  await expect(cashFlow.locator("tbody tr").first()).toContainText("Amount hidden");
  await cashFlowGroup.focus();
  await expect(cashFlow.locator("[aria-live=polite]")).toContainText("to date");
  assert.doesNotMatch(await cashFlow.innerText(), /[¥₫$]\s?\d|\d%/, "Cash flow shows no amount while hidden, including the readout");
  assert.doesNotMatch(await cashFlow.locator("tbody").innerText(), /[¥₫$]\s?\d/, "the daily table holds no amounts while hidden");
  await cashFlowGroup.blur();
  // The budget bars keep their role but expose no share while hidden; the shown state keeps aria-valuenow.
  const budgetBars = page.getByRole("region", { name: "Budget progress", exact: true }).getByRole("progressbar");
  await expect(budgetBars.first()).toHaveAttribute("aria-valuetext", "Amount hidden");
  await expect(budgetBars.first()).not.toHaveAttribute("aria-valuenow", /.*/);
  await page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" }).click();
  await expect(page.getByRole("region", { name: "Budget progress", exact: true })).toContainText("¥");
  await expect(budgetBars.first()).toHaveAttribute("aria-valuenow", /^\d+$/);
  await expect(budgetBars.first()).not.toHaveAttribute("aria-valuetext", /.*/);
  await mobile.goto("/");
  await expect(mobile.getByRole("heading", { name: "Monthly summary", exact: true })).toBeVisible();
  await expect(mobile.getByRole("heading", { name: "Estimated net worth" })).toBeVisible();
  const mobileSummary = mobile.getByRole("region", { name: "Monthly summary" });
  const mobileExpenses = mobileSummary.getByText("¥563,460", { exact: true });
  const mobileIncome = mobileSummary.getByText("¥425,000", { exact: true });
  await expect(mobileExpenses).toBeVisible();
  await expect(mobileIncome).toBeVisible();
  const [mobileSummaryBox, mobileAssetsBox] = await Promise.all([
    mobileSummary.boundingBox(),
    mobile.getByRole("region", { name: "Estimated net worth" }).boundingBox(),
  ]);
  assert.ok(mobileSummaryBox && mobileAssetsBox);
  assert.ok(mobileAssetsBox.y + mobileAssetsBox.height <= mobileSummaryBox.y + 1, "on mobile the cards stack with tracked assets first");
  await expect(mobile.getByText(longCategoryName, { exact: true }).first()).toBeVisible();
  await expect(mobile.getByText("Large appliance and apartment maintenance payment", { exact: true })).toBeVisible();
  const mobileAssets = mobile.getByRole("region", { name: "Estimated net worth" });
  const largeBalance = mobileAssets.getByTestId("tracked-assets-total");
  await expect(largeBalance).toHaveText("¥12,896,818");
  const longInvestmentLink = mobile.getByRole("link", { name: longInvestmentAccountName, exact: true });
  await expect(largeBalance).toBeVisible();
  await expect(longInvestmentLink).toBeVisible();
  const [balanceBox, investmentBox] = await Promise.all([largeBalance.boundingBox(), longInvestmentLink.boundingBox()]);
  assert.ok(balanceBox && investmentBox);
  assert.ok(balanceBox.x >= 0 && balanceBox.x + balanceBox.width <= 390, "large native-currency balance fits mobile width");
  assert.ok(investmentBox.x >= 0 && investmentBox.x + investmentBox.width <= 390, "long investment ledger name fits mobile width");
  const populatedDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(populatedDimensions.scrollWidth <= populatedDimensions.viewportWidth, `populated mobile Dashboard overflows by ${populatedDimensions.scrollWidth - populatedDimensions.viewportWidth}px`);
  await capture(mobile, "dashboard-populated-mobile.png");
  await captureReview(mobile, "dashboard-populated-mobile");
  // Hidden amounts at 390px: with the eye toggle hidden, the phone Dashboard shows no currency amount in visible text.
  await waitForHydration(mobileAssets.getByRole("button", { name: "Hide amounts" }));
  await mobileAssets.getByRole("button", { name: "Hide amounts" }).click();
  await expect(mobileAssets.getByRole("button", { name: "Show amounts" })).toBeVisible();
  assert.doesNotMatch(await mobile.locator("main").innerText(), /[¥₫$]\s?\d/, "the 390px Dashboard shows no currency amount while hidden");
  await mobileAssets.getByRole("button", { name: "Show amounts" }).click();
  await expect(largeBalance).toHaveText("¥12,896,818");

  const reviewSurfaces = [
    { name: "transactions", path: "/transactions", heading: "Transactions" },
    { name: "accounts", path: "/accounts", heading: "Accounts" },
    { name: "categories", path: `/categories?month=${currentMonth.slice(0, 7)}`, heading: "Categories" },
    { name: "settings", path: "/settings", heading: "Settings" },
  ];
  for (const surface of reviewSurfaces) {
    await page.goto(surface.path);
    await expect(page.locator("h1:visible")).toHaveText(surface.heading);
    if (surface.name === "transactions") await expect(page.locator(".tx-row").first()).toBeVisible();
    if (surface.name === "accounts") await expect(page.locator(".account-workspace-row").first()).toBeVisible();
    if (surface.name === "categories") await expect(categoryRow(page, longCategoryName)).toBeVisible();
    await captureReview(page, `${surface.name}-populated-desktop`);
    await mobile.goto(surface.path);
    await expect(mobile.locator("h1:visible")).toHaveText(surface.heading);
    if (surface.name === "transactions") {
      await expect(mobile.locator(".tx-row").first()).toBeVisible();
      const longTransaction = mobile.locator(".tx-row").filter({ hasText: "Large appliance and apartment maintenance payment" });
      await expect(longTransaction).toHaveAccessibleName(/Large appliance and apartment maintenance payment/);
    }
    if (surface.name === "categories") {
      const longCategory = categoryRow(mobile, longCategoryName);
      await expect(longCategory).toBeVisible();
      // The row's name lives on its link (the expander is a separate control, #200), so the name is checked there.
      await expect(longCategory.locator(".cat-row-open")).toHaveAccessibleName(new RegExp(longCategoryName));
    }
    if (surface.name === "accounts") {
      const investmentRow = mobile.locator(".account-workspace-row").filter({ hasText: longInvestmentAccountName });
      const everydayRow = mobile.locator(".account-workspace-row").filter({ hasText: "Everyday account" });
      await expect(investmentRow).toBeVisible();
      await expect(everydayRow.locator(".account-workspace-row-balance")).toContainText("¥");
      const [investmentNameBox, nativeBalanceBox] = await Promise.all([
        investmentRow.locator(".account-workspace-row-name").boundingBox(),
        everydayRow.locator(".account-workspace-row-balance").boundingBox(),
      ]);
      assert.ok(investmentNameBox && investmentNameBox.x >= 0 && investmentNameBox.x + investmentNameBox.width <= 390, "long account names fit the mobile list");
      assert.ok(nativeBalanceBox && nativeBalanceBox.x >= 0 && nativeBalanceBox.x + nativeBalanceBox.width <= 390, "large native-currency amounts fit the mobile list");
    }
    await captureReview(mobile, `${surface.name}-populated-mobile`);
  }
  await page.goto("/");
  await mobile.goto("/");


  const travel = categoryRows.find((row) => row.name === "Travel" && row.kind === "expense");
  assert.ok(travel);
  await postUnavailableFxExpense(request, token, { categoryId: travel.id, occurredOn: today });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("1 rate missing", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText(/Net cash flow · so far · incomplete/)).toBeVisible();
  // Travel is budgeted, so its unresolved USD expense makes the Budget progress footnote incomplete.
  const budgetFootnote = "Rate missing for 1 transaction in budgeted categories."; // #195 (P-029): was "Incomplete · a rate is missing…"
  await expect(page.getByRole("region", { name: "Budget progress", exact: true }).getByText(budgetFootnote, { exact: true })).toBeVisible();
  await page.getByRole("region", { name: "Monthly summary" }).getByText("Details", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Monthly summary" })).toContainText("in USD");
  await expect(page.getByText("No rate available · no eligible historical rate", { exact: true })).toBeVisible();
  await capture(page, "dashboard-incomplete-fx-desktop.png");
  await captureReview(page, "dashboard-incomplete-fx-desktop");
  await mobile.goto("/");
  await expect(mobile.getByRole("region", { name: "Monthly summary" }).getByText("1 rate missing", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("region", { name: "Budget progress", exact: true }).getByText("Rate missing for 1 transaction in budgeted categories.", { exact: true })).toBeVisible();
  // Phones keep a short marker on the unresolved row (visible and announced) and hide the full JPY note.
  const mobileRecent = mobile.getByRole("region", { name: "Recent activity" });
  await expect(mobileRecent.getByText(/· No rate available$/)).toBeVisible(); // #195 (P-029): this row has no rate available; was "· rate missing"
  await expect(mobileRecent.getByText("No rate available · no eligible historical rate", { exact: true })).toBeHidden();
  await capture(mobile, "dashboard-incomplete-fx-mobile.png");
  await captureReview(mobile, "dashboard-incomplete-fx-mobile");

  await page.goto("/?month=2010-01");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await capture(page, "dashboard-insufficient-history-desktop.png");
  await captureReview(page, "dashboard-insufficient-history-desktop");
  await mobile.goto("/?month=2010-01");
  await expect(mobile.getByRole("region", { name: "Monthly summary" }).getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("region", { name: "Estimated net worth" })).toContainText("¥12,896,818");
  await capture(mobile, "dashboard-insufficient-history-mobile.png");
  await captureReview(mobile, "dashboard-insufficient-history-mobile");

  const dimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `mobile Dashboard overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);

  const responsiveSurfaces = [
    { path: "/", heading: "Dashboard" },
    { path: "/transactions", heading: "Transactions" },
    { path: "/accounts", heading: "Accounts" },
    { path: `/categories?month=${currentMonth.slice(0, 7)}`, heading: "Categories" },
    { path: "/settings", heading: "Settings" },
  ];
  for (const width of [1440, 1024, 1023, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const surface of responsiveSurfaces) {
      await page.goto(surface.path);
      // The streamed page is in the document, hidden, before it replaces the loading screen; only its visible heading means it is on screen (#268).
      await expect(page.locator("h1:visible")).toHaveText(surface.heading);
      if (surface.path === "/transactions") await expect(page.locator(".tx-row").first()).toBeVisible();
      const dimensionsAtWidth = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
      assert.ok(dimensionsAtWidth.scrollWidth <= dimensionsAtWidth.viewportWidth, `${surface.path} overflows at ${width}px by ${dimensionsAtWidth.scrollWidth - dimensionsAtWidth.viewportWidth}px`);
      if (surface.path === "/") await assertDashboardAmountsFit(page, `Dashboard at ${width}px`);
      if (width === 390) {
        const mobileNav = page.locator(".mobile-nav-shell");
        if (surface.path.startsWith("/categories") || surface.path === "/transactions") {
          // The categories (#128) and Transactions (#131) pages are normal flow: the page is taller than the viewport. At the bottom of the scroll, the page's last element must clear the fixed navigation.
          const lastElement = page.locator(surface.path === "/transactions" ? ".tx-page > :last-child" : ".cat-page > :last-child");
          await expect(lastElement).toBeVisible();
          await expect(mobileNav).toBeVisible();
          await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
          const [lastBox, navBox] = await Promise.all([lastElement.boundingBox(), mobileNav.boundingBox()]);
          assert.ok(lastBox && navBox, `${surface.path} last element and navigation must have measurable bounds`);
          assert.ok(
            lastBox.y + lastBox.height <= navBox.y + 1,
            `${surface.path} last element bottom ${lastBox.y + lastBox.height} overlaps mobile navigation starting at ${navBox.y}`,
          );
        } else {
          // Accounts with no account open scrolls with the page since #135: at the bottom of the scroll its last
          // content element must clear the fixed navigation, like the other normal-flow pages above.
          const measured = page.locator(surface.path === "/accounts" ? ".account-workspace-scroll > :last-child" : ".master-detail-frame");
          if (surface.path === "/accounts") {
            await expect(measured).toBeVisible();
            await expect(mobileNav).toBeVisible();
            await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
          }
          if (await measured.isVisible() && await mobileNav.isVisible()) {
            const [measuredBox, navBox] = await Promise.all([measured.boundingBox(), mobileNav.boundingBox()]);
            assert.ok(measuredBox && navBox, `${surface.path} visible frame and navigation must have measurable bounds`);
            assert.ok(
              measuredBox.y + measuredBox.height <= navBox.y + 1,
              `${surface.path} page bottom ${measuredBox.y + measuredBox.height} overlaps mobile navigation starting at ${navBox.y}`,
            );
          }
        }
      }
    }
  }
  await mobileContext.close();
});

// Net worth notes disclosure (#106): the ⚠ box opens on desktop hover, pins on click, closes with Escape or an outside
// click, and toggles on a phone tap. Runs last in this file so its extra account cannot change earlier totals.
test("the Estimated net worth notes box opens on hover, pins on click, closes with keyboard and tap, and fits at 320px", async ({ page, browser }) => {
  const openingDate = shiftMonthStart(`${tokyoToday().slice(0, 7)}-01`, -1);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Warm the first dev-server compile of the account form so the helper's URL check does not race it.
  await page.goto("/accounts/new");
  await expect(page.getByLabel("Account name")).toBeVisible({ timeout: 120_000 });
  await createAccount(page, { name: "Notes wallet", kind: "bank", balance: "1000", openingDate });
  await page.goto("/");

  const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
  const notesButton = card.getByRole("button", { name: "Net worth notes" });
  const noteBox = page.locator(`[id="${await notesButton.getAttribute("aria-controls")}"]`);
  const noteText = noteBox.getByText("Excludes unpaid card balances.", { exact: true });
  const footer = page.getByText("Card settlements reduce cash, not spending.", { exact: true });
  await expect(footer).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Outstanding card balances are not tracked");
  await expect(noteBox).toBeHidden();
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");
  const targetBox = await notesButton.boundingBox();
  assert.ok(targetBox && targetBox.width >= 44 && targetBox.height >= 44, "the notes button is a 44px target");

  // Desktop hover: opens on hover, stays open when the pointer moves onto the box, closes when it leaves.
  await waitForHydration(notesButton);
  await notesButton.hover();
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await expect(noteText).toBeVisible();
  await noteText.hover();
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await page.getByText("Faylo private workspace", { exact: true }).hover();
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");
  await expect(noteBox).toBeHidden();

  // A click pins the box: it stays open after the pointer leaves, and a second click closes it without hover reopening it.
  await notesButton.hover();
  await notesButton.click();
  await page.getByText("Faylo private workspace", { exact: true }).hover();
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await notesButton.click();
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");
  await expect(noteBox).toBeHidden();
  // Leaving and re-entering the button is a fresh hover, so the box opens again.
  await page.getByText("Faylo private workspace", { exact: true }).hover();
  await notesButton.hover();
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await page.getByText("Faylo private workspace", { exact: true }).hover();
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");

  // Keyboard: Enter and Space open the box; Escape closes it and returns focus to the button.
  await page.mouse.move(0, 0);
  await notesButton.focus();
  await page.keyboard.press("Enter");
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");
  await expect(notesButton).toBeFocused();
  await page.keyboard.press("Space");
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");
  // Escape on a closed box leaves focus where it was.
  const eyeToggle = card.getByRole("button", { name: "Hide amounts" });
  await eyeToggle.focus();
  await page.keyboard.press("Escape");
  await expect(eyeToggle).toBeFocused();

  // An outside click closes an open box.
  await notesButton.focus();
  await page.keyboard.press("Enter");
  await expect(notesButton).toHaveAttribute("aria-expanded", "true");
  await page.getByText("Faylo private workspace", { exact: true }).click();
  await expect(notesButton).toHaveAttribute("aria-expanded", "false");

  // Phone: a tap toggles the box; touch never opens it on hover.
  const phoneContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const phone = await phoneContext.newPage();
  await phone.goto("/");
  const phoneButton = phone.getByRole("region", { name: "Estimated net worth", exact: true }).getByRole("button", { name: "Net worth notes" });
  const phoneBox = phone.locator(`[id="${await phoneButton.getAttribute("aria-controls")}"]`);
  await expect(phoneBox).toBeHidden();
  await waitForHydration(phoneButton);
  await phoneButton.tap();
  await expect(phoneButton).toHaveAttribute("aria-expanded", "true");
  await expect(phoneBox).toBeVisible();
  await phoneButton.tap();
  await expect(phoneButton).toHaveAttribute("aria-expanded", "false");
  await expect(phoneBox).toBeHidden();
  await phoneButton.tap();
  await expect(phoneButton).toHaveAttribute("aria-expanded", "true");
  await phone.getByText("Faylo private workspace", { exact: true }).tap();
  await expect(phoneButton).toHaveAttribute("aria-expanded", "false");
  await phoneContext.close();

  // Desktop: the open box is clear of the total, a click inside it keeps it open, and the period buttons still work.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const desktopButton = card.getByRole("button", { name: "Net worth notes" });
  await waitForHydration(desktopButton);
  await desktopButton.click();
  const desktopPanel = page.locator(`[id="${await desktopButton.getAttribute("aria-controls")}"]`);
  await expect(desktopPanel).toBeVisible();
  const [panelRect, totalRect] = await Promise.all([desktopPanel.boundingBox(), card.getByTestId("tracked-assets-total").boundingBox()]);
  assert.ok(panelRect && totalRect);
  const overlapsTotal = panelRect.x < totalRect.x + totalRect.width && totalRect.x < panelRect.x + panelRect.width
    && panelRect.y < totalRect.y + totalRect.height && totalRect.y < panelRect.y + panelRect.height;
  assert.equal(overlapsTotal, false, "on desktop the open notes box does not cover the total");
  await desktopPanel.getByText("Excludes unpaid card balances.", { exact: true }).click();
  await expect(desktopButton).toHaveAttribute("aria-expanded", "true");
  await card.getByRole("group", { name: "Estimated net worth period" }).getByRole("button", { name: "7D" }).click();
  await expect(card.getByRole("button", { name: "7D" })).toHaveAttribute("aria-pressed", "true");

  // Layout: the open box stays inside the viewport and the page does not scroll sideways at 1440, 440, 390 and 320px.
  for (const [width, height] of [[1440, 900], [440, 900], [390, 844], [320, 740]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await assertNotesBoxFits(page, card, width, "with accounts");
    if (width === 320) await assertTitleNotCovered(card);
  }
});
