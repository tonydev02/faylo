import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { chooseAccount } from "./account-chooser.mjs";

// Investment values (#107) at 1440×900 and 390×844: first value, a later transfer, update, edit, delete and the Stale chip.
// Synthetic accounts and amounts only. Set FAYLO_107_SCREENSHOT_DIR to save the review screenshots.
const SCREENSHOT_DIR = process.env.FAYLO_107_SCREENSHOT_DIR ?? "";

const VIEWPORTS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "phone", width: 390, height: 844 },
];

// Asia/Tokyo has no daylight saving time, so adding nine hours gives the owner's local calendar date.
function tokyoDaysAgo(days) {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// The same wording the app uses for a valuation's date ("Dec 20, 2026").
function dateLabel(isoDate) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

// The Accounts list row drops the year (#135: the mockup's "Value Dec 20"); the inspector keeps dateLabel.
function listDateLabel(isoDate) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

async function screenshot(page, viewport, name) {
  if (!SCREENSHOT_DIR) return;
  await mkdir(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${viewport.width}x${viewport.height}-${name}.png`) });
}

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the Accounts page overflows horizontally by ${overflow}px`);
}

async function createAccount(page, { name, kind, openingDate, balance }) {
  await page.goto("/accounts?create=account");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption(kind);
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill(balance);
  await page.getByLabel("Opening effective date").fill(openingDate);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/notice=created/);
  return new URL(page.url()).searchParams.get("selected");
}

function accountRow(page, accountName) {
  return page.locator(".account-workspace-row", { hasText: accountName });
}

// Value history and Actual movements are collapsed disclosures by default (#136): open one only when its rows are needed.
async function openDisclosure(page, regionName) {
  const toggle = page.getByRole("region", { name: regionName }).getByRole("button", { name: new RegExp(`^${regionName}`) });
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}
const openValueHistory = (page) => openDisclosure(page, "Value history");

function currentValue(page) {
  return page.getByRole("region", { name: "Current account value" });
}

