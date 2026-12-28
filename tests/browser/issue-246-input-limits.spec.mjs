import path from "node:path";
import { expect, test } from "@playwright/test";
import { psql } from "./session.mjs";

// Issue #246: the server refuses text and amounts above the owner's limits, and says so at the field. Synthetic data only.
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const TOO_LARGE = "This amount is too large. Enter a smaller amount.";
const VIEWPORTS = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]];

async function hydrated(page) {
  await expect(async () => {
    const attached = await page.evaluate(() => {
      const input = document.querySelector("#header-search-input");
      return Boolean(input) && Object.keys(input).some((key) => key.startsWith("__reactProps"));
    });
    expect(attached).toBe(true);
  }).toPass({ timeout: 60_000 });
}

async function shot(page, name) {
  if (process.env.FAYLO_246_SHOTS) await page.screenshot({ path: path.join(process.env.FAYLO_246_SHOTS, `${name}.png`) });
}

test.beforeAll(() => {
  if (psql(`SELECT count(*) FROM public.categories WHERE user_id = '${OWNER_ID}'`) !== "0") return;
  psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'expense', 'Synthetic parent')`);
  psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) SELECT '${OWNER_ID}', 'expense', 'Synthetic child', id FROM public.categories WHERE user_id = '${OWNER_ID}' AND name = 'Synthetic parent'`);
  psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${OWNER_ID}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
});

for (const [size, viewport] of VIEWPORTS) {
  test(`a transaction above the limits is refused at its fields (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/transactions?create=expense");
    await hydrated(page);
    const form = page.locator("form.transaction-drawer-form");
    await expect(form).toBeVisible();
    // The browser's own checks are switched off, so the request reaches the server as an edited page would send it.
    await form.evaluate((element) => {
      element.noValidate = true;
      for (const field of element.querySelectorAll("[maxlength]")) field.removeAttribute("maxlength");
    });
    await form.locator("#transaction-amount").fill("1234567890123456789");
    await form.locator("#transaction-merchant").fill("m".repeat(201));
    await form.locator("#transaction-note").fill("n".repeat(4001));
    await form.getByRole("button", { name: "Save transaction", exact: true }).click();
    await expect(form.locator("#transaction-amount-error")).toHaveText(TOO_LARGE);
    await expect(form.locator("#transaction-merchant-error")).toHaveText("Keep the merchant or source to 200 characters or fewer.");
    await expect(form.locator("#transaction-note-error")).toHaveText("Keep the note to 4,000 characters or fewer.");
    await expect(form.locator("#transaction-merchant")).toHaveAttribute("aria-invalid", "true");
    expect(psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${OWNER_ID}'`)).toBe("0");
    await form.locator("#transaction-note-error").scrollIntoViewIfNeeded();
    await shot(page, `transaction-${size}`);
  });

  test(`a default budget above the limit is refused (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/categories/defaults?selected=monthly");
    await hydrated(page);
    const form = page.locator("form.cat-budget-form").filter({ has: page.locator("#default-budget-limit") });
    await form.locator("#default-budget-limit").fill("1234567890123456789");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form.getByText(TOO_LARGE)).toBeVisible();
    expect(psql(`SELECT count(*) FROM public.monthly_budget_defaults WHERE user_id = '${OWNER_ID}'`)).toBe("0");
    await shot(page, `budget-${size}`);
  });
}

test("an account name cannot be typed beyond 120 characters", async ({ page }) => {
  await page.goto("/accounts?create=account");
  await hydrated(page);
  await expect(page.locator("#account-name")).toHaveAttribute("maxlength", "120");
});
