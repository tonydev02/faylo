import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const screenshots = path.resolve(process.cwd(), "artifacts/issue-39");

async function capture(page, filename) {
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ fullPage: false, path: path.join(screenshots, filename) });
}

async function captureHeader(page, filename) {
  await mkdir(screenshots, { recursive: true });
  // #173: a loading route shows a placeholder top bar, so wait for the real one (it alone has the enabled Account menu).
  const header = page.locator(".app-header").filter({ has: page.getByRole("button", { name: "Account menu", disabled: false }) });
  await header.screenshot({ path: path.join(screenshots, filename) });
}

test("Settings supports direct access, context dialog, protected drafts, and payment-method workflows", async ({ page, browser }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(page.locator("#settings-transactions-title")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Owner account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add transaction" })).toBeVisible();
  await expect(page.getByText("JPY", { exact: true })).toBeVisible();
  const displayedTimezone = await page.locator(".settings-readonly-list dd").nth(1).textContent();
  assert.ok(displayedTimezone && new Intl.DateTimeFormat("en-US", { timeZone: displayedTimezone }).resolvedOptions().timeZone);
  await capture(page, "settings-desktop.png");

  await page.reload();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.locator("#settings-transactions-title")).toBeVisible();

  await page.getByLabel("Method name").fill("Direct page refresh draft");
  const refreshPromptPromise = page.waitForEvent("dialog");
  const reloadPromise = page.reload().catch(() => undefined);
  const refreshPrompt = await refreshPromptPromise;
  assert.equal(refreshPrompt.type(), "beforeunload");
  await refreshPrompt.dismiss();
  await expect(page.getByLabel("Method name")).toHaveValue("Direct page refresh draft");
  void reloadPromise;

  const signoutCancelPromise = page.waitForEvent("dialog");
  const signoutClick = page.getByRole("button", { name: "Sign out" }).click();
  const signoutCancelPrompt = await signoutCancelPromise;
  assert.match(signoutCancelPrompt.message(), /unsaved payment-method changes/);
  await signoutCancelPrompt.dismiss();
  await signoutClick;
  await expect(page.getByLabel("Method name")).toHaveValue("Direct page refresh draft");

  const directNavigationPromise = page.waitForEvent("dialog");
  const directNavigationClick = page.getByRole("link", { name: "Manage categories" }).click();
  const directNavigationPrompt = await directNavigationPromise;
  await directNavigationPrompt.dismiss();
  await directNavigationClick;
  await expect(page).toHaveURL(/settings$/);
  await expect(page.getByLabel("Method name")).toHaveValue("Direct page refresh draft");

  await page.goto("/transactions");
  await page.goto("/settings");
  await page.getByLabel("Method name").fill("Direct page back draft");
  const backCancelPromptPromise = page.waitForEvent("dialog");
  const backCancelPromise = page.goBack().catch(() => undefined);
  const backCancelPrompt = await backCancelPromptPromise;
  await backCancelPrompt.dismiss();
  await expect(page).toHaveURL(/settings$/);
  void backCancelPromise;
  await expect(page.getByLabel("Method name")).toHaveValue("Direct page back draft");
  const backDiscardPromptPromise = page.waitForEvent("dialog");
  const backDiscardPromise = page.goBack();
  const backDiscardPrompt = await backDiscardPromptPromise;
  await backDiscardPrompt.accept();
  await backDiscardPromise;
  await expect(page).toHaveURL(/transactions$/);

  await page.goto("/categories?month=2026-10");
  await page.getByRole("link", { name: "Payment methods", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const settingsDialog = page.getByRole("dialog", { name: "Settings" });
  await expect(settingsDialog).toBeVisible();
  const closeSettingsButton = page.getByRole("button", { name: "Close Settings" });
  const closeSettingsBox = await closeSettingsButton.boundingBox();
  assert.ok(closeSettingsBox && closeSettingsBox.width >= 44 && closeSettingsBox.height >= 44, "Settings close target must be at least 44×44px");
  const lastFocusable = settingsDialog.locator("a[href]:visible, button:visible:not(:disabled), input:visible:not(:disabled), select:visible:not(:disabled), textarea:visible:not(:disabled)").last();
  await lastFocusable.focus();
  await page.keyboard.press("Tab");
  await expect(closeSettingsButton).toBeFocused();
  await closeSettingsButton.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(lastFocusable).toBeFocused();
  await capture(page, "settings-dialog-desktop.png");
  await page.getByRole("button", { name: "Close Settings" }).click();
  await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator("dialog[open]")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Categories", exact: true })).toBeVisible();
  await expect(page.locator(".app-header")).not.toContainText("Sign out");
  await expect(page.locator(".app-header")).not.toContainText("@local.test");
  await page.getByRole("link", { name: "Manage categories", exact: true }).click();
  await expect(page).toHaveURL(/\/categories$/);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.goto("/categories?month=2026-10");
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.locator("dialog[open]")).toBeVisible();
  await page.getByRole("button", { name: "Close Settings" }).click();
  await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
  await expect(page.getByRole("heading", { level: 1, name: "Categories", exact: true })).toBeVisible();

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const originalScrollY = await page.evaluate(() => window.scrollY);
  const openSettings = async () => {
    await page.getByRole("link", { name: "Payment methods", exact: true }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
  };
  const closeSettings = async () => {
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page).toHaveURL(/month=2026-10$/);
    await expect(page.getByRole("heading", { level: 1, name: "Categories", exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.scrollY)).toBe(originalScrollY);
    // #164: scoped to the Categories content; the Settings jump link has the same name and stays in the DOM.
    await expect(page.locator("#main-content").getByRole("link", { name: "Payment methods", exact: true })).toBeFocused();
  };
  await openSettings();
  // #164: the jump link reads "Payment methods" (owner decision); it is scoped to the dialog, as the Categories link has the same name.
  await page.getByRole("dialog").getByRole("link", { name: "Payment methods", exact: true }).click();
  await expect(page).toHaveURL(/#transactions$/);
  const modalMethodName = `Modal method ${Date.now()}`;
  await page.getByLabel("Method type").selectOption("credit_card");
  await page.getByLabel("Method name").fill(modalMethodName);
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await expect(page.getByText("Payment method added.", { exact: true })).toBeVisible();
  await closeSettings();

  await openSettings();
  await page.getByLabel(`Rename ${modalMethodName}`).fill(`${modalMethodName} renamed`);
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page).toHaveURL(/methodSaved=1/);
  await closeSettings();

  await openSettings();
  const modalArchivedRow = page.locator("li").filter({ hasText: `${modalMethodName} renamed` });
  await modalArchivedRow.getByRole("checkbox", { name: "Archive" }).check();
  await modalArchivedRow.getByRole("button", { name: "Archive" }).click();
  await expect(page).toHaveURL(/methodArchived=1/);
  await closeSettings();

  for (const width of [768, 1023, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/categories?month=2026-10");
    await page.getByRole("link", { name: "Payment methods", exact: true }).click();
    const responsiveBox = await page.locator("dialog[open]").boundingBox();
    assert.ok(responsiveBox, `Settings dialog should render at ${width}px`);
    if (width <= 1023) {
      assert.equal(responsiveBox.x, 0, `Settings dialog should be full screen at ${width}px`);
      assert.equal(responsiveBox.width, width, `Settings dialog should match viewport at ${width}px`);
    } else {
      assert.ok(responsiveBox.width < width, "Settings dialog should remain an overlay on wide desktop");
    }
    await page.getByRole("button", { name: "Close Settings" }).click();
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/transactions");
  await captureHeader(mobile, "application-header-mobile.png");
  await mobile.getByRole("button", { name: "Account menu" }).click();
  await mobile.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(mobile).toHaveURL(/settings$/);
  const mobileDialog = mobile.getByRole("dialog");
  await expect(mobileDialog).toBeVisible();
  const mobileCloseBox = await mobile.getByRole("button", { name: "Close Settings" }).boundingBox();
  assert.ok(mobileCloseBox && mobileCloseBox.width >= 44 && mobileCloseBox.height >= 44, "mobile Settings close target must be at least 44×44px");
  const dialogBox = await mobileDialog.boundingBox();
  assert.ok(dialogBox && dialogBox.x === 0 && dialogBox.y === 0 && dialogBox.width >= 390 && dialogBox.height >= 844, "mobile Settings should occupy the full viewport");
  await expect(mobile.locator("#settings-transactions-title")).toBeVisible();
  await capture(mobile, "settings-mobile.png");

  await mobile.getByLabel("Method type").selectOption("credit_card");
  await mobile.getByLabel("Method name").fill("   ");
  await mobile.getByRole("button", { name: "Add payment method" }).click();
  await expect(mobile.locator('form[data-draft-key="create"] [role="alert"]')).toContainText("Review the payment method details.");
  await mobile.getByLabel("Method name").fill("Unsaved Settings draft");
  const modalNavigationPrompt = mobile.waitForEvent("dialog");
  const modalNavigation = mobile.getByRole("link", { name: "Manage categories", exact: true }).click();
  const modalNavigationAlert = await modalNavigationPrompt;
  await modalNavigationAlert.dismiss();
  await modalNavigation;
  await expect(mobileDialog).toBeVisible();
  await expect(mobile).toHaveURL(/settings$/);
  await expect(mobile.getByLabel("Method name")).toHaveValue("Unsaved Settings draft");
  await mobile.getByLabel("Method name").fill("Draft after navigation");
  const modalRefreshPrompt = mobile.waitForEvent("dialog");
  const modalReload = mobile.reload().catch(() => undefined);
  const modalRefreshAlert = await modalRefreshPrompt;
  assert.equal(modalRefreshAlert.type(), "beforeunload");
  await modalRefreshAlert.dismiss();
  await expect(mobileDialog).toBeVisible();
  await expect(mobile.getByLabel("Method name")).toHaveValue("Draft after navigation");
  await mobile.getByLabel("Method name").fill("Draft after refresh");
  void modalReload;
  const modalSignoutPrompt = mobile.waitForEvent("dialog");
  const modalSignout = mobile.getByRole("button", { name: "Sign out" }).click();
  const modalSignoutAlert = await modalSignoutPrompt;
  await modalSignoutAlert.dismiss();
  await modalSignout;
  await expect(mobileDialog).toBeVisible();
  await mobile.getByLabel("Method name").fill("Draft before close");
  const dismissDraft = mobile.waitForEvent("dialog");
  const dismissClick = mobile.getByRole("button", { name: "Close Settings" }).click();
  const dismissPrompt = await dismissDraft;
  assert.match(dismissPrompt.message(), /unsaved payment-method changes/);
  await dismissPrompt.dismiss();
  await dismissClick;
  await expect(mobileDialog).toBeVisible();
  await expect(mobile.getByLabel("Method name")).toHaveValue("Draft before close");
  const discardDraft = mobile.waitForEvent("dialog");
  const discardClick = mobile.getByRole("button", { name: "Close Settings" }).click();
  const discardPrompt = await discardDraft;
  await discardPrompt.accept();
  await discardClick;
  await expect(mobile).toHaveURL(/\/transactions$/);
  await expect(mobile.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
  await captureHeader(page, "application-header-desktop.png");

  await page.goto("/transactions/categories?month=2026-10");
  await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
  await expect(page.locator("h1")).toHaveText("Categories");
  await expect(page.getByLabel("Method type")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Payment methods", exact: true })).toHaveAttribute("href", "/settings");
  await page.goto("/transactions/categories?categoryCreated=1");
  await expect(page).toHaveURL(/\/categories\?categoryCreated=1$/);
  await expect(page.getByRole("status").filter({ hasText: "Category added." })).toBeVisible();
  await page.goto("/transactions?create=expense");
  await expect(page.getByRole("link", { name: "Manage categories", exact: true })).toHaveAttribute("href", "/categories");
  await expect(page.getByRole("link", { name: "Manage payment methods", exact: true })).toHaveAttribute("href", "/settings");

  const accountName = `Issue 39 test account ${Date.now()}`;
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(accountName);
  await page.getByLabel("Account type").selectOption("bank");
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill("0");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);

  const selectedAccountId = new URL(page.url()).searchParams.get("selected");
  assert.ok(selectedAccountId);
  const selectedAccountUrl = new URL(page.url());
  const expectedAccountScroll = selectedAccountUrl.searchParams.get("listScroll") ?? "0";
  const openSelectedSettings = async () => {
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
  };
  const closeSelectedSettings = async () => {
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page).toHaveURL(/selected=/);
    const restoredAccountUrl = new URL(page.url());
    assert.equal(restoredAccountUrl.searchParams.get("selected"), selectedAccountId);
    assert.equal(restoredAccountUrl.searchParams.get("notice"), "created");
    assert.equal(restoredAccountUrl.searchParams.get("listScroll") ?? "0", expectedAccountScroll);
    await expect(page.getByRole("heading", { name: accountName, exact: true })).toBeVisible();
  };
  const selectedContextMethod = `Selected context method ${Date.now()}`;
  await openSelectedSettings();
  await page.getByLabel("Method type").selectOption("credit_card");
  await page.getByLabel("Method name").fill(selectedContextMethod);
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await closeSelectedSettings();

  await openSelectedSettings();
  await page.getByLabel(`Rename ${selectedContextMethod}`).fill(`${selectedContextMethod} renamed`);
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page).toHaveURL(/methodSaved=1/);
  await closeSelectedSettings();

  await openSelectedSettings();
  const selectedMethodRow = page.locator("li").filter({ hasText: `${selectedContextMethod} renamed` });
  await selectedMethodRow.getByRole("checkbox", { name: "Archive" }).check();
  await selectedMethodRow.getByRole("button", { name: "Archive" }).click();
  await expect(page).toHaveURL(/methodArchived=1/);
  await closeSelectedSettings();

  await page.goto("/settings");
  await page.getByLabel("Method type").selectOption("debit_card");
  await page.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · JPY` });
  await page.getByLabel("Method name").fill("Synthetic linked debit");
  await page.getByLabel("Method name").scrollIntoViewIfNeeded();
  await capture(page, "payment-method-create-desktop.png");

  const mobileCreateContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobileCreate = await mobileCreateContext.newPage();
  await mobileCreate.goto("/settings");
  await mobileCreate.getByLabel("Method type").selectOption("debit_card");
  await mobileCreate.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · JPY` });
  await mobileCreate.getByLabel("Method name").fill("Synthetic linked debit");
  await mobileCreate.getByLabel("Method name").scrollIntoViewIfNeeded();
  await capture(mobileCreate, "payment-method-create-mobile.png");

  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  await expect(page.getByText("Payment method added.", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic linked debit", { exact: true })).toBeVisible();
  await page.getByLabel("Rename Synthetic linked debit").fill("   ");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page.locator('form[data-draft-key^="rename:"] [role="alert"]')).toContainText("Enter a payment method name.");
  const siblingCreateName = `Unsaved sibling ${Date.now()}`;
  await page.getByLabel("Method type").selectOption("credit_card");
  await page.getByLabel("Method name").fill(siblingCreateName);
  await page.getByLabel("Rename Synthetic linked debit").fill("Synthetic debit renamed");
  await page.getByLabel("Rename Synthetic linked debit").scrollIntoViewIfNeeded();
  await capture(page, "payment-method-edit-desktop.png");

  await mobileCreate.goto("/settings");
  await mobileCreate.getByLabel("Rename Synthetic linked debit").fill("Synthetic debit renamed");
  await mobileCreate.getByLabel("Rename Synthetic linked debit").scrollIntoViewIfNeeded();
  await capture(mobileCreate, "payment-method-edit-mobile.png");

  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page).toHaveURL(/methodSaved=1/);
  await expect(page.getByText("Payment method name updated.", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic debit renamed", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Method name")).toHaveValue(siblingCreateName);
  await expect(page.getByLabel("Rename Synthetic debit renamed")).toHaveValue("Synthetic debit renamed");
  const siblingDraftPromptPromise = page.waitForEvent("dialog");
  const siblingDraftNavigation = page.getByRole("link", { name: "Manage categories", exact: true }).click();
  const siblingDraftPrompt = await siblingDraftPromptPromise;
  await siblingDraftPrompt.dismiss();
  await siblingDraftNavigation;
  await expect(page).toHaveURL(/methodSaved=1/);
  await expect(page.getByLabel("Method name")).toHaveValue(siblingCreateName);
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/methodCreated=1/);

  await page.getByLabel("Method type").selectOption("credit_card");
  await expect(page.getByLabel("Linked bank or cash account")).toBeDisabled();
  await page.getByLabel("Method name").fill("Synthetic credit card");
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  const archivedRow = page.locator("li").filter({ hasText: "Synthetic credit card" });
  await archivedRow.getByRole("checkbox", { name: "Archive" }).check();
  await archivedRow.getByRole("button", { name: "Archive" }).click();
  await expect(page).toHaveURL(/\/settings\?methodArchived=1(?:&|$)/);
  await expect(page.getByText("Payment method archived. Existing transaction history is unchanged.", { exact: true })).toBeVisible();
  await expect(page.locator("li").filter({ hasText: "Synthetic credit card" })).toContainText("archived");

  await mobileCreateContext.close();
  await mobileContext.close();

  await page.goto("/settings");
  await expect(page.locator(".settings-owner-email")).toContainText("@local.test");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("Reporting period keeps the saved start day and shift after save, without a discard prompt", async ({ page }) => {
  const prompts = [];
  page.on("dialog", async (dialog) => {
    prompts.push(dialog.message());
    await dialog.dismiss();
  });
  const startDay = page.locator("#period-start-day");
  const businessDayShift = page.getByRole("radio", { name: "Move to the previous business day" });
  const keepStartDay = page.getByRole("radio", { name: "Keep the start day" });
  const save = page.getByRole("button", { name: "Save reporting period" });

  // #164: the period form is closed until "Edit reporting period" opens it, and closes again after each save.
  const editPeriod = page.getByRole("button", { name: "Edit reporting period", exact: true });
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  try {
    await editPeriod.click();
    await startDay.selectOption("25");
    await businessDayShift.check();
    await expect(page.getByText("Every past period will be regrouped")).toBeVisible();
    await save.click();
    await expect(page).toHaveURL(/periodSaved=1/);
    await expect(page.getByRole("status").filter({ hasText: "Reporting period saved" })).toBeVisible();

    // The saved values are what the controls show after the redirect, with no warning and nothing to save.
    await editPeriod.click();
    await expect(startDay).toHaveValue("25");
    await expect(businessDayShift).toBeChecked();
    await expect(keepStartDay).not.toBeChecked();
    await expect(page.getByText("Every past period will be regrouped")).toHaveCount(0);
    await expect(save).toBeDisabled();

    // A change and a change back leave the form clean; a new change is dirty again.
    await startDay.selectOption("26");
    await expect(save).toBeEnabled();
    await startDay.selectOption("25");
    await expect(save).toBeDisabled();
    await keepStartDay.check();
    await expect(save).toBeEnabled();
    await businessDayShift.check();
    await expect(save).toBeDisabled();

    expect(prompts).toEqual([]);
  } finally {
    // Restore the default period settings so later browser tests see calendar months.
    await page.goto("/settings");
    await editPeriod.click();
    await startDay.selectOption("1");
    await keepStartDay.check();
    await save.click();
    await expect(page).toHaveURL(/periodSaved=1/);
  }
});