for (const viewport of VIEWPORTS) {
  test.describe(`investment valuations at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("first value, transfer, update, edit, delete and the stale marker", async ({ page }) => {
      const suffix = `${viewport.label}-${Date.now()}`;
      const bankName = `107 bank ${suffix}`;
      const sbiName = `107 SBI sample ${suffix}`;
      const staleName = `107 stale sample ${suffix}`;
      const firstDate = tokyoDaysAgo(6);
      const transferDate = tokyoDaysAgo(2);
      const latestDate = tokyoDaysAgo(1);

      await createAccount(page, { name: bankName, kind: "bank", openingDate: tokyoDaysAgo(90), balance: "2000000" });
      const sbiId = await createAccount(page, { name: sbiName, kind: "investment", openingDate: tokyoDaysAgo(90), balance: "0" });

      // No value before the first valuation: the list row and the inspector say so, and no value is shown.
      await page.goto(`/accounts?selected=${sbiId}`);
      await expect(accountRow(page, sbiName)).toContainText("No value yet");
      await expect(page.getByRole("heading", { name: "First value", exact: true })).toBeVisible();
      await expect(currentValue(page)).toContainText("No value yet");
      await screenshot(page, viewport, "accounts-first-value");

      // Save the first value with an optional invested-so-far amount.
      await page.getByLabel("Date", { exact: true }).fill(firstDate);
      await page.getByLabel("Value in JPY", { exact: true }).fill("1,182,400");
      await page.getByLabel("Invested so far (JPY)").fill("1,080,000");
      await page.getByRole("button", { name: "Save first value" }).click();
      await expect(page).toHaveURL(/notice=value-saved/);
      await expect(page.getByRole("status")).toContainText("Value saved");
      await expect(currentValue(page)).toContainText("¥1,182,400");
      // No transfers since the value yet, so the inspector does not mention them.
      await expect(currentValue(page)).toContainText(`Value as of ${dateLabel(firstDate)}`);
      await expect(currentValue(page)).not.toContainText("transfers since");
      await expect(accountRow(page, sbiName)).toContainText(`Value ${listDateLabel(firstDate)}`);
      await expectNoHorizontalOverflow(page);
      await screenshot(page, viewport, "accounts-first-value-saved");

      // A transfer after the valuation is counted once: 1,182,400 + 30,000 = 1,212,400.
      await page.goto("/transactions?create=transfer");
      await chooseAccount(page, "From account", { name: bankName });
      await chooseAccount(page, "To account", { name: sbiName });
      await page.getByLabel("Amount sent (JPY)").fill("30000");
      await page.getByLabel("Amount received (JPY)").fill("30000");
      await page.getByLabel("Economic date").fill(transferDate);
      await page.getByRole("button", { name: "Review transfer" }).click();
      await page.getByRole("button", { name: "Confirm and post transfer" }).click();
      await expect.poll(async () => {
        await page.goto(`/accounts?selected=${sbiId}`);
        return currentValue(page).innerText();
      }, { timeout: 30_000 }).toContain("¥1,212,400");
      await expect(currentValue(page)).toContainText(`Value as of ${dateLabel(firstDate)} · + transfers since`);

      // A later value replaces the balance from its date; the transfer before it is already in the value.
      await page.goto(`/accounts?selected=${sbiId}`);
      // Update value is collapsed until chosen (#136).
      await page.getByRole("button", { name: "Update value", exact: true }).click();
      await page.getByLabel("Date", { exact: true }).fill(latestDate);
      await page.getByLabel("Value in JPY", { exact: true }).fill("1200000");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(currentValue(page)).toContainText("¥1,200,000");
      // Value history is collapsed by default (#136); its rows and Edit/Delete controls live inside it.
      await openValueHistory(page);
      const history = page.getByRole("region", { name: "Value history" }).locator(".account-movement-list > li");
      // Value history lists valuations only, newest first; the transfer is in Actual movements (#136).
      await expect(history).toHaveCount(2);
      await expect(history.nth(0)).toContainText(dateLabel(latestDate));
      await expect(history.nth(1)).toContainText(dateLabel(firstDate));
      await openDisclosure(page, "Actual movements");
      await expect(page.getByRole("region", { name: "Actual movements" }).locator(".account-movement-list > li").filter({ hasText: bankName })).toHaveCount(1);
      await expectNoHorizontalOverflow(page);
      await screenshot(page, viewport, "accounts-sbi");

      // Edit the latest value: the balance recomputes from it.
      await page.getByRole("button", { name: `Edit value of ${dateLabel(latestDate)}` }).click();
      const editForm = page.locator("li.investment-history-edit");
      // A rejected edit marks the field, keeps what was typed, and leaves the form open.
      await editForm.getByLabel("Value in JPY").fill("12a");
      await editForm.getByRole("button", { name: "Save value" }).click();
      await expect(editForm.getByText("Use digits only", { exact: false })).toBeVisible();
      await expect(editForm.getByLabel("Value in JPY")).toHaveAttribute("aria-invalid", "true");
      await expect(editForm.getByLabel("Value in JPY")).toHaveValue("12a");
      // A saved edit closes the form and shows the new balance.
      await editForm.getByLabel("Value in JPY").fill("1212400");
      await editForm.getByRole("button", { name: "Save value" }).click();
      await expect(currentValue(page)).toContainText("¥1,212,400");
      await expect(page.locator("li.investment-history-edit")).toHaveCount(0);

      // Delete the older value: the remaining value still sets the balance.
      await page.getByRole("button", { name: `Delete value of ${dateLabel(firstDate)}` }).click();
      await page.locator("li.investment-history-edit").getByRole("checkbox").check();
      await page.locator("li.investment-history-edit").getByRole("button", { name: "Delete value" }).click();
      await expect(page).toHaveURL(/notice=value-deleted/);
      await expect(page.getByRole("status")).toContainText("Value deleted");
      await expect(currentValue(page)).toContainText("¥1,212,400");
      await expect(page.getByRole("region", { name: "Value history" }).locator(".account-movement-list > li")).toHaveCount(1);

      // A value more than 30 days old is marked Stale in the row and the inspector.
      const staleId = await createAccount(page, { name: staleName, kind: "investment", openingDate: tokyoDaysAgo(90), balance: "0" });
      await page.goto(`/accounts?selected=${staleId}`);
      await page.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(31));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1037400");
      await page.getByRole("button", { name: "Save first value" }).click();
      await expect(page).toHaveURL(/notice=value-saved/);
      await expect(accountRow(page, staleName)).toContainText("Stale");
      await expect(currentValue(page)).toContainText("Stale");
      await expectNoHorizontalOverflow(page);
      await screenshot(page, viewport, "accounts-stale");
    });

    test("a value cannot be dated after today", async ({ page }) => {
      const accountName = `107 future ${viewport.label}-${Date.now()}`;
      const accountId = await createAccount(page, { name: accountName, kind: "investment", openingDate: tokyoDaysAgo(30), balance: "0" });
      await page.goto(`/accounts?selected=${accountId}`);
      await page.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(-1));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1000");
      await page.getByRole("button", { name: "Save first value" }).click();
      await expect(page.getByText("A value cannot be dated after today.")).toBeVisible();
      await expect(accountRow(page, accountName)).toContainText("No value yet");
      // The rejected save keeps what was typed.
      await expect(page.getByLabel("Value in JPY", { exact: true })).toHaveValue("1000");
      await expect(page.getByLabel("Date", { exact: true })).toHaveValue(tokyoDaysAgo(-1));
    });

    test("a value before the account's opening date shows Faylo's own database sentence (#255)", async ({ page }) => {
      const accountName = `255 early ${viewport.label}-${Date.now()}`;
      const accountId = await createAccount(page, { name: accountName, kind: "investment", openingDate: tokyoDaysAgo(30), balance: "0" });
      await page.goto(`/accounts?selected=${accountId}`);
      await page.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(31));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1000");
      await page.getByRole("button", { name: "Save first value" }).click();
      await expect(page.getByText("a valuation cannot be dated before the account opening date", { exact: true })).toBeVisible();
    });

    // Wrap-up S11: a refused save moves focus to the first invalid field, as every other drawer form does.
    test("a refused first value focuses its invalid field and keeps what was typed", async ({ page }) => {
      const accountName = `107 refusal focus ${viewport.label}-${Date.now()}`;
      const accountId = await createAccount(page, { name: accountName, kind: "investment", openingDate: tokyoDaysAgo(30), balance: "0" });
      await page.goto(`/accounts?selected=${accountId}`);
      await page.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(-1));
      await page.getByLabel("Value in JPY", { exact: true }).fill("1000");
      await page.getByRole("button", { name: "Save first value" }).click();
      await expect(page.getByText("A value cannot be dated after today.")).toBeVisible();
      await expect(page.getByLabel("Date", { exact: true })).toBeFocused();
      await expect(page.getByLabel("Value in JPY", { exact: true })).toHaveValue("1000");
      await expect(page.getByLabel("Date", { exact: true })).toHaveValue(tokyoDaysAgo(-1));
    });

    test("switching accounts does not carry an unsaved value across", async ({ page }) => {
      const firstName = `107 switch a ${viewport.label}-${Date.now()}`;
      const secondName = `107 switch b ${viewport.label}-${Date.now()}`;
      const firstId = await createAccount(page, { name: firstName, kind: "investment", openingDate: tokyoDaysAgo(30), balance: "0" });
      await createAccount(page, { name: secondName, kind: "investment", openingDate: tokyoDaysAgo(30), balance: "0" });
      await page.goto(`/accounts?selected=${firstId}`);
      await page.getByLabel("Value in JPY", { exact: true }).fill("1000");
      // The owner confirms discarding the unsaved form when leaving it.
      page.on("dialog", (dialog) => dialog.accept());
      // The open account drawer is modal and covers the list, so the owner closes it first (#136).
      await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
      await accountRow(page, secondName).click();
      await expect(page.getByRole("heading", { name: secondName })).toBeVisible();
      await expect(page.getByLabel("Value in JPY", { exact: true })).toHaveValue("");
    });
  });
}
