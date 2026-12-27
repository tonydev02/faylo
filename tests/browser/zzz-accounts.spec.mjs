import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { chooseAccount } from "./account-chooser.mjs";

const artifacts = path.resolve(process.cwd(), "artifacts/issue-38");

async function capture(page, filename) {
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ fullPage: false, path: path.join(artifacts, filename) });
}

async function createAccount(page, { name, kind, currency = "JPY", balance }) {
  // From the list: an open account drawer is modal and covers the Add account button (#136).
  await page.goto("/accounts");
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
  await chooseAccount(page, "Payment method and account", { name: "Travel cash", detail: "USD debit · Debit card" });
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
  // The type comes from the active tab (#200); the Expenses tab is the default.
  await addCategoryForm.getByLabel("Name", { exact: true }).fill("Accounts movement");
  await addCategoryForm.getByRole("button", { name: "Save", exact: true }).click();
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
  await chooseAccount(page, "From account", bankId);
  await chooseAccount(page, "To account", investmentId);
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
  await chooseAccount(page, "From account", cashId);
  await chooseAccount(page, "To account", bankId);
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

  // #136: the account drawer is a dialog named by the account. Actual movements and Account settings are collapsed by default.
  await page.goto(`/accounts?selected=${bankId}`);
  const inspector = page.getByRole("dialog");
  await expect(inspector.getByRole("heading", { name: "Everyday bank", exact: true })).toBeVisible();
  const movementsToggle = inspector.getByRole("button", { name: /^Actual movements\b/ });
  await expect(movementsToggle).toHaveAttribute("aria-expanded", "false");
  await movementsToggle.click();
  await expect(inspector.getByText("Recorded history may include voided or upcoming entries excluded from the current balance. A later investment valuation can supersede earlier ledger entries.", { exact: true })).toBeVisible();
  // The counterpart amount sits in its own Amount span (#135), so the line is checked as one contiguous text.
  await expect(inspector).toContainText("To Long-term ledger · +¥15,000");
  await expect(inspector.getByText("From Travel cash · −$12.34", { exact: true })).toBeVisible();
  await expect(inspector.getByText("¥86,234", { exact: true })).toBeVisible();
  const collapsedSettings = inspector.getByRole("button", { name: /^Account settings\b/ });
  await expect(collapsedSettings).toHaveAttribute("aria-expanded", "false");
  await expect(inspector.getByLabel("Account name")).toBeHidden();
  await capture(page, "accounts-selected-desktop.png");
  await page.goto(`/accounts?selected=${cashId}`);
  const usdInspector = page.getByRole("dialog");
  await usdInspector.getByRole("button", { name: /^Actual movements\b/ }).click();
  const fractionalExpenseRow = usdInspector.locator(".account-movement-list li").filter({ hasText: "Fractional USD movement" });
  await expect(fractionalExpenseRow.getByText("−$12.34", { exact: true })).toBeVisible();
  await expect(usdInspector.getByText("To Everyday bank · +¥1,234", { exact: true })).toBeVisible();
  const futureVoidedRow = usdInspector.locator(".account-movement-list li").filter({ hasText: "Future USD void" });
  // A voided future row reads Voided · Excluded from current balance, and has no Upcoming tag (#231).
  await expect(futureVoidedRow.getByText(/Voided · Excluded from current balance/)).toBeVisible();
  await expect(futureVoidedRow.getByText("Upcoming", { exact: true })).toHaveCount(0);
  await expect(usdInspector.getByText("$225.32", { exact: true })).toBeVisible();
  await page.goto(`/accounts/${bankId}`);
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${bankId}$`));
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Everyday bank", exact: true })).toBeVisible();

  await page.goto(`/accounts?selected=${bankId}`);
  await page.getByRole("dialog").getByRole("button", { name: /^Account settings\b/ }).click();
  await expect(page.getByLabel("Account name")).toHaveValue("Everyday bank");
  await capture(page, "accounts-edit-desktop.png");
  await page.getByLabel("Account name").fill("Everyday checking");
  await page.getByRole("button", { name: "Save account changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${bankId}&notice=saved`));
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Everyday checking", exact: true })).toBeVisible();

  // An unsaved rename is confirmed before the drawer closes; declining keeps it open with the draft.
  await page.goto(`/accounts?selected=${bankId}&edit=1`);
  await page.getByLabel("Account name").fill("Unsaved checking draft");
  const canceledDesktopClose = page.waitForEvent("dialog");
  const canceledDesktopCloseClick = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const canceledDesktopCloseDialog = await canceledDesktopClose;
  assert.match(canceledDesktopCloseDialog.message(), /unsaved changes/);
  await canceledDesktopCloseDialog.dismiss();
  await canceledDesktopCloseClick;
  await expect(page.getByLabel("Account name")).toHaveValue("Unsaved checking draft");
  const acceptedDesktopClose = page.waitForEvent("dialog");
  const acceptedDesktopCloseClick = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const acceptedDesktopCloseDialog = await acceptedDesktopClose;
  await acceptedDesktopCloseDialog.accept();
  await acceptedDesktopCloseClick;
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 1 })).toBeVisible();

  await mobile.goto("/accounts");
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  const mobileDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(mobileDimensions.scrollWidth <= mobileDimensions.viewportWidth, `populated Accounts layout overflows by ${mobileDimensions.scrollWidth - mobileDimensions.viewportWidth}px`);
  await capture(mobile, "accounts-populated-mobile.png");
  await mobile.goto(`/accounts?selected=${bankId}`);
  const mobileInspector = mobile.getByRole("dialog");
  await expect(mobileInspector).toBeVisible();
  await mobileInspector.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished))); // measured after the slide-in (#219)
  const accountCloseBox = await mobileInspector.getByRole("button", { name: "Close", exact: true }).boundingBox();
  assert.ok(accountCloseBox && accountCloseBox.width >= 44 && accountCloseBox.height >= 44, "mobile account drawer close target must be at least 44×44px");
  await expect(mobileInspector.getByRole("heading", { name: "Everyday checking", exact: true })).toBeVisible();
  await mobileInspector.getByRole("button", { name: /^Actual movements\b/ }).click();
  await expect(mobileInspector.getByText("¥86,234", { exact: true })).toBeVisible();
  await expect(mobileInspector).toContainText("To Long-term ledger · +¥15,000");
  await expect(mobileInspector.getByText("From Travel cash · −$12.34", { exact: true })).toBeVisible();
  await expect(mobileInspector.getByRole("button", { name: /^Account settings\b/ })).toHaveAttribute("aria-expanded", "false");
  await capture(mobile, "accounts-selected-mobile.png");
  await mobileInspector.getByRole("button", { name: "Close", exact: true }).click();
  await expect(mobile).toHaveURL(/\/accounts$/);
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await mobile.goBack();
  await expect(mobile.getByRole("dialog").getByRole("heading", { name: "Everyday checking", exact: true })).toBeVisible();
  await mobile.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await mobile.goto(`/accounts?selected=${bankId}`);
  await mobile.getByRole("dialog").getByRole("button", { name: /^Account settings\b/ }).click();
  await expect(mobile.getByLabel("Account name")).toHaveValue("Everyday checking");
  await capture(mobile, "accounts-edit-mobile.png");
  await mobile.getByLabel("Account name").fill("Uncommitted mobile rename");
  const canceledMobileClose = mobile.waitForEvent("dialog");
  const canceledMobileCloseClick = mobile.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const canceledMobileCloseDialog = await canceledMobileClose;
  assert.match(canceledMobileCloseDialog.message(), /unsaved changes/);
  await canceledMobileCloseDialog.dismiss();
  await canceledMobileCloseClick;
  await expect(mobile.getByLabel("Account name")).toHaveValue("Uncommitted mobile rename");
  const acceptedMobileClose = mobile.waitForEvent("dialog");
  const acceptedMobileCloseClick = mobile.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const acceptedMobileCloseDialog = await acceptedMobileClose;
  await acceptedMobileCloseDialog.accept();
  await acceptedMobileCloseClick;
  await expect(mobile).toHaveURL(/\/accounts$/);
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
  const discardInvalidDraftClick = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const discardInvalidDraftDialog = await discardInvalidDraft;
  assert.match(discardInvalidDraftDialog.message(), /unsaved changes/);
  await discardInvalidDraftDialog.accept();
  await discardInvalidDraftClick;
  await expect(page).toHaveURL(/\/accounts$/);

  await page.goto(`/accounts?selected=${archiveId}`);
  await page.getByRole("dialog").getByRole("button", { name: /^Account settings\b/ }).click();
  await page.getByRole("checkbox", { name: /I understand Archive target/ }).check();
  await page.getByRole("button", { name: "Archive account" }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${archiveId}&notice=archived`));
  const archivedInspector = page.getByRole("dialog");
  await expect(archivedInspector.getByRole("heading", { name: "Archive target", exact: true })).toBeVisible();
  await expect(archivedInspector.getByRole("region", { name: "Current account balance" }).getByText("¥50", { exact: true })).toBeVisible();
  await expect(archivedInspector.getByText("This account is archived and cannot receive new activity.", { exact: true })).toBeVisible();

  await createAccount(page, { name: "Unused deletion", kind: "bank", balance: "0" });
  const deleteId = new URL(page.url()).searchParams.get("selected");
  assert.ok(deleteId);
  await page.goto(`/accounts?selected=${deleteId}&edit=1`);
  await page.locator("#delete-account-confirmation").fill("Incorrect name");
  await page.getByRole("button", { name: "Delete account permanently" }).click();
  await expect(page.getByText("The account name did not match. Enter the current account name exactly and try again.", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Unused deletion", exact: true })).toBeVisible();
  await page.locator("#delete-account-confirmation").fill("Unused deletion");
  await page.getByRole("button", { name: "Delete account permanently" }).click();
  await expect(page).toHaveURL(/\/accounts\?notice=deleted/);
  await expect(page.getByRole("status")).toContainText("Unused account deleted.");
  await expect(page.getByRole("link", { name: /Unused deletion/ })).toHaveCount(0);
});
