import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { chooseAccount } from "./account-chooser.mjs";

// #145: the overall monthly budget. The owner sets it from the Monthly budget card's text link, the drawer shows the
// period's spend against it, and the database refuses a monthly budget below the category budgets and a category budget
// that takes the sum above it. Fixtures are synthetic and created through the page, in this run's own owner's data (run
// this file alone). Screenshots go to ~/.cache/faylo-redesign-notes/145-shots/ at 1440x900, 1920x1000 and 390x844.
const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1920, height: 1000 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env.FAYLO_145_SHOTS ?? path.join(os.homedir(), ".cache/faylo-redesign-notes/145-shots");

test.describe.configure({ mode: "serial" });
mkdirSync(SHOTS, { recursive: true });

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

function summaryCard(page, label) {
  return page.getByRole("region", { name: "Monthly budget summary", exact: true }).locator(".cat-stat").filter({ hasText: label });
}

async function openCategoryDrawer(page, name) {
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

async function createPaymentMethod(page, { name, accountName, currency }) {
  await page.goto("/settings");
  const drawer = await openAddPaymentMethod(page);
  await drawer.getByLabel("Method type").selectOption("debit_card");
  await drawer.getByLabel("Method name").fill(name);
  await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${accountName} · ${currency}` });
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
}

async function createCategory(page, name) {
    // The type comes from the active tab (#200): an income category is added from the Income tab.
  await page.goto("/categories?create=category");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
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

async function setCategoryBudget(page, name, limit) {
  const dialog = await openCategoryDrawer(page, name);
  await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
  await dialog.getByLabel("Monthly limit · JPY").fill(limit);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue(Number(limit).toLocaleString("en-US"));
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

// Every screenshot of a state is taken at the three sizes, then the page goes back to the desktop size.
async function captureAll(page, name) {
  await page.waitForTimeout(300);
  for (const [label, viewport] of [["1440x900", DESKTOP], ["1920x1000", WIDE], ["390x844", PHONE]]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`) });
  }
  await page.setViewportSize(DESKTOP);
  await page.waitForTimeout(200);
}

// Ten expense categories, like the mockup: eight budgeted (the sum is ¥217,920) and two without a budget. Spending in
// the period: the budgeted categories ¥207,717, the two unbudgeted ¥4,500, so every expense is ¥212,217.
const CATEGORIES = [
  { name: "Groceries", budget: "25000", spent: "21000" },
  { name: "Dining out", budget: "25000", spent: "21210" },
  { name: "Shopping", budget: "12000", spent: "16000" },
  { name: "Rent", budget: "80000", spent: "80000" },
  { name: "Utilities", budget: "30000", spent: "29500" },
  { name: "Subscriptions", budget: "6000", spent: "5800" },
  { name: "Transport", budget: "15000", spent: "14000" },
  { name: "Health & fitness", budget: "24920", spent: "20207" },
  { name: "Gifts", budget: null, spent: "3000" },
  { name: "Books", budget: null, spent: "1500" },
];

