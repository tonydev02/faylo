import assert from "node:assert/strict";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { captureIssue36, expectAccountCreated } from "./transactions-flow.mjs";

// Fresh owner, part 1 of 4 (#187): the accounts, the net worth and the empty states, then the first categories and a payment
// method through the UI. Parts 2-4 are separate spec files with their own owners, seeded through the API (transactions-flow.mjs).
test.describe.configure({ mode: "serial" });

test("fresh-owner start: accounts, net worth, empty categories, the first categories and a payment method", async ({ page, browser }) => {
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
});
