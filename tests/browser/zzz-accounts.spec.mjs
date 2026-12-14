import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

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

  await page.goto("/accounts");
  const accountList = page.getByRole("region", { name: "Accounts" });
  await expect(accountList.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await expect(accountList.getByRole("heading", { name: "Investment ledgers" })).toBeVisible();
  await expect(accountList.getByRole("link", { name: /Everyday bank.*¥85,000/ })).toBeVisible();
  await expect(accountList.getByRole("link", { name: /Travel cash.*\$250\.00/ })).toBeVisible();
  await expect(accountList.getByRole("link", { name: /Long-term ledger.*¥65,000/ })).toBeVisible();
  const populatedDimensions = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(populatedDimensions.scrollWidth <= populatedDimensions.viewportWidth, `desktop Accounts layout overflows by ${populatedDimensions.scrollWidth - populatedDimensions.viewportWidth}px`);
  await capture(page, "accounts-populated-desktop.png");

  await page.goto(`/accounts?selected=${bankId}`);
  const inspector = page.getByRole("complementary", { name: "Account inspector" });
  await expect(inspector.getByRole("heading", { name: "Everyday bank" })).toBeVisible();
  await expect(inspector.getByRole("heading", { name: "Actual movements" })).toBeVisible();
  await expect(inspector.getByText("To Long-term ledger · +¥15,000", { exact: true })).toBeVisible();
  await expect(inspector.getByText("¥85,000", { exact: true })).toBeVisible();
  await capture(page, "accounts-selected-desktop.png");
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

  await mobile.goto("/accounts");
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  const mobileDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(mobileDimensions.scrollWidth <= mobileDimensions.viewportWidth, `populated Accounts layout overflows by ${mobileDimensions.scrollWidth - mobileDimensions.viewportWidth}px`);
  await capture(mobile, "accounts-populated-mobile.png");
  await mobile.goto(`/accounts?selected=${bankId}`);
  const mobileInspector = mobile.getByRole("complementary", { name: "Account inspector" });
  await expect(mobileInspector.getByRole("heading", { name: "Everyday checking" })).toBeVisible();
  await expect(mobileInspector.getByText("To Long-term ledger · +¥15,000", { exact: true })).toBeVisible();
  await capture(mobile, "accounts-selected-mobile.png");
  await mobile.getByRole("link", { name: "Close account inspector" }).click();
  await expect(mobile.getByRole("heading", { name: "Bank & cash" })).toBeVisible();
  await mobile.goto(`/accounts?selected=${bankId}`);
  await mobile.getByText("Account settings", { exact: true }).click();
  await mobile.getByRole("link", { name: "Edit account details" }).click();
  await expect(mobile.getByLabel("Account name")).toHaveValue("Everyday checking");
  await capture(mobile, "accounts-edit-mobile.png");
  await mobile.goto("/accounts?create=account");
  await expect(mobile.getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
  await capture(mobile, "accounts-create-mobile-populated.png");
  await mobileContext.close();
});
