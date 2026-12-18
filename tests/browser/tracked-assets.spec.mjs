import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

// The Tracked assets eye toggle (R1.2, #68): hides every amount on the card, says what it does, is hidden from
// screen readers too, and remembers the choice per device.
const STORAGE_KEY = "faylo.dashboard.hideAmounts";
const AMOUNT_PATTERN = /[¥₫$]\s?\d/;

test("the Tracked assets eye toggle hides amounts from view and screen readers and persists per device", async ({ page }) => {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill("Eye toggle cash account");
  await page.getByLabel("Account type").selectOption("cash");
  await page.getByLabel("Opening balance").fill("12345");
  await page.getByRole("button", { name: "Create account" }).click();

  await page.goto("/");
  const card = page.getByRole("region", { name: "Tracked assets" });
  await expect(card.getByText("¥12,345", { exact: true }).first()).toBeVisible();

  const toggle = card.getByRole("button", { name: "Hide amounts" });
  await toggle.click();

  // The action is stated in the name, and no amount text remains for screen readers.
  await expect(card.getByRole("button", { name: "Show amounts" })).toBeVisible();
  await expect(card.getByText("Amount hidden", { exact: false }).first()).toBeAttached();
  const hiddenText = await card.innerText();
  assert.doesNotMatch(hiddenText, AMOUNT_PATTERN, "no amount is visible in the card while hidden");
  await expect(card.getByText("¥12,345", { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-amounts-hidden="true"]')).toHaveCount(1);
  assert.equal(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY), "1");

  // The choice survives a reload on the same device.
  await page.reload();
  await expect(page.getByRole("region", { name: "Tracked assets" }).getByRole("button", { name: "Show amounts" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tracked assets" }).getByText("¥12,345", { exact: true })).toHaveCount(0);

  await page.getByRole("region", { name: "Tracked assets" }).getByRole("button", { name: "Show amounts" }).click();
  await expect(page.getByRole("region", { name: "Tracked assets" }).getByRole("button", { name: "Hide amounts" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Tracked assets" }).getByText("¥12,345", { exact: true }).first()).toBeVisible();
  assert.equal(await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY), "0");
});
