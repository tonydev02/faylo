import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { chooseAccount } from "./account-chooser.mjs";
import { waitForHydration } from "./hydration.mjs";

// #128: the Categories page redesign. The drawer and the disclosure (#127) are checked here on the real page; the
// #127 test route is retired. Fixtures are synthetic and created through the page, in the owner's own data.
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const FOREST_RGB = "rgb(23, 74, 57)";
// Mockup .btn-add values: forest-hover, ink text and icon, and the mint border at 30% (rgba(128,199,162,.3)).
const FOREST_HOVER_RGB = "rgb(32, 92, 69)";
const INK_RGB = "rgb(241, 243, 242)";
const MINT_30_RGBA = "rgba(128, 199, 162, 0.3)";

test.describe.configure({ mode: "serial" });

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function rowFor(page, name) {
  return page.locator(".cat-row").filter({ has: page.locator(".cat-row-name", { hasText: name }) });
}

function drawerFor(page, name) {
  return page.getByRole("dialog", { name, exact: true });
}

async function openDrawer(page, name) {
  await rowFor(page, name).click();
  const dialog = drawerFor(page, name);
  await expect(dialog).toBeVisible();
  return dialog;
}

// A Categories Add category button is filled forest like the mockup's .btn-add (#144 owner decision). Checked on the
// computed style: fill, text and icon colour, border, height, radius, and the hover fill.
async function expectFilledAddButton(button) {
  await expect(button).toHaveCSS("background-color", FOREST_RGB);
  await expect(button).toHaveCSS("color", INK_RGB);
  await expect(button.locator("svg")).toHaveCSS("color", INK_RGB);
  await expect(button).toHaveCSS("border-top-width", "1px");
  await expect(button).toHaveCSS("border-top-color", MINT_30_RGBA);
  await expect(button).toHaveCSS("height", "44px");
  await expect(button).toHaveCSS("border-top-left-radius", "10px");
  await expect(button).toHaveCSS("font-weight", "600");
  await button.hover();
  await expect(button).toHaveCSS("background-color", FOREST_HOVER_RGB);
}

async function overflowOf(page) {
  return page.evaluate(() => getComputedStyle(document.documentElement).overflow);
}

async function createAccount(page, { name, kind, currency = "JPY", balance, openingDate }) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption(kind);
  await page.getByLabel("Currency code").selectOption(currency);
  await page.getByLabel("Opening balance").fill(balance);
  await page.getByLabel("Opening effective date").fill(openingDate);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}

