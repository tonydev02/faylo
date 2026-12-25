import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";

const artifacts = path.resolve(process.cwd(), "artifacts/issue-38");

async function capture(page, filename) {
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ fullPage: false, path: path.join(artifacts, filename) });
}

async function createAccount(page, { name, kind, currency = "JPY", balance }) {
  await page.getByRole("link", { name: "Add account" }).click();
  await expect(page.getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption(kind);
  await page.getByLabel("Currency code").selectOption(currency);
  await page.getByLabel("Opening balance").fill(balance);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}
async function createUsdExpense(page, { amount, merchant, date }) {
  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  if (date) await page.getByLabel("Transaction date").fill(date);
  await page.getByLabel("Category").selectOption({ label: "Accounts movement" });
  await page.getByLabel("Payment method and account").selectOption({ label: "USD debit · debit card · Travel cash" });
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice"), { timeout: 15_000 }).toBe("created");
}

test("Accounts workspace preserves native balances, real movements, account editing, and mobile context", async ({ page, browser }) => {
  await page.goto("/accounts");
  const startsEmpty = await page.getByRole("heading", { name: "No accounts yet" }).count() > 0;
  if (startsEmpty) await capture(page, "accounts-empty-desktop.png");

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/accounts");
  if (startsEmpty) {
    await expect(mobile.getByRole("heading", { name: "No accounts yet" })).toBeVisible();
    await capture(mobile, "accounts-empty-mobile.png");
  }
  const emptyDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(emptyDimensions.scrollWidth <= emptyDimensions.viewportWidth, `Accounts layout overflows by ${emptyDimensions.scrollWidth - emptyDimensions.viewportWidth}px`);

  const missingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await page.goto(`/accounts?selected=${missingId}`);
  await expect(page.getByRole("heading", { name: "Account unavailable" })).toBeVisible();
  await capture(page, "accounts-unavailable-desktop.png");
  await mobile.goto(`/accounts?selected=${missingId}`);
  await expect(mobile.getByRole("heading", { name: "Account unavailable" })).toBeVisible();
  await capture(mobile, "accounts-unavailable-mobile.png");
  const missingAccountBack = mobile.getByRole("link", { name: "Back to accounts" });
  const missingAccountBackBox = await missingAccountBack.boundingBox();
  assert.ok(missingAccountBackBox && missingAccountBackBox.width >= 44 && missingAccountBackBox.height >= 44, "unavailable account Back target must be at least 44×44px");
  await missingAccountBack.focus();
  await mobile.keyboard.press("Enter");
  await expect(mobile.locator(".master-detail-list")).toBeFocused();
  const focusArtifacts = path.resolve(process.cwd(), "artifacts/issue-40");
  await mkdir(focusArtifacts, { recursive: true });
  await mobile.screenshot({ path: path.join(focusArtifacts, "account-focus-restored-mobile-viewport.png") });
  await mobile.screenshot({ fullPage: true, path: path.join(focusArtifacts, "account-focus-restored-mobile-full.png") });

  await page.goto("/accounts?create=account");
  await expect(page.getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
  await capture(page, "accounts-create-desktop.png");
  await mobile.goto("/accounts?create=account");
  await expect(mobile.getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
  await capture(mobile, "accounts-create-mobile.png");

  await createAccount(page, { name: "Everyday bank", kind: "bank", balance: "100000" });
  const bankId = new URL(page.url()).searchParams.get("selected");
  assert.ok(bankId);
  await createAccount(page, { name: "Travel cash", kind: "cash", currency: "USD", balance: "250" });
  const cashId = new URL(page.url()).searchParams.get("selected");
  assert.ok(cashId);
  await createAccount(page, { name: "Long-term ledger", kind: "investment", balance: "50000" });
  const investmentId = new URL(page.url()).searchParams.get("selected");
  assert.ok(investmentId);

  await page.goto("/categories");
  // The page header button; the empty list has its own Add category action in the panel (#144).
  await page.locator("a.page-add-button:not(.cat-empty-add)", { hasText: "Add category" }).click();
  // The header link opens the Add category form as a dialog; its controls are scoped to that dialog.
  const addCategoryForm = page.getByRole("dialog", { name: "Add category", exact: true });
  await expect(addCategoryForm).toBeVisible();
  await addCategoryForm.getByRole("radio", { name: "Expense", exact: true }).click();
  await addCategoryForm.getByLabel("Category name").fill("Accounts movement");
  await addCategoryForm.getByRole("button", { name: "Add category", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
  await page.goto("/settings");
  const usdDebitDrawer = await openAddPaymentMethod(page);
  await usdDebitDrawer.getByLabel("Method type").selectOption("debit_card");
  await usdDebitDrawer.getByLabel("Method name").fill("USD debit");
  await usdDebitDrawer.getByLabel("Linked bank or cash account").selectOption({ label: "Travel cash · USD" });
  await usdDebitDrawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);

  await createUsdExpense(page, { amount: "12.34", merchant: "Fractional USD movement" });
  await expect(page.getByRole("dialog").getByText("−$12.34", { exact: true })).toBeVisible();

  const futureDate = new Date();
  futureDate.setUTCDate(futureDate.getUTCDate() + 3);
  const futureUsdDate = futureDate.toISOString().slice(0, 10);
  await createUsdExpense(page, { amount: "5.67", merchant: "Future USD void", date: futureUsdDate });
  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic future USD movement void");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("voided");

  await page.goto("/transactions?create=transfer");
  await page.getByLabel("From account").selectOption(bankId);
  await page.getByLabel("To account").selectOption(investmentId);
  await page.getByLabel(/Amount sent/).fill("15000");
  await page.getByLabel(/Amount received/).fill("15000");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByRole("heading", { name: "Review transfer" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/transactions"
      && url.searchParams.get("notice") === "transferred"
      && /^[0-9a-f-]{36}$/i.test(url.searchParams.get("selected") ?? "");
  }).toBe(true);


  await page.goto("/transactions?create=transfer");
  await page.getByLabel("From account").selectOption(cashId);
  await page.getByLabel("To account").selectOption(bankId);
  await page.getByLabel("Amount sent").fill("12.34");
  await page.getByLabel("Amount received").fill("1234");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByRole("heading", { name: "Review transfer" })).toBeVisible();
  await expect(page.getByText(/Actual amounts in USD and JPY/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/transactions"
      && url.searchParams.get("notice") === "transferred"
      && /^[0-9a-f-]{36}$/i.test(url.searchParams.get("selected") ?? "");
  }).toBe(true);

  await page.goto("/accounts");
  const accountList = page.getByRole("region", { name: "Accounts" });
  await expect(accountList.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await expect(accountList.getByRole("heading", { name: "Investments" })).toBeVisible();
  await expect(accountList.getByRole("link", { name: /Everyday bank.*¥86,234/ })).toBeVisible();
  await expect(accountList.getByRole("link", { name: /Travel cash.*\$225\.32/ })).toBeVisible();
  await expect(accountList.getByRole("link", { name: /Long-term ledger.*¥65,000/ })).toBeVisible();
  const populatedDimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(populatedDimensions.scrollWidth <= populatedDimensions.viewportWidth, `desktop Accounts layout overflows by ${populatedDimensions.scrollWidth - populatedDimensions.viewportWidth}px`);
  await capture(page, "accounts-populated-desktop.png");

  await page.goto(`/accounts?selected=${bankId}`);
  const inspector = page.getByRole("complementary", { name: "Account inspector" });
  await expect(inspector.getByRole("heading", { name: "Everyday bank" })).toBeVisible();
  await expect(inspector.getByRole("heading", { name: "Actual movements" })).toBeVisible();
  await expect(inspector.getByText("Recorded history may include voided or future-dated entries excluded from the current balance. A later investment valuation can supersede earlier ledger entries.", { exact: true })).toBeVisible();
  // The counterpart amount sits in its own Amount span (#135), so the line is checked as one contiguous text.
  await expect(inspector).toContainText("To Long-term ledger · +¥15,000");
  await expect(inspector.getByText("From Travel cash · −$12.34", { exact: true })).toBeVisible();
  await expect(inspector.getByText("¥86,234", { exact: true })).toBeVisible();
  const collapsedSettings = inspector.locator("details.account-inspector-settings");
  await expect(collapsedSettings).not.toHaveAttribute("open", "");
  await expect(collapsedSettings.getByRole("link", { name: "Edit account details" })).toBeHidden();
  await capture(page, "accounts-selected-desktop.png");
  await page.goto(`/accounts?selected=${cashId}`);
  const usdInspector = page.getByRole("complementary", { name: "Account inspector" });
  const fractionalExpenseRow = usdInspector.locator(".account-movement-list li").filter({ hasText: "Fractional USD movement" });
  await expect(fractionalExpenseRow.getByText("−$12.34", { exact: true })).toBeVisible();
  await expect(usdInspector.getByText("To Everyday bank · +¥1,234", { exact: true })).toBeVisible();
  const futureVoidedRow = usdInspector.locator(".account-movement-list li").filter({ hasText: "Future USD void" });
  await expect(futureVoidedRow.getByText(/Voided · Future-dated · Excluded from current balance/)).toBeVisible();
  await expect(usdInspector.getByText("$225.32", { exact: true })).toBeVisible();
  await page.goto(`/accounts/${bankId}`);
  await expect(page.getByRole("complementary", { name: "Account inspector" }).getByRole("heading", { name: "Everyday bank" })).toBeVisible();
  await page.goto(`/accounts?selected=${bankId}`);

  await page.getByText("Account settings", { exact: true }).click();
  await page.getByRole("link", { name: "Edit account details" }).click();
  await expect(page.getByLabel("Account name")).toHaveValue("Everyday bank");
  await capture(page, "accounts-edit-desktop.png");
  await page.getByLabel("Account name").fill("Everyday checking");
  await page.getByRole("button", { name: "Save account changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${bankId}&notice=saved`));
  await expect(page.getByRole("heading", { name: "Everyday checking" })).toBeVisible();

  await page.goto(`/accounts?selected=${bankId}`);
  await page.getByText("Account settings", { exact: true }).click();
  await page.getByRole("link", { name: "Edit account details" }).click();
  await page.getByLabel("Account name").fill("Unsaved checking draft");
  const canceledDesktopClose = page.waitForEvent("dialog");
  const canceledDesktopCloseClick = page.getByRole("link", { name: "Close account editor" }).click();
  const canceledDesktopCloseDialog = await canceledDesktopClose;
  assert.match(canceledDesktopCloseDialog.message(), /unsaved changes/);
  await canceledDesktopCloseDialog.dismiss();
  await canceledDesktopCloseClick;
  await expect(page.getByLabel("Account name")).toHaveValue("Unsaved checking draft");
  const acceptedDesktopClose = page.waitForEvent("dialog");
  const acceptedDesktopCloseClick = page.getByRole("link", { name: "Close account editor" }).click();
  const acceptedDesktopCloseDialog = await acceptedDesktopClose;
  await acceptedDesktopCloseDialog.accept();
  await acceptedDesktopCloseClick;
  await expect(page.getByRole("heading", { name: "Everyday checking" })).toBeVisible();

  await mobile.goto("/accounts");
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  const mobileDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(mobileDimensions.scrollWidth <= mobileDimensions.viewportWidth, `populated Accounts layout overflows by ${mobileDimensions.scrollWidth - mobileDimensions.viewportWidth}px`);
  await capture(mobile, "accounts-populated-mobile.png");
  await mobile.goto(`/accounts?selected=${bankId}`);
  const mobileInspector = mobile.getByRole("complementary", { name: "Account inspector" });
  await expect(mobileInspector).toBeVisible();
  const accountCloseBox = await mobile.getByRole("link", { name: "Close account inspector" }).boundingBox();
  assert.ok(accountCloseBox && accountCloseBox.width >= 44 && accountCloseBox.height >= 44, "mobile account inspector close target must be at least 44×44px");
  await expect(mobileInspector.getByRole("heading", { name: "Everyday checking" })).toBeVisible();
  await expect(mobileInspector.getByText("¥86,234", { exact: true })).toBeVisible();
  await expect(mobileInspector).toContainText("To Long-term ledger · +¥15,000");
  await expect(mobileInspector.getByText("From Travel cash · −$12.34", { exact: true })).toBeVisible();
  await expect(mobile.locator("details.account-inspector-settings")).not.toHaveAttribute("open", "");
  await capture(mobile, "accounts-selected-mobile.png");
  await mobile.getByRole("link", { name: "Close account inspector" }).click();
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await mobile.goBack();
  await expect(mobile.getByRole("complementary", { name: "Account inspector" }).getByRole("heading", { name: "Everyday checking" })).toBeVisible();
  await mobile.getByRole("link", { name: "Close account inspector" }).click();
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await mobile.goto(`/accounts?selected=${bankId}`);
  await mobile.getByText("Account settings", { exact: true }).click();
  await mobile.getByRole("link", { name: "Edit account details" }).click();
  await expect(mobile.getByLabel("Account name")).toHaveValue("Everyday checking");
  await capture(mobile, "accounts-edit-mobile.png");
  await mobile.getByLabel("Account name").fill("Uncommitted mobile rename");
  const canceledMobileClose = mobile.waitForEvent("dialog");
  const canceledMobileCloseClick = mobile.getByRole("link", { name: "Close account editor" }).click();
  const canceledMobileCloseDialog = await canceledMobileClose;
  assert.match(canceledMobileCloseDialog.message(), /unsaved changes/);
  await canceledMobileCloseDialog.dismiss();
  await canceledMobileCloseClick;
  await expect(mobile.getByLabel("Account name")).toHaveValue("Uncommitted mobile rename");
  const acceptedMobileClose = mobile.waitForEvent("dialog");
  const acceptedMobileCloseClick = mobile.getByRole("link", { name: "Close account editor" }).click();
  const acceptedMobileCloseDialog = await acceptedMobileClose;
  await acceptedMobileCloseDialog.accept();
  await acceptedMobileCloseClick;
  await expect(mobile.getByRole("complementary", { name: "Account inspector" }).getByRole("heading", { name: "Everyday checking" })).toBeVisible();
  await expect(mobile.locator("details.account-inspector-settings")).not.toHaveAttribute("open", "");
  await mobile.goto("/accounts?create=account");
  await expect(mobile.getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
  await capture(mobile, "accounts-create-mobile-populated.png");
  await mobileContext.close();

  await createAccount(page, { name: "Archive target", kind: "cash", balance: "50" });
  const archiveId = new URL(page.url()).searchParams.get("selected");
  assert.ok(archiveId);
  await page.goto(`/accounts?selected=${archiveId}&edit=1`);
  await page.getByLabel("Account name").fill(" ");
  await page.getByRole("button", { name: "Save account changes" }).click();
  await expect(page.getByText("Review the highlighted account details.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Account name")).toHaveValue(" ");
  await expect(page.getByLabel("Account name")).toHaveAttribute("aria-invalid", "true");
  const discardInvalidDraft = page.waitForEvent("dialog");
  const discardInvalidDraftClick = page.getByRole("link", { name: "Close account editor" }).click();
  const discardInvalidDraftDialog = await discardInvalidDraft;
  assert.match(discardInvalidDraftDialog.message(), /unsaved changes/);
  await discardInvalidDraftDialog.accept();
  await discardInvalidDraftClick;
  await expect(page.getByRole("heading", { name: "Archive target" })).toBeVisible();
  await page.getByText("Account settings", { exact: true }).click();
  await page.getByRole("link", { name: "Edit account details" }).click();
  await page.getByRole("checkbox", { name: /I understand Archive target/ }).check();
  await page.getByRole("button", { name: "Archive account" }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${archiveId}&notice=archived`));
  const archivedInspector = page.getByRole("complementary", { name: "Account inspector" });
  await expect(archivedInspector.getByRole("heading", { name: "Archive target" })).toBeVisible();
  await expect(archivedInspector.getByRole("region", { name: "Current account balance" }).getByText("¥50", { exact: true })).toBeVisible();
  await expect(archivedInspector.getByText("This account is archived and cannot receive new activity.", { exact: true })).toBeVisible();

  await createAccount(page, { name: "Unused deletion", kind: "bank", balance: "0" });
  const deleteId = new URL(page.url()).searchParams.get("selected");
  assert.ok(deleteId);
  await page.goto(`/accounts?selected=${deleteId}&edit=1`);
  await page.locator("#delete-account-confirmation").fill("Incorrect name");
  await page.getByRole("button", { name: "Delete account permanently" }).click();
  await expect(page.getByText("The account name did not match. Enter the current account name exactly and try again.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Edit account" })).toBeVisible();
  await page.locator("#delete-account-confirmation").fill("Unused deletion");
  await page.getByRole("button", { name: "Delete account permanently" }).click();
  await expect(page).toHaveURL(/\/accounts\?notice=deleted/);
  await expect(page.getByRole("status")).toContainText("Unused account deleted.");
  await expect(page.getByRole("link", { name: /Unused deletion/ })).toHaveCount(0);
});
