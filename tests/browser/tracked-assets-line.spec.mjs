import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";

// The Tracked assets line (R1.2, #70): 7D/30D/90D views at today's rates, the "Account added" marker on the day an
// account joins, keyboard day inspection with a live readout, a text alternative table, and the eye toggle hiding
// the readout amounts. Synthetic data only; the account is created through the real form.

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

test("the Tracked assets line shows its windows, marks an account added inside the window, and hides amounts", async ({ page }) => {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill("Line cash account");
  await page.getByLabel("Account type").selectOption("cash");
  await page.getByLabel("Opening balance").fill("12345");
  await page.getByLabel("Opening effective date").fill(isoDaysAgo(5));
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);

  await page.goto("/");
  const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
  await expect(card.getByTestId("tracked-assets-total")).toHaveText("¥12,345");

  // The three windows are offered with 30D selected by default, and the basis is labelled.
  const periods = card.getByRole("group", { name: "Estimated net worth period" });
  await expect(periods.getByRole("button", { name: "30D", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(periods.getByRole("button", { name: "7D", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(card.getByText("Balances at today's rates")).toBeVisible();

  // The text alternative lists each day, and the day the account joined is marked.
  const table = card.getByRole("table", { name: /Estimated net worth by day, 30D, at today's rates/ });
  await expect(table.getByRole("row", { name: /Account added/ })).toHaveCount(1);
  await expect(table.getByRole("cell", { name: "¥12,345" }).last()).toBeAttached();

  // The 7D window still marks the account because it joined after the window's starting day.
  await waitForHydration(periods.getByRole("button", { name: "7D", exact: true }));
  await periods.getByRole("button", { name: "7D", exact: true }).click();
  await expect(periods.getByRole("button", { name: "7D", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByText("Past 7 days")).toBeVisible();

  // Keyboard inspection: focus the chart, move to earlier days, and the live readout announces the day.
  const chart = card.getByRole("group", { name: /Estimated net worth balance by day, 7D, at today's rates/ });
  await chart.focus();
  await page.keyboard.press("ArrowLeft");
  const readout = card.locator('[aria-live="polite"]').filter({ hasText: "¥" });
  await expect(readout).toContainText("¥12,345");
  // The line starts on the day the account joined, so Home inspects that day rather than a zero day before it.
  await page.keyboard.press("Home");
  await expect(readout).toContainText("¥12,345");
  await expect(readout).not.toContainText("¥0");
  // The readout and the live region only carry a day while it is being inspected.
  await page.keyboard.press("Escape");
  await expect(readout).toHaveCount(0);

  // The eye toggle hides the change figure, the axis labels, the readout and the table values.
  await card.getByRole("button", { name: "Hide amounts" }).click();
  await expect(card.getByRole("button", { name: "Show amounts" })).toBeVisible();
  const hiddenText = await card.innerText();
  assert.doesNotMatch(hiddenText, /[¥₫$]\s?\d/, "no amount is visible in the card while hidden");
  await expect(card.getByText("Amount hidden", { exact: true }).first()).toBeAttached();
});