async function createCategory(page, { name, kind = "expense" }) {
  // The type comes from the active tab (#200): the income category is added from the Income tab.
  await page.goto(kind === "income" ? "/categories?tab=income&create=category" : "/categories?create=category");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

async function createPaymentMethod(page, { name, accountName, currency }) {
  await page.goto("/settings");
  const drawer = await openAddPaymentMethod(page);
  await drawer.getByLabel("Method type").selectOption("debit_card");
  await drawer.getByLabel("Method name").fill(name);
  await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · ${currency}` });
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
}

async function createExpense(page, { amount, category, merchant, date }) {
  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await page.getByLabel("Transaction date").fill(date);
  await page.getByLabel("Category").selectOption({ label: category });
  await chooseAccount(page, "Payment method and account", { name: "Everyday account", detail: "Everyday debit · Debit card" });
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("created");
}

async function setBudget(page, name, limit) {
  const dialog = await openDrawer(page, name);
  await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
  await dialog.getByLabel("Monthly limit · JPY").fill(limit);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue(Number(limit).toLocaleString("en-US"));
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

// The owner starts empty for each browser spec file, so this runs first and sees no categories.
test.describe("Categories with no data", () => {
  test.use({ viewport: DESKTOP });

  test("an owner with no categories sees the empty state and no budget", async ({ page }) => {
    await page.goto("/categories");
    await expect(page.getByRole("heading", { name: "No categories yet", exact: true })).toBeVisible();
    // The empty state sits in the list panel, with the mockup's Add category action (#144).
    const emptyAdd = page.getByRole("tabpanel").getByRole("link", { name: "Add category", exact: true });
    await expect(emptyAdd).toBeVisible();
    await expectFilledAddButton(emptyAdd);
    const summary = page.getByRole("region", { name: "Monthly budget summary", exact: true });
    await expect(summary.locator(".cat-stat").filter({ hasText: "Monthly budget" })).toContainText("No budget set");
  });
});

// Synthetic fixtures for the rest of the file: a budget of 25,000 with 21,000 spent (84.00%, amber), 10,000 with
// 2,000 spent (20.00%, green), and 10,000 with 12,000 spent (120.00%, over). Gym membership is archived.
test.describe("Categories fixtures", () => {
  test.use({ viewport: DESKTOP });

  test("the synthetic owner, categories, budgets and spending are created through the page", async ({ page }) => {
    const today = tokyoToday();
    const openingDate = `${today.slice(0, 7)}-01`;
    await createAccount(page, { name: "Everyday account", kind: "bank", balance: "500000", openingDate });
    await createPaymentMethod(page, { name: "Everyday debit", accountName: "Everyday account", currency: "JPY" });
    for (const name of ["Groceries", "Dining out", "Shopping", "Gym membership"]) await createCategory(page, { name });
    await createCategory(page, { name: "Salary", kind: "income" });

    await page.goto("/categories");
    await setBudget(page, "Groceries", "25000");
    await setBudget(page, "Dining out", "10000");
    await setBudget(page, "Shopping", "10000");

    await createExpense(page, { amount: "21000", category: "Groceries", merchant: "Synthetic grocer", date: today });
    await createExpense(page, { amount: "2000", category: "Dining out", merchant: "Synthetic cafe", date: today });
    await createExpense(page, { amount: "12000", category: "Shopping", merchant: "Synthetic shop", date: today });

    await page.goto("/categories");
    const dialog = await openDrawer(page, "Gym membership");
    await dialog.getByRole("button", { name: "Category settings", exact: true }).click();
    await dialog.getByLabel("Archive this category", { exact: true }).check();
    await dialog.getByRole("button", { name: "Archive category", exact: true }).click();
    await expect(page).toHaveURL(/categoryArchived=1$/);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
});

function defineSuite(name, viewport) {
  const isDesktop = viewport.width > 700;
  const scrimPoint = isDesktop ? { x: 60, y: 450 } : { x: Math.round(viewport.width / 2), y: 40 };

  test.describe(`categories at ${name} ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("Add transaction is in the top bar as quiet chrome, and the page header Add category is filled as in the mockup", async ({ page }) => {
      await page.goto("/categories");
      const topBarAdd = page.locator(".app-header").getByRole("link", { name: "Add transaction", exact: true });
      await expect(topBarAdd).toBeVisible();
      // #173: the top bar's Add transaction is quiet chrome now (surface fill); the page's own add action is the filled one.
      await expect(topBarAdd).toHaveCSS("background-color", "rgb(23, 23, 23)");

      const pageAdd = page.locator(".cat-header .page-add-button");
      await expect(pageAdd).toHaveCount(1);
      await expectFilledAddButton(pageAdd);
    });

    test("the summary shows the budget, the spending and what remains", async ({ page }) => {
      await page.goto("/categories");
      const summary = page.getByRole("region", { name: "Monthly budget summary", exact: true });
      await expect(summary.locator(".cat-stat")).toHaveCount(3);
      // 25,000 + 10,000 + 10,000 budgeted; 21,000 + 2,000 + 12,000 spent (77.77%, under 80%); 10,000 left.
      await expect(summary.locator(".cat-stat").filter({ hasText: "Monthly budget" })).toContainText("¥45,000");
      // The desktop run creates "Pets desktop" (an active, unbudgeted category) before the phone run, so phone counts four.
      await expect(summary.locator(".cat-stat").filter({ hasText: "Monthly budget" }).locator(".cat-stat-foot")).toHaveText(isDesktop ? "Sum of category budgets · 3 of 3 budgeted" : "Sum of category budgets · 3 of 4 budgeted");
      const spent = summary.locator(".cat-stat").filter({ hasText: "Total spent" });
      await expect(spent).toContainText("¥35,000");
      await expect(spent).toContainText("77.77% of budget");
      await expect(spent.getByRole("progressbar", { name: "Budget used", exact: true })).toHaveAttribute("aria-valuetext", "77.77% used, ¥10,000 remaining");
      await expect(summary.locator(".cat-stat").filter({ hasText: "Remaining" })).toContainText("¥10,000");
    });

    test("each budgeted row shows its usage bar with the percentage and the amounts beside it", async ({ page }) => {
      await page.goto("/categories");
      const groceries = rowFor(page, "Groceries");
      await expect(groceries).toContainText("¥21,000");
      // The budget is its own column, plain and muted (#144); the phone line carries "of" instead.
      await expect(groceries.locator(".cat-row-budget")).toHaveText("¥25,000");
      await expect(groceries).toContainText("84.00%");
      await expect(groceries.getByRole("progressbar", { name: "Groceries usage: 80% to 100%", exact: true })).toHaveAttribute("aria-valuetext", "84.00% used, ¥4,000 remaining");

      const dining = rowFor(page, "Dining out");
      await expect(dining).toContainText("20.00%");
      await expect(dining.getByRole("progressbar", { name: "Dining out usage: Under 80%", exact: true })).toBeVisible();

      const shopping = rowFor(page, "Shopping");
      await expect(shopping).toContainText("120.00%");
      await expect(shopping).toContainText("Over by ¥2,000");
      await expect(shopping.getByRole("progressbar", { name: "Shopping usage: Over 100%", exact: true })).toBeVisible();
    });

    test("a row opens the details drawer with the month's spending and the budget", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Groceries");
      await expect(dialog.locator(".cat-drawer-label", { hasText: "Spent this month" })).toBeVisible();
      await expect(dialog.locator(".cat-drawer-amount")).toContainText("¥21,000");
      await expect(dialog.locator(".cat-drawer-amount")).toContainText("/ ¥25,000");
      await expect(dialog.getByRole("progressbar", { name: "Budget used", exact: true })).toHaveAttribute("aria-valuetext", "84.00% used, ¥4,000 remaining");
      await expect(dialog.locator(".cat-drawer-line")).toContainText("84.00% used");
      await expect(dialog.locator(".cat-drawer-line")).toContainText("¥4,000 remaining");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("the drawer has dialog semantics, traps Tab and Shift+Tab, locks scroll, and Escape returns focus to the row", async ({ page }) => {
      await page.goto("/categories");
      const row = rowFor(page, "Groceries");
      await waitForHydration(row.locator(".cat-row-open"));
      await row.click();
      const dialog = drawerFor(page, "Groceries");
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      await expect(dialog.getByRole("heading", { name: "Groceries", exact: true })).toBeFocused();
      assert.equal(await overflowOf(page), "hidden", "the page behind the drawer does not scroll");

      // The order is Close, Edit budget, Category transactions (#200 added this link), Category settings (collapsed), then
      // Close again. Shift+Tab walks it back.
      const close = dialog.getByRole("button", { name: "Close", exact: true });
      const editBudget = dialog.getByRole("button", { name: "Edit budget", exact: true });
      const transactions = dialog.getByRole("link", { name: /Category transactions/ });
      const settings = dialog.getByRole("button", { name: "Category settings", exact: true });
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(editBudget).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(transactions).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(settings).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(settings).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(transactions).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(editBudget).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(close).toBeFocused();

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      // Focus returns to the opener, which is the row's link (the row itself is a container, #200).
      await expect(row.locator(".cat-row-open")).toBeFocused();
      // The parent resyncs one task after the dialog hides, so the lock is read with a poll.
      await expect.poll(() => overflowOf(page)).not.toBe("hidden");
    });

    test("Enter on a row opens the drawer from the keyboard, and Escape returns focus to the row", async ({ page }) => {
      await page.goto("/categories");
      await expect(page.locator("h1:visible")).toBeVisible();
      const row = rowFor(page, "Dining out");
      await waitForHydration(row.locator(".cat-row-open"));
      await row.locator(".cat-row-open").focus();
      await page.keyboard.press("Enter");
      const dialog = drawerFor(page, "Dining out");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(row.locator(".cat-row-open")).toBeFocused();
    });

    test("a click on the scrim or the close button closes the drawer, and focus returns to the row", async ({ page }) => {
      await page.goto("/categories");
      const row = rowFor(page, "Shopping");
      await waitForHydration(row.locator(".cat-row-open"));
      await row.click();
      const dialog = drawerFor(page, "Shopping");
      await expect(dialog).toBeVisible();
      await page.mouse.click(scrimPoint.x, scrimPoint.y);
      await expect(dialog).toBeHidden();
      await expect(row.locator(".cat-row-open")).toBeFocused();

      await row.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(row.locator(".cat-row-open")).toBeFocused();
    });

    test("after a declined discard, a second Escape keeps the drawer, the draft and the page lock, and a confirmed close releases them", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Dining out");
      await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
      const limit = dialog.getByLabel("Monthly limit · JPY");
      await limit.fill("12345");
      // The first Escape asks about the draft; declining keeps the drawer open.
      page.once("dialog", (prompt) => prompt.dismiss());
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      // The second Escape may close the dialog without asking the page (Chrome). A declined discard shows it again.
      page.once("dialog", (prompt) => prompt.dismiss());
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      await expect(limit).toHaveValue("12,345");
      assert.equal(await overflowOf(page), "hidden", "the page stays locked while the drawer is open");
      // A native close that is declined is shown again in the same way.
      page.once("dialog", (prompt) => prompt.dismiss());
      await dialog.evaluate((element) => element.close());
      await expect(dialog).toBeVisible();
      await expect(limit).toHaveValue("12,345");
      // Closing with the discard confirmed releases the page.
      page.once("dialog", (prompt) => prompt.accept());
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page).not.toHaveURL(/selected=/);
      await expect.poll(() => overflowOf(page), { message: "the scroll lock is released after the confirmed close" }).not.toBe("hidden");
    });

    test("a drag that starts in a field and ends on the scrim keeps the drawer and its draft open", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Dining out");
      await dialog.getByRole("button", { name: "Category settings", exact: true }).click();
      const field = dialog.getByLabel("Name", { exact: true });
      await field.scrollIntoViewIfNeeded();
      await field.fill("Dining draft");
      const fieldBox = await field.boundingBox();
      assert.ok(fieldBox, "the field has a box");
      await page.mouse.move(fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(scrimPoint.x, scrimPoint.y, { steps: 5 });
      await page.mouse.up();
      await expect(dialog).toBeVisible();
      await expect(field).toHaveValue("Dining draft");
      // The draft is unsaved, so closing asks first; the owner accepts the discard here.
      page.once("dialog", (prompt) => prompt.accept());
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("a native close of the dialog closes the drawer in the page and releases the scroll lock", async ({ page }) => {
      await page.goto("/categories");
      const row = rowFor(page, "Groceries");
      await waitForHydration(row.locator(".cat-row-open"));
      await row.click();
      const dialog = drawerFor(page, "Groceries");
      await expect(dialog).toBeVisible();
      await dialog.evaluate((element) => element.close());
      await expect(dialog).toBeHidden();
      await expect(page).not.toHaveURL(/selected=/);
      await expect(row.locator(".cat-row-open")).toBeFocused();
      await expect.poll(() => overflowOf(page), { message: "the scroll lock is released after a native close" }).not.toBe("hidden");
    });

    test("the drawer is a right drawer on desktop and a bottom sheet on phone", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Groceries");
      // The drawer slides in over 180ms, so the box is read until the transform has settled.
      await expect(async () => {
        const box = await dialog.boundingBox();
        assert.ok(box, "the drawer has a box");
        if (isDesktop) {
          assert.equal(Math.round(box.width), 440, "desktop drawer is 440px wide");
          assert.ok(Math.abs(box.x + box.width - viewport.width) < 1, "desktop drawer sits on the right edge");
          assert.equal(Math.round(box.height), viewport.height, "desktop drawer is full height");
        } else {
          assert.equal(Math.round(box.width), viewport.width, "phone sheet spans the width");
          assert.ok(Math.abs(box.y + box.height - viewport.height) < 1, "phone sheet sits on the bottom edge");
          assert.ok(box.y > 0, "phone sheet leaves a scrim above it");
        }
      }).toPass({ timeout: 5_000 });
      if (!isDesktop) {
        // The default sheet's height is its computed max height, 85% of the screen (see design-system.md).
        const maxHeight = await dialog.evaluate((element) => parseFloat(getComputedStyle(element).maxHeight));
        assert.ok(Math.abs(maxHeight - viewport.height * 0.85) <= 2, `default sheet max height is 85% of the screen, got ${maxHeight}`);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("the Add category form is a form sheet, near full height on phone, and the Add category button opens it", async ({ page }) => {
      await page.goto("/categories");
      await waitForHydration(page.locator(".page-add-button"));
      await page.locator(".page-add-button").click();
      const form = page.getByRole("dialog", { name: "Add category", exact: true });
      await expect(form).toBeVisible();
      await expect(form.getByRole("heading", { name: "Add category", exact: true })).toBeFocused();
      await expect(async () => {
        const box = await form.boundingBox();
        assert.ok(box, "the form sheet has a box");
        if (isDesktop) assert.equal(Math.round(box.height), viewport.height, "desktop form drawer is full height");
      }).toPass({ timeout: 5_000 });
      if (!isDesktop) {
        // A short form sheets to its content up to its max height, which is 94% of the screen (see design-system.md).
        const maxHeight = await form.evaluate((element) => parseFloat(getComputedStyle(element).maxHeight));
        assert.ok(Math.abs(maxHeight - viewport.height * 0.94) <= 2, `form sheet max height is 94% of the screen, got ${maxHeight}`);
      }
      await page.keyboard.press("Escape");
      await expect(form).toBeHidden();
      await expect(page.locator(".page-add-button")).toBeFocused();
    });

    test("Category settings in the drawer is a level 3 disclosure, collapsed by default, operable by mouse and keyboard", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Groceries");
      const heading = dialog.getByRole("heading", { level: 3, name: "Category settings", exact: true });
      await expect(heading).toBeVisible();
      const toggle = heading.getByRole("button", { name: "Category settings", exact: true });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const panelId = await toggle.getAttribute("aria-controls");
      assert.ok(panelId, "the toggle names the panel it controls");
      const panel = page.locator(`[id="${panelId}"]`);
      await expect(panel).toBeHidden();

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();

      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(panel).toBeHidden();

      await page.keyboard.press("Space");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("the Archived disclosure is a level 3 heading with a count, collapsed by default, and shows the archived category", async ({ page }) => {
      await page.goto("/categories");
      const heading = page.getByRole("heading", { level: 3, name: "Archived · 1", exact: true });
      await expect(heading).toBeVisible();
      const toggle = heading.getByRole("button", { name: "Archived · 1", exact: true });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const panelId = await toggle.getAttribute("aria-controls");
      assert.ok(panelId, "the toggle names the panel it controls");
      const panel = page.locator(`[id="${panelId}"]`);
      await expect(panel).toBeHidden();

      await waitForHydration(toggle);
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
      await expect(rowFor(page, "Gym membership")).toBeVisible();
    });

    test("budget edit in the drawer saves a new limit, and the figures on the page follow it", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Dining out");
      await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
      const limit = dialog.getByLabel("Monthly limit · JPY");
      await limit.fill("20000");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
      await expect(dialog.locator(".cat-drawer-amount")).toContainText("/ ¥20,000");
      await expect(dialog.locator(".cat-drawer-line")).toContainText("10.00% used");

      // Put the budget back so the rest of the file sees the same figures.
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
      await dialog.getByLabel("Monthly limit · JPY").fill("10000");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
      await expect(dialog.locator(".cat-drawer-amount")).toContainText("/ ¥10,000");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("the settings panel shows the category's name and icon to save, with archive behind a confirmation", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Shopping");
      await dialog.getByRole("button", { name: "Category settings", exact: true }).click();
      await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("Shopping");
      await expect(dialog.getByRole("group", { name: "Icon", exact: true })).toBeVisible();
      await expect(dialog.getByLabel("Archive this category", { exact: true })).not.toBeChecked();
      await expect(dialog.getByRole("button", { name: "Archive category", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("Add category from the header creates a category that appears in the list", async ({ page }) => {
      const name = isDesktop ? "Pets desktop" : "Pets phone";
      await page.goto("/categories");
      await page.locator(".page-add-button").click();
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page).toHaveURL(/categoryCreated=1$/);
      await expect(page.getByRole("status").filter({ hasText: "Category added." })).toBeVisible();
      await expect(rowFor(page, name)).toBeVisible();
    });

    test("search filters the rows, says how many match, and opens the archived match", async ({ page }) => {
      await page.goto("/categories");
      const search = page.getByRole("searchbox", { name: "Search categories", exact: true });
      await waitForHydration(search);
      await search.fill("gym");
      await expect(page.getByText("No active matches for “gym”")).toBeVisible();
      await expect(page.getByRole("button", { name: /^Archived · 1$/ })).toHaveAttribute("aria-expanded", "true");
      await expect(rowFor(page, "Gym membership")).toBeVisible();
      await expect(rowFor(page, "Groceries")).toHaveCount(0);

      await search.fill("zzz-no-such-category");
      await expect(page.getByText("No active matches for “zzz-no-such-category”")).toBeVisible();

      await search.fill("");
      await expect(rowFor(page, "Groceries")).toBeVisible();
      await expect(page.getByRole("button", { name: /^Archived · 1$/ })).toHaveAttribute("aria-expanded", "false");
    });

    test("the expense coverage note sits under Total spent when coverage is not full, and the old expense card is gone", async ({ page }) => {
      // 2000-01 has no transactions, so its expense coverage is insufficient history.
      await page.goto("/categories?month=2000-01");
      const summary = page.getByRole("region", { name: "Monthly budget summary", exact: true });
      await expect(summary.locator(".cat-stat").filter({ hasText: "Total spent" })).toContainText("Insufficient tracking history");
      await expect(summary.getByText("All expenses", { exact: false })).toHaveCount(0);
    });

    test("large amounts stay on one line in the summary, so a phone value never breaks mid-number", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Shopping");
      await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
      // The total budget becomes 120,210,920: 25,000 + 10,000 + 120,175,920.
      await dialog.getByLabel("Monthly limit · JPY").fill("120175920");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();

      const summary = page.getByRole("region", { name: "Monthly budget summary", exact: true });
      await expect(summary.locator(".cat-stat").filter({ hasText: "Monthly budget" })).toContainText("¥120,210,920");
      // Each value is one line tall: its box is no taller than its own line-height.
      const oneLineEach = await summary.locator(".cat-stat-value").evaluateAll((values) => values.every((value) => (
        value.getBoundingClientRect().height <= parseFloat(getComputedStyle(value).lineHeight) + 1
      )));
      assert.equal(oneLineEach, true, "every summary value is one line");

      // Put the budget back so the rest of the file sees the same figures.
      await openDrawer(page, "Shopping");
      await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
      await dialog.getByLabel("Monthly limit · JPY").fill("10000");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("the income tab shows the Received card and each income category's amount, with no footnote", async ({ page }) => {
      await page.goto("/categories");
      // Income is a tab since #144; its panel is named by the tab, which carries the category count.
      await page.getByRole("tab", { name: /^Income \(/ }).click();
      const income = page.getByRole("tabpanel", { name: /^Income/ });
      // #130: the period's total is the one Received card above the tabs; the old block and footnote are gone.
      await expect(page.getByRole("region", { name: "Income summary" }).getByText("Received", { exact: true })).toBeVisible();
      await expect(page.getByText("Received this period", { exact: true })).toHaveCount(0);
      await expect(income.getByText("Income is shown as a total. Income categories are not budgeted.")).toHaveCount(0);
      await expect(rowFor(page, "Salary")).not.toContainText("Not budgeted");
      await expect(rowFor(page, "Salary").locator(".cat-row-amount")).toBeVisible();
    });
  });
}

defineSuite("desktop", DESKTOP);
defineSuite("phone", PHONE);
