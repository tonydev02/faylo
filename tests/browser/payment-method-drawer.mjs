import { expect } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";

// Archived methods are hidden behind a line under the list (#290): opens the group. The page must already show Settings.
export async function showArchivedMethods(page) {
  const show = page.locator("#transactions").getByRole("button", { name: /^Show archived payment methods?$/ });
  await waitForHydration(show);
  await show.click();
  await expect(page.locator("#transactions").getByRole("list", { name: "Archived payment methods", exact: true })).toBeVisible();
}

// Opens the Payment methods add drawer from the section toolbar (#165) and returns it. The page must already be on /settings.
// Waits for hydration first: a click before it does nothing (#154).
export async function openAddPaymentMethod(page) {
  await page.locator("#settings-transactions-title").evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.locator("#transactions .settings-method-toolbar").getByRole("button", { name: "Add payment method", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Add payment method", exact: true });
  await expect(drawer).toBeVisible();
  return drawer;
}
