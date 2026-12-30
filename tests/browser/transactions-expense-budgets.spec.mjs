import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { captureIssue36, expectWorkspaceAction, seedFlowOwner } from "./transactions-flow.mjs";
import { chooseAccount } from "./account-chooser.mjs";

// Fresh owner, part 2 of 4 (#187): one expense through the UI, the dashboard budget preview, and the category budget drawer
// (budgets set, changed, guarded and removed). The owner is seeded through the API: accounts, Food, Transit and Pocket cash.
test.describe.configure({ mode: "serial" });

test("fresh-owner expense: the Lunch entry, the dashboard budget preview and the category budget drawer", async ({ page, request }) => {
  await seedFlowOwner(request, { categories: { Food: "expense", Transit: "expense" } });
  const categoryRow = (target, name) => target.locator(".cat-row").filter({ has: target.locator(".cat-row-name", { hasText: name }) });
  const categoryDrawer = (target, name) => target.getByRole("dialog", { name, exact: true });
  const closeDrawer = async (target, drawer) => {
    await target.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  };
  const transitDrawer = categoryDrawer(page, "Transit");

  await page.goto("/transactions?create=expense&q=Lunch&kind=expense&status=posted&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("1200");
  const economicDate = await page.getByLabel("Transaction date").inputValue();
  await page.getByLabel("Category").selectOption({ label: "Food" });
  await chooseAccount(page, "Payment method and account", { name: "Browser cash account", detail: "Pocket cash · Cash" });
  await page.getByLabel(/Merchant or source/).fill("Lunch");
  await page.getByLabel(/^Note/).fill("Synthetic browser smoke entry");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created", { q: "Lunch", kind: "expense", status: "posted", page: null });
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
  await transitDrawer.getByLabel("Name", { exact: true }).fill("Transit draft");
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
  const foodRename = foodDrawer.getByLabel("Name", { exact: true });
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
  await expect(foodDrawer.getByLabel("Name", { exact: true })).toHaveValue("Food");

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
  await expect(transitDrawer.getByRole("status").filter({ hasText: "Budget removed." })).toBeVisible();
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
  await expect(foodDrawer.getByRole("status").filter({ hasText: "Budget removed." })).toBeVisible();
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
  await expect(foodDrawer.getByText("Budgets are available up to 12 months ahead.", { exact: true })).toBeVisible();
  await expect(currentFoodBudgetInput).toHaveValue("2,400");
  const acceptErrorSwitch = page.waitForEvent("dialog");
  const acceptErrorSwitchEscape = page.keyboard.press("Escape");
  (await acceptErrorSwitch).accept();
  await acceptErrorSwitchEscape;
  await expect(foodDrawer).toBeHidden();
  await categoryRow(page, "Transit").click();
  await expect(transitDrawer.getByRole("button", { name: "Set budget", exact: true })).toBeVisible();
  await expect(transitDrawer.getByText("Budgets are available up to 12 months ahead.", { exact: true })).toHaveCount(0);
  await closeDrawer(page, transitDrawer);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(foodDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,200");
  await expect(foodDrawer.getByText("Budgets are available up to 12 months ahead.", { exact: true })).toHaveCount(0);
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

});
