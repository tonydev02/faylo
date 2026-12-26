import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";

// #152: the budget form in the Categories drawers (the monthly budget and a category) matches the mockup's edit-budget
// state. One form for both: "Monthly limit · JPY", a full-width input with the ¥ prefix and thousands separators, then
// the message (if any) and one action row: Remove budget (only when a budget exists) on the left, Cancel and Save on the
// right. The row button keeps its label while the form is open. Fixtures are synthetic and created through the page, in
// this run's own owner's data (run this file alone). Screenshots go to ~/.cache/faylo-redesign-notes/152-shots/.
const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1920, height: 1000 };
const PHONE = { width: 390, height: 844 };
const SIZES = [["1440x900", DESKTOP], ["1920x1000", WIDE], ["390x844", PHONE]];
const SHOTS = process.env.FAYLO_152_SHOTS ?? path.join(os.homedir(), ".cache/faylo-redesign-notes/152-shots");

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
  await page.getByLabel("Payment method and account").selectOption({ label: "Everyday debit · debit card · Everyday account" });
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("created");
}

async function setCategoryBudget(page, name, limit) {
  const dialog = await openCategoryDrawer(page, name);
  await dialog.getByRole("button", { name: "Set budget", exact: true }).click();
  await expect(dialog.locator(".cat-budget-yen input"), `the budget form for ${name} opens`).toBeVisible();
  await dialog.locator(".cat-budget-yen input").fill(limit);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  // The save is done when its message shows; closing while it is pending would count as a discard.
  await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue(Number(limit).toLocaleString("en-US"));
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

function near(actual, expected, tolerance = 1) {
  expect(Math.abs(actual - expected), `expected ${actual} to be within ${tolerance}px of ${expected}`).toBeLessThanOrEqual(tolerance);
}

// The mockup's edit-budget layout, checked at the current viewport. The input spans the drawer's content width (the
// width of the drawer's first section); Save's right edge is the input's; Cancel sits left of Save on the same row; Remove
// budget sits on the left of that row; a message sits between the input and the row.
async function expectBudgetForm(dialog, { remove, message = null }) {
  const input = dialog.locator(".cat-budget-yen input");
  await input.scrollIntoViewIfNeeded();
  // WCAG 2.5.3: the accessible name starts with the visible label.
  await expect(input).toHaveAccessibleName(/^Monthly limit · JPY /);
  const content = await dialog.locator(".cat-drawer-section").first().boundingBox();
  const box = await input.boundingBox();
  expect(box, "the input has a box").not.toBeNull();
  near(box.x, content.x);
  near(box.x + box.width, content.x + content.width);
  near(box.height, 44);

  const save = await dialog.getByRole("button", { name: "Save", exact: true }).boundingBox();
  const cancel = await dialog.getByRole("button", { name: "Cancel", exact: true }).boundingBox();
  expect(save && cancel, "Save and Cancel are shown").toBeTruthy();
  near(save.x + save.width, box.x + box.width);
  near(cancel.y, save.y, 2);
  expect(cancel.x + cancel.width).toBeLessThanOrEqual(save.x + 1);

  const removeButton = dialog.getByRole("button", { name: "Remove budget", exact: true });
  if (remove) {
    const removeBox = await removeButton.boundingBox();
    expect(removeBox, "Remove budget is shown when a budget exists").not.toBeNull();
    near(removeBox.x, content.x);
    near(removeBox.y, save.y, 2);
    expect(removeBox.x + removeBox.width).toBeLessThanOrEqual(cancel.x + 1);
  } else {
    await expect(removeButton).toHaveCount(0);
  }

  if (message) {
    // The message's lines sit at the computed line height, with or without the follow-up link (#152).
    const lineGaps = await dialog.getByRole("alert").filter({ hasText: message }).evaluate((paragraph) => {
      const tops = new Set();
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) tops.add(Math.round(rect.top));
      }
      const sorted = [...tops].sort((a, b) => a - b);
      return { gaps: sorted.slice(1).map((top, index) => top - sorted[index]), lineHeight: parseFloat(getComputedStyle(paragraph).lineHeight) };
    });
    for (const gap of lineGaps.gaps) near(gap, lineGaps.lineHeight, 2);
    const alert = await dialog.getByRole("alert").filter({ hasText: message }).boundingBox();
    expect(alert, `the message "${message}" is shown`).not.toBeNull();
    expect(alert.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
    expect(alert.y + alert.height).toBeLessThanOrEqual(save.y + 1);
  }
}

