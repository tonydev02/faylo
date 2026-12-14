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
  await page.locator(".app-header").screenshot({ path: path.join(screenshots, filename) });
}

test("Settings supports direct access, context dialog, protected drafts, and payment-method workflows", async ({ page, browser }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(page.locator("#settings-transactions-title")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Owner account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Add transaction" })).toBeVisible();
  await expect(page.getByText("JPY", { exact: true })).toBeVisible();
  await expect(page.getByText("Asia/Tokyo", { exact: true })).toBeVisible();
  await capture(page, "settings-desktop.png");

  await page.reload();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator("dialog")).toHaveCount(0);
  await expect(page.locator("#settings-transactions-title")).toBeVisible();

  await page.goto("/categories?month=2026-10");
  await page.getByRole("link", { name: "Payment methods", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator("dialog")).toBeVisible();
  await capture(page, "settings-dialog-desktop.png");
  await page.getByRole("button", { name: "Close Settings" }).click();
  await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.locator("dialog")).toBeVisible();
  await expect(page.getByRole("region", { name: "Category list" })).toBeVisible();
  await expect(page.locator(".app-header")).not.toContainText("Sign out");
  await expect(page.locator(".app-header")).not.toContainText("@local.test");
  await page.getByRole("link", { name: "Manage categories", exact: true }).click();
  await expect(page).toHaveURL(/\/categories$/);
  await expect(page.locator("dialog")).toHaveCount(0);
  await page.goto("/categories?month=2026-10");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.locator("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close Settings" }).click();
  await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
  await expect(page.getByRole("region", { name: "Category list" })).toBeVisible();

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/transactions");
  await expect(mobile.getByRole("link", { name: "Open Settings" })).toBeVisible();
  await captureHeader(mobile, "application-header-mobile.png");
  await mobile.getByRole("link", { name: "Open Settings" }).click();
  const mobileDialog = mobile.getByRole("dialog");
  await expect(mobileDialog).toBeVisible();
  const dialogBox = await mobileDialog.boundingBox();
  assert.ok(dialogBox && dialogBox.x === 0 && dialogBox.y === 0 && dialogBox.width >= 390 && dialogBox.height >= 844, "mobile Settings should occupy the full viewport");
  await expect(mobile.locator("#settings-transactions-title")).toBeVisible();
  await capture(mobile, "settings-mobile.png");

  await mobile.getByLabel("Method name").fill("Unsaved Settings draft");
  const dismissDraft = mobile.waitForEvent("dialog");
  const dismissClick = mobile.getByRole("button", { name: "Close Settings" }).click();
  const dismissPrompt = await dismissDraft;
  assert.match(dismissPrompt.message(), /unsaved payment-method changes/);
  await dismissPrompt.dismiss();
  await dismissClick;
  await expect(mobileDialog).toBeVisible();
  await expect(mobile.getByLabel("Method name")).toHaveValue("Unsaved Settings draft");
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
  await expect(page.getByRole("status")).toContainText("Category added.");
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
  await expect(page).toHaveURL(/\/settings\?methodCreated=1$/);
  await expect(page.getByText("Payment method added.", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic linked debit", { exact: true })).toBeVisible();
  await page.getByLabel("Rename Synthetic linked debit").fill("Synthetic debit renamed");
  await page.getByLabel("Rename Synthetic linked debit").scrollIntoViewIfNeeded();
  await capture(page, "payment-method-edit-desktop.png");

  await mobileCreate.goto("/settings");
  await mobileCreate.getByLabel("Rename Synthetic linked debit").fill("Synthetic debit renamed");
  await mobileCreate.getByLabel("Rename Synthetic linked debit").scrollIntoViewIfNeeded();
  await capture(mobileCreate, "payment-method-edit-mobile.png");

  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page).toHaveURL(/\/settings\?methodSaved=1$/);
  await expect(page.getByText("Payment method name updated.", { exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic debit renamed", { exact: true })).toBeVisible();

  await page.getByLabel("Method type").selectOption("credit_card");
  await expect(page.getByLabel("Linked bank or cash account")).toBeDisabled();
  await page.getByLabel("Method name").fill("Synthetic credit card");
  await page.getByRole("button", { name: "Add payment method" }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1$/);
  const archivedRow = page.locator("li").filter({ hasText: "Synthetic credit card" });
  await archivedRow.getByRole("checkbox", { name: "Archive" }).check();
  await archivedRow.getByRole("button", { name: "Archive" }).click();
  await expect(page).toHaveURL(/\/settings\?methodArchived=1$/);
  await expect(page.getByText("Payment method archived. Existing transaction history is unchanged.", { exact: true })).toBeVisible();
  await expect(page.locator("li").filter({ hasText: "Synthetic credit card" })).toContainText("archived");

  await mobileCreateContext.close();
  await mobileContext.close();

  await page.goto("/settings");
  await expect(page.locator(".settings-owner-email")).toContainText("@local.test");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});
