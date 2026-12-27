import { expect, test } from "@playwright/test";

// Gold accounts (#110) at 1440×900 and 390×844: the account setup has no opening balance, the starting holding is
// entered, Buy, Sell and Price update are recorded, the inspector shows grams held, the latest price and the value,
// an oversell is refused on the form, and the gold account joins the Investments group on the Dashboard. Synthetic
// accounts, grams and yen only. Browser suites run on CI only.

const VIEWPORTS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "phone", width: 390, height: 844 },
];

// Asia/Tokyo has no daylight saving time, so adding nine hours gives the owner's local calendar date.
function tokyoDaysAgo(days) {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function sectionWithHeading(page, heading) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
}

for (const viewport of VIEWPORTS) {
  test.describe(`gold accounts at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("setup has no opening balance; the starting holding, buys, sells and prices give 60 g at ¥891,000", async ({ page }) => {
      const name = `Gold 24K ${viewport.label} ${Date.now().toString(36)}`;
      await page.goto("/accounts?create=account");
      await page.getByLabel("Account name").fill(name);
      await page.getByLabel("Account type").selectOption("gold");
      await expect(page.getByLabel("Opening balance")).toHaveCount(0);
      await page.getByRole("button", { name: "Create account" }).click();
      await expect(page).toHaveURL(/notice=created/);
      const accountId = new URL(page.url()).searchParams.get("selected");
      expect(accountId).not.toBeNull();

      const starting = sectionWithHeading(page, "Starting holding");
      await starting.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(30));
      await starting.getByLabel("Grams").fill("50");
      await starting.getByLabel("Total paid (¥), optional").fill("550,000");
      await starting.getByRole("button", { name: "Save starting holding" }).click();
      await expect(page).toHaveURL(/notice=gold-saved/);

      const add = sectionWithHeading(page, "Add entry");
      await add.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(20));
      await add.getByLabel("Grams").fill("20");
      await add.getByLabel("Total paid (¥), optional").fill("290000");
      await add.getByRole("button", { name: "Save entry" }).click();
      await expect(page).toHaveURL(/notice=gold-saved/);

      await add.getByRole("button", { name: "Sell", exact: true }).click();
      await add.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(10));
      await add.getByLabel("Grams").fill("71");
      await add.getByRole("button", { name: "Save entry" }).click();
      // Exactly one oversell message: a single match, not the first of several (#110 review item 14).
      const oversell = page.getByText(/Selling more grams than are held/);
      await expect(oversell).toHaveCount(1);
      await expect(oversell).toBeVisible();
      // Wrap-up S11: a refused sell keeps what was typed and moves focus to the invalid field (its grams).
      await expect(add.getByLabel("Grams")).toBeFocused();
      await expect(add.getByLabel("Grams")).toHaveValue("71");

      await add.getByLabel("Grams").fill("10");
      await add.getByRole("button", { name: "Save entry" }).click();
      await expect(page).toHaveURL(/notice=gold-saved/);

      await add.getByRole("button", { name: "Price update", exact: true }).click();
      await add.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(2));
      await add.getByLabel("Price per gram (¥)").fill("14,850");
      await add.getByRole("button", { name: "Save entry" }).click();
      await expect(page).toHaveURL(/notice=gold-saved/);

      const value = page.getByLabel("Current gold value");
      await expect(value).toContainText("¥891,000");
      await expect(value).toContainText("60 g");
      await expect(value).toContainText("¥14,850");

      // The accounts list row: the grams held, then the price date (#110 review, browser assertion for the list row).
      const listRow = page.locator(`[data-master-item-id="${accountId}"]`);
      await expect(listRow).toHaveCount(1);
      await expect(listRow).toContainText("Gold · 60 g");
      await expect(listRow).toContainText(/Price [A-Z][a-z]{2} \d{1,2}/);

      await page.goto("/");
      await expect(page.getByRole("region", { name: "Accounts", exact: true }).locator("details").filter({ hasText: "Investments · " })).toContainText(name);
      // The Dashboard holdings cell of the gold row shows its grams, never yen (#110 review item 5). The cell's text is
      // "Holdings: 60 g" (its sr-only label included); a single match, since the phone sub-line is a different element.
      const dashboardRow = page.locator("li").filter({ has: page.locator(`a[href="/accounts/${accountId}"]`) });
      await expect(dashboardRow).toHaveCount(1);
      await expect(dashboardRow.locator("span").filter({ hasText: /^Holdings: 60 g$/ })).toHaveCount(1);
    });
  });
}
