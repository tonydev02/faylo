import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";

// Investment values in Estimated net worth (#108) at 1440×900 and 390×844: the total counts a valued investment, the
// Investments group in the Accounts card, the notes box for a stale value and an account with no value, the excluded
// section, turning inclusion on, and an edit saved with no changes closing its form (#107 leftover).
// Synthetic accounts and amounts only. The browser database is shared, so totals are read before and after each change.

const VIEWPORTS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "phone", width: 390, height: 844 },
];

// Asia/Tokyo has no daylight saving time, so adding nine hours gives the owner's local calendar date.
function tokyoDaysAgo(days) {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// "Dec 19, 2026": the valuation date wording used by the Accounts page.
function longDate(isoDate) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

// "Dec 19": the short wording the notes box uses for a value's date.
function shortDate(isoDate) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(`${isoDate}T00:00:00Z`));
}

function yen(amount) {
  return `¥${amount.toLocaleString("en-US")}`;
}

// The card's total as a number, or 0 when no account is included yet.
async function readTotal(page) {
  await page.goto("/");
  const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
  const total = card.getByTestId("tracked-assets-total");
  if (await total.count() === 0) return 0;
  return Number((await total.innerText()).replace(/[^0-9-]/g, ""));
}

async function createAccount(page, { name, kind, openingDate, include = true }) {
  await page.goto("/accounts?create=account");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption(kind);
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill("0");
  await page.getByLabel("Opening effective date").fill(openingDate);
  if (!include) await page.getByLabel("Include in net worth").uncheck();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/notice=created/);
  return new URL(page.url()).searchParams.get("selected");
}

async function saveFirstValue(page, accountId, { valuedOn, value }) {
  await page.goto(`/accounts?selected=${accountId}`);
  await page.getByLabel("Date", { exact: true }).fill(valuedOn);
  await page.getByLabel("Value in JPY", { exact: true }).fill(value);
  await page.getByRole("button", { name: "Save first value" }).click();
  await expect(page).toHaveURL(/notice=value-saved/);
}

// The Investments group opens by default (as in the approved mockup), so its rows are in view on load.
function investmentsGroup(page) {
  return page.getByRole("region", { name: "Accounts", exact: true }).locator("details").filter({ hasText: "Investments · " });
}

function accountRow(scope, name) {
  return scope.locator("li").filter({ hasText: name });
}

