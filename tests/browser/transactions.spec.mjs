import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";

test.describe.configure({ mode: "serial" });

async function capture(page, filename, fullPage = true) {
  const outputDirectory = (filename.startsWith("issue-6-") || filename.startsWith("issue-7-")) && process.env.SAVE_BROWSER_SCREENSHOTS === "1" ? "docs/screenshots" : "test-results";
  const outputPath = path.resolve(process.cwd(), outputDirectory, filename);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await page.screenshot({ fullPage, path: outputPath });
}
async function captureIssue36(page, filename, fullPage = true) {
  const outputPath = path.resolve(process.cwd(), "artifacts/issue-36", filename);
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
  const trackedAssets = page.getByRole("region", { name: "Estimated net worth" });
  const accountsRegion = page.getByRole("region", { name: "Accounts" });
  await expect(trackedAssets.getByTestId("tracked-assets-total")).toHaveText("¥100,000");
  // The investment account has contributions but no typed value: its ledger amount is never shown as its value (#108).
  await expect(accountsRegion.getByText("Investments · 1 account · 1 no value", { exact: true })).toBeVisible();
  await expect(accountsRegion.getByText("No value yet", { exact: true })).toBeVisible();
  await expect(accountsRegion.getByText("¥50,000", { exact: true })).toHaveCount(0);
  await expect(trackedAssets.getByText("¥150,000", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("No posted income or spending this period.", { exact: true })).toBeVisible();
  await page.goto("/?month=2000-01");
  await expect(trackedAssets.getByTestId("tracked-assets-total")).toHaveText("¥100,000");
  await expect(trackedAssets).toContainText("Latest balances");
  // Investment rows no longer show an as-of time (the approved mockup): the Cash group summary stands in for the account list.
  await expect(accountsRegion.getByText(/^Cash · \d+ accounts?/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("Insufficient tracking history.", { exact: true })).toBeVisible();
  await page.goto("/categories");
  // The Categories page (#128): a row is an anchor (.cat-row) and the details open in a named drawer (role=dialog).
  // The helpers take the page so the mobile context can reuse them.
  const categoryRow = (target, name) => target.locator(".cat-row").filter({ has: target.locator(".cat-row-name", { hasText: name }) });
  const categoryDrawer = (target, name) => target.getByRole("dialog", { name, exact: true });
  const closeDrawer = async (target, drawer) => {
    await target.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  };
  await expect(page.locator(".cat-empty-state").getByRole("heading", { name: "No categories yet", exact: true })).toBeVisible();
  await captureIssue36(page, "categories-empty-desktop.png");
  await page.goto("/categories?month=2000-01");
  await expect(page.locator(".cat-empty-state").getByRole("heading", { name: "No categories yet", exact: true })).toBeVisible();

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

  const createDialog = page.getByRole("dialog", { name: "Add category", exact: true });
  await createDialog.getByLabel("Category name").fill("Food");
  await createDialog.getByRole("button", { name: "Add category", exact: true }).click();
  await expect(categoryRow(page, "Food")).toBeVisible();

  await page.goto("/categories?create=category");
  await createDialog.getByLabel("Category name").fill("Transport");
  await createDialog.getByRole("button", { name: "Add category", exact: true }).click();
  await expect(categoryRow(page, "Transport")).toBeVisible();

  await page.goto("/categories?create=category");
  await createDialog.getByRole("radio", { name: "Income", exact: true }).click();
  await createDialog.getByLabel("Category name").fill("Salary");
  await createDialog.getByRole("button", { name: "Add category", exact: true }).click();
  // The save must finish (the drawer closes on its redirect) before the next navigation, or the request is cut off mid-write.
  await expect(createDialog).toBeHidden();
  // Income categories live under the Income tab (#144 tabs), not the default Expenses tab.
  await page.goto("/categories?tab=income");
  await expect(categoryRow(page, "Salary")).toBeVisible();

  // A period with no transactions has incomplete coverage. The expense coverage note sits under Total spent (#128 D1), and the Income section shows its own.
  await page.goto("/categories?month=2000-01");
  const coverageSpentCard = page.getByRole("region", { name: "Monthly budget summary", exact: true }).locator(".cat-stat").filter({ hasText: "Total spent" });
  await expect(coverageSpentCard).toContainText("Insufficient tracking history");
  await captureIssue36(page, "categories-incomplete-history-desktop.png");
  // The income coverage note sits under the Received total, in the Income tab's one summary card (#130).
  await page.goto("/categories?month=2000-01&tab=income");
  await expect(page.getByRole("region", { name: "Income summary" })).toContainText("Insufficient tracking history");
  await page.goto("/categories?month=2000-01");
  await page.goto("/categories");

  await categoryRow(page, "Transport").click();
  const transportDrawer = categoryDrawer(page, "Transport");
  await expect(transportDrawer).toBeVisible();
  await transportDrawer.getByRole("button", { name: "Category settings", exact: true }).click();
  await transportDrawer.getByLabel("Category name", { exact: true }).fill("Transit");
  await transportDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categorySaved=1$/);
  const transitDrawer = categoryDrawer(page, "Transit");
  await expect(transitDrawer.getByRole("status")).toContainText("Category name updated.");
  await expect(categoryRow(page, "Transit")).toBeVisible();

  await page.goto("/settings");
  const pocketCashDrawer = await openAddPaymentMethod(page);
  await pocketCashDrawer.getByLabel("Method type").selectOption("cash");
  await pocketCashDrawer.getByLabel("Method name").fill("Pocket cash");
  await pocketCashDrawer.getByLabel("Linked bank or cash account").selectOption({ label: "Browser cash account · JPY" });
  await pocketCashDrawer.getByRole("button", { name: "Add payment method", exact: true }).click();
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
  const originalUrl = await expectWorkspaceAction(page, "notice", "created", { q: "Lunch", kind: "expense", status: "posted", page: null });
  await expect(page.getByRole("status")).toContainText("Transaction posted.");
  await expect(page.getByRole("heading", { name: "Lunch" })).toBeVisible();
  await expect(page.getByText("Original currency amount", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByText("−¥1,200", { exact: true })).toBeVisible();
  await expect(page.getByText("Economic date", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Effective time ·/)).toHaveCount(0);
  await expect(page.getByText(/^Recorded at ·/)).toBeVisible();

  await page.goto("/");
  const summary = page.getByRole("region", { name: "Monthly summary" });
  await expect(summary.getByText("¥1,200", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥98,800");
  const categoryBudgets = page.getByRole("region", { name: "Spending by category" });
  // The Spending card has no Manage categories link (mockup header); budgets are edited on Categories.
  await expect(categoryBudgets.getByRole("link", { name: "Manage categories" })).toHaveCount(0);
  await expect(categoryBudgets.locator("input, select, button")).toHaveCount(0);
  await page.goto(`/categories?month=${economicDate.slice(0, 7)}`);
  await categoryRow(page, "Food").click();
  const previewFoodDrawer = categoryDrawer(page, "Food");
  await expect(previewFoodDrawer).toBeVisible();
  await previewFoodDrawer.getByRole("button", { name: "Set budget", exact: true }).click();
  await previewFoodDrawer.getByLabel("Monthly limit · JPY").fill("2000");
  await previewFoodDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(previewFoodDrawer.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(previewFoodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,000");
  await page.goto("/");
  // Dashboard Budget progress card: "¥X of ¥Y", two-decimal share and remaining yen.
  const budgetPreview = page.getByRole("region", { name: "Budget progress" });
  await expect(budgetPreview).toContainText("¥1,200 of ¥2,000");
  await expect(budgetPreview).toContainText("60.00%");
  await expect(budgetPreview).toContainText("¥800 left");
  await expect(budgetPreview.getByRole("progressbar", { name: "Food budget progress" })).toHaveAttribute("aria-valuenow", "60");

  const categoryMonth = economicDate.slice(0, 7);
  const previousMonthDate = new Date(`${categoryMonth}-01T00:00:00.000Z`);
  previousMonthDate.setUTCMonth(previousMonthDate.getUTCMonth() - 1);
  const previousCategoryMonth = previousMonthDate.toISOString().slice(0, 7);
  // The Categories period label (#103): a default-day period reads as its month name, the current one "so far".
  const reportingMonthLabel = (month) => {
    const name = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00.000Z`));
    const currentMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 7);
    return month === currentMonth ? `${name} · so far` : `${name} ${month.slice(0, 4)}`;
  };
  await page.goto(`/categories?month=${categoryMonth}`);
  // Each month change happens with the drawer closed (the drawer is modal).
  const visitMonth = async (month) => {
    // The month is reached by its URL, not by the period control: the control's own navigation is covered by
    // issue-196-period-control.spec.mjs, and this flow is close to its time budget. The previous-month budget
    // step is set on a month with no transactions, which the control cannot choose (#196 bounds).
    await page.goto(`/categories?month=${month}`);
    await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(month);
  };
  // Expenses and Income are tabs (#144); one panel shows at a time.
  await expect(page.getByRole("tab", { name: /^Expenses \(/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Income \(/ })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: /^Expenses/ })).toBeVisible();

  await categoryRow(page, "Transit").click();
  await expect(transitDrawer).toBeVisible();
  await transitDrawer.getByRole("button", { name: "Set budget", exact: true }).click();
  await transitDrawer.getByLabel("Monthly limit · JPY").fill("3500");
  await transitDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(transitDrawer.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(transitDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("3,500");
  await expect(transitDrawer.locator(".cat-drawer-meta")).toContainText(`Expense · ${reportingMonthLabel(categoryMonth)}`);

  await closeDrawer(page, transitDrawer);
  await visitMonth(previousCategoryMonth);
  await categoryRow(page, "Food").click();
  const foodDrawer = categoryDrawer(page, "Food");
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Set budget", exact: true }).click();
  await foodDrawer.getByLabel("Monthly limit · JPY").fill("4100");
  await foodDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(foodDrawer.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("4,100");
  await expect(foodDrawer.locator(".cat-drawer-meta")).toContainText(`Expense · ${reportingMonthLabel(previousCategoryMonth)}`);

  await closeDrawer(page, foodDrawer);
  await visitMonth(categoryMonth);
  const budgetSummary = page.getByRole("region", { name: "Monthly budget summary", exact: true });
  // Budgeted categories: Food 2,000 and Transit 3,500. Spent: Lunch 1,200 on Food, so 21.81% and 4,300 remaining.
  await expect(budgetSummary.locator(".cat-stat").filter({ hasText: "Monthly budget" })).toContainText("¥5,500");
  const spentCard = budgetSummary.locator(".cat-stat").filter({ hasText: "Total spent" });
  await expect(spentCard).toContainText("¥1,200");
  await expect(spentCard).toContainText("21.81% of budget");
  await expect(spentCard.getByRole("progressbar", { name: "Budget used", exact: true })).toHaveAttribute("aria-valuenow", "21");
  await expect(budgetSummary.locator(".cat-stat").filter({ hasText: "Remaining" })).toContainText("¥4,300");
  await expect(categoryRow(page, "Food")).toBeVisible();
  await captureIssue36(page, "categories-populated-desktop.png");

  await categoryRow(page, "Food").click();
  await expect(foodDrawer.getByRole("heading", { name: "Food", exact: true })).toBeVisible();
  await expect(foodDrawer.locator(".cat-drawer-meta")).toContainText(`Expense · ${reportingMonthLabel(categoryMonth)}`);
  const foodSettingsToggle = foodDrawer.getByRole("button", { name: "Category settings", exact: true });
  await expect(foodSettingsToggle).toHaveAttribute("aria-expanded", "false");
  await expect(foodDrawer.locator('input[name="name"]')).toBeHidden();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  const foodBudgetInput = foodDrawer.getByLabel("Monthly limit · JPY");
  await expect(foodBudgetInput).toHaveValue("2,000");
  await captureIssue36(page, "categories-selected-budget-editing-desktop.png");

  // Rows and the header are behind the modal drawer, so the discard guard runs on Escape (the close path).
  await foodBudgetInput.fill("2200");
  const cancelBudgetSwitch = page.waitForEvent("dialog");
  const cancelBudgetSwitchEscape = page.keyboard.press("Escape");
  const budgetSwitchDialog = await cancelBudgetSwitch;
  assert.match(budgetSwitchDialog.message(), /unsaved changes/);
  await budgetSwitchDialog.dismiss();
  await cancelBudgetSwitchEscape;
  await expect(foodDrawer).toBeVisible();
  await expect(foodBudgetInput).toHaveValue("2,200");

  const acceptBudgetSwitch = page.waitForEvent("dialog");
  const acceptBudgetSwitchEscape = page.keyboard.press("Escape");
  (await acceptBudgetSwitch).accept();
  await acceptBudgetSwitchEscape;
  await expect(foodDrawer).toBeHidden();

  await categoryRow(page, "Transit").click();
  await expect(transitDrawer).toBeVisible();
  await transitDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(transitDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("3,500");
  await expect(transitDrawer.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await transitDrawer.getByRole("button", { name: "Category settings", exact: true }).click();
  await transitDrawer.getByLabel("Category name", { exact: true }).fill("Transit draft");
  const acceptRenameSwitch = page.waitForEvent("dialog");
  const acceptRenameSwitchEscape = page.keyboard.press("Escape");
  (await acceptRenameSwitch).accept();
  await acceptRenameSwitchEscape;
  await expect(transitDrawer).toBeHidden();

  await categoryRow(page, "Food").click();
  await expect(foodDrawer.getByRole("heading", { name: "Food", exact: true })).toBeVisible();
  await expect(foodDrawer.getByRole("alert")).toHaveCount(0);
  await expect(foodSettingsToggle).toHaveAttribute("aria-expanded", "false");
  await foodSettingsToggle.click();
  const foodRename = foodDrawer.getByLabel("Category name", { exact: true });
  await expect(foodRename).toHaveValue("Food");

  // The period picker cannot be reached while the drawer is open, so the unsaved rename is guarded on Escape instead.
  await foodRename.fill("Food month draft");
  const cancelMonthChange = page.waitForEvent("dialog");
  const cancelMonthEscape = page.keyboard.press("Escape");
  const monthChangeDialog = await cancelMonthChange;
  assert.match(monthChangeDialog.message(), /unsaved changes/);
  await monthChangeDialog.dismiss();
  await cancelMonthEscape;
  await expect(foodRename).toHaveValue("Food month draft");
  await expect.poll(() => new URL(page.url()).searchParams.get("month")).toBe(categoryMonth);

  const acceptMonthChange = page.waitForEvent("dialog");
  const acceptMonthEscape = page.keyboard.press("Escape");
  (await acceptMonthChange).accept();
  await acceptMonthEscape;
  await expect(foodDrawer).toBeHidden();
  await visitMonth(previousCategoryMonth);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("4,100");
  await expect(foodDrawer.locator(".cat-drawer-meta")).toContainText(`Expense · ${reportingMonthLabel(previousCategoryMonth)}`);
  await expect(foodDrawer.getByRole("alert")).toHaveCount(0);
  await foodDrawer.getByRole("button", { name: "Category settings", exact: true }).click();
  await expect(foodDrawer.getByLabel("Category name", { exact: true })).toHaveValue("Food");

  await closeDrawer(page, foodDrawer);
  await visitMonth(categoryMonth);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  const currentFoodBudgetInput = foodDrawer.getByLabel("Monthly limit · JPY");
  await expect(currentFoodBudgetInput).toHaveValue("2,000");
  await currentFoodBudgetInput.fill("2200");
  await foodDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(foodDrawer.getByText("Budget saved.", { exact: true })).toBeVisible();
  await expect(currentFoodBudgetInput).toHaveValue("2,200");

  // A successful save clears the draft: closing the drawer after it must not ask.
  let unexpectedSavePrompt = false;
  const savePromptListener = (dialog) => { unexpectedSavePrompt = true; void dialog.dismiss(); };
  page.on("dialog", savePromptListener);
  await page.keyboard.press("Escape");
  await expect(foodDrawer).toBeHidden();
  page.off("dialog", savePromptListener);
  assert.equal(unexpectedSavePrompt, false, "successful budget save should clear its draft state");

  await categoryRow(page, "Transit").click();
  await expect(transitDrawer).toBeVisible();
  await transitDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(transitDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("3,500");
  await expect(transitDrawer.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await closeDrawer(page, transitDrawer);
  await visitMonth(previousCategoryMonth);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("4,100");
  await expect(foodDrawer.getByText("Budget saved.", { exact: true })).toHaveCount(0);

  await closeDrawer(page, foodDrawer);
  await visitMonth(categoryMonth);
  await categoryRow(page, "Transit").click();
  await expect(transitDrawer).toBeVisible();
  await transitDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await transitDrawer.getByRole("button", { name: "Remove budget", exact: true }).click();
  // The budget panel stays open after a removal, so the add form is shown in place of the editor.
  await expect(transitDrawer.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await captureIssue36(page, "categories-budget-empty-desktop.png");
  await closeDrawer(page, transitDrawer);
  await expect(categoryRow(page, "Transit")).toContainText("No budget");
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,200");

  await closeDrawer(page, foodDrawer);
  await visitMonth(previousCategoryMonth);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await foodDrawer.getByRole("button", { name: "Remove budget", exact: true }).click();
  await expect(foodDrawer.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await closeDrawer(page, foodDrawer);
  await visitMonth(categoryMonth);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(currentFoodBudgetInput).toHaveValue("2,200");

  // A save that the server rejects keeps the draft; the unsaved change is then discarded on Escape.
  await currentFoodBudgetInput.fill("2400");
  await foodDrawer.locator('form input[name="monthStart"]').evaluate((input) => { input.value = "2999-01-01"; });
  await foodDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(foodDrawer.getByText("Budgets are available for the current or a past reporting period.", { exact: true })).toBeVisible();
  await expect(currentFoodBudgetInput).toHaveValue("2,400");
  const acceptErrorSwitch = page.waitForEvent("dialog");
  const acceptErrorSwitchEscape = page.keyboard.press("Escape");
  (await acceptErrorSwitch).accept();
  await acceptErrorSwitchEscape;
  await expect(foodDrawer).toBeHidden();
  await categoryRow(page, "Transit").click();
  await expect(transitDrawer.getByRole("button", { name: "Set budget", exact: true })).toBeVisible();
  await expect(transitDrawer.getByText("Budgets are available for the current or a past reporting period.", { exact: true })).toHaveCount(0);
  await closeDrawer(page, transitDrawer);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,200");
  await expect(foodDrawer.getByText("Budgets are available for the current or a past reporting period.", { exact: true })).toHaveCount(0);
  await foodDrawer.locator('form input[name="monthStart"]').evaluate((input, month) => { input.value = `${month}-01`; }, categoryMonth);
  await foodDrawer.getByLabel("Monthly limit · JPY").fill("2000");
  await foodDrawer.getByRole("button", { name: "Save", exact: true }).click();
  await expect(foodDrawer.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(foodDrawer.getByText("Budget saved.", { exact: true })).toBeVisible();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,000");

  // Closing with the Close button after a successful save does not ask either.
  let unexpectedClosePrompt = false;
  const closePromptListener = (dialog) => { unexpectedClosePrompt = true; void dialog.dismiss(); };
  page.on("dialog", closePromptListener);
  await foodDrawer.getByRole("button", { name: "Close", exact: true }).click();
  page.off("dialog", closePromptListener);
  assert.equal(unexpectedClosePrompt, false, "successful save should clear the saved form's draft state");
  await expect(foodDrawer).toBeHidden();

  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  const unsavedFoodBudget = foodDrawer.getByLabel("Monthly limit · JPY");
  await unsavedFoodBudget.fill("2100");
  const cancelClose = page.waitForEvent("dialog");
  const cancelCloseClick = foodDrawer.getByRole("button", { name: "Close", exact: true }).click();
  (await cancelClose).dismiss();
  await cancelCloseClick;
  await expect(unsavedFoodBudget).toHaveValue("2,100");
  const acceptClose = page.waitForEvent("dialog");
  const acceptCloseClick = foodDrawer.getByRole("button", { name: "Close", exact: true }).click();
  (await acceptClose).accept();
  await acceptCloseClick;
  await expect(foodDrawer).toBeHidden();
  await expect(page).not.toHaveURL(/selected=/);

  // Browser back is guarded like the close: an unsaved budget asks before the drawer's history entry is left.
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,000");
  await foodDrawer.getByLabel("Monthly limit · JPY").fill("2100");
  const cancelBack = page.waitForEvent("dialog");
  await page.evaluate(() => window.history.back());
  const cancelBackWarning = await cancelBack;
  assert.match(cancelBackWarning.message(), /unsaved changes/);
  await cancelBackWarning.dismiss();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,100");
  const acceptBack = page.waitForEvent("dialog");
  await page.evaluate(() => window.history.back());
  (await acceptBack).accept();
  await expect(foodDrawer).toBeHidden();
  await expect(page).not.toHaveURL(/selected=/);

  await page.goto(`/categories?month=${categoryMonth}`);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,000");
  await captureIssue36(page, "categories-selected-budget-editing-desktop.png");

  await foodDrawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(foodDrawer).toBeHidden();
  await expect(page).not.toHaveURL(/selected=/);

  await page.getByRole("link", { name: "Add category", exact: true }).click();
  await expect(createDialog).toBeVisible();
  await expect(createDialog.getByRole("heading", { name: "Add category", exact: true })).toBeVisible();
  await captureIssue36(page, "categories-create-desktop.png");
  await createDialog.getByLabel("Category name").fill("Synthetic Home");
  await createDialog.getByRole("button", { name: "Add category", exact: true }).click();
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/categories" && url.searchParams.get("month") === categoryMonth && url.searchParams.get("categoryCreated") === "1";
  }).toBe(true);
  await expect(categoryRow(page, "Synthetic Home")).toBeVisible();

  await page.getByRole("link", { name: "Add category", exact: true }).click();
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel("Category name").fill("Synthetic Redirect Guard");
  await createDialog.locator('input[name="returnTo"]').evaluate((input) => { input.value = "https://external.invalid/"; });
  await createDialog.getByRole("button", { name: "Add category", exact: true }).click();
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
  await expect(categoryMobile.getByRole("heading", { level: 1, name: "Categories", exact: true })).toBeVisible();
  const categoryMobileDimensions = await categoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(categoryMobileDimensions.scrollWidth <= categoryMobileDimensions.viewportWidth, `categories mobile layout overflows by ${categoryMobileDimensions.scrollWidth - categoryMobileDimensions.viewportWidth}px`);
  await captureIssue36(categoryMobile, "categories-populated-mobile.png", false);
  await categoryRow(categoryMobile, "Food").click();
  const categoryMobileDrawer = categoryDrawer(categoryMobile, "Food");
  await expect(categoryMobileDrawer).toBeVisible();
  await categoryMobileDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(categoryMobileDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,000");
  await expect(categoryMobileDrawer.locator(".cat-drawer-meta")).toContainText(`Expense · ${reportingMonthLabel(categoryMonth)}`);
  const categoryCloseBox = await categoryMobileDrawer.getByRole("button", { name: "Close", exact: true }).boundingBox();
  assert.ok(categoryCloseBox && categoryCloseBox.width >= 44 && categoryCloseBox.height >= 44, "mobile category drawer close target must be at least 44×44px");
  await captureIssue36(categoryMobile, "categories-selected-mobile.png", false);
  const selectedCategoryDimensions = await categoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(selectedCategoryDimensions.scrollWidth <= selectedCategoryDimensions.viewportWidth, `selected category mobile layout overflows by ${selectedCategoryDimensions.scrollWidth - selectedCategoryDimensions.viewportWidth}px`);
  await categoryMobileDrawer.locator(".cat-budget-toggle").scrollIntoViewIfNeeded();
  await captureIssue36(categoryMobile, "categories-budget-editing-mobile.png", false);
  await categoryMobileDrawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(categoryMobileDrawer).toBeHidden();
  await categoryRow(categoryMobile, "Transit").click();
  const categoryMobileTransit = categoryDrawer(categoryMobile, "Transit");
  await expect(categoryMobileTransit.getByRole("button", { name: "Set budget", exact: true })).toBeVisible();
  await categoryMobileTransit.locator(".cat-budget-toggle").scrollIntoViewIfNeeded();
  await captureIssue36(categoryMobile, "categories-budget-empty-mobile.png", false);
  await categoryMobileTransit.getByRole("button", { name: "Close", exact: true }).click();
  await expect(categoryMobileTransit).toBeHidden();
  await categoryMobile.getByRole("link", { name: "Add category", exact: true }).click();
  await captureIssue36(categoryMobile, "categories-create-mobile.png", false);
  await categoryMobileContext.close();

  await page.goto(`/categories?month=${categoryMonth}`);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Category settings", exact: true }).click();
  await foodDrawer.getByLabel("Archive this category", { exact: true }).check();
  await foodDrawer.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page).toHaveURL(/categoryArchived=1$/);
  await expect(foodDrawer.getByRole("status")).toContainText("Category archived. Existing transactions keep their history.");
  await expect(foodDrawer.locator(".cat-drawer-meta")).toContainText("Archived");

  const correctionSource = new URL(originalUrl);
  correctionSource.searchParams.set("from", economicDate);
  correctionSource.searchParams.set("to", economicDate);
  await page.goto(correctionSource.toString());
  await page.getByRole("link", { name: "Correct transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("1500");
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await page.getByLabel("Why is this being corrected?").fill("Corrected amount and category");
  await page.getByRole("button", { name: "Save correction" }).click();
  const replacementUrl = await expectWorkspaceAction(page, "notice", "corrected", { q: "Lunch", kind: "expense", status: "posted", from: economicDate, to: economicDate, page: null });
  await expect(page.getByRole("status")).toContainText("Correction saved.");
  await expect(page.getByRole("dialog").getByText("−¥1,500", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥1,500", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥98,500");

  await page.goto(originalUrl);
  await expect(page.getByText("Voided · corrected", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Correction audit" })).toBeVisible();
  await expect(page.getByText("Corrected amount and category", { exact: true })).toBeVisible();

  await page.goto(replacementUrl);
  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic standalone void smoke test");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expectWorkspaceAction(page, "notice", "voided", { q: "Lunch", kind: "expense", status: "posted", from: economicDate, to: economicDate, page: null });
  await expect(page.getByRole("status")).toContainText("Transaction voided.");

  await page.goto("/");
  const recentActivity = page.getByRole("region", { name: "Recent activity" });
  await expect(recentActivity.getByText(/No posted activity yet\./)).toBeVisible();
  await expect(recentActivity.getByRole("link", { name: /Lunch/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("No posted income or spending this period.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥100,000");

  await page.goto("/transactions?create=income&q=Salary&kind=income&status=posted&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("5000");
  await page.getByLabel("Category").selectOption({ label: "Salary" });
  await page.getByLabel("Payment method and account").selectOption({ label: "Pocket cash · cash · Browser cash account" });
  await page.getByLabel(/Merchant or source/).fill("Salary");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created", { q: "Salary", kind: "income", status: "posted", page: null });

  await page.goto("/");
  const income = page.getByRole("region", { name: "Monthly summary" });
  await expect(income.getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥105,000");

  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill("999");

  const typeWarningPromise = page.waitForEvent("dialog");
  // #133: the type is a select in the drawer, so changing it is the same guarded switch the old tab links made.
  const typeSwitch = page.getByLabel("Transaction type", { exact: true }).selectOption("income");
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

  // #132: the drawer is modal, so the shell, the filters and the list behind an open draft cannot be used. Leaving goes
  // through the drawer: Escape asks first, and so does its close control (below).
  // The press is not awaited: the discard prompt blocks the page until the dialog is answered.
  const escapeWarningPromise = page.waitForEvent("dialog");
  const escapePress = page.keyboard.press("Escape");
  const escapeWarning = await escapeWarningPromise;
  assert.match(escapeWarning.message(), /unsaved changes/);
  await escapeWarning.dismiss();
  await escapePress;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  const closeWarningPromise = page.waitForEvent("dialog");
  const closeDraft = page.getByRole("button", { name: "Close", exact: true }).click();
  const closeWarning = await closeWarningPromise;
  await closeWarning.dismiss();
  await closeDraft;
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  const discardDraftWarningPromise = page.waitForEvent("dialog");
  const discardDraftClose = page.getByRole("button", { name: "Close", exact: true }).click();
  const discardDraftWarning = await discardDraftWarningPromise;
  await discardDraftWarning.accept();
  await discardDraftClose;
  await expect(page).not.toHaveURL(/create=expense/);

  await page.goto("/transactions");
  // #131: search is the top-bar field, applied on Enter; Filters keeps it.
  await page.locator("#header-search-input").fill("Lunch");
  await page.locator("#header-search-input").press("Enter");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("expense");
  await page.getByLabel("Status").selectOption("voided");
  await page.getByLabel("From").fill(economicDate);
  await page.getByLabel("Through").fill(economicDate);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText(/^Showing 2 of \d+ transactions$/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Lunch/ })).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Lunch Food .*Voided · corrected/ })).toBeVisible();
  await capture(page, "issue-5-transactions-desktop.png");
  // The list URL must carry every applied filter before it is read; the Lunch rows alone do not prove the navigation landed.
  await expect(page).toHaveURL(/[?&]kind=expense(&|$)/);
  await expect(page).toHaveURL(/[?&]status=voided(&|$)/);
  const filteredListUrl = page.url();
  await page.getByRole("link", { name: /Lunch Food .*Voided · corrected/ }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Lunch" })).toBeVisible();
  const selectedQuery = await page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
  assert.equal(selectedQuery.q, "Lunch");
  assert.equal(selectedQuery.kind, "expense");
  assert.equal(selectedQuery.status, "voided");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(filteredListUrl);
  await page.goto("/settings");
  const drawer = await openAddPaymentMethod(page);
  await drawer.getByLabel("Method type").selectOption("credit_card");
  await drawer.getByLabel("Method name").fill("Travel card");
  await expect(drawer.getByLabel("Linked bank or cash account")).toBeDisabled();
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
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
  await expectWorkspaceAction(page, "notice", "created", { q: "Card", kind: "expense", status: "posted", page: null });
  await expect(page.getByRole("dialog").getByText("−¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByText("Credit-card expense · no account movement", { exact: true })).toBeVisible();

  await page.goto("/");
  const cardSpending = page.getByRole("region", { name: "Monthly summary" });
  await expect(cardSpending.getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥105,000");

  await page.goto(`/transactions/settlement?q=Travel&kind=card_settlement&status=posted&from=${futurePaymentDate}&to=${futurePaymentDate}&page=2`);
  await expect(page.getByRole("heading", { name: "Settle a credit card" })).toBeVisible();
  await page.getByLabel("Settlement amount").fill("10000");
  // #132: the settlement form is in the drawer, whose accessible name also contains "Credit card"; the exact label is the select.
  await page.getByLabel("Credit card", { exact: true }).selectOption({ label: "Travel card" });
  await page.getByLabel("Pay from funded account").selectOption({ label: "Browser cash account · cash · JPY" });
  await page.getByLabel("Payment date").fill(futurePaymentDate);
  await page.getByLabel(/Note/).fill("Card payment");
  await expect(page.getByText(/Faylo does not track outstanding card balances/)).toBeVisible();
  await capture(page, "issue-6-card-settlement-desktop.png");
  await page.getByRole("button", { name: "Record card settlement" }).click();
  await expectWorkspaceAction(page, "notice", "settled", { q: "Travel", kind: "card_settlement", status: "posted", from: futurePaymentDate, to: futurePaymentDate, page: null });
  await expect(page.getByRole("status")).toHaveText("Card settlement recorded. The selected account balance reflects it from the payment date; spending totals are unchanged.");
  await expect(page.getByText("Paid from Browser cash account · one debit in JPY", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥105,000");
  await page.goto("/transactions");
  await page.locator("#header-search-input").fill("Travel card");
  await page.locator("#header-search-input").press("Enter");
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
  const sameCurrencyTransferUrl = await expectWorkspaceAction(page, "notice", "transferred", { q: "Browser", kind: "transfer", status: "posted", page: null });
  await expect(page.getByRole("heading", { name: "Browser cash account → Browser investment account" })).toBeVisible();
  await expect(page.getByText("Amounts sent and received", { exact: true })).toBeVisible();
  await expect(page.getByText("−¥3,000", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("+¥3,000", { exact: true }).first()).toBeVisible();

  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic transfer reversal");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expectWorkspaceAction(page, "notice", "voided", { q: "Browser", kind: "transfer", status: "posted", page: null });
  await expect(page.getByRole("heading", { name: "Voiding audit" })).toBeVisible();
  await expect(page.getByText("Synthetic transfer reversal", { exact: true })).toBeVisible();
  await page.goto(sameCurrencyTransferUrl);
  await expect(page.getByRole("dialog").getByText("Voided", { exact: true }).first()).toBeVisible();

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
  await expectWorkspaceAction(page, "notice", "adjusted", { q: "Synthetic", kind: "balance_adjustment", status: "posted", from: cardDate, to: cardDate, page: null });
  await expect(page.getByRole("heading", { name: "Adjustment explanation" })).toBeVisible();
  await expect(page.getByText("Synthetic VND reconciliation", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" })).toContainText("₫180,100");

  await page.goto("/transactions");
  await page.locator("#header-search-input").fill("Browser cash account");
  await page.locator("#header-search-input").press("Enter");
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("transfer");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Browser cash account → Browser VND account/ })).toHaveCount(1);

  await page.goto("/transactions");
  await page.locator("#header-search-input").fill("Synthetic VND reconciliation");
  await page.locator("#header-search-input").press("Enter");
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
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥10,000", { exact: true })).toBeVisible();
  const todayBalances = page.getByRole("region", { name: "Estimated net worth" });
  await expect(todayBalances.getByTestId("tracked-assets-total")).toHaveText("¥104,000");
  await expect(todayBalances).toContainText("₫180,100");


  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/transactions");
  await mobile.getByRole("button", { name: "Search transactions" }).click();
  await mobile.locator("#header-search-input").fill("Salary");
  await mobile.locator("#header-search-input").press("Enter");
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

  // The toggle opens the search field. It is retried until the field shows: a click that lands before the page has hydrated
  // does nothing, and the field then never opens. The field is clicked open only while it is hidden, so the toggle never closes it.
  await expect(async () => {
    if (!(await mobile.locator("#header-search-input").isVisible())) {
      await mobile.getByRole("button", { name: "Search transactions" }).click();
    }
    await expect(mobile.locator("#header-search-input")).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await mobile.locator("#header-search-input").fill("no matching synthetic transaction");

  await mobile.locator("#header-search-input").press("Enter");
  await mobile.getByRole("button", { name: "Filters" }).click();
  await mobile.getByRole("button", { name: "Apply filters" }).click();
  await expect(mobile.getByRole("heading", { name: "No matching transactions" })).toBeVisible();
  await mobile.goto("/transactions/settlement");
  await mobile.getByLabel("Settlement amount").fill("10000");
  await mobile.getByLabel("Credit card", { exact: true }).selectOption({ label: "Travel card" });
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
  await expect(mobile.getByRole("dialog").getByText("−¥250", { exact: true })).toBeVisible();
  const transactionCloseBox = await mobile.getByRole("button", { name: "Close", exact: true }).boundingBox();
  assert.ok(transactionCloseBox && transactionCloseBox.width >= 44 && transactionCloseBox.height >= 44, "mobile transaction drawer close target must be at least 44×44px");
  await mobileContext.close();
});

// The pagination history is split from the flow above (CI ran the single test past its 180 s limit). It runs after the flow on
// the same owner (one worker, serial), so the accounts and the Transit category already exist.
test("fresh-owner pagination: a seeded history pages, keeps its scroll position and asks before closing a drawer with edits", async ({ page }) => {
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
  // The page scrolls as in the mockup (#131): the list card grows with its rows and the window carries the position.
  await expect(page.locator(".tx-list-card")).toBeVisible();
  const scrollDiagnostics = await page.evaluate(() => {
    window.scrollTo({ top: 160, behavior: "instant" });
    return {
      initialScroll: window.scrollY,
      clientHeight: window.innerHeight,
      scrollHeight: document.documentElement.scrollHeight,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rows: document.querySelectorAll("[data-master-item-id]").length,
      totalCount: document.querySelector(".tx-count")?.textContent ?? null,
    };
  });
  // #161: a full page is ten rows. The seeded rows are on later pages; this page only has to overflow the viewport.
  assert.ok(scrollDiagnostics.rows >= 10, `pagination fixture should render enough rows: ${JSON.stringify(scrollDiagnostics)}`);
  assert.ok(scrollDiagnostics.scrollHeight > scrollDiagnostics.clientHeight, `transaction page should overflow its viewport: ${JSON.stringify(scrollDiagnostics)}`);
  const initialScroll = scrollDiagnostics.initialScroll;
  assert.ok(initialScroll > 0, `transaction page should have a scrollable history: ${JSON.stringify(scrollDiagnostics)}`);
  await page.getByRole("link", { name: "Add transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("25");
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await page.getByLabel("Payment method and account").selectOption({ label: "Pocket cash · cash · Browser cash account" });
  await page.getByLabel(/Merchant or source/).fill("Scroll-preserved action");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created");
  await expect(page).not.toHaveURL(/listScroll=/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialScroll);

  await page.goto("/transactions");
  await expect(page.getByRole("link", { name: "Next page", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Add transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("500");
  // #132: the drawer is modal, so the list's pager is reached through the drawer's Close, which asks first.
  const cancelPageWarningPromise = page.waitForEvent("dialog");
  const cancelPageClose = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const cancelPageWarning = await cancelPageWarningPromise;
  await cancelPageWarning.dismiss();
  await cancelPageClose;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("500");

  const confirmPageWarningPromise = page.waitForEvent("dialog");
  const confirmPageClose = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const confirmPageWarning = await confirmPageWarningPromise;
  await confirmPageWarning.accept();
  await confirmPageClose;
  await expect(page).not.toHaveURL(/create=expense/);
  await page.getByRole("link", { name: "Next page", exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("link", { name: "Add transaction" })).toBeVisible();
});
