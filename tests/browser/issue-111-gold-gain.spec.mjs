import { expect, test } from "@playwright/test";

// Gold gain and loss with average cost (#111) at 1440×900 and 390×844: the sample cost and gain in the inspector and on the
// Dashboard, the Sell form's read-only cost line, and the unknown-cost state (the link that adds the missing price, the
// "No price" marker, and the Sell form's unknown line). Synthetic accounts, grams and yen only. Browser suites run on CI only.

const VIEWPORTS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "phone", width: 390, height: 844 },
];

// Asia/Tokyo has no daylight saving time, so adding nine hours gives the owner's local calendar date.
function tokyoDaysAgo(days) {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// "Oct 20", as the cost copy writes a date (the date is read as a calendar day, never shifted by a timezone).
function shortDate(isoDay) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${isoDay}T00:00:00Z`));
}

function sectionWithHeading(page, heading) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
}

function investmentsGroup(page) {
  return page.getByRole("region", { name: "Accounts", exact: true }).locator("details").filter({ hasText: "Investments · " });
}

function accountRow(scope, name) {
  return scope.locator("li").filter({ hasText: name });
}

async function createGoldAccount(page, name) {
  await page.goto("/accounts?create=account");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption("gold");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/notice=created/);
  const accountId = new URL(page.url()).searchParams.get("selected");
  expect(accountId).not.toBeNull();
  return accountId;
}

async function saveStartingHolding(page, { day, grams, totalPaid }) {
  const starting = sectionWithHeading(page, "Starting holding");
  await starting.getByLabel("Date", { exact: true }).fill(day);
  await starting.getByLabel("Grams").fill(grams);
  if (totalPaid) await starting.getByLabel("Total paid (¥), optional").fill(totalPaid);
  await starting.getByRole("button", { name: "Save starting holding" }).click();
  await expect(page).toHaveURL(/notice=gold-saved/);
}

async function saveEntry(page, { kind, day, grams, totalPaid, pricePerGram }) {
  const add = sectionWithHeading(page, "Add entry");
  await add.getByRole("button", { name: kind, exact: true }).click();
  await add.getByLabel("Date", { exact: true }).fill(day);
  if (kind === "Price update") {
    await add.getByLabel("Price per gram (¥)").fill(pricePerGram);
  } else {
    await add.getByLabel("Grams").fill(grams);
    if (totalPaid) await add.getByLabel("Total paid (¥), optional").fill(totalPaid);
  }
  await add.getByRole("button", { name: "Save entry" }).click();
  await expect(page).toHaveURL(/notice=gold-saved/);
}

for (const viewport of VIEWPORTS) {
  test.describe(`gold gain at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("the sample: the Sell form shows the cost it removes, and the inspector and Dashboard show +¥171,000 · +23.75%", async ({ page }) => {
      const name = `Gold gain ${viewport.label} ${Date.now().toString(36)}`;
      await createGoldAccount(page, name);
      await saveStartingHolding(page, { day: tokyoDaysAgo(60), grams: "50", totalPaid: "550,000" });
      await saveEntry(page, { kind: "Buy", day: tokyoDaysAgo(40), grams: "20", totalPaid: "290,000" });

      // Before the sale is saved, the read-only line gives the cost it removes at the average before it: 840,000 over 70 g.
      const add = sectionWithHeading(page, "Add entry");
      await add.getByRole("button", { name: "Sell", exact: true }).click();
      await add.getByLabel("Date", { exact: true }).fill(tokyoDaysAgo(10));
      await add.getByLabel("Grams").fill("10");
      await expect(add.getByText("Cost −¥120,000 at ¥12,000 per g avg")).toBeVisible();
      await add.getByRole("button", { name: "Save entry" }).click();
      await expect(page).toHaveURL(/notice=gold-saved/);

      await saveEntry(page, { kind: "Price update", day: tokyoDaysAgo(2), pricePerGram: "14,850" });

      // The inspector: Cost and Gain in the mockup's order, with the sample figures.
      const value = page.getByLabel("Current gold value");
      await expect(value).toContainText("¥891,000");
      await expect(value.locator(".investment-facts dt")).toHaveText(["Grams held", "Latest price per gram", "Cost", "Gain"]);
      await expect(value.locator(".investment-facts")).toContainText("¥720,000");
      await expect(value.locator(".investment-facts")).toContainText("+¥171,000 · +23.75%");
      await expect(value.getByRole("link", { name: "Add buy price to see gain" })).toHaveCount(0);
      await expect(page.locator(".gold-no-price-chip")).toHaveCount(0);

      // The Dashboard: the gold row shows the gain under its value, and no add-price link.
      await page.goto("/");
      const row = accountRow(investmentsGroup(page), name);
      await expect(row).toHaveCount(1);
      await expect(row).toContainText("+¥171,000 · +23.75%");
      await expect(row.getByRole("link", { name: "Add buy price to see gain" })).toHaveCount(0);
    });

    test("a buy without a total paid: the cost is unknown, the link opens that entry, and saving the price clears it", async ({ page }) => {
      const name = `Gold unknown ${viewport.label} ${Date.now().toString(36)}`;
      const accountId = await createGoldAccount(page, name);
      await saveStartingHolding(page, { day: tokyoDaysAgo(60), grams: "50", totalPaid: "550,000" });
      await saveEntry(page, { kind: "Buy", day: tokyoDaysAgo(20), grams: "20" });
      await saveEntry(page, { kind: "Price update", day: tokyoDaysAgo(2), pricePerGram: "14,850" });

      // The inspector: the cost is Incomplete, the gain is the link to the buy, and the buy row carries the No price marker.
      const value = page.getByLabel("Current gold value");
      await expect(value.locator(".investment-facts dt")).toHaveText(["Grams held", "Latest price per gram", "Cost", "Gain"]);
      await expect(value.locator(".investment-facts")).toContainText("Incomplete");
      const link = value.getByRole("link", { name: "Add buy price to see gain" });
      await expect(link).toBeVisible();
      // Entries is a collapsed disclosure in the drawer (#136): open it before reading its rows.
      const entriesRegion = page.getByRole("region", { name: "Entries", exact: true });
      const entriesToggle = entriesRegion.getByRole("button", { name: /^Entries/ });
      if ((await entriesToggle.getAttribute("aria-expanded")) === "false") await entriesToggle.click();
      const entries = entriesRegion;
      const markedRow = entries.locator("li").filter({ has: page.locator(".gold-no-price-chip") });
      await expect(markedRow).toHaveCount(1);
      await expect(markedRow).toContainText("Buy");

      // The Sell form names the same buy in its unknown line.
      const add = sectionWithHeading(page, "Add entry");
      await add.getByRole("button", { name: "Sell", exact: true }).click();
      await add.getByLabel("Grams").fill("1");
      await expect(add.getByText(`Cost unknown until the ${shortDate(tokyoDaysAgo(20))} buy has a price`)).toBeVisible();

      // The Dashboard row offers the same link in its gain cell.
      await page.goto("/");
      const row = accountRow(investmentsGroup(page), name);
      await expect(row.getByRole("link", { name: "Add buy price to see gain" })).toHaveCount(1);
      // An unknown member hides the Investments group gain.
      await expect(investmentsGroup(page).locator("summary .gain-line")).toHaveCount(0);

      // The link opens that buy's edit form; saving its total paid gives 840,000 and a gain of +¥199,500 · +23.75%.
      await page.goto(`/accounts?selected=${accountId}`);
      await page.getByLabel("Current gold value").getByRole("link", { name: "Add buy price to see gain" }).click();
      await expect(page).toHaveURL(/entry=/);
      const editForm = page.locator("li.investment-history-edit");
      await expect(editForm).toHaveCount(1);
      // Cancel closes the form, and the same link opens it again.
      await editForm.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.locator("li.investment-history-edit")).toHaveCount(0);
      await expect(page).not.toHaveURL(/entry=/);
      await page.getByLabel("Current gold value").getByRole("link", { name: "Add buy price to see gain" }).click();
      await expect(page.locator("li.investment-history-edit")).toHaveCount(1);
      await editForm.getByLabel("Total paid (¥), optional").fill("290,000");
      await editForm.getByRole("button", { name: "Save entry" }).click();
      await expect(page).toHaveURL(/notice=gold-saved/);

      const saved = page.getByLabel("Current gold value");
      await expect(saved.locator(".investment-facts")).toContainText("¥840,000");
      await expect(saved.locator(".investment-facts")).toContainText("+¥199,500 · +23.75%");
      await expect(saved.getByRole("link", { name: "Add buy price to see gain" })).toHaveCount(0);
      await expect(page.locator(".gold-no-price-chip")).toHaveCount(0);
    });
  });
}
