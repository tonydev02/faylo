import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), process.env.FAYLO_BROWSER_ARTIFACTS_DIR ?? "artifacts/issue-35");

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
  const outputDirectory = path.resolve(process.cwd(), process.env.FAYLO_BROWSER_REVIEW_ARTIFACTS_DIR ?? "artifacts/issue-40");
  await mkdir(outputDirectory, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(outputDirectory, `${filename}-viewport.png`) });
  await page.screenshot({ fullPage: true, path: path.join(outputDirectory, `${filename}-full.png`) });
}
async function checkResponsiveSurface(page, surface, width) {
  await page.goto(surface.path);
  await expect(page.locator("h1")).toHaveText(surface.heading);
  if (surface.path === "/transactions") await expect(page.locator(".transaction-list-row").first()).toBeVisible();
  const dimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `${surface.path} overflows at ${width}px by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  if (surface.path === "/" && width === 1440) {
    const summaryCards = page.locator('[aria-label="Spending report"], [aria-label="Income report"], [aria-labelledby="tracked-assets-title"]');
    await expect(summaryCards).toHaveCount(3);
    const boxes = await summaryCards.evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, width: box.width, height: box.height };
    }));
    assert.equal(new Set(boxes.map((box) => box.width)).size, 1, "desktop summary cards have equal width");
    assert.equal(new Set(boxes.map((box) => box.height)).size, 1, "desktop summary cards have equal height");
    const aligned = await summaryCards.evaluateAll((elements) => elements.map((element) => {
      const heading = element.querySelector("h2")?.getBoundingClientRect();
      const firstValue = element.querySelector("ul li > span:last-child")?.getBoundingClientRect();
      return { headingTop: heading?.top, valueTop: firstValue?.top };
    }));
    assert.equal(new Set(aligned.map((item) => item.headingTop)).size, 1, "desktop summary headings align");
    assert.equal(new Set(aligned.map((item) => item.valueTop)).size, 1, "desktop first values align");
    const recentHeading = await page.getByRole("heading", { name: "Recent activity" }).boundingBox();
    const recentFirstRow = await page.getByRole("region", { name: "Recent activity" }).locator("ul > li").first().boundingBox();
    assert.ok(recentHeading && recentFirstRow && recentHeading.y < 900 && recentFirstRow.y < 900, "Recent activity and its first row start in the 1440×900 first screen");
  }
  if (width === 390) {
    const frame = page.locator(".master-detail-frame");
    const mobileNav = page.locator(".mobile-nav-shell");
    if (await frame.isVisible() && await mobileNav.isVisible()) {
      const [frameBox, navBox] = await Promise.all([frame.boundingBox(), mobileNav.boundingBox()]);
      assert.ok(frameBox && navBox, `${surface.path} visible frame and navigation must have measurable bounds`);
      assert.ok(
        frameBox.y + frameBox.height <= navBox.y + 1,
        `${surface.path} master-detail frame bottom ${frameBox.y + frameBox.height} overlaps mobile navigation starting at ${navBox.y}`,
      );
    }
  }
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
  await page.goto("/categories?create=category");
  await page.getByLabel("Kind").selectOption(kind);
  await page.getByLabel("Category name").fill(name);
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page).toHaveURL(/categoryCreated=1/, { timeout: 15_000 });
}
async function createCategoryFixture(request, token, { name, kind }) {
  const created = await apiJson(request, "/rest/v1/categories", token, {
    user_id: OWNER_ID,
    kind,
    name,
    parent_id: null,
  });
  assert.ok(Array.isArray(created) && created.length === 1 && typeof created[0]?.id === "string", "the synthetic category fixture is persisted");
  return created[0].id;
}


async function createPaymentMethod(page, { name, accountName, currency }) {
  await page.goto("/settings");
  await page.getByLabel("Method type").selectOption("debit_card");
  await page.getByLabel("Method name").fill(name);
  await page.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · ${currency}` });
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
}
async function createCardSettlement(page, { amount, paymentDate }) {
  await page.goto("/settings");
  await page.getByLabel("Method type").selectOption("credit_card");
  await page.getByLabel("Method name").fill("Dashboard settlement card");
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await page.goto("/transactions/settlement");
  await page.getByLabel("Settlement amount").fill(amount);
  await page.getByLabel("Credit card").selectOption({ label: "Dashboard settlement card" });
  await page.getByLabel("Pay from funded account").selectOption({ label: "Everyday account · bank · JPY" });
  await page.getByLabel("Payment date").fill(paymentDate);
  await page.getByLabel(/Note/).fill("Synthetic dashboard cash movement");
  await page.getByRole("button", { name: "Record card settlement" }).click();
  await expect(page.getByRole("status")).toContainText("spending totals are unchanged");
}