for (const viewport of VIEWPORTS) {
  test.describe(`investment values in Estimated net worth at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("a valued investment counts in the total, its group and the line, with stale and no-value notes", async ({ page }) => {
      const suffix = `${viewport.label}-${Date.now()}`;
      const sbiName = `108 SBI ${suffix}`;
      const staleName = `108 stale ${suffix}`;
      const noValueName = `108 no value ${suffix}`;
      const valuedOn = tokyoDaysAgo(3);

      let expected = await readTotal(page);
      const sbiId = await createAccount(page, { name: sbiName, kind: "investment", openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, sbiId, { valuedOn, value: "1182400" });
      expected += 1182400;

      await page.goto("/");
      const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
      await expect(card.getByTestId("tracked-assets-total")).toHaveText(yen(expected));
      // The line's table marks the day this investment joined: its first valuation date. Other accounts on a shared
      // database can add their own markers, so the check is on the row dated with this account's valuation.
      const table = card.getByRole("table", { name: /Estimated net worth by day, 30D, at today's rates/ });
      const joinDayRow = table.getByRole("row").filter({ has: page.getByRole("cell", { name: longDate(valuedOn), exact: true }) });
      await expect(joinDayRow).toContainText("Account added");

      // The Investments group sits in the Accounts table with the value, and on a phone the holdings show under the name.
      const group = investmentsGroup(page);
      await expect(group).toHaveAttribute("open", "");
      const row = accountRow(group, sbiName);
      await expect(row).toContainText(yen(1182400));
      if (viewport.width < 640) await expect(row.locator(".sm\\:hidden").first()).toContainText(yen(1182400));
      await expect(card.getByTestId("tracked-assets-total")).toHaveText(yen(expected));

      // A value more than 30 days old still counts, is marked as a stale value (not a stale rate), and is in the notes box.
      const staleId = await createAccount(page, { name: staleName, kind: "investment", openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, staleId, { valuedOn: tokyoDaysAgo(31), value: "500000" });
      expected += 500000;
      await page.goto("/");
      await expect(card.getByTestId("tracked-assets-total")).toHaveText(yen(expected));
      const staleRow = accountRow(investmentsGroup(page), staleName);
      await expect(staleRow).toContainText("Stale value");
      await expect(staleRow).toContainText(yen(500000));

      // An investment with no value is listed as No value yet and left out of every figure.
      const noValueId = await createAccount(page, { name: noValueName, kind: "investment", openingDate: tokyoDaysAgo(90) });
      expect(noValueId).toBeTruthy();
      await page.goto("/");
      await expect(card.getByTestId("tracked-assets-total")).toHaveText(yen(expected));
      await expect(accountRow(investmentsGroup(page), noValueName)).toContainText("No value yet");

      // The notes box lists the stale value and the account with no value, after the existing caveat.
      await waitForHydration(card.getByRole("button", { name: "Net worth notes" }));
      await card.getByRole("button", { name: "Net worth notes" }).click();
      const boxId = await card.getByRole("button", { name: "Net worth notes" }).getAttribute("aria-controls");
      const box = page.locator(`[id="${boxId}"]`);
      await expect(box).toContainText("Excludes unpaid card balances.");
      await expect(box).toContainText(`${staleName}: value last updated ${shortDate(tokyoDaysAgo(31))}`);
      await expect(box).toContainText(`${noValueName}: no value yet, not counted`);
      await page.keyboard.press("Escape");
    });

    test("an investment excluded from net worth is listed as excluded, and turning inclusion on adds its value", async ({ page }) => {
      const suffix = `${viewport.label}-${Date.now()}`;
      const excludedName = `108 excluded ${suffix}`;

      const before = await readTotal(page);
      const excludedId = await createAccount(page, { name: excludedName, kind: "investment", openingDate: tokyoDaysAgo(90), include: false });
      await saveFirstValue(page, excludedId, { valuedOn: tokyoDaysAgo(2), value: "300000" });

      await page.goto("/");
      const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
      await expect(card.getByTestId("tracked-assets-total")).toHaveText(yen(before));
      const accountsRegion = page.getByRole("region", { name: "Accounts", exact: true });
      await expect(accountsRegion.getByText("Other accounts · excluded from net worth", { exact: true })).toBeVisible();
      await expect(accountRow(accountsRegion, excludedName)).toContainText(yen(300000));

      // Turning inclusion on with the drawer's Include switch puts its value into the total and its group (#136).
      await page.goto(`/accounts?selected=${excludedId}`);
      const includeSwitch = page.getByRole("switch", { name: "Include in net worth", exact: true });
      await expect(includeSwitch).toHaveAttribute("aria-checked", "false");
      await includeSwitch.click();
      await expect(page).toHaveURL(/notice=included/);
      await page.goto("/");
      await expect(card.getByTestId("tracked-assets-total")).toHaveText(yen(before + 300000));
      await expect(accountRow(investmentsGroup(page), excludedName)).toContainText(yen(300000));
    });

    test("saving an edited value with no changes closes the edit form", async ({ page }) => {
      const accountName = `108 edit ${viewport.label}-${Date.now()}`;
      const valuedOn = tokyoDaysAgo(5);
      const accountId = await createAccount(page, { name: accountName, kind: "investment", openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, accountId, { valuedOn, value: "1000000" });

      await page.goto(`/accounts?selected=${accountId}`);
      // Value history is collapsed by default (#136): open it before its Edit control.
      const valueHistoryToggle = page.getByRole("region", { name: "Value history" }).getByRole("button", { name: /^Value history/ });
      if ((await valueHistoryToggle.getAttribute("aria-expanded")) === "false") await valueHistoryToggle.click();
      await page.getByRole("button", { name: `Edit value of ${longDate(valuedOn)}` }).click();
      const editForm = page.locator("li.investment-history-edit");
      await expect(editForm).toHaveCount(1);
      await editForm.getByRole("button", { name: "Save value" }).click();
      await expect(page).toHaveURL(/notice=value-saved/);
      await expect(page.getByRole("status")).toContainText("Value saved");
      await expect(page.locator("li.investment-history-edit")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Current account value" })).toContainText("¥1,000,000");
    });
  });
}