test.describe("Monthly budget", () => {
  test.use({ viewport: DESKTOP });

  test("the synthetic owner, ten expense categories, budgets and spending are created through the page", async ({ page }) => {
    test.setTimeout(900_000);
    const today = tokyoToday();
    const openingDate = `${today.slice(0, 7)}-01`;
    await createAccount(page, { name: "Everyday account", kind: "bank", balance: "2000000", openingDate });
    await createPaymentMethod(page, { name: "Everyday debit", accountName: "Everyday account", currency: "JPY" });
    for (const category of CATEGORIES) await createCategory(page, category.name);
    await page.goto("/categories");
    for (const category of CATEGORIES.filter((item) => item.budget !== null)) {
      await setCategoryBudget(page, category.name, category.budget);
    }
    for (const category of CATEGORIES) {
      await createExpense(page, { amount: category.spent, category: category.name, merchant: `Synthetic ${category.name}`, date: today });
    }
  });

  test("without a monthly budget the card is the sum of the category budgets and offers Set monthly budget", async ({ page }) => {
    await page.goto("/categories");
    const budget = summaryCard(page, "Monthly budget");
    await expect(budget).toContainText("¥217,920");
    await expect(budget).toContainText("Sum of category budgets · 8 of 10 budgeted");
    await expect(budget.getByRole("link", { name: "Set monthly budget", exact: true })).toBeVisible();
    await expect(summaryCard(page, "Total spent")).toContainText("¥207,717");
    const remaining = summaryCard(page, "Remaining");
    await expect(remaining).toContainText("¥10,203");
    await expect(remaining).toContainText("¥4,500 outside budgets");
    await captureAll(page, "card-no-monthly-budget");
  });

  test("the link opens the monthly drawer, which has no settings, and sets the monthly budget", async ({ page }) => {
    await page.goto("/categories");
    await summaryCard(page, "Monthly budget").getByRole("link", { name: "Set monthly budget", exact: true }).click();
    await expect(page).toHaveURL(/selected=monthly/);
    const dialog = drawerFor(page, "Monthly budget");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("All expenses");
    await expect(dialog).toContainText("¥217,920 set on categories");
    await expect(dialog).toContainText("No monthly budget is set");
    await expect(dialog.getByText("Category settings", { exact: true })).toHaveCount(0);
    await expect(dialog.getByText("Category transactions", { exact: true })).toHaveCount(0);

    await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
    await dialog.getByLabel("Monthly limit · JPY").fill("240000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Monthly budget saved.");
    await expect(dialog).toContainText("¥217,920 set on categories · ¥22,080 not allocated");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const budget = summaryCard(page, "Monthly budget");
    await expect(budget).toContainText("¥240,000");
    await expect(budget.getByRole("link", { name: "Edit monthly budget", exact: true })).toBeVisible();
    // Total spent counts every expense of the period, including the unbudgeted categories.
    await expect(summaryCard(page, "Total spent")).toContainText("¥212,217");
    await expect(summaryCard(page, "Total spent")).toContainText("88.42% of budget");
    const remaining = summaryCard(page, "Remaining");
    await expect(remaining).toContainText("¥27,783");
    await expect(remaining).not.toContainText("outside budgets");
    await expect(page.getByRole("region", { name: "Monthly budget summary", exact: true })).not.toContainText("outside budgets");
  });

  test("the drawer near the budget: the spend, the bar and the edit form, at every size", async ({ page }) => {
    await page.goto("/categories");
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥240,000");
    await captureAll(page, "card-monthly-budget");
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("¥212,217 / ¥240,000");
    await expect(dialog).toContainText("88.42% used");
    await expect(dialog).toContainText("¥27,783 remaining");
    await captureAll(page, "drawer-near");

    await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
    await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue("240,000");
    await expect(dialog.getByRole("button", { name: "Remove budget", exact: true })).toBeVisible();
    await captureAll(page, "drawer-edit-form");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("a monthly budget below the category budgets is refused, with the minimum", async ({ page }) => {
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
    await dialog.getByLabel("Monthly limit · JPY").fill("200000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("At least ¥217,920, the sum of this period's category budgets.");
    await captureAll(page, "refusal-monthly-below");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥240,000");
  });

  test("a category budget that takes the sum above the monthly budget is refused, and links to the monthly drawer", async ({ page }) => {
    await page.goto("/categories");
    const dialog = await openCategoryDrawer(page, "Gifts");
    await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
    await dialog.getByLabel("Monthly limit · JPY").fill("30000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText("This puts category budgets ¥7,920 over your ¥240,000 monthly budget.");
    // The follow-up link sits on its own line below the refusal box (#200 round 4), so it is outside the alert.
    await expect(dialog.getByRole("link", { name: "Raise the monthly budget first.", exact: true })).toBeVisible();
    await captureAll(page, "refusal-category-over");

    // The category form still holds the typed amount, so the drawer guard may ask before it leaves.
    page.once("dialog", (confirmation) => confirmation.accept());
    await dialog.getByRole("link", { name: "Raise the monthly budget first.", exact: true }).click();
    await expect(page).toHaveURL(/selected=monthly/);
    await expect(drawerFor(page, "Monthly budget")).toBeVisible();
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥240,000");
  });

  test("equal is allowed: the monthly budget can equal the category budgets", async ({ page }) => {
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
    await dialog.getByLabel("Monthly limit · JPY").fill("217920");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Monthly budget saved.");
    await expect(dialog).toContainText("¥217,920 set on categories · ¥0 not allocated");
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥217,920");
    await expect(summaryCard(page, "Remaining")).toContainText("¥5,703");
  });

  test("over the monthly budget: Remaining becomes Over budget, and the drawer shows the excess in red", async ({ page }) => {
    const today = tokyoToday();
    await createExpense(page, { amount: "10000", category: "Gifts", merchant: "Synthetic gift shop", date: today });
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("¥222,217 / ¥217,920");
    await expect(dialog).toContainText("Over by ¥4,297");
    await expect(summaryCard(page, "Total spent")).toContainText("¥222,217");
    // Over the budget the third card is labelled Over budget instead of Remaining.
    await expect(summaryCard(page, "Over budget")).toContainText("¥4,297");
    await captureAll(page, "drawer-over");
  });

  test("the drawer guard: a changed, unsaved monthly form is confirmed before the drawer closes", async ({ page }) => {
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
    await dialog.getByLabel("Monthly limit · JPY").fill("230000");

    page.once("dialog", (confirmation) => confirmation.dismiss());
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue("230,000");

    page.once("dialog", (confirmation) => confirmation.accept());
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // The earlier equal step left the monthly budget at ¥217,920, and the unsaved ¥230,000 is not stored.
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥217,920");
  });

  test("the bottom sheet at phone width: the monthly drawer fills the width and the page does not scroll sideways", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box.x).toBeLessThanOrEqual(1);
    expect(Math.round(box.width)).toBe(PHONE.width);
    expect(box.y + box.height).toBeGreaterThanOrEqual(PHONE.height - 2);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.setViewportSize(DESKTOP);
  });

  test("removing the monthly budget returns the card to the sum of the category budgets", async ({ page }) => {
    await page.goto("/categories?selected=monthly");
    const dialog = drawerFor(page, "Monthly budget");
    await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
    await dialog.getByRole("button", { name: "Remove budget", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Monthly budget removed.");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const budget = summaryCard(page, "Monthly budget");
    await expect(budget).toContainText("¥217,920");
    await expect(budget).toContainText("Sum of category budgets");
    await expect(budget.getByRole("link", { name: "Set monthly budget", exact: true })).toBeVisible();
    await expect(summaryCard(page, "Total spent")).toContainText("¥207,717");
    // The Gifts expense of the over-budget step is unbudgeted, so the outside line is ¥13,000 + ¥1,500.
    await expect(summaryCard(page, "Remaining")).toContainText("¥14,500 outside budgets");
  });
});