async function createTransaction(page, { kind, amount, category, method, merchant, date }) {
  await page.goto(`/transactions?create=${kind}`);
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await page.getByLabel("Transaction date").fill(date);
  await page.getByLabel("Category").selectOption({ label: category });
  const methodLabels = {
    "Everyday debit": "Everyday debit · debit card · Everyday account",
    "Travel debit": "Travel debit · debit card · Travel wallet",
  };
  await page.getByLabel("Payment method and account").selectOption({ label: methodLabels[method] ?? method });
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("created");
}

async function createBudget(page, { categoryId, month, name, limit }) {
  await page.goto(`/categories?month=${month.slice(0, 7)}&selected=${categoryId}`);
  const inspector = page.getByRole("complementary", { name: "Category inspector" });
  await inspector.getByLabel("Monthly limit · JPY").fill(limit);
  await inspector.getByRole("button", { name: "Add budget" }).click();
  await expect(inspector.getByLabel(`${name} monthly limit in JPY`)).toHaveValue(limit);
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

test("Dashboard hierarchy and financial states render with local synthetic fixtures", async ({ page, browser, request }) => {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const today = tokyoToday();
  const currentMonth = `${today.slice(0, 7)}-01`;
  const openingDate = shiftMonthStart(currentMonth, -8);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No transactions yet" })).toBeVisible();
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
  await expect(mobile.getByRole("heading", { name: "No transactions yet" })).toBeVisible();
  await capture(mobile, "dashboard-empty-mobile.png");
  await captureReview(mobile, "dashboard-empty-mobile");

  await createAccount(page, { name: "Everyday account", kind: "bank", balance: "12345678", openingDate });
  await createAccount(page, { name: "Travel wallet", kind: "cash", currency: "USD", balance: "2500.00", openingDate });
  await createAccount(page, { name: "VND wallet", kind: "cash", currency: "VND", balance: "30000000", openingDate });
  const longInvestmentAccountName = "Brokerage ledger for long-term retirement investments";
  await createAccount(page, { name: longInvestmentAccountName, kind: "investment", balance: "800000", openingDate });

  const longCategoryName = "Household essentials and seasonal home maintenance";
  for (const name of ["Food", "Housing", "Transport", "Health", "Travel", longCategoryName]) await createCategory(page, { name });
  await createCategoryFixture(request, token, { name: "Salary", kind: "income" });
  await createPaymentMethod(page, { name: "Everyday debit", accountName: "Everyday account", currency: "JPY" });
  await createPaymentMethod(page, { name: "Travel debit", accountName: "Travel wallet", currency: "USD" });

  const october = shiftMonthStart(currentMonth, -2);
  const november = shiftMonthStart(currentMonth, -1);
  const transactions = [
    { kind: "income", amount: "420000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(october, 5) },
    { kind: "expense", amount: "132000", category: "Housing", method: "Everyday debit", merchant: "Apartment rent", date: dayInMonth(october, 2) },
    { kind: "income", amount: "420000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(november, 5) },
    { kind: "expense", amount: "18400", category: "Food", method: "Everyday debit", merchant: "Neighbourhood grocer", date: dayInMonth(november, 8) },
    { kind: "expense", amount: "132000", category: "Housing", method: "Everyday debit", merchant: "Apartment rent", date: dayInMonth(currentMonth, 2) },
    { kind: "income", amount: "425000", category: "Salary", method: "Everyday debit", merchant: "Monthly salary", date: dayInMonth(currentMonth, 3) },
    { kind: "expense", amount: "22460", category: "Food", method: "Everyday debit", merchant: "Market and groceries", date: dayInMonth(currentMonth, 5) },
    { kind: "expense", amount: "9800", category: "Transport", method: "Everyday debit", merchant: "Rail pass", date: dayInMonth(currentMonth, 7) },
    { kind: "expense", amount: "14200", category: "Health", method: "Everyday debit", merchant: "Clinic visit", date: dayInMonth(currentMonth, 9) },
    { kind: "expense", amount: "385000", category: longCategoryName, method: "Everyday debit", merchant: "Large appliance and apartment maintenance payment", date: dayInMonth(currentMonth, 10) },
  ];
  for (const transaction of transactions) await createTransaction(page, transaction);

  const categoryRows = await apiJson(request, "/rest/v1/categories?select=id,name,kind", token);
  for (const [name, limit] of [["Food", "60000"], ["Housing", "140000"], ["Transport", "20000"], ["Health", "15000"], ["Travel", "30000"], [longCategoryName, "450000"]]) {
    const category = categoryRows.find((row) => row.name === name && row.kind === "expense");
    assert.ok(category, `synthetic category ${name} must exist`);
    await createBudget(page, { categoryId: category.id, month: currentMonth, name, limit });
  }

  await page.goto("/");
  const dashboardCategoryPreview = page.getByRole("region", { name: "Spending categories" });
  await expect(dashboardCategoryPreview.getByRole("link", { name: "Manage categories" })).toHaveAttribute("href", `/categories?month=${currentMonth.slice(0, 7)}`);
  await expect(dashboardCategoryPreview.locator("input, select, button")).toHaveCount(0);
  await expect(page.getByText("Latest posted activity · all months", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Spending report" }).getByText("Current month to date · original currency", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Income report" }).getByText("Current month to date · original currency", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Add transaction" })).toHaveAttribute("href", "/transactions?create=expense");
  const trackedAssets = page.getByRole("region", { name: "Cash balances now" });
  await expect(trackedAssets.getByText("USD · current balance", { exact: true })).toBeVisible();
  await expect(trackedAssets.getByText("VND · current balance", { exact: true })).toBeVisible();
  await expect(trackedAssets.getByText(longInvestmentAccountName, { exact: true })).toHaveCount(0);
  const ledgerDetailsToggle = page.getByText("Investment and excluded account details", { exact: true });
  await expect(ledgerDetailsToggle).toBeVisible();
  const categoryPreview = page.getByRole("region", { name: "Spending categories" });
  await expect(categoryPreview.getByRole("region", { name: "Budget attention" }).locator("ul").first().locator("li")).toHaveCount(5);
  await expect(categoryPreview.getByRole("region", { name: "Spending by category" }).getByText("Travel", { exact: true })).toHaveCount(0);
  await expect(categoryPreview.getByRole("region", { name: "Spending by category" }).getByRole("link", { name: new RegExp(longCategoryName) })).toBeVisible();
  const chart = page.getByRole("region", { name: "Income and spending trends" });
  await expect(chart.locator("svg")).toContainText("¥420,000");
  await expect(chart.locator("svg")).toContainText("¥210,000");
  await expect(chart.locator("svg")).toContainText("¥0");
  assert.ok(await chart.locator("svg circle").count() > 0, "fully covered zero values remain zero markers");
  await capture(page, "dashboard-populated-desktop.png");
  await captureReview(page, "dashboard-populated-desktop");
  await ledgerDetailsToggle.click();
  const investmentLedgers = page.getByRole("region", { name: "Investment ledger balances" });
  await expect(investmentLedgers).toContainText("not investment market valuations");
  await expect(investmentLedgers.getByRole("link", { name: longInvestmentAccountName, exact: true })).toBeVisible();
  const spendingBox = await page.getByRole("region", { name: "Spending report" }).boundingBox();
  const incomeBox = await page.getByRole("region", { name: "Income report" }).boundingBox();
  const chartBox = await chart.boundingBox();
  const assetsBox = await trackedAssets.boundingBox();
  assert.ok(spendingBox && incomeBox && chartBox && assetsBox);
  assert.ok(chartBox.y >= Math.max(spendingBox.y + spendingBox.height, incomeBox.y + incomeBox.height), "the trend follows the monthly figures");
  assert.ok(chartBox.y - Math.max(spendingBox.y + spendingBox.height, incomeBox.y + incomeBox.height) <= 32, "the trend sits directly below the figures");
  assert.ok(assetsBox.x > incomeBox.x, "native-currency balances occupy the third summary card");
  const readingOrder = await page.evaluate(() => [
    '[aria-label="Spending report"]',
    '[aria-label="Income report"]',
    '[aria-labelledby="tracked-assets-title"]',
    '[aria-labelledby="monthly-trends-title"]',
    '[aria-labelledby="recent-activity-title"]',
    '[aria-labelledby="category-spending-title"]',
  ].map((selector) => [...document.querySelectorAll("body *")].indexOf(document.querySelector(selector))));
  assert.deepEqual(readingOrder, [...readingOrder].sort((a, b) => a - b), "DOM order follows the visual reading order");
  await expect(page.getByText("Large appliance and apartment maintenance payment", { exact: true })).toBeVisible();
  await page.goto(`/?month=${november.slice(0, 7)}`);
  await expect(page.getByRole("region", { name: "Spending report" }).getByText("¥18,400", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Income report" }).getByText("¥420,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" })).toContainText("¥12,896,818");
  await page.goto("/");
  await mobile.goto("/");
  await expect(mobile.getByRole("heading", { name: "Spending", exact: true })).toBeVisible();
  await expect(mobile.getByRole("heading", { name: "Cash balances now" })).toBeVisible();
  const mobileSpending = mobile.getByRole("region", { name: "Spending report" }).getByText("¥563,460", { exact: true });
  const mobileIncome = mobile.getByRole("region", { name: "Income report" }).getByText("¥425,000", { exact: true });
  await expect(mobileSpending).toBeVisible();
  await expect(mobileIncome).toBeVisible();
  const [mobileSpendingBox, mobileIncomeBox, mobileNavBox] = await Promise.all([
    mobileSpending.boundingBox(),
    mobileIncome.boundingBox(),
    mobile.locator(".mobile-nav-shell").boundingBox(),
  ]);
  assert.ok(mobileSpendingBox && mobileIncomeBox && mobileNavBox);
  assert.ok(mobileSpendingBox.y + mobileSpendingBox.height < mobileNavBox.y, "spending is above the fixed navigation in the initial viewport");
  assert.ok(mobileIncomeBox.y + mobileIncomeBox.height < mobileNavBox.y, "income is above the fixed navigation in the initial viewport");
  await expect(mobile.getByRole("link", { name: longCategoryName, exact: true })).toBeVisible();
  await expect(mobile.getByText("Large appliance and apartment maintenance payment", { exact: true })).toBeVisible();
  const mobileAssets = mobile.getByRole("region", { name: "Cash balances now" });
  const largeBalance = mobileAssets.getByText("¥12,896,818", { exact: true });
  await expect(largeBalance).toBeVisible();
  await expect(mobileAssets.getByText(longInvestmentAccountName, { exact: true })).toHaveCount(0);
  const mobileLedgerDetails = mobile.getByText("Investment and excluded account details", { exact: true });
  await expect(mobileLedgerDetails).toBeVisible();
  const balanceBox = await largeBalance.boundingBox();
  assert.ok(balanceBox && balanceBox.x >= 0 && balanceBox.x + balanceBox.width <= 390, "large native-currency balance fits mobile width");
  const populatedDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(populatedDimensions.scrollWidth <= populatedDimensions.viewportWidth, `populated mobile Dashboard overflows by ${populatedDimensions.scrollWidth - populatedDimensions.viewportWidth}px`);
  await capture(mobile, "dashboard-populated-mobile.png");
  await captureReview(mobile, "dashboard-populated-mobile");
  await mobileLedgerDetails.click();
  const mobileInvestmentLedgers = mobile.getByRole("region", { name: "Investment ledger balances" });
  const longInvestmentLink = mobileInvestmentLedgers.getByRole("link", { name: longInvestmentAccountName, exact: true });
  await expect(longInvestmentLink).toBeVisible();
  const investmentBox = await longInvestmentLink.boundingBox();
  assert.ok(investmentBox && investmentBox.x >= 0 && investmentBox.x + investmentBox.width <= 390, "long investment ledger name fits when details expand");

  const reviewSurfaces = [
    { name: "transactions", path: "/transactions", heading: "Transactions" },
    { name: "accounts", path: "/accounts", heading: "Accounts" },
    { name: "categories", path: `/categories?month=${currentMonth.slice(0, 7)}`, heading: "Categories" },
    { name: "settings", path: "/settings", heading: "Settings" },
  ];
  for (const surface of reviewSurfaces) {
    await page.goto(surface.path);
    await expect(page.locator("h1")).toHaveText(surface.heading);
    if (surface.name === "transactions") await expect(page.locator(".transaction-list-row").first()).toBeVisible();
    if (surface.name === "accounts") await expect(page.locator(".account-workspace-row").first()).toBeVisible();
    if (surface.name === "categories") await expect(page.locator(".category-list-row").first()).toBeVisible();
    await captureReview(page, `${surface.name}-populated-desktop`);
    await mobile.goto(surface.path);
    await expect(mobile.locator("h1")).toHaveText(surface.heading);
    if (surface.name === "transactions") {
      await expect(mobile.locator(".transaction-list-row").first()).toBeVisible();
      const longTransaction = mobile.locator(".transaction-list-row").filter({ hasText: "Large appliance and apartment maintenance payment" });
      await expect(longTransaction).toHaveAccessibleName(/Large appliance and apartment maintenance payment/);
    }
    if (surface.name === "categories") {
      const longCategory = mobile.locator(".category-list-row").filter({ hasText: longCategoryName });
      await expect(longCategory).toBeVisible();
      await expect(longCategory).toHaveAccessibleName(new RegExp(longCategoryName));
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
  const spendingReport = page.getByRole("region", { name: "Spending report" });
  await expect(spendingReport.getByText(/^JPY estimate incomplete · 1 missing rate · Details$/)).toBeVisible();
  await expect(spendingReport.getByText("JPY estimate details", { exact: true })).toHaveCount(0);
  await expect(page.getByText("JPY estimate details", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Budget attention" }).getByRole("heading", { name: "Indeterminate · incomplete FX" })).toBeVisible();
  await expect(page.getByText("JPY conversion unavailable · no eligible historical rate", { exact: true })).toBeVisible();
  await chart.getByText("Read exact monthly values and coverage", { exact: true }).click();
  await expect(chart.getByText(/incomplete, not charted/)).toBeVisible();
  await capture(page, "dashboard-incomplete-fx-desktop.png");
  await captureReview(page, "dashboard-incomplete-fx-desktop");
  await mobile.goto("/");
  const mobileFxReport = mobile.getByRole("region", { name: "Spending report" });
  const mobileWarning = mobileFxReport.getByText(/^JPY estimate incomplete · 1 missing rate · Details$/);
  await expect(mobileWarning).toBeVisible();
  const [mobileWarningBox, mobileFxNavBox] = await Promise.all([mobileWarning.boundingBox(), mobile.locator(".mobile-nav-shell").boundingBox()]);
  assert.ok(mobileWarningBox && mobileFxNavBox && mobileWarningBox.x >= 0 && mobileWarningBox.x + mobileWarningBox.width <= 390, "FX warning fits mobile card width");
  assert.ok(mobileWarningBox.y + mobileWarningBox.height < mobileFxNavBox.y, "FX warning remains above fixed mobile navigation");
  await expect(mobile.getByText("JPY estimate details", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("region", { name: "Budget attention" }).getByRole("heading", { name: "Indeterminate · incomplete FX" })).toBeVisible();
  await capture(mobile, "dashboard-incomplete-fx-mobile.png");
  await captureReview(mobile, "dashboard-incomplete-fx-mobile");

  await page.goto("/?month=2010-01");
  await expect(page.getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Spending", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Spending report" }).getByText("Selected full month · original currency", { exact: true })).toBeVisible();
  await capture(page, "dashboard-insufficient-history-desktop.png");
  await captureReview(page, "dashboard-insufficient-history-desktop");
  await mobile.goto("/?month=2010-01");
  await expect(mobile.getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await expect(mobile.getByRole("region", { name: "Cash balances now" })).toContainText("¥12,896,818");
  await page.goto(`/?month=${november.slice(0, 7)}`);
  await expect(page.getByRole("region", { name: "Spending report" }).getByText("¥18,400", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Income report" }).getByText("¥420,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" })).toContainText("¥12,896,818");
  await createCardSettlement(page, { amount: "1", paymentDate: today });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Recent activity" }).getByText(/card payment · cash movement, not spending/)).toBeVisible();

  await expect(mobile.getByRole("region", { name: "Cash balances now" })).toContainText("¥12,896,818");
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
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await checkResponsiveSurface(page, responsiveSurfaces[0], width);
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const surface of responsiveSurfaces.slice(1)) await checkResponsiveSurface(page, surface, width);
  }
  await mobileContext.close();
});
