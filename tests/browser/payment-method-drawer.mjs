import { expect } from "@playwright/test";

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
