import { expect, test } from "@playwright/test";

// Investment gain and loss (#109) at 1440×900 and 390×844: the Accounts inspector rows (Value, Cost, Gain), the link that
// opens the invested-so-far setting and its save, the Dashboard gain line under each investment value, the Investments
// group gain, and the amount-visibility toggle hiding gain (text and colour). Synthetic accounts and amounts only. One
// owner serves this whole file, and the tests run in order. The group gain is read by its change from the value before
// each step; a missing group gain line fails a test unless the test expects none.

const VIEWPORTS = [
  { label: "desktop", width: 1440, height: 900 },
  { label: "phone", width: 390, height: 844 },
];

// Asia/Tokyo has no daylight saving time, so adding nine hours gives the owner's local calendar date.
function tokyoDaysAgo(days) {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function yen(amount) {
  return `¥${amount.toLocaleString("en-US")}`;
}

// "+¥200,000", "−¥42,600", or "¥0" for zero: the sign is always shown for a change, with the Unicode minus for losses.
function signedYen(amount) {
  if (amount === 0) return yen(0);
  return `${amount < 0 ? "−" : "+"}${yen(Math.abs(amount))}`;
}

async function createAccount(page, { name, openingDate, include = true }) {
  await page.goto("/accounts?create=account");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption("investment");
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

async function saveInvestedSoFar(page, accountId, amount) {
  await page.goto(`/accounts?selected=${accountId}&invested=1`);
  await page.getByLabel("Invested so far (JPY)").fill(amount);
  await page.getByRole("button", { name: "Save invested so far" }).click();
  await expect(page).toHaveURL(/notice=invested-saved/);
}

// The Investments group opens by default (as in the approved mockup), so its rows are in view on load.
function investmentsGroup(page) {
  return page.getByRole("region", { name: "Accounts", exact: true }).locator("details").filter({ hasText: "Investments · " });
}

function accountRow(scope, name) {
  return scope.locator("li").filter({ hasText: name });
}

// The Investments group gain in yen, signed: the number, or null when the Dashboard shows no group gain line. A page with
// more than one group gain line fails the test; no line is never read as zero here.
async function readGroupGain(page) {
  await page.goto("/");
  // The Dashboard streams its cards behind a loading shell (#195, F): wait for the data before counting the gain line.
  await page.waitForLoadState("networkidle");
  const line = investmentsGroup(page).locator("summary .gain-line");
  const count = await line.count();
  if (count === 0) return null;
  expect(count, "one Investments group gain line").toBe(1);
  const match = /([+−])?¥([\d,]+)/.exec(await line.innerText());
  expect(match, "the group gain line shows a yen amount").not.toBeNull();
  const amount = Number(match[2].replace(/,/g, ""));
  return match[1] === "−" ? -amount : amount;
}

async function requireGroupGain(page) {
  const value = await readGroupGain(page);
  expect(value, "the Investments group shows a gain line").not.toBeNull();
  return value;
}

for (const viewport of VIEWPORTS) {
  test.describe(`investment gain at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("the inspector shows Value, Cost and Gain in order, and the link opens the invested-so-far setting", async ({ page }) => {
      const name = `109 link ${viewport.label}-${Date.now()}`;
      // Excluded from net worth, so this account never affects the Investments group checks.
      const accountId = await createAccount(page, { name, openingDate: tokyoDaysAgo(90), include: false });
      await saveFirstValue(page, accountId, { valuedOn: tokyoDaysAgo(3), value: "1000000" });

      await page.goto(`/accounts?selected=${accountId}`);
      const current = page.getByRole("region", { name: "Current account value" });
      await expect(current).toContainText(yen(1000000));
      // Cost is not yet known and the Gain row is the link to add it; the rows are in the mockup's order.
      await expect(current.locator(".investment-facts dt")).toHaveText(["Cost", "Gain"]);
      await expect(current.locator(".investment-facts")).toContainText("Not yet known");
      const link = current.getByRole("link", { name: "Add invested so far to see gain" });
      await expect(link).toBeVisible();

      await link.click();
      await expect(page).toHaveURL(/invested=1/);
      await page.getByLabel("Invested so far (JPY)").fill("800000");
      await page.getByRole("button", { name: "Save invested so far" }).click();
      await expect(page).toHaveURL(/notice=invested-saved/);
      await expect(page.getByRole("status")).toContainText("Invested so far saved");

      // With the cost known, the Gain row shows the gain, signed, in JPY and in percent.
      const saved = page.getByRole("region", { name: "Current account value" });
      await expect(saved.locator(".investment-facts dt")).toHaveText(["Cost", "Gain"]);
      await expect(saved.locator(".investment-facts")).toContainText(yen(800000));
      await expect(saved.locator(".investment-facts")).toContainText("+¥200,000 · +25.00%");
      await expect(saved.getByRole("link", { name: "Add invested so far to see gain" })).toHaveCount(0);
    });

    test("the Dashboard shows the gain under the value and moves the Investments group gain by it", async ({ page }) => {
      const suffix = `${viewport.label}-${Date.now()}`;
      const gainName = `109 gain ${suffix}`;
      // The first gain test of this owner may find no group gain line yet; then the group gain is zero before this account.
      const before = (await readGroupGain(page)) ?? 0;

      const accountId = await createAccount(page, { name: gainName, openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, accountId, { valuedOn: tokyoDaysAgo(3), value: "1000000" });
      await saveInvestedSoFar(page, accountId, "800000");

      await page.goto("/");
      const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
      // The gain is on the account row, never on the Estimated net worth headline.
      await expect(card.getByText("Gain", { exact: true })).toHaveCount(0);
      await expect(accountRow(investmentsGroup(page), gainName)).toContainText("+¥200,000 · +25.00%");

      const after = await requireGroupGain(page);
      expect(after - before).toBe(200000);
      await expect(investmentsGroup(page).locator("summary .gain-line")).toContainText(signedYen(after));
    });

    test("a loss shows a clay minus sign and a negative percentage on the row and the group", async ({ page }) => {
      const lossName = `109 loss ${viewport.label}-${Date.now()}`;
      const before = await requireGroupGain(page);

      const accountId = await createAccount(page, { name: lossName, openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, accountId, { valuedOn: tokyoDaysAgo(3), value: "1037400" });
      await saveInvestedSoFar(page, accountId, "1080000");

      await page.goto("/");
      const row = accountRow(investmentsGroup(page), lossName);
      await expect(row).toContainText("−¥42,600 · −3.94%");
      await expect(row.locator(".gain.is-loss")).toHaveCount(1);

      const after = await requireGroupGain(page);
      expect(after - before).toBe(-42600);
      await expect(investmentsGroup(page).locator("summary .gain-line .gain")).toContainText(signedYen(after));
    });

    test("the amount-visibility toggle hides the gain on the Dashboard, text and colour, as it hides other amounts", async ({ page }) => {
      const hideName = `109 hide ${viewport.label}-${Date.now()}`;
      const accountId = await createAccount(page, { name: hideName, openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, accountId, { valuedOn: tokyoDaysAgo(3), value: "1000000" });
      await saveInvestedSoFar(page, accountId, "800000");

      await page.goto("/");
      const row = accountRow(investmentsGroup(page), hideName);
      await expect(row).toContainText("+¥200,000 · +25.00%");
      // Visible: the gain keeps its mint colour, which differs from the muted label beside it.
      const visibleGainColor = await row.locator(".gain-line .gain").evaluate((element) => getComputedStyle(element).color);
      const labelColor = await row.locator(".gain-line .gain-label").evaluate((element) => getComputedStyle(element).color);
      expect(visibleGainColor).not.toBe(labelColor);

      await page.getByRole("button", { name: "Hide amounts" }).click();
      await expect(row).not.toContainText("+¥200,000");
      await expect(row.locator(".gain-line")).toContainText("••••");
      // The label stays visible: only the amount is hidden.
      await expect(row.locator(".gain-line .gain-label")).toHaveText("Gain");
      // Hidden: the gain text takes the muted label colour, so no mint or clay shows through the hidden amount.
      const hiddenGainColor = await row.locator(".gain-line .gain").evaluate((element) => getComputedStyle(element).color);
      expect(hiddenGainColor).toBe(labelColor);

      await page.getByRole("button", { name: "Show amounts" }).click();
      await expect(row).toContainText("+¥200,000 · +25.00%");
    });
  });
}

// Runs last. A valued investment with no invested so far hides the Investments group gain. Each test checks that the group
// gain line is shown before it values its account, so the hidden state comes from its own account. It then restores the
// cost (invested so far equal to the value, a zero gain) so the next viewport starts with the group gain shown again.
for (const viewport of VIEWPORTS) {
  test.describe(`group gain is hidden at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("an Investments group with a valued account that has no cost shows no group gain", async ({ page }) => {
      const noCostName = `109 no cost ${viewport.label}-${Date.now()}`;
      await requireGroupGain(page);

      const accountId = await createAccount(page, { name: noCostName, openingDate: tokyoDaysAgo(90) });
      await saveFirstValue(page, accountId, { valuedOn: tokyoDaysAgo(3), value: "500000" });

      await page.goto("/");
      const group = investmentsGroup(page);
      await expect(accountRow(group, noCostName)).toContainText(yen(500000));
      // The account's own row shows no gain, and the group shows none either.
      await expect(accountRow(group, noCostName).locator(".gain-line")).toHaveCount(0);
      await expect(group.locator("summary .gain-line")).toHaveCount(0);

      await saveInvestedSoFar(page, accountId, "500000");
      await page.goto("/");
      await expect(investmentsGroup(page).locator("summary .gain-line")).toHaveCount(1);
    });
  });
}