// Each state is checked and screenshotted at the three sizes, then the page goes back to the desktop size.
async function atEverySize(page, name, check) {
  await page.waitForTimeout(300);
  for (const [label, viewport] of SIZES) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(300);
    await check();
    await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`) });
  }
  await page.setViewportSize(DESKTOP);
  await page.waitForTimeout(200);
}

// Ten budgeted categories (the sum is ¥235,920, as in the mockup) and one without a budget (Gifts). Spending in the
// period is synthetic: Groceries ¥21,000, Dining out ¥21,210, Shopping ¥16,000 (over), and a few more.
const CATEGORIES = [
  { name: "Groceries", budget: "25000", spent: "21000" },
  { name: "Dining out", budget: "25000", spent: "21210" },
  { name: "Shopping", budget: "12000", spent: "16000" },
  { name: "Rent", budget: "80000", spent: "80000" },
  { name: "Utilities", budget: "30000", spent: "29500" },
  { name: "Subscriptions", budget: "6000", spent: "5800" },
  { name: "Transport", budget: "15000", spent: "14000" },
  { name: "Health & fitness", budget: "24920", spent: "20207" },
  { name: "Entertainment", budget: "10000", spent: null },
  { name: "Clothing", budget: "8000", spent: null },
  { name: "Gifts", budget: null, spent: "3000" },
];

test.describe("Budget form fixtures", () => {
  test.use({ viewport: DESKTOP });

  test("the synthetic owner, eleven expense categories, ten budgets and spending are created through the page", async ({ page }) => {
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
    for (const category of CATEGORIES.filter((item) => item.spent !== null)) {
      await createExpense(page, { amount: category.spent, category: category.name, merchant: `Synthetic ${category.name}`, date: today });
    }
  });
});

test.describe("Budget form states", () => {
  test.use({ viewport: DESKTOP });

  test("the category and monthly forms: first time, edit, and both refusals, at every size", async ({ page }) => {
    test.setTimeout(900_000);

    // Start with no monthly budget, so the first-time state can be shown (a rerun may leave one).
    await page.goto("/categories");
    const monthlyEdit = summaryCard(page, "Monthly budget").getByRole("link", { name: "Edit monthly budget", exact: true });
    if (await monthlyEdit.count() > 0) {
      await monthlyEdit.click();
      const monthly = drawerFor(page, "Monthly budget");
      await monthly.getByRole("button", { name: "Edit budget", exact: true }).click();
      await monthly.getByRole("button", { name: "Remove budget", exact: true }).click();
      await expect(monthly.getByRole("status")).toHaveText("Monthly budget removed.");
      await page.keyboard.press("Escape");
      await expect(monthly).toBeHidden();
    }

    // 1. A category with no budget: the first-time form has no Remove budget and no Expense category select.
    let dialog = await openCategoryDrawer(page, "Gifts");
    const categoryToggle = dialog.getByRole("button", { name: "Set budget", exact: true });
    await categoryToggle.click();
    // #200 B4: the category's button is hidden while its form is open, as in the mockup; Cancel brings it back.
    await expect(categoryToggle).toBeHidden();
    await expect(dialog.locator(".cat-budget-yen input")).toHaveValue("");
    await expect(dialog.getByLabel("Expense category")).toHaveCount(0);
    await atEverySize(page, "category-first-time", () => expectBudgetForm(dialog, { remove: false }));
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(categoryToggle).toBeVisible();
    await expect(categoryToggle).toHaveAttribute("aria-expanded", "false");
    await expect(dialog.locator(".cat-budget-yen input")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // 2. The monthly budget, first time (none set): the same form, and the sum of the category budgets is the budget.
    await page.goto("/categories?selected=monthly");
    dialog = drawerFor(page, "Monthly budget");
    await expect(dialog).toBeVisible();
    const monthlyToggle = dialog.getByRole("button", { name: "Set budget", exact: true });
    await monthlyToggle.click();
    await expect(monthlyToggle).toHaveAttribute("aria-expanded", "true");
    await atEverySize(page, "monthly-first-time", () => expectBudgetForm(dialog, { remove: false }));
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(monthlyToggle).toHaveAttribute("aria-expanded", "false");

    // 3. Set the monthly budget: typing 250000 shows 250,000 and submits 250000.
    await monthlyToggle.click();
    await dialog.getByLabel("Monthly limit · JPY").fill("250000");
    await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue("250,000");
    await expect(dialog.locator('input[name="limitJpy"]')).toHaveValue("250000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Monthly budget saved.");
    await page.goto("/categories?selected=monthly");
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥250,000");

    // 4. The monthly budget, edit: the row keeps Edit budget while open; Remove budget is shown.
    dialog = drawerFor(page, "Monthly budget");
    await expect(dialog).toBeVisible();
    const monthlyEditToggle = dialog.getByRole("button", { name: "Edit budget", exact: true });
    await monthlyEditToggle.click();
    await expect(monthlyEditToggle).toHaveAttribute("aria-expanded", "true");
    await expect(monthlyEditToggle).toHaveText("Edit budget");
    await expect(dialog.getByLabel("Monthly limit · JPY")).toHaveValue("250,000");
    await atEverySize(page, "monthly-edit", () => expectBudgetForm(dialog, { remove: true }));

    // 5. A monthly budget below the category budgets (¥235,920) is refused under the input.
    await dialog.getByLabel("Monthly limit · JPY").fill("200000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("At least ¥235,920");
    await atEverySize(page, "refusal-monthly-below", () => expectBudgetForm(dialog, { remove: true, message: "At least ¥235,920" }));
    await dialog.getByLabel("Monthly limit · JPY").fill("250000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("status")).toHaveText("Monthly budget saved.");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // 6. A category, edit: Dining out's budget with its value and submitted digits.
    dialog = await openCategoryDrawer(page, "Dining out");
    const categoryEditToggle = dialog.getByRole("button", { name: "Edit budget", exact: true });
    await categoryEditToggle.click();
    // #200 B4: the category's button is hidden while its form is open, as in the mockup.
    await expect(categoryEditToggle).toBeHidden();
    await expect(dialog.locator(".cat-budget-yen input")).toHaveValue("25,000");
    await expect(dialog.locator('input[name="limitJpy"]')).toHaveValue("25000");
    await atEverySize(page, "category-edit", () => expectBudgetForm(dialog, { remove: true }));

    // 7. Category budgets over the monthly budget are refused: 40,000 takes the sum to ¥250,920 against ¥250,000.
    await dialog.locator(".cat-budget-yen input").fill("40000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("This puts category budgets ¥920 over your ¥250,000 monthly budget.");
    // #200 B4: Cancel closes the form and the button comes back.
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(categoryEditToggle).toBeVisible();
    // The follow-up link sits below the refusal box (#200 round 4), so it is outside the alert.
    await expect(dialog.getByRole("link", { name: "Raise the monthly budget first.", exact: true })).toBeVisible();
    await atEverySize(page, "refusal-category-over", () => expectBudgetForm(dialog, {
      remove: true,
      message: "This puts category budgets ¥920 over your",
    }));
    await dialog.locator(".cat-budget-yen input").fill("25000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog.locator(".cat-budget-yen input")).toHaveValue("25,000");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
});
