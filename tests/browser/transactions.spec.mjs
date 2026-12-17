import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

async function capture(page, filename, fullPage = true) {
  const outputDirectory = (filename.startsWith("issue-6-") || filename.startsWith("issue-7-")) && process.env.SAVE_BROWSER_SCREENSHOTS === "1" ? "docs/screenshots" : "test-results";
  const outputPath = path.resolve(process.cwd(), outputDirectory, filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await page.screenshot({ fullPage, path: outputPath });
}
async function captureIssue36(page, filename, fullPage = true) {
  const outputPath = path.resolve(process.cwd(), process.env.FAYLO_BROWSER_ARTIFACTS_DIR ?? "artifacts/issue-36", filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await page.screenshot({ fullPage, path: outputPath });
}
async function expectAccountCreated(page) {
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/accounts"
      && /^[0-9a-f-]{36}$/i.test(url.searchParams.get("selected") ?? "")
      && url.searchParams.get("notice") === "created";
  }).toBe(true);
}

async function expectWorkspaceAction(page, key, value, expectedQuery = {}) {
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

test("fresh-owner transaction flow with transfers, adjustments, audit, reports, and mobile layout", async ({ page, browser }) => {
  await page.goto("/transactions");
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No transactions yet" })).toBeVisible();

  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill("Browser cash account");
  await page.getByLabel("Account type").selectOption("cash");
  await page.getByLabel("Opening balance").fill("100000");
  await page.getByRole("button", { name: "Create account" }).click();
  await expectAccountCreated(page);

  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill("Browser investment account");
  await page.getByLabel("Account type").selectOption("investment");
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill("50000");
  await page.getByRole("button", { name: "Create account" }).click();
  await expectAccountCreated(page);

  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill("Browser VND account");
  await page.getByLabel("Account type").selectOption("cash");
  await page.getByLabel("Currency code").selectOption("VND");
  await page.getByLabel("Opening balance").fill("0");
  await page.getByRole("button", { name: "Create account" }).click();
  await expectAccountCreated(page);

  await page.goto("/");
  const trackedAssets = page.getByRole("region", { name: "Cash balances now" });
  await expect(trackedAssets.getByText("¥100,000", { exact: true })).toBeVisible();
  await expect(trackedAssets.getByText("¥50,000", { exact: true })).toHaveCount(0);
  const ledgerDetails = page.getByText("Investment and excluded account details", { exact: true });
  await ledgerDetails.click();
  const investmentLedgers = page.getByRole("region", { name: "Investment ledger balances" });
  await expect(investmentLedgers.getByText(/not investment market valuations/)).toBeVisible();
  await expect(investmentLedgers.getByText("¥50,000", { exact: true })).toBeVisible();
  await expect(trackedAssets.getByText("¥150,000", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Income report" }).getByText("No income recorded this month.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Spending report" })).toContainText(/No .*spending|No recorded spending/);
  await page.goto("/?month=2000-01");
  await expect(trackedAssets.getByText("¥100,000", { exact: true })).toBeVisible();
  await expect(trackedAssets).toContainText("Native currency · current, not month-filtered");
  await expect(page.getByText(/^Snapshot ·/)).toBeVisible();
  await expect(page.getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Spending report" }).getByText("No recorded spending; tracking history is insufficient to confirm zero activity.", { exact: true })).toBeVisible();
  await page.goto("/categories");
  const emptyCategoryList = page.getByRole("region", { name: "Category list" });
  await expect(emptyCategoryList.getByRole("heading", { name: "No categories yet" })).toBeVisible();
  await captureIssue36(page, "categories-empty-desktop.png");
  await page.goto("/categories?month=2000-01");
  await expect(page.locator(".category-summary-card").filter({ hasText: "Expenses · native amounts" })).toContainText("Insufficient tracking history");
  await captureIssue36(page, "categories-incomplete-history-desktop.png");

  const emptyCategoryMobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const emptyCategoryMobile = await emptyCategoryMobileContext.newPage();
  await emptyCategoryMobile.goto("/categories?month=2000-01");
  await expect(emptyCategoryMobile.getByRole("heading", { name: "No categories yet" })).toBeVisible();
  const emptyCategoryDimensions = await emptyCategoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(emptyCategoryDimensions.scrollWidth <= emptyCategoryDimensions.viewportWidth, `empty category layout overflows by ${emptyCategoryDimensions.scrollWidth - emptyCategoryDimensions.viewportWidth}px`);
  await captureIssue36(emptyCategoryMobile, "categories-empty-incomplete-mobile.png", false);
  await emptyCategoryMobileContext.close();
  await page.goto("/");

  await page.goto("/transactions/new");
  await expect(page.getByRole("heading", { name: "Add an expense category first" })).toBeVisible();
  await page.getByRole("link", { name: "Create a category" }).click();

  await page.getByLabel("Category name").fill("Food");
  await page.getByRole("button", { name: "Add category" }).click();
  const foodRow = page.locator("li").filter({ hasText: "Food" }).first();
  await expect(foodRow.getByText("Food", { exact: true })).toBeVisible();

  await page.goto("/categories?create=category");
  await page.getByLabel("Category name").fill("Transport");
  await page.getByRole("button", { name: "Add category" }).click();
  const transportRow = page.locator("li").filter({ hasText: "Transport" }).first();
  await expect(transportRow.getByText("Transport", { exact: true })).toBeVisible();

  await page.goto("/categories?create=category");
  await page.getByLabel("Kind").selectOption("income");
  await page.getByLabel("Category name").fill("Salary");
  await page.getByRole("button", { name: "Add category" }).click();
  const salaryRow = page.locator("li").filter({ hasText: "Salary" }).first();
  await expect(salaryRow.getByText("Salary", { exact: true })).toBeVisible();

  await page.locator(".category-list-row").filter({ hasText: "Transport" }).click();
  const transportInspector = page.getByRole("complementary", { name: "Category inspector" });
  await transportInspector.getByText("Category settings", { exact: true }).click();
  const transportSettings = transportInspector.locator("details.category-settings");
  await transportSettings.getByLabel("Rename Transport").fill("Transit");
  await transportSettings.getByRole("button", { name: "Rename" }).click();
  await expect(page).toHaveURL(/categorySaved=1$/);
  const transitRow = page.locator("li").filter({ hasText: "Transit" }).first();
  await expect(transitRow.getByText("Transit", { exact: true })).toBeVisible();

  await page.goto("/settings");
  await page.getByLabel("Method type").selectOption("cash");
  await page.getByLabel("Method name").fill("Pocket cash");
  await page.getByLabel("Linked bank or cash account").selectOption({ label: "Browser cash account · JPY" });
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  await expect(page.getByText("Pocket cash", { exact: true })).toBeVisible();

  await page.goto("/transactions?create=expense&q=Lunch&kind=expense&status=posted&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("1200");
  const economicDate = await page.getByLabel("Transaction date").inputValue();
  await page.getByLabel("Category").selectOption({ label: "Food" });
  await page.getByLabel("Payment method and account").selectOption({ label: "Pocket cash · cash · Browser cash account" });
  await page.getByLabel(/Merchant or source/).fill("Lunch");
  await page.getByLabel(/^Note/).fill("Synthetic browser smoke entry");
  await page.getByRole("button", { name: "Save transaction" }).click();
  const originalUrl = await expectWorkspaceAction(page, "notice", "created", { q: "Lunch", kind: "expense", status: "posted", page: "2" });
  await expect(page.getByRole("status")).toContainText("Transaction posted.");
  await expect(page.getByRole("heading", { name: "Lunch" })).toBeVisible();
  await expect(page.getByText("Original currency amount", { exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Transaction inspector" }).getByText("−¥1,200", { exact: true })).toBeVisible();
  await expect(page.getByText("Economic date", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Effective time ·/)).toHaveCount(0);
  await expect(page.getByText(/^Recorded at ·/)).toBeVisible();

  await page.goto("/");
  const spending = page.getByRole("region", { name: "Spending report" });
  await expect(spending.getByText("JPY · 1 event", { exact: true })).toBeVisible();
  await expect(spending.getByRole("region", { name: "Spending in original currencies" }).getByText("¥1,200", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("¥98,800", { exact: true })).toBeVisible();
  const categorySpending = page.getByRole("region", { name: "Spending categories" });
  const budgetAttention = categorySpending.getByRole("region", { name: "Budget attention" });
  const manageCategories = categorySpending.getByRole("link", { name: "Manage categories" });
  await expect(manageCategories).toHaveAttribute("href", `/categories?month=${economicDate.slice(0, 7)}`);
  await expect(budgetAttention.locator("input, select, button")).toHaveCount(0);
  await manageCategories.click();
  const previewCategoryList = page.getByRole("region", { name: "Category list" });
  const previewInspector = page.getByRole("complementary", { name: "Category inspector" });
  await previewCategoryList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await previewInspector.getByLabel("Monthly limit · JPY").fill("2000");
  await previewInspector.getByRole("button", { name: "Add budget" }).click();
  await expect(previewInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2000");
  await page.goto("/");
  const categoryPreview = page.getByRole("region", { name: "Budget attention" });
  await expect(categoryPreview).toContainText(/¥1,200 of ¥2,000 · 60\.00%/);
  await expect(categoryPreview.getByRole("progressbar", { name: "Food budget progress" })).toHaveAttribute("aria-valuenow", "60");

  const categoryMonth = economicDate.slice(0, 7);
  const previousMonthDate = new Date(`${categoryMonth}-01T00:00:00.000Z`);
  previousMonthDate.setUTCMonth(previousMonthDate.getUTCMonth() - 1);
  const previousCategoryMonth = previousMonthDate.toISOString().slice(0, 7);
  const reportingMonthLabel = (month) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00.000Z`));
  await page.goto(`/categories?month=${categoryMonth}`);
  const categoryWorkspaceList = page.getByRole("region", { name: "Category list" });
  const categoryInspector = page.getByRole("complementary", { name: "Category inspector" });
  const monthPicker = page.locator(".category-month-picker");
  const visitMonth = async (month) => {
    await monthPicker.getByLabel("Month").fill(month);
    await monthPicker.getByRole("button", { name: "Go" }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(month);
  };
  await expect(categoryWorkspaceList.locator(".category-section h2").nth(0)).toContainText("Expenses");
  await expect(categoryWorkspaceList.locator(".category-section h2").nth(1)).toContainText("Income");

  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  await categoryInspector.getByLabel("Monthly limit · JPY").fill("3500");
  await categoryInspector.getByRole("button", { name: "Add budget" }).click();
  await expect(categoryInspector.getByLabel("Transit monthly limit in JPY")).toHaveValue("3500");
  await expect(categoryInspector.getByText(`Reporting month · ${reportingMonthLabel(categoryMonth)}`)).toBeVisible();

  await visitMonth(previousCategoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await categoryInspector.getByLabel("Monthly limit · JPY").fill("4100");
  await categoryInspector.getByRole("button", { name: "Add budget" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("4100");
  await expect(categoryInspector.getByText(`Reporting month · ${reportingMonthLabel(previousCategoryMonth)}`)).toBeVisible();
  await expect(categoryInspector.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await visitMonth(categoryMonth);
  const budgetSummary = categoryWorkspaceList.locator(".category-summary-card").filter({ hasText: "Direct-category budgets" });
  await expect(budgetSummary).toContainText("¥5,500");
  await expect(budgetSummary).toContainText("¥1,200 spent of ¥5,500 · 21.81%");
  await expect(budgetSummary).toContainText("¥4,300 remaining");
  await expect(budgetSummary.getByRole("progressbar", { name: "Direct-category budget progress" })).toHaveAttribute("aria-valuenow", "21");
  await expect(categoryWorkspaceList.locator(".category-summary-card").filter({ hasText: "All expenses · native amounts" })).toContainText("JPY ¥1,200");
  await expect(categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" })).toBeVisible();
  await captureIssue36(page, "categories-populated-desktop.png");

  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByRole("heading", { name: "Food", exact: true }).first()).toBeVisible();
  await expect(categoryInspector.getByText(`Reporting month · ${reportingMonthLabel(categoryMonth)}`)).toBeVisible();
  const categorySettings = categoryInspector.locator(".category-settings");
  await expect(categorySettings).not.toHaveAttribute("open", "");
  await expect(categorySettings.locator('input[name="name"]')).toBeHidden();
  const foodBudgetInput = categoryInspector.getByLabel("Food monthly limit in JPY");
  await expect(foodBudgetInput).toHaveValue("2000");
  await captureIssue36(page, "categories-selected-budget-editing-desktop.png");

  await foodBudgetInput.fill("2200");
  const cancelBudgetSwitch = page.waitForEvent("dialog");
  const cancelBudgetSwitchClick = categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  const budgetSwitchDialog = await cancelBudgetSwitch;
  assert.match(budgetSwitchDialog.message(), /unsaved changes/);
  await budgetSwitchDialog.dismiss();
  await cancelBudgetSwitchClick;
  await expect(foodBudgetInput).toHaveValue("2200");

  const acceptBudgetSwitch = page.waitForEvent("dialog");
  const acceptBudgetSwitchClick = categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  const acceptBudgetSwitchDialog = await acceptBudgetSwitch;
  await acceptBudgetSwitchDialog.accept();
  await acceptBudgetSwitchClick;
  const transitBudgetInput = categoryInspector.getByLabel("Transit monthly limit in JPY");
  await expect(transitBudgetInput).toHaveValue("3500");
  await expect(categoryInspector.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await categoryInspector.locator(".category-settings summary").click();
  const transitRename = categoryInspector.getByLabel("Rename Transit");
  await transitRename.fill("Transit draft");

  const acceptRenameSwitch = page.waitForEvent("dialog");
  const acceptRenameSwitchClick = categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  (await acceptRenameSwitch).accept();
  await acceptRenameSwitchClick;
  await expect(categoryInspector.locator(".category-settings [role='alert']")).toHaveCount(0);
  await expect(categoryInspector.getByRole("heading", { name: "Food", exact: true }).first()).toBeVisible();
  await expect(categorySettings).not.toHaveAttribute("open", "");
  await categorySettings.locator("summary").click();
  const foodRename = categoryInspector.getByLabel("Rename Food");
  await expect(foodRename).toHaveValue("Food");

  await foodRename.fill("Food month draft");
  await monthPicker.getByLabel("Month").fill(previousCategoryMonth);
  const cancelMonthChange = page.waitForEvent("dialog");
  const cancelMonthClick = monthPicker.getByRole("button", { name: "Go" }).click();
  const monthChangeDialog = await cancelMonthChange;
  assert.match(monthChangeDialog.message(), /unsaved changes/);
  await monthChangeDialog.dismiss();
  await cancelMonthClick;
  await expect(foodRename).toHaveValue("Food month draft");
  await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(categoryMonth);

  const acceptMonthChange = page.waitForEvent("dialog");
  const acceptMonthClick = monthPicker.getByRole("button", { name: "Go" }).click();
  (await acceptMonthChange).accept();
  await acceptMonthClick;
  await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(previousCategoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("4100");
  await expect(categoryInspector.getByText(`Reporting month · ${reportingMonthLabel(previousCategoryMonth)}`)).toBeVisible();
  await expect(categoryInspector.locator(".category-settings [role='alert']")).toHaveCount(0);
  await categoryInspector.locator(".category-settings summary").click();
  await expect(categoryInspector.getByLabel("Rename Food")).toHaveValue("Food");

  await visitMonth(categoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  const currentFoodBudgetInput = categoryInspector.getByLabel("Food monthly limit in JPY");
  await expect(currentFoodBudgetInput).toHaveValue("2000");
  await currentFoodBudgetInput.fill("2200");
  await categoryInspector.getByRole("button", { name: "Save", exact: true }).click();
  await expect(categoryInspector.getByText("Budget saved.", { exact: true })).toBeVisible();
  await expect(currentFoodBudgetInput).toHaveValue("2200");

  let unexpectedSavePrompt = false;
  const savePromptListener = (dialog) => { unexpectedSavePrompt = true; void dialog.dismiss(); };
  page.on("dialog", savePromptListener);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  page.off("dialog", savePromptListener);
  assert.equal(unexpectedSavePrompt, false, "successful budget save should clear its draft state");
  await expect(categoryInspector.getByLabel("Transit monthly limit in JPY")).toHaveValue("3500");
  await expect(categoryInspector.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await visitMonth(previousCategoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("4100");
  await expect(categoryInspector.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await visitMonth(categoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  await categoryInspector.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(categoryInspector.getByRole("button", { name: "Add budget" })).toBeVisible();
  await captureIssue36(page, "categories-budget-empty-desktop.png");
  await expect(categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" })).toContainText("No spending or direct budget");
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2200");

  await visitMonth(previousCategoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await categoryInspector.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(categoryInspector.getByRole("button", { name: "Add budget" })).toBeVisible();
  await visitMonth(categoryMonth);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2200");

  await currentFoodBudgetInput.fill("2400");
  await categoryInspector.locator('form input[name="monthStart"]').evaluate((input) => { input.value = "2999-01-01"; });
  await categoryInspector.getByRole("button", { name: "Save", exact: true }).click();
  await expect(categoryInspector.getByText("Budgets are available for the current or a historical month.", { exact: true })).toBeVisible();
  await expect(currentFoodBudgetInput).toHaveValue("2400");
  const acceptErrorSwitch = page.waitForEvent("dialog");
  const acceptErrorSwitchClick = categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  (await acceptErrorSwitch).accept();
  await acceptErrorSwitchClick;
  await expect(categoryInspector.getByRole("button", { name: "Add budget" })).toBeVisible();
  await expect(categoryInspector.getByText("Budgets are available for the current or a historical month.", { exact: true })).toHaveCount(0);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2200");
  await expect(categoryInspector.getByText("Budgets are available for the current or a historical month.", { exact: true })).toHaveCount(0);
  await categoryInspector.locator('form input[name="monthStart"]').evaluate((input, month) => { input.value = `${month}-01`; }, categoryMonth);
  await currentFoodBudgetInput.fill("2000");
  await categoryInspector.getByRole("button", { name: "Save", exact: true }).click();
  await expect(categoryInspector.getByText("Budget saved.", { exact: true })).toBeVisible();
  await expect(currentFoodBudgetInput).toHaveValue("2000");

  let unexpectedClosePrompt = false;
  const closePromptListener = (dialog) => { unexpectedClosePrompt = true; void dialog.dismiss(); };
  page.on("dialog", closePromptListener);
  await categoryInspector.getByRole("link", { name: "Close category inspector" }).click();
  page.off("dialog", closePromptListener);
  assert.equal(unexpectedClosePrompt, false, "successful save should clear the saved form's draft state");

  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  const unsavedFoodBudget = categoryInspector.getByLabel("Food monthly limit in JPY");
  await unsavedFoodBudget.fill("2100");
  const cancelClose = page.waitForEvent("dialog");
  const cancelCloseClick = categoryInspector.getByRole("link", { name: "Close category inspector" }).click();
  (await cancelClose).dismiss();
  await cancelCloseClick;
  await expect(unsavedFoodBudget).toHaveValue("2100");
  const acceptClose = page.waitForEvent("dialog");
  const acceptCloseClick = categoryInspector.getByRole("link", { name: "Close category inspector" }).click();
  (await acceptClose).accept();
  await acceptCloseClick;
  await expect(page).not.toHaveURL(/selected=/);

  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2000");
  await categoryInspector.getByLabel("Food monthly limit in JPY").fill("2100");
  const cancelAway = page.waitForEvent("dialog");
  const cancelAwayClick = page.getByRole("link", { name: "Dashboard", exact: true }).first().click();
  (await cancelAway).dismiss();
  await cancelAwayClick;
  await expect(categoryInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2100");
  const acceptAway = page.waitForEvent("dialog");
  const acceptAwayClick = page.getByRole("link", { name: "Dashboard", exact: true }).first().click();
  (await acceptAway).accept();
  await acceptAwayClick;
  await expect(page).toHaveURL("/");
  await page.goto(`/categories?month=${categoryMonth}`);
  await categoryWorkspaceList.locator(".category-list-row").filter({ hasText: "Food" }).click();
  const resetFoodBudgetInput = categoryInspector.getByLabel("Food monthly limit in JPY");
  await expect(resetFoodBudgetInput).toHaveValue("2000");
  await captureIssue36(page, "categories-selected-budget-editing-desktop.png");

  await categoryInspector.getByRole("link", { name: "Close category inspector" }).click();
  await expect(page).not.toHaveURL(/selected=/);

  await page.getByRole("link", { name: "Add category", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Add a category", exact: true })).toBeVisible();
  await captureIssue36(page, "categories-create-desktop.png");
  await page.getByLabel("Category name").fill("Synthetic Home");
  await page.getByRole("button", { name: "Add category" }).click();
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/categories" && url.searchParams.get("month") === categoryMonth && url.searchParams.get("categoryCreated") === "1";
  }).toBe(true);
  await expect(page.getByRole("link", { name: /Synthetic Home/ })).toBeVisible();

  await page.getByRole("link", { name: "Add category", exact: true }).click();
  await page.getByLabel("Category name").fill("Synthetic Redirect Guard");
  await page.locator('input[name="returnTo"]').evaluate((input) => { input.value = "https://external.invalid/"; });
  await page.getByRole("button", { name: "Add category" }).click();
  await expect(page).toHaveURL(/\/categories\?categoryCreated=1$/);
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();

  const categoryMobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const categoryMobile = await categoryMobileContext.newPage();
  await categoryMobile.goto(`/categories?month=${categoryMonth}`);
  await expect(categoryMobile.getByRole("region", { name: "Category list" }).getByRole("heading", { name: /Categories/ })).toBeVisible();
  const categoryMobileDimensions = await categoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(categoryMobileDimensions.scrollWidth <= categoryMobileDimensions.viewportWidth, `categories mobile layout overflows by ${categoryMobileDimensions.scrollWidth - categoryMobileDimensions.viewportWidth}px`);
  await captureIssue36(categoryMobile, "categories-populated-mobile.png", false);
  await categoryMobile.locator(".category-list-row").filter({ hasText: "Food" }).click();
  const categoryMobileInspector = categoryMobile.getByRole("complementary", { name: "Category inspector" });
  await expect(categoryMobileInspector.getByLabel("Food monthly limit in JPY")).toHaveValue("2000");
  await expect(categoryMobileInspector.getByText(`Reporting month · ${reportingMonthLabel(categoryMonth)}`)).toBeVisible();
  const categoryCloseBox = await categoryMobileInspector.getByRole("link", { name: "Close category inspector" }).boundingBox();
  assert.ok(categoryCloseBox && categoryCloseBox.width >= 44 && categoryCloseBox.height >= 44, "mobile category inspector close target must be at least 44×44px");
  await captureIssue36(categoryMobile, "categories-selected-mobile.png", false);
  const selectedCategoryDimensions = await categoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(selectedCategoryDimensions.scrollWidth <= selectedCategoryDimensions.viewportWidth, `selected category mobile layout overflows by ${selectedCategoryDimensions.scrollWidth - selectedCategoryDimensions.viewportWidth}px`);
  await categoryMobileInspector.locator(".category-inspector-budget").scrollIntoViewIfNeeded();
  await captureIssue36(categoryMobile, "categories-budget-editing-mobile.png", false);
  await categoryMobileInspector.getByRole("link", { name: "Close category inspector" }).click();
  await categoryMobile.locator(".category-list-row").filter({ hasText: "Transit" }).click();
  await expect(categoryMobileInspector.getByRole("button", { name: "Add budget" })).toBeVisible();
  await categoryMobileInspector.locator(".category-inspector-budget").scrollIntoViewIfNeeded();
  await captureIssue36(categoryMobile, "categories-budget-empty-mobile.png", false);
  await categoryMobileInspector.getByRole("link", { name: "Close category inspector" }).click();
  await categoryMobile.getByRole("link", { name: "Add category", exact: true }).click();
  await captureIssue36(categoryMobile, "categories-create-mobile.png", false);
  await categoryMobileContext.close();

  await page.goto(`/categories?month=${categoryMonth}`);
  const foodCategory = page.locator(".category-list-row").filter({ hasText: "Food" });
  await foodCategory.click();
  const foodInspector = page.getByRole("complementary", { name: "Category inspector" });
  await foodInspector.getByText("Category settings", { exact: true }).click();
  const foodSettings = foodInspector.locator("details.category-settings");
  await foodSettings.getByRole("checkbox").check();
  await foodSettings.getByRole("button", { name: "Archive" }).click();
  await expect(page).toHaveURL(/categoryArchived=1$/);
  await expect(foodInspector.locator(".category-status-chip").getByText("Archived", { exact: true })).toBeVisible();

  const correctionSource = new URL(originalUrl);
  correctionSource.searchParams.set("from", economicDate);
  correctionSource.searchParams.set("to", economicDate);
  await page.goto(correctionSource.toString());
  await page.getByRole("link", { name: "Correct transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("1500");
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await page.getByLabel("Why is this being corrected?").fill("Corrected amount and category");
  await page.getByRole("button", { name: "Save correction" }).click();
  const replacementUrl = await expectWorkspaceAction(page, "notice", "corrected", { q: "Lunch", kind: "expense", status: "posted", from: economicDate, to: economicDate, page: "2" });
  await expect(page.getByRole("status")).toContainText("Correction saved.");
  await expect(page.getByRole("complementary", { name: "Transaction inspector" }).getByText("−¥1,500", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Spending report" }).getByRole("region", { name: "Spending in original currencies" }).getByText("¥1,500", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("¥98,500", { exact: true })).toBeVisible();

  await page.goto(originalUrl);
  await expect(page.getByText("Voided · corrected", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Correction audit" })).toBeVisible();
  await expect(page.getByText("Corrected amount and category", { exact: true })).toBeVisible();

  await page.goto(replacementUrl);
  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic standalone void smoke test");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expectWorkspaceAction(page, "notice", "voided", { q: "Lunch", kind: "expense", status: "posted", from: economicDate, to: economicDate, page: "2" });
  await expect(page.getByRole("status")).toContainText("Transaction voided.");

  await page.goto("/");
  const recentActivity = page.getByRole("region", { name: "Recent activity" });
  await expect(recentActivity.getByRole("heading", { name: "No transactions yet" })).toBeVisible();
  await expect(recentActivity.getByRole("link", { name: /Lunch/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Spending report" })).toContainText(/No .*spending|No recorded spending/);
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("¥100,000", { exact: true })).toBeVisible();

  await page.goto("/transactions?create=income&q=Salary&kind=income&status=posted&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("5000");
  await page.getByLabel("Category").selectOption({ label: "Salary" });
  await page.getByLabel("Payment method and account").selectOption({ label: "Pocket cash · cash · Browser cash account" });
  await page.getByLabel(/Merchant or source/).fill("Salary");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created", { q: "Salary", kind: "income", status: "posted", page: "2" });

  await page.goto("/");
  const income = page.getByRole("region", { name: "Income report" });
  await expect(income.getByText("JPY · 1 event", { exact: true })).toBeVisible();
  await expect(income.getByRole("region", { name: "Income in original currencies" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("¥105,000", { exact: true })).toBeVisible();

  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill("999");

  const typeWarningPromise = page.waitForEvent("dialog");
  const typeSwitch = page.getByRole("link", { name: "Income", exact: true }).click();
  const typeWarning = await typeWarningPromise;
  await typeWarning.dismiss();
  await typeSwitch;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByRole("heading", { name: "Add expense" })).toBeVisible();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const backWarningPromise = page.waitForEvent("dialog");
  await page.evaluate(() => window.history.back());
  const backWarning = await backWarningPromise;
  await backWarning.dismiss();
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const reloadWarningPromise = page.waitForEvent("dialog");
  void page.evaluate(() => window.location.reload()).catch(() => {});
  const reloadWarning = await reloadWarningPromise;
  await reloadWarning.dismiss();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const settingsWarningPromise = page.waitForEvent("dialog");
  const settingsNavigation = page.getByRole("link", { name: "Settings", exact: true }).click();
  const settingsWarning = await settingsWarningPromise;
  await settingsWarning.dismiss();
  await settingsNavigation;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const navWarningPromise = page.waitForEvent("dialog");
  const dashboardNavigation = page.getByRole("link", { name: "Dashboard", exact: true }).first().click();
  const navWarning = await navWarningPromise;
  await navWarning.dismiss();
  await dashboardNavigation;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const draftWarningPromise = page.waitForEvent("dialog");
  const draftRowClick = page.getByRole("link", { name: /Lunch Food/ }).click();
  const draftWarning = await draftWarningPromise;
  assert.match(draftWarning.message(), /unsaved changes/);
  await draftWarning.dismiss();
  await draftRowClick;
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Search").fill("Lunch");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  const closeWarningPromise = page.waitForEvent("dialog");
  const closeDraft = page.getByRole("link", { name: "Close transaction inspector" }).click();
  const closeWarning = await closeWarningPromise;
  await closeWarning.dismiss();
  await closeDraft;
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  const discardDraftWarningPromise = page.waitForEvent("dialog");
  const discardDraftNavigation = page.getByRole("link", { name: "Dashboard", exact: true }).first().click();
  const discardDraftWarning = await discardDraftWarningPromise;
  await discardDraftWarning.accept();
  await discardDraftNavigation;
  await expect(page).toHaveURL("/");

  await page.goto("/transactions");
  await page.getByLabel("Search").fill("Lunch");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("expense");
  await page.getByLabel("Status").selectOption("voided");
  await page.getByLabel("From").fill(economicDate);
  await page.getByLabel("Through").fill(economicDate);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText("2 transactions", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Lunch/ })).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Lunch Food .*Voided · corrected/ })).toBeVisible();
  await capture(page, "issue-5-transactions-desktop.png");
  const filteredListUrl = page.url();
  await page.getByRole("link", { name: /Lunch Food .*Voided · corrected/ }).click();
  await expect(page.getByRole("complementary", { name: "Transaction inspector" }).getByRole("heading", { name: "Lunch" })).toBeVisible();
  const selectedQuery = await page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
  assert.equal(selectedQuery.q, "Lunch");
  assert.equal(selectedQuery.kind, "expense");
  assert.equal(selectedQuery.status, "voided");
  await page.getByRole("link", { name: "Close transaction inspector" }).click();
  await expect(page).toHaveURL(filteredListUrl);
  await page.goto("/settings");
  await page.getByLabel("Method type").selectOption("credit_card");
  await page.getByLabel("Method name").fill("Travel card");
  await expect(page.getByLabel("Linked bank or cash account")).toBeDisabled();
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  await expect(page.getByText("Travel card", { exact: true })).toBeVisible();

  await page.goto("/transactions?create=expense&q=Card&kind=expense&status=posted&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("10000");
  const cardDate = await page.getByLabel("Transaction date").inputValue();
  const futureSettlementDate = new Date(`${cardDate}T00:00:00.000Z`);
  futureSettlementDate.setUTCDate(futureSettlementDate.getUTCDate() + 1);
  const futurePaymentDate = futureSettlementDate.toISOString().slice(0, 10);
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await page.getByLabel("Payment method and account").selectOption({ label: "Travel card · credit card" });
  await page.getByLabel(/Merchant or source/).fill("Card purchase");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created", { q: "Card", kind: "expense", status: "posted", page: "2" });
  await expect(page.getByRole("complementary", { name: "Transaction inspector" }).getByText("−¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByText("Credit-card expense · no account movement", { exact: true })).toBeVisible();

  await page.goto("/");
  const cardSpending = page.getByRole("region", { name: "Spending report" });
  await expect(cardSpending.getByText("JPY · 1 event", { exact: true })).toBeVisible();
  await expect(cardSpending.getByRole("region", { name: "Spending in original currencies" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("¥105,000", { exact: true })).toBeVisible();

  await page.goto(`/transactions/settlement?q=Travel&kind=card_settlement&status=posted&from=${futurePaymentDate}&to=${futurePaymentDate}&page=2`);
  await expect(page.getByRole("heading", { name: "Settle a credit card" })).toBeVisible();
  await page.getByLabel("Settlement amount").fill("10000");
  await page.getByLabel("Credit card").selectOption({ label: "Travel card" });
  await page.getByLabel("Pay from funded account").selectOption({ label: "Browser cash account · cash · JPY" });
  await page.getByLabel("Payment date").fill(futurePaymentDate);
  await page.getByLabel(/Note/).fill("Card payment");
  await expect(page.getByText(/Faylo does not track outstanding card balances/)).toBeVisible();
  await capture(page, "issue-6-card-settlement-desktop.png");
  await page.getByRole("button", { name: "Record card settlement" }).click();
  await expectWorkspaceAction(page, "notice", "settled", { q: "Travel", kind: "card_settlement", status: "posted", from: futurePaymentDate, to: futurePaymentDate, page: "2" });
  await expect(page.getByRole("status")).toHaveText("Card settlement recorded. The selected account balance reflects it from the payment date; spending totals are unchanged.");
  await expect(page.getByText("Paid from Browser cash account · one debit in JPY", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Spending report" }).getByRole("region", { name: "Spending in original currencies" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("¥105,000", { exact: true })).toBeVisible();
  await page.goto("/transactions");
  await page.getByLabel("Search").fill("Travel card");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("card_settlement");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Card settlement/ })).toHaveCount(1);

  await page.goto("/transactions/transfer?q=Browser&kind=transfer&status=posted&page=2");
  await page.getByLabel("From account").selectOption({ label: "Browser cash account · cash · JPY" });
  await page.getByLabel("To account").selectOption({ label: "Browser investment account · investment · JPY" });
  await page.getByLabel("Amount sent").fill("3000");
  await page.getByLabel("Amount received").fill("2999");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByText("Same-currency transfers must send and receive the same amount.", { exact: true })).toBeVisible();
  await page.getByLabel("Amount received").fill("3000");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByRole("heading", { name: "Review transfer" })).toBeVisible();
  await expect(page.getByText("From · Browser cash account", { exact: true })).toBeVisible();
  await expect(page.getByText("To · Browser investment account", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm and post transfer" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  const sameCurrencyTransferUrl = await expectWorkspaceAction(page, "notice", "transferred", { q: "Browser", kind: "transfer", status: "posted", page: "2" });
  await expect(page.getByRole("heading", { name: "Browser cash account → Browser investment account" })).toBeVisible();
  await expect(page.getByText("Amounts sent and received", { exact: true })).toBeVisible();
  await expect(page.getByText("−¥3,000", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("+¥3,000", { exact: true }).first()).toBeVisible();

  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic transfer reversal");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expectWorkspaceAction(page, "notice", "voided", { q: "Browser", kind: "transfer", status: "posted", page: "2" });
  await expect(page.getByRole("heading", { name: "Voiding audit" })).toBeVisible();
  await expect(page.getByText("Synthetic transfer reversal", { exact: true })).toBeVisible();
  await page.goto(sameCurrencyTransferUrl);
  await expect(page.getByRole("complementary", { name: "Transaction inspector" }).getByText("Voided", { exact: true }).first()).toBeVisible();

  await page.goto("/transactions/transfer");
  await page.getByLabel("From account").selectOption({ label: "Browser cash account · cash · JPY" });
  await page.getByLabel("To account").selectOption({ label: "Browser VND account · cash · VND" });
  await page.getByLabel("Amount sent").fill("1000");
  await page.getByLabel("Amount received").fill("180000");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByText(/Actual amounts in JPY and VND/)).toBeVisible();
  await expect(page.getByText(/No exchange rate is inferred or recorded/)).toBeVisible();
  await capture(page, "issue-7-transfer-desktop.png");
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  await expect(page).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=transferred$/);
  await expect(page.getByText("−¥1,000", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("+₫180,000", { exact: true }).first()).toBeVisible();

  await page.goto(`/transactions/adjustment?q=Synthetic&kind=balance_adjustment&status=posted&from=${cardDate}&to=${cardDate}&page=2`);
  await page.getByLabel("Account", { exact: true }).selectOption({ label: "Browser VND account · cash · VND" });
  await page.getByLabel("Signed amount").fill("100");
  await page.getByLabel("Why is the balance changing?").fill("Synthetic VND reconciliation");
  await page.getByRole("button", { name: "Review adjustment" }).click();
  await expect(page.getByRole("heading", { name: "Review balance adjustment" })).toBeVisible();
  await expect(page.getByText("+₫100", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post adjustment" }).click();
  await expectWorkspaceAction(page, "notice", "adjusted", { q: "Synthetic", kind: "balance_adjustment", status: "posted", from: cardDate, to: cardDate, page: "2" });
  await expect(page.getByRole("heading", { name: "Adjustment explanation" })).toBeVisible();
  await expect(page.getByText("Synthetic VND reconciliation", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Income report" }).getByRole("region", { name: "Income in original currencies" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Spending report" }).getByRole("region", { name: "Spending in original currencies" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Cash balances now" }).getByText("₫180,100", { exact: true })).toBeVisible();

  await page.goto("/transactions");
  await page.getByLabel("Search").fill("Browser cash account");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("transfer");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Browser cash account → Browser VND account/ })).toHaveCount(1);

  await page.goto("/transactions");
  await page.getByLabel("Search").fill("Synthetic VND reconciliation");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("balance_adjustment");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Balance adjustment/ })).toHaveCount(1);
  await page.goto("/transactions/transfer");
  await page.getByLabel("From account").selectOption({ label: "Browser cash account · cash · JPY" });
  await page.getByLabel("To account").selectOption({ label: "Browser VND account · cash · VND" });
  await page.getByLabel("Amount sent").fill("2500");
  await page.getByLabel("Amount received").fill("450000");
  await page.getByLabel("Economic date").fill(futurePaymentDate);
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByRole("heading", { name: "Review transfer" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  await expect(page).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=transferred$/);
  await expect(page.getByText(/^Effective time ·/)).toHaveCount(0);
  await expect(page.getByText(/^Recorded at ·/)).toBeVisible();

  await page.goto("/transactions/adjustment");
  await page.getByLabel("Account", { exact: true }).selectOption({ label: "Browser VND account · cash · VND" });
  await page.getByLabel("Signed amount").fill("350");
  await page.getByLabel("Economic date").fill(futurePaymentDate);
  await page.getByLabel("Why is the balance changing?").fill("Synthetic future-effective adjustment");
  await page.getByRole("button", { name: "Review adjustment" }).click();
  await expect(page.getByRole("heading", { name: "Review balance adjustment" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post adjustment" }).click();
  await expect(page).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=adjusted$/);

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Income report" }).getByRole("region", { name: "Income in original currencies" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Spending report" }).getByRole("region", { name: "Spending in original currencies" }).getByText("¥10,000", { exact: true })).toBeVisible();
  const todayBalances = page.getByRole("region", { name: "Cash balances now" });
  await expect(todayBalances.getByText("¥104,000", { exact: true })).toBeVisible();
  await expect(todayBalances.getByText("₫180,100", { exact: true })).toBeVisible();


  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/transactions");
  await mobile.getByLabel("Search").fill("Salary");
  await mobile.getByRole("button", { name: "Filters" }).click();
  await mobile.getByLabel("Type").selectOption("income");
  await mobile.getByLabel("Status").selectOption("posted");
  await mobile.getByLabel("From").fill(economicDate);
  await mobile.getByLabel("Through").fill(economicDate);
  await mobile.getByRole("button", { name: "Apply filters" }).click();
  await expect(mobile.getByRole("link", { name: /Salary/ })).toHaveCount(1);
  const dimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `mobile layout overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  await mobile.getByRole("region", { name: "Transaction list" }).scrollIntoViewIfNeeded();
  await capture(mobile, "issue-5-transactions-mobile.png", false);

  await mobile.getByLabel("Search").fill("no matching synthetic transaction");
  await mobile.getByRole("button", { name: "Filters" }).click();
  await mobile.getByRole("button", { name: "Apply filters" }).click();
  await expect(mobile.getByRole("heading", { name: "No matching transactions" })).toBeVisible();
  await mobile.goto("/transactions/settlement");
  await mobile.getByLabel("Settlement amount").fill("10000");
  await mobile.getByLabel("Credit card").selectOption({ label: "Travel card" });
  await mobile.getByLabel("Pay from funded account").selectOption({ label: "Browser cash account · cash · JPY" });
  await mobile.getByLabel("Payment date").fill(cardDate);
  await mobile.getByLabel(/Note/).fill("Card payment");
  await expect(mobile.getByText(/Faylo does not track outstanding card balances/)).toBeVisible();
  const settlementDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(settlementDimensions.scrollWidth <= settlementDimensions.viewportWidth, `mobile settlement layout overflows by ${settlementDimensions.scrollWidth - settlementDimensions.viewportWidth}px`);
  await mobile.setViewportSize({ width: 390, height: 1600 });
  await mobile.evaluate(() => window.scrollTo(0, 0));
  await capture(mobile, "issue-6-card-settlement-mobile.png", false);
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto("/transactions/adjustment");
  await mobile.getByLabel("Account", { exact: true }).selectOption({ label: "Browser investment account · investment · JPY" });
  await mobile.getByLabel("Signed amount").fill("-250");
  await mobile.getByLabel("Why is the balance changing?").fill("Synthetic mobile balance reconciliation");
  await mobile.getByRole("button", { name: "Review adjustment" }).click();
  await expect(mobile.getByRole("heading", { name: "Review balance adjustment" })).toBeVisible();
  await expect(mobile.getByText("−¥250", { exact: true })).toBeVisible();
  const movementDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(movementDimensions.scrollWidth <= movementDimensions.viewportWidth, `mobile adjustment layout overflows by ${movementDimensions.scrollWidth - movementDimensions.viewportWidth}px`);
  await mobile.setViewportSize({ width: 390, height: 1600 });
  await mobile.evaluate(() => window.scrollTo(0, 0));
  await capture(mobile, "issue-7-adjustment-mobile.png");
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.getByRole("button", { name: "Confirm and post adjustment" }).click();
  await expect(mobile).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=adjusted$/);
  await expect(mobile.getByRole("complementary", { name: "Transaction inspector" }).getByText("−¥250", { exact: true })).toBeVisible();
  const transactionCloseBox = await mobile.getByRole("link", { name: "Close transaction inspector" }).boundingBox();
  assert.ok(transactionCloseBox && transactionCloseBox.width >= 44 && transactionCloseBox.height >= 44, "mobile transaction inspector close target must be at least 44×44px");
  await mobileContext.close();

  for (let index = 0; index < 40; index += 1) {
    await page.goto("/transactions?create=expense");
    await page.getByLabel("Amount", { exact: true }).fill("1");
    await page.getByLabel("Category").selectOption({ label: "Transit" });
    await page.getByLabel("Payment method and account").selectOption({ label: "Pocket cash · cash · Browser cash account" });
    await page.getByLabel(/Merchant or source/).fill(`Pagination seed ${index + 1}`);
    await page.getByRole("button", { name: "Save transaction" }).click();
    await expectWorkspaceAction(page, "notice", "created");
  }

  await page.goto("/transactions");
  const listScroll = page.locator("[data-master-list-scroll]");
  const scrollDiagnostics = await listScroll.evaluate((element) => {
    element.scrollTop = 160;
    const rect = element.getBoundingClientRect();
    return {
      initialScroll: element.scrollTop,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflowY: getComputedStyle(element).overflowY,
      rectHeight: rect.height,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rows: element.querySelectorAll("[data-master-item-id]").length,
      totalCount: document.querySelector(".transaction-list-title-row p")?.textContent ?? null,
    };
  });
  assert.ok(scrollDiagnostics.rows >= 40, `pagination fixture should render enough rows: ${JSON.stringify(scrollDiagnostics)}`);
  assert.ok(scrollDiagnostics.scrollHeight > scrollDiagnostics.clientHeight, `transaction list should overflow its viewport: ${JSON.stringify(scrollDiagnostics)}`);
  const initialScroll = scrollDiagnostics.initialScroll;
  assert.ok(initialScroll > 0, `transaction list should have a scrollable history: ${JSON.stringify(scrollDiagnostics)}`);
  await page.getByRole("link", { name: "Add transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("25");
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await page.getByLabel("Payment method and account").selectOption({ label: "Pocket cash · cash · Browser cash account" });
  await page.getByLabel(/Merchant or source/).fill("Scroll-preserved action");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created");
  await expect(page).not.toHaveURL(/listScroll=/);
  await expect.poll(() => listScroll.evaluate((element) => element.scrollTop)).toBe(initialScroll);

  await page.goto("/transactions");
  await expect(page.getByRole("link", { name: "Next", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Add transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("500");
  const cancelPageWarningPromise = page.waitForEvent("dialog");
  const cancelPageNavigation = page.getByRole("link", { name: "Next", exact: true }).click();
  const cancelPageWarning = await cancelPageWarningPromise;
  await cancelPageWarning.dismiss();
  await cancelPageNavigation;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("500");

  const confirmPageWarningPromise = page.waitForEvent("dialog");
  const confirmPageNavigation = page.getByRole("link", { name: "Next", exact: true }).click();
  const confirmPageWarning = await confirmPageWarningPromise;
  await confirmPageWarning.accept();
  await confirmPageNavigation;
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("link", { name: "Add transaction" })).toBeVisible();
});
