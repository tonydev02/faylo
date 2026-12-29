import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { chooseAccount } from "./account-chooser.mjs";
import { waitForHydration } from "./hydration.mjs";

// #144: the Categories page matches the approved mockup. Expenses and Income are tabs (the selected tab is in the URL),
// search sits beside the tabs, the list has a header row, and the drawer header, amount and tile tints follow the
// mockup. Fixtures are synthetic and created through the page, in this run's own owner's data (run this file alone).
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TINT_GREEN_BG = "rgb(28, 48, 39)";
const TINT_TEAL_BG = "rgb(23, 58, 59)";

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
  // Add category opens on Subcategory once the owner has set up (#200); before the setup only a top-level category is offered.
  const categoryChoice = page.getByRole("radio", { name: "Category", exact: true });
  if (await categoryChoice.count()) await categoryChoice.click();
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

// The owner starts empty, so this runs first. Groceries 25,000 with 21,000 spent (basket, green tile); Dining out
// 25,000 with 2,000 spent (fork, teal tile); Shopping 10,000 with 12,000 spent (bag, over); Gym membership archived;
// Salary is the income category.
test.describe("Categories fidelity fixtures", () => {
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
    await setBudget(page, "Dining out", "25000");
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
  const isDesktop = viewport.width >= 960;

  test.describe(`categories fidelity at ${name} ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("Expenses and Income are tabs with their counts, and the list panel is named by the selected tab", async ({ page }) => {
      await page.goto("/categories");
      const tabs = page.getByRole("tablist", { name: "Category type", exact: true });
      const expenses = tabs.getByRole("tab", { name: "Expenses (3)", exact: true });
      const income = tabs.getByRole("tab", { name: "Income (1)", exact: true });
      await expect(expenses).toHaveAttribute("aria-selected", "true");
      await expect(income).toHaveAttribute("aria-selected", "false");
      const panel = page.getByRole("tabpanel", { name: "Expenses (3)", exact: true });
      await expect(panel).toBeVisible();
      await expect(panel.getByText("Groceries", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: /^Expenses/ })).toHaveCount(0);
    });

    test("arrow keys move between the tabs and change the URL; Home and End jump to the ends", async ({ page }) => {
      await page.goto("/categories");
      const expenses = page.getByRole("tab", { name: /^Expenses \(/ });
      const income = page.getByRole("tab", { name: /^Income \(/ });
      await waitForHydration(expenses);
      await expenses.focus();
      await page.keyboard.press("ArrowRight");
      await expect(page).toHaveURL(/[?&]tab=income(&|$)/);
      await expect(income).toBeFocused();
      await expect(income).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel", { name: /^Income/ })).toContainText("Salary");

      await page.keyboard.press("Home");
      await expect(expenses).toBeFocused();
      await expect(page).not.toHaveURL(/tab=/);
      await expect(expenses).toHaveAttribute("aria-selected", "true");

      await page.keyboard.press("End");
      await expect(income).toBeFocused();
      await expect(page).toHaveURL(/tab=income/);
    });

    test("the selected tab survives a reload through the URL", async ({ page }) => {
      await page.goto("/categories?tab=income");
      await expect(page.getByRole("tab", { name: /^Income \(/ })).toHaveAttribute("aria-selected", "true");
      await page.reload();
      await expect(page.getByRole("tab", { name: /^Income \(/ })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tabpanel", { name: /^Income/ })).toContainText("Salary");
    });

    test("a category opens from the income tab, and closing it returns to that tab", async ({ page }) => {
      await page.goto("/categories?tab=income");
      const dialog = await openDrawer(page, "Salary");
      await expect(page).toHaveURL(/tab=income/);
      await expect(dialog.locator(".app-drawer-sub")).toContainText("Income ·");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(/tab=income/);
      await expect(page.getByRole("tab", { name: /^Income \(/ })).toHaveAttribute("aria-selected", "true");
    });

    test("the search field sits beside the tabs on desktop and below them on phone", async ({ page }) => {
      await page.goto("/categories");
      await expect(page.getByRole("tab", { name: /^Income \(/ })).toBeVisible();
      const tab = await page.getByRole("tab", { name: /^Income \(/ }).boundingBox();
      const search = await page.getByRole("searchbox", { name: "Search categories", exact: true }).boundingBox();
      assert.ok(tab && search, "the tab and the search field have boxes");
      if (isDesktop) {
        assert.ok(search.x > tab.x + tab.width, "the search field is to the right of the tabs");
        assert.ok(Math.abs((search.y + search.height / 2) - (tab.y + tab.height / 2)) < 12, "the search field shares the tab row");
      } else {
        assert.ok(search.y > tab.y + tab.height - 1, "the search field is below the tabs");
      }
    });

    test("the list has a header row on desktop; phone has the compact rows and no header", async ({ page }) => {
      await page.goto("/categories");
      const head = page.locator(".cat-table-head");
      if (isDesktop) {
        await expect(head).toBeVisible();
        await expect(head).toContainText("Category");
        await expect(head).toContainText("Spent");
        await expect(head).toContainText("Budget");
        await expect(head).toContainText("Usage");
        const groceries = rowFor(page, "Groceries");
        // The bar is measured below: wait until it is drawn, not while the row is still on its way (#219).
        await expect(groceries.locator(".cat-bar").first()).toBeVisible();
        const columns = await Promise.all(["Spent", "Budget", "Usage"].map((label) => head.getByText(label, { exact: true }).boundingBox()));
        assert.ok(columns[0].x < columns[1].x && columns[1].x < columns[2].x, "Spent, Budget and Usage sit left to right");
        const amount = await groceries.locator(".cat-row-amount").boundingBox();
        const budget = await groceries.locator(".cat-row-budget").boundingBox();
        // Spent and Budget are right-aligned under right-aligned headers (#200), so their right edges are compared.
        const right = (box) => box.x + box.width;
        assert.ok(Math.abs(right(amount) - right(columns[0])) < 4 && Math.abs(right(budget) - right(columns[1])) < 4, "the row cells line up under their headers");
        const bar = await groceries.locator(".cat-bar").first().boundingBox();
        assert.ok(Math.abs(bar.x - columns[2].x) < 4, "the usage bar starts under its header");
      } else {
        await expect(head).toBeHidden();
      }
    });

    test("the budget reads plain on desktop, and on phone it sits on the usage line with of", async ({ page }) => {
      await page.goto("/categories");
      const groceries = rowFor(page, "Groceries");
      if (isDesktop) {
        await expect(groceries.locator(".cat-row-budget")).toHaveText("¥25,000");
        await expect(groceries.locator(".cat-row-budget-inline")).toBeHidden();
      } else {
        await expect(groceries.locator(".cat-row-budget")).toBeHidden();
        await expect(groceries.locator(".cat-row-budget-inline")).toHaveText("of ¥25,000");
        await expect(groceries.locator(".cat-row-budget-inline")).toBeVisible();
      }
    });

    test("rows carry no Expense or Income line under the name, and the percentage sits at the end of the bar", async ({ page }) => {
      await page.goto("/categories");
      const groceries = rowFor(page, "Groceries");
      await expect(groceries.locator(".cat-row-context")).toHaveCount(0);
      await expect(groceries.locator(".cat-row-chevron")).toHaveCount(0);
      // The bar and the percentage are measured below: wait until both are drawn (#219).
      await expect(groceries.locator(".cat-bar").first()).toBeVisible();
      await expect(groceries.locator(".cat-percent")).toBeVisible();
      const bar = await groceries.locator(".cat-bar").first().boundingBox();
      const percent = await groceries.locator(".cat-percent").boundingBox();
      assert.ok(bar && percent, "the bar and the percentage have boxes");
      assert.ok(percent.x >= bar.x + bar.width - 1, "the percentage follows the bar");
      await expect(groceries.locator(".cat-percent")).toHaveText("84.00%");
      // The archived row names its state under the name, as the mockup does.
      await expect(page.getByRole("button", { name: /^Archived · 1$/ })).toBeVisible();
    });

    test("each row's tile carries the tint of its icon", async ({ page }) => {
      await page.goto("/categories");
      await expect(rowFor(page, "Groceries").locator(".cat-tile")).toHaveAttribute("data-tint", "green");
      await expect(rowFor(page, "Groceries").locator(".cat-tile")).toHaveCSS("background-color", TINT_GREEN_BG);
      await expect(rowFor(page, "Dining out").locator(".cat-tile")).toHaveAttribute("data-tint", "teal");
      await expect(rowFor(page, "Dining out").locator(".cat-tile")).toHaveCSS("background-color", TINT_TEAL_BG);
    });

    test("the drawer header has the icon tile, the title, the period line and a plain close glyph", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Groceries");
      await expect(dialog.locator(".cat-tile-lg")).toBeVisible();
      await expect(dialog.locator(".cat-tile-lg")).toHaveAttribute("data-tint", "green");
      // The period wording follows the reporting period (#103): the current month reads "so far" until it closes.
      const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${tokyoToday()}T00:00:00Z`));
      await expect(dialog.locator(".app-drawer-sub")).toHaveText(new RegExp(`^Expense · ${monthName}\\b`));
      const close = dialog.getByRole("button", { name: "Close", exact: true });
      await expect(close).toHaveCSS("border-top-width", "0px");
      await expect(close).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("the drawer amount is large, and its budget is small and muted", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Groceries");
      const amount = dialog.locator(".cat-drawer-amount");
      await expect(amount).toContainText("¥21,000");
      await expect(amount).toHaveCSS("font-size", isDesktop ? "28px" : "26px");
      const budget = dialog.locator(".cat-drawer-of");
      await expect(budget).toHaveText("/ ¥25,000");
      await expect(budget).toHaveCSS("font-size", "15px");
      await expect(budget).toHaveCSS("color", "rgb(163, 170, 166)");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });

    test("Category settings is a section heading in the drawer, 15px and collapsed", async ({ page }) => {
      await page.goto("/categories");
      const dialog = await openDrawer(page, "Dining out");
      const heading = dialog.getByRole("heading", { level: 3, name: "Category settings", exact: true });
      await expect(heading).toBeVisible();
      const toggle = heading.getByRole("button", { name: "Category settings", exact: true });
      await expect(toggle).toHaveCSS("font-size", "15px");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    });
  });
}

defineSuite("desktop", DESKTOP);
defineSuite("phone", PHONE);
