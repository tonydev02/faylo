import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { showArchivedMethods } from "./payment-method-drawer.mjs";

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

// Issue #165: a Payment methods drawer is modal, so the page behind it cannot be clicked while a method draft is open.
// The page-level discard prompts (sign out, links, Close Settings) are therefore exercised with the reporting period draft,
// which is the same guard; the method draft is exercised through reload, back and the drawer's own close prompt.
async function waitForReact(locator) {
  await locator.evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!Object.keys(element).some((key) => key.startsWith("__reactProps"))) throw new Error("the page did not hydrate");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

const methodRow = (page, name) => page.locator("#transactions .settings-method-row").filter({ hasText: name });
const methodDrawer = (page, name) => page.getByRole("dialog", { name, exact: true });
const addDrawer = (page) => page.getByRole("dialog", { name: "Add payment method", exact: true });

// Opens the add drawer once the page has hydrated (#154: a click before hydration does nothing).
async function openAddMethod(page) {
  await waitForReact(page.locator("#transactions h2").first());
  await page.locator("#transactions").getByRole("button", { name: "Add payment method", exact: true }).first().click();
  await expect(addDrawer(page)).toBeVisible();
  return addDrawer(page);
}

async function openMethod(page, name) {
  await methodRow(page, name).click();
  await expect(methodDrawer(page, name)).toBeVisible();
  return methodDrawer(page, name);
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

  // A method draft in the drawer: reload asks the browser's own prompt, and the drawer keeps its value.
  const refreshDrawer = await openAddMethod(page);
  await refreshDrawer.getByLabel("Method name").fill("Direct page refresh draft");
  const refreshPromptPromise = page.waitForEvent("dialog");
  const reloadPromise = page.reload().catch(() => undefined);
  const refreshPrompt = await refreshPromptPromise;
  assert.equal(refreshPrompt.type(), "beforeunload");
  await refreshPrompt.dismiss();
  await expect(addDrawer(page).getByLabel("Method name")).toHaveValue("Direct page refresh draft");
  void reloadPromise;

  // Closing the drawer with a changed draft asks first; accepting discards the method draft and closes the drawer.
  const closeDraftPromise = page.waitForEvent("dialog");
  const closeDraft = addDrawer(page).getByRole("button", { name: "Cancel", exact: true }).click();
  const closeDraftPrompt = await closeDraftPromise;
  assert.match(closeDraftPrompt.message(), /unsaved payment-method changes/);
  await closeDraftPrompt.accept();
  await closeDraft;
  await expect(addDrawer(page)).toBeHidden();

  // The page-level prompts (sign out and links) with the reporting period draft, which is not behind a modal drawer.
  await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
  await page.locator("#period-start-day").selectOption("25");
  const signoutCancelPromise = page.waitForEvent("dialog");
  const signoutClick = page.getByRole("button", { name: "Sign out" }).click();
  const signoutCancelPrompt = await signoutCancelPromise;
  assert.match(signoutCancelPrompt.message(), /unsaved reporting period change/);
  await signoutCancelPrompt.dismiss();
  await signoutClick;
  await expect(page.locator("#period-start-day")).toHaveValue("25");

  const directNavigationPromise = page.waitForEvent("dialog");
  const directNavigationClick = page.getByRole("link", { name: "Manage categories" }).click();
  const directNavigationPrompt = await directNavigationPromise;
  await directNavigationPrompt.dismiss();
  await directNavigationClick;
  await expect(page).toHaveURL(/settings$/);
  await expect(page.locator("#period-start-day")).toHaveValue("25");
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(page.locator("#period-start-day")).toHaveValue("1");

  await page.goto("/transactions");
  await page.goto("/settings");
  const backDrawer = await openAddMethod(page);
  await backDrawer.getByLabel("Method name").fill("Direct page back draft");
  const backCancelPromptPromise = page.waitForEvent("dialog");
  const backCancelPromise = page.goBack().catch(() => undefined);
  const backCancelPrompt = await backCancelPromptPromise;
  await backCancelPrompt.dismiss();
  await expect(page).toHaveURL(/settings$/);
  void backCancelPromise;
  await expect(addDrawer(page).getByLabel("Method name")).toHaveValue("Direct page back draft");
  const backDiscardPromptPromise = page.waitForEvent("dialog");
  const backDiscardPromise = page.goBack();
  const backDiscardPrompt = await backDiscardPromptPromise;
  await backDiscardPrompt.accept();
  await backDiscardPromise;
  await expect(page).toHaveURL(/transactions$/);

  await page.goto("/categories?month=2026-10");
  await waitForReact(page.getByRole("link", { name: "Payment methods", exact: true }));
  await page.getByRole("link", { name: "Payment methods", exact: true }).click();
  // #166: the Categories link lands on Payment methods, so the address keeps the #transactions hash.
  await expect(page).toHaveURL(/\/settings#transactions$/);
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
  await waitForReact(page.getByRole("button", { name: "Account menu", disabled: false }));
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
  const modalAdd = await openAddMethod(page);
  await modalAdd.getByLabel("Method type").selectOption("credit_card");
  await modalAdd.getByLabel("Method name").fill(modalMethodName);
  await modalAdd.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await expect(page.getByText("Payment method added.", { exact: true })).toBeVisible();
  await closeSettings();

  await openSettings();
  const modalRename = await openMethod(page, modalMethodName);
  await modalRename.getByLabel("Method name").fill(`${modalMethodName} renamed`);
  await modalRename.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page).toHaveURL(/methodSaved=1/);
  await closeSettings();

  await openSettings();
  const modalArchive = await openMethod(page, `${modalMethodName} renamed`);
  await modalArchive.getByRole("button", { name: "Archive this payment method", exact: true }).click();
  await modalArchive.getByRole("checkbox", { name: "Stop offering this method for new transactions", exact: true }).check();
  await modalArchive.getByRole("button", { name: "Archive payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodArchived=1/);
  await closeSettings();

  for (const width of [768, 1023, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/categories?month=2026-10");
    await waitForReact(page.getByRole("link", { name: "Payment methods", exact: true }));
    await page.getByRole("link", { name: "Payment methods", exact: true }).click();
    const responsiveBox = await page.locator("dialog[open]").boundingBox();
    assert.ok(responsiveBox, `Settings dialog should render at ${width}px`);
    // #166: full screen is the phone breakpoint (700px and below), as in the approved mockup. Wider, the dialog is 880px at most.
    if (width <= 700) {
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
  await waitForReact(mobile.getByRole("button", { name: "Account menu", disabled: false }));
  await mobile.getByRole("button", { name: "Account menu" }).click();
  await mobile.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(mobile).toHaveURL(/settings$/);
  const mobileDialog = mobile.getByRole("dialog", { name: "Settings", exact: true });
  await expect(mobileDialog).toBeVisible();
  const mobileCloseBox = await mobile.getByRole("button", { name: "Close Settings" }).boundingBox();
  assert.ok(mobileCloseBox && mobileCloseBox.width >= 44 && mobileCloseBox.height >= 44, "mobile Settings close target must be at least 44×44px");
  const dialogBox = await mobileDialog.boundingBox();
  assert.ok(dialogBox && dialogBox.x === 0 && dialogBox.y === 0 && dialogBox.width >= 390 && dialogBox.height >= 844, "mobile Settings should occupy the full viewport");
  await expect(mobile.locator("#settings-transactions-title")).toBeVisible();
  await capture(mobile, "settings-mobile.png");

  // The name is blank: the error sits under the Method name field (B2), and the typed draft is kept.
  const mobileAdd = await openAddMethod(mobile);
  await mobileAdd.getByLabel("Method type").selectOption("credit_card");
  await mobileAdd.getByLabel("Method name").fill("   ");
  await mobileAdd.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(mobile.locator('form[data-draft-key="create"] [role="alert"]')).toContainText("Enter a payment method name.");
  await mobileAdd.getByLabel("Method name").fill("Unsaved Settings draft");
  // A dirty drawer blocks the page behind it, so the page's links are not clickable until the drawer closes.
  const mobileCloseDraft = mobile.waitForEvent("dialog");
  const mobileCloseDrawer = mobileAdd.getByRole("button", { name: "Cancel", exact: true }).click();
  const mobileCloseDrawerPrompt = await mobileCloseDraft;
  assert.match(mobileCloseDrawerPrompt.message(), /unsaved payment-method changes/);
  await mobileCloseDrawerPrompt.dismiss();
  await mobileCloseDrawer;
  await expect(mobileAdd).toBeVisible();
  await expect(mobileAdd.getByLabel("Method name")).toHaveValue("Unsaved Settings draft");
  await mobileAdd.getByLabel("Method name").fill("Draft after navigation");
  const modalRefreshPrompt = mobile.waitForEvent("dialog");
  const modalReload = mobile.reload().catch(() => undefined);
  const modalRefreshAlert = await modalRefreshPrompt;
  assert.equal(modalRefreshAlert.type(), "beforeunload");
  await modalRefreshAlert.dismiss();
  await expect(mobileAdd).toBeVisible();
  await expect(mobileAdd.getByLabel("Method name")).toHaveValue("Draft after navigation");
  void modalReload;
  // Accepting the drawer's own prompt discards the method draft and closes the drawer.
  await mobileAdd.getByLabel("Method name").fill("Draft before close");
  const mobileDiscardDrawer = mobile.waitForEvent("dialog");
  const mobileDiscardDrawerClick = mobileAdd.getByRole("button", { name: "Cancel", exact: true }).click();
  const mobileDiscardDrawerPrompt = await mobileDiscardDrawer;
  await mobileDiscardDrawerPrompt.accept();
  await mobileDiscardDrawerClick;
  await expect(addDrawer(mobile)).toBeHidden();

  // The dialog's own close guard: an unsaved reporting period change asks before Close Settings, and names the period (B3, #166).
  await mobile.getByRole("button", { name: "Edit reporting period", exact: true }).click();
  await mobile.locator("#period-start-day").selectOption("26");
  const dismissDraft = mobile.waitForEvent("dialog");
  const dismissClick = mobile.getByRole("button", { name: "Close Settings" }).click();
  const dismissPrompt = await dismissDraft;
  assert.equal(dismissPrompt.message(), "Discard your unsaved reporting period change and close Settings?");
  await dismissPrompt.dismiss();
  await dismissClick;
  await expect(mobileDialog).toBeVisible();
  await expect(mobile.locator("#period-start-day")).toHaveValue("26");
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
  await expect(page.locator("h1:visible")).toHaveText("Categories");
  await expect(page.getByLabel("Method type")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Payment methods", exact: true })).toHaveAttribute("href", "/settings#transactions");
  await page.goto("/transactions/categories?categoryCreated=1");
  await expect(page).toHaveURL(/\/categories\?categoryCreated=1$/);
  await expect(page.getByRole("status").filter({ hasText: "Category added." })).toBeVisible();
  await page.goto("/transactions?create=expense");
  await expect(page.getByRole("link", { name: "Manage categories", exact: true })).toHaveAttribute("href", "/categories");
  await expect(page.getByRole("link", { name: "Manage payment methods", exact: true })).toHaveAttribute("href", "/settings#transactions");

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
  // #136: the account drawer is modal and covers the avatar menu whenever an account is selected, so Settings opens from the
  // plain Accounts list. The selected-account context of the Settings dialog is therefore no longer reachable from here.
  const openSelectedSettings = async () => {
    await page.goto("/accounts");
    await waitForReact(page.getByRole("button", { name: "Account menu", disabled: false }));
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
  };
  const closeSelectedSettings = async () => {
    await page.getByRole("button", { name: "Close Settings" }).click();
    await expect(page).toHaveURL(/\/accounts$|\/accounts\?/);
  };
  const selectedContextMethod = `Selected context method ${Date.now()}`;
  await openSelectedSettings();
  const selectedAdd = await openAddMethod(page);
  await selectedAdd.getByLabel("Method type").selectOption("credit_card");
  await selectedAdd.getByLabel("Method name").fill(selectedContextMethod);
  await selectedAdd.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await closeSelectedSettings();

  await openSelectedSettings();
  const selectedRename = await openMethod(page, selectedContextMethod);
  await selectedRename.getByLabel("Method name").fill(`${selectedContextMethod} renamed`);
  await selectedRename.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page).toHaveURL(/methodSaved=1/);
  await closeSelectedSettings();

  await openSelectedSettings();
  const selectedArchive = await openMethod(page, `${selectedContextMethod} renamed`);
  await selectedArchive.getByRole("button", { name: "Archive this payment method", exact: true }).click();
  await selectedArchive.getByRole("checkbox", { name: "Stop offering this method for new transactions", exact: true }).check();
  await selectedArchive.getByRole("button", { name: "Archive payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodArchived=1/);
  await closeSelectedSettings();

  await page.goto("/settings");
  const linkedAdd = await openAddMethod(page);
  await linkedAdd.getByLabel("Method type").selectOption("debit_card");
  await linkedAdd.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · JPY` });
  await linkedAdd.getByLabel("Method name").fill("Synthetic linked debit");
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
  const mobileLinkedAdd = await openAddMethod(mobileCreate);
  await mobileLinkedAdd.getByLabel("Method type").selectOption("debit_card");
  await mobileLinkedAdd.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · JPY` });
  await mobileLinkedAdd.getByLabel("Method name").fill("Synthetic linked debit");
  await capture(mobileCreate, "payment-method-create-mobile.png");

  await linkedAdd.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  await expect(page.getByText("Payment method added.", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic linked debit", { exact: true })).toBeVisible();

  // A blank rename is refused under its field; the typed value is kept; a valid rename saves.
  const linkedRename = await openMethod(page, "Synthetic linked debit");
  await linkedRename.getByLabel("Method name").fill("   ");
  await linkedRename.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page.locator('form[data-draft-key^="rename:"] [role="alert"]')).toContainText("Enter a payment method name.");
  await linkedRename.getByLabel("Method name").fill("Synthetic debit renamed");
  await capture(page, "payment-method-edit-desktop.png");
  await linkedRename.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(page).toHaveURL(/methodSaved=1/);
  await expect(page.getByText("Payment method name updated.", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic debit renamed", { exact: true })).toBeVisible();

  // A method save keeps an unsaved reporting period change: the two drafts are independent (#101).
  await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
  await page.locator("#period-start-day").selectOption("26");
  const siblingCreateName = `Unsaved sibling ${Date.now()}`;
  const siblingAdd = await openAddMethod(page);
  await siblingAdd.getByLabel("Method type").selectOption("credit_card");
  await siblingAdd.getByLabel("Method name").fill(siblingCreateName);
  await siblingAdd.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await expect(page.locator("#period-start-day")).toHaveValue("26");
  const siblingDraftPromptPromise = page.waitForEvent("dialog");
  const siblingDraftNavigation = page.getByRole("link", { name: "Manage categories", exact: true }).click();
  const siblingDraftPrompt = await siblingDraftPromptPromise;
  assert.match(siblingDraftPrompt.message(), /reporting period change/);
  await siblingDraftPrompt.dismiss();
  await siblingDraftNavigation;
  await expect(page).toHaveURL(/methodCreated=1/);
  await expect(page.locator("#period-start-day")).toHaveValue("26");
  await page.getByRole("button", { name: "Discard changes", exact: true }).click();
  await expect(page.locator("#period-start-day")).toHaveValue("1");

  const cardAdd = await openAddMethod(page);
  await cardAdd.getByLabel("Method type").selectOption("credit_card");
  await expect(cardAdd.getByLabel("Linked bank or cash account")).toBeDisabled();
  await cardAdd.getByLabel("Method name").fill("Synthetic credit card");
  await cardAdd.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  const archiveCard = await openMethod(page, "Synthetic credit card");
  await archiveCard.getByRole("button", { name: "Archive this payment method", exact: true }).click();
  await archiveCard.getByRole("checkbox", { name: "Stop offering this method for new transactions", exact: true }).check();
  await archiveCard.getByRole("button", { name: "Archive payment method", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?methodArchived=1(?:&|$)/);
  await expect(page.getByText("Payment method archived. It is now with the archived ones, below the list. Existing transaction history is unchanged.", { exact: true })).toBeVisible();
  await showArchivedMethods(page);
  await expect(methodRow(page, "Synthetic credit card")).toContainText("Archived");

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
    await waitForReact(editPeriod);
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
    await waitForReact(editPeriod);
    await editPeriod.click();
    await startDay.selectOption("1");
    await keepStartDay.check();
    await save.click();
    await expect(page).toHaveURL(/periodSaved=1/);
  }
});
