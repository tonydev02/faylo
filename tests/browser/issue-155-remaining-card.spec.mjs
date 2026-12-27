import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { chooseAccount, chooserRows, openChooser } from "./account-chooser.mjs";

// #155: the Remaining card on /categories (Expenses tab) shows category health. Under 80% of a budget is Healthy, 80% to
// 100% inclusive is Near limit, above 100% is Over. The card's line names the over categories ("K of N categories over
// budget") or says all are within budget; the legend at its foot has three counts with a coloured dot each, and the
// over amount is rose under the label "Over budget". Fixtures are synthetic and made through the page, in this run's own
// owner's data (run this file alone). The states build in order on one owner. Screenshots go to
// ~/.cache/faylo-redesign-notes/155-shots/.
const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1920, height: 1000 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 360, height: 800 };
const SHOTS = process.env.FAYLO_155_SHOTS ?? path.join(os.homedir(), ".cache/faylo-redesign-notes/155-shots");

const MINT = "rgb(128, 199, 162)";
const APRICOT = "rgb(223, 170, 113)";
const ROSE = "rgb(223, 133, 128)";

test.describe.configure({ mode: "serial" });
mkdirSync(SHOTS, { recursive: true });

// Seven expense categories: six budgeted and one unbudgeted (Gifts). Spending in the period, as created below:
// budgets ¥117,000, budgeted spending ¥82,500 (Groceries 84% near, Dining out 40%, Shopping 133% over, Transport 27%,
// Utilities 98% near, Entertainment 20%), and ¥3,000 outside budgets.
const CATEGORIES = [
  { name: "Groceries", budget: "25000", spent: "21000" },
  { name: "Dining out", budget: "25000", spent: "10000" },
  { name: "Shopping", budget: "12000", spent: "16000" },
  { name: "Transport", budget: "15000", spent: "4000" },
  { name: "Utilities", budget: "30000", spent: "29500" },
  { name: "Entertainment", budget: "10000", spent: "2000" },
  { name: "Gifts", budget: null, spent: "3000" },
];

// Budgets that make every category Healthy (the spent amounts after the over step are below 80% of each).
const HEALTHY_BUDGETS = {
  Groceries: "40000",
  "Dining out": "40000",
  Shopping: "30000",
  Transport: "40000",
  Utilities: "50000",
  Entertainment: "10000",
};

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

function summaryRegion(page) {
  return page.getByRole("region", { name: "Monthly budget summary", exact: true });
}

function summaryCard(page, label) {
  return summaryRegion(page).locator(".cat-stat").filter({ hasText: label });
}

// The Remaining line in the phone group (#155). Hidden on desktop.
function remainingLine(page) {
  return summaryRegion(page).locator(".cat-foot-row");
}

// The third figure: "Remaining" or, when the total is over, "Over budget".
function remainingCard(page) {
  return summaryRegion(page).locator(".cat-stat").nth(2);
}

// The legend is inside the Remaining card on desktop and a row under both cards on phone, so it is found from the region.
function legendOf(page) {
  return summaryRegion(page).getByRole("list", { name: "Category health", exact: true });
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

// An expense in the Everyday (JPY) account, or in the payment method whose label contains paymentHint.
async function createExpense(page, { amount, category, merchant, date, paymentHint = "Everyday debit" }) {
  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await page.getByLabel("Transaction date").fill(date);
  await page.getByLabel("Category").selectOption({ label: category });
  const { list } = await openChooser(page, "Payment method and account");
  const row = (await chooserRows(list)).find((candidate) => candidate.detail?.includes(paymentHint));
  expect(row, `a payment method matching ${paymentHint} exists`).toBeTruthy();
  await chooseAccount(page, "Payment method and account", row.id);
  await page.getByLabel(/Merchant or source/).fill(merchant);
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("notice")).toBe("created");
}

// Sets or changes a category's budget through its drawer ("Set budget" first, then "Edit budget").
async function setCategoryBudget(page, name, limit) {
  const dialog = await openCategoryDrawer(page, name);
  await dialog.getByRole("button", { name: /^(Set|Edit) budget$/ }).click();
  await expect(dialog.locator(".cat-budget-yen input"), `the budget form for ${name} opens`).toBeVisible();
  await dialog.locator(".cat-budget-yen input").fill(limit);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  // The save is done when its message shows; closing while it is pending would count as a discard.
  await expect(dialog.getByRole("status").filter({ hasText: "Budget saved." })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

async function removeCategoryBudget(page, name) {
  const dialog = await openCategoryDrawer(page, name);
  await dialog.getByRole("button", { name: "Edit budget", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove budget", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("removed");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

async function setMonthlyBudget(page, limit) {
  await page.goto("/categories?selected=monthly");
  const dialog = drawerFor(page, "Monthly budget");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^(Set|Edit) budget$/ }).click();
  await dialog.getByLabel("Monthly limit · JPY").fill(limit);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Monthly budget saved.");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

// Captures the state at each size and, when a legend card is given, checks its layout at each size too.
async function captureAll(page, name, legendCard = null, options = {}) {
  await page.waitForTimeout(300);
  for (const [label, viewport, shot] of [["1440x900", DESKTOP, true], ["1920x1000", WIDE, true], ["390x844", PHONE, true], ["360x800", NARROW, false]]) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(300);
    if (legendCard) await expectLegendLayout(page, legendCard, options);
    if (shot) await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`), fullPage: false });
  }
  await page.setViewportSize(DESKTOP);
  await page.waitForTimeout(200);
}

function near(actual, expected, tolerance = 1) {
  expect(Math.abs(actual - expected), `expected ${actual} to be within ${tolerance}px of ${expected}`).toBeLessThanOrEqual(tolerance);
}

// WCAG 2.x contrast, computed from the rendered colours.
function luminance(rgb) {
  const [r, g, b] = rgb.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground, background) {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

// The colour behind an element: the nearest ancestor with a painted background.
function effectiveBackground(locator) {
  return locator.evaluate((element) => {
    let node = element;
    while (node) {
      const colour = getComputedStyle(node).backgroundColor;
      if (colour !== "rgba(0, 0, 0, 0)" && colour !== "transparent") return colour;
      node = node.parentElement;
    }
    return "rgb(255, 255, 255)";
  });
}

async function expectReadable(locator, label) {
  const foreground = await locator.evaluate((element) => getComputedStyle(element).color);
  const background = await effectiveBackground(locator);
  const ratio = contrast(foreground, background);
  expect(ratio, `${label}: ${foreground} on ${background} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
}

async function expectLegend(page, { healthy, near, over }) {
  const legend = legendOf(page);
  await expect(legend, "the legend is a labelled list").toBeVisible();
  await expect(legend.getByRole("listitem")).toHaveText([`${healthy} Healthy`, `${near} Near limit`, `${over} Over`]);
  await expect(legend.locator(".cat-legend-dot[data-band=green]")).toHaveCSS("background-color", MINT);
  await expect(legend.locator(".cat-legend-dot[data-band=amber]")).toHaveCSS("background-color", APRICOT);
  await expect(legend.locator(".cat-legend-dot[data-band=red]")).toHaveCSS("background-color", ROSE);
  await expectReadable(legend.getByRole("listitem").first(), "the legend text");
  // Each count is shown as text, so colour is never the only signal.
  await expect(legend.locator(".cat-legend-dot")).toHaveCount(3);
  await expect(legend.locator('.cat-legend-dot[aria-hidden="true"]')).toHaveCount(3);
}

// Desktop: the legend sits under the Remaining card's figures, inside its box. Phone (700px and below): one full-width row
// under Monthly budget and Remaining, all three items on one line starting at the card's content edge, with no overflow.
async function expectLegendLayout(page, card, { oneLineAt390 = false } = {}) {
  const list = legendOf(page);
  const legend = await list.boundingBox();
  expect(legend, "the legend has a box").toBeTruthy();
  const boxes = [];
  for (const item of await list.getByRole("listitem").all()) boxes.push(await item.boundingBox());
  expect(boxes.length).toBe(3);
  const overflows = await list.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
  expect(overflows, "the legend does not overflow").toBeFalsy();
  const width = page.viewportSize().width;
  const line = remainingLine(page);
  const inCardLine = card.locator(".cat-foot-card");
  if (width <= 700) {
    for (const box of boxes) near(box.y, boxes[0].y, 1);
    const budget = await summaryCard(page, "Monthly budget").boundingBox();
    const remaining = await remainingCard(page).boundingBox();
    near(legend.x, budget.x, 1);
    near(legend.x + legend.width, remaining.x + remaining.width, 1);
    expect(boxes[2].x + boxes[2].width, "all three items fit the row").toBeLessThanOrEqual(legend.x + legend.width + 1);
    expect(legend.y, "the row sits below both cards' figures").toBeGreaterThan(budget.y + 20);
    // The Remaining line is in the same full-width group, above the legend, and the in-card copy is hidden.
    await expect(inCardLine, "the Remaining column keeps only its label and figure on phone").toBeHidden();
    await expect(line, "the Remaining line is in the phone group").toBeVisible();
    const group = await page.locator(".cat-health-row").boundingBox();
    const lineBox = await line.boundingBox();
    near(group.x, budget.x, 1);
    near(group.x + group.width, remaining.x + remaining.width, 1);
    expect(lineBox.y, "the line starts inside the group, below both cards").toBeGreaterThan(budget.y + 20);
    expect(lineBox.y + lineBox.height, "the line sits above the legend").toBeLessThanOrEqual(legend.y + 1);
    const lines = Math.round(lineBox.height / 16);
    expect(lines, "at most two lines at 360px").toBeLessThanOrEqual(2);
    if (oneLineAt390 && width === 390) expect(lines, "the mix fixture reads on one line at 390px").toBe(1);
    const text = await line.textContent();
    if (text.includes("outside")) expect(text, "outside budgets is kept together").toContain("outside\u00a0budgets");
    return;
  }
  await expect(line, "the phone group is hidden on desktop").toBeHidden();
  await expect(inCardLine, "the Remaining line stays in its card on desktop").toBeVisible();
  const figure = await card.locator(".cat-stat-value").boundingBox();
  const box = await card.boundingBox();
  expect(legend.y, "the legend is below the figure").toBeGreaterThanOrEqual(figure.y + figure.height - 1);
  expect(legend.x).toBeGreaterThanOrEqual(box.x - 1);
  expect(legend.x + legend.width).toBeLessThanOrEqual(box.x + box.width + 1);
  expect(legend.y + legend.height).toBeLessThanOrEqual(box.y + box.height + 1);
}

test.describe("Remaining card: category health", () => {
  test.use({ viewport: DESKTOP });

  test("the synthetic owner, categories, budgets and spending are created through the page", async ({ page }) => {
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

  test("state 1, a mix with no monthly budget: 3 Healthy, 2 Near limit, 1 Over, within budget", async ({ page }) => {
    await page.goto("/categories");
    const card = remainingCard(page);
    await expect(card.locator(".cat-stat-label")).toHaveText("Remaining");
    await expect(card.locator(".cat-stat-value")).toHaveText("¥34,500");
    await expect(card.locator(".cat-stat-value")).toHaveCSS("color", MINT);
    await expect(card.locator(".cat-stat-foot")).toHaveText("1 of 6 categories over budget · ¥3,000 outside budgets");
    await expectLegend(page, { healthy: 3, near: 2, over: 1 });
    await expectReadable(card.locator(".cat-stat-foot"), "the line");
    await captureAll(page, "mix", card, { oneLineAt390: true });
  });

  test("state 2, over budget: the amount is rose under Over budget, with the line and the legend", async ({ page }) => {
    const today = tokyoToday();
    await createExpense(page, { amount: "20000", category: "Dining out", merchant: "Synthetic Dining out extra", date: today });
    await createExpense(page, { amount: "20000", category: "Transport", merchant: "Synthetic Transport extra", date: today });
    await page.goto("/categories");
    const card = remainingCard(page);
    await expect(card.locator(".cat-stat-label")).toHaveText("Over budget");
    await expect(card.locator(".cat-stat-value")).toHaveText("¥5,500");
    await expect(card.locator(".cat-stat-value")).toHaveCSS("color", ROSE);
    await expect(card.locator(".cat-stat-foot")).toHaveText("3 of 6 categories over budget · ¥3,000 outside budgets");
    await expectLegend(page, { healthy: 1, near: 2, over: 3 });
    await expectReadable(card.locator(".cat-stat-value"), "the over amount");
    await captureAll(page, "over", card);
  });

  test("state 3, all healthy: every category under 80%, zero Near and Over shown", async ({ page }) => {
    await page.goto("/categories");
    for (const [name, limit] of Object.entries(HEALTHY_BUDGETS)) await setCategoryBudget(page, name, limit);
    await page.goto("/categories");
    const card = remainingCard(page);
    await expect(card.locator(".cat-stat-label")).toHaveText("Remaining");
    await expect(card.locator(".cat-stat-value")).toHaveText("¥87,500");
    await expect(card.locator(".cat-stat-foot")).toHaveText("All 6 categories within budget · ¥3,000 outside budgets");
    await expectLegend(page, { healthy: 6, near: 0, over: 0 });
    await captureAll(page, "all-healthy", card);
  });

  test("state 4, no category budgets and no monthly budget: the dash stays and there is no legend", async ({ page }) => {
    await page.goto("/categories");
    for (const name of Object.keys(HEALTHY_BUDGETS)) await removeCategoryBudget(page, name);
    await page.goto("/categories");
    const card = remainingCard(page);
    await expect(card.locator(".cat-stat-value")).toHaveText("—");
    await expect(card.locator(".cat-stat-foot")).toHaveText("¥125,500 outside budgets");
    await expect(legendOf(page)).toHaveCount(0);
    await captureAll(page, "no-budgets");
  });

  test("state 5, a monthly budget with every category Healthy: the total is the monthly figure", async ({ page }) => {
    await page.goto("/categories");
    for (const [name, limit] of Object.entries(HEALTHY_BUDGETS)) await setCategoryBudget(page, name, limit);
    await setMonthlyBudget(page, "250000");
    await page.goto("/categories");
    const card = remainingCard(page);
    await expect(summaryCard(page, "Monthly budget")).toContainText("¥250,000");
    await expect(card.locator(".cat-stat-value")).toHaveText("¥124,500");
    await expect(card.locator(".cat-stat-foot")).toHaveText("All 6 categories within budget");
    await expectLegend(page, { healthy: 6, near: 0, over: 0 });
    await captureAll(page, "monthly-all-healthy", card);
  });

  test("state 6, a missing rate: the amount is a dash, the line names the rate-missing category, the legend counts only known groups", async ({ page }) => {
    const today = tokyoToday();
    const openingDate = `${today.slice(0, 7)}-01`;
    await createAccount(page, { name: "Dollar account", kind: "bank", currency: "USD", balance: "0", openingDate });
    await createPaymentMethod(page, { name: "Dollar debit", accountName: "Dollar account", currency: "USD" });
    await createExpense(page, {
      amount: "10.00", category: "Groceries", merchant: "Synthetic USD grocery", date: today, paymentHint: "Dollar debit",
    });
    await page.goto("/categories");
    const card = remainingCard(page);
    await expect(card.locator(".cat-stat-label")).toHaveText("Remaining");
    await expect(card.locator(".cat-stat-value")).toHaveText("—");
    await expect(card.locator(".cat-stat-foot")).toHaveText("No category known over budget · 1 rate missing");
    await expectLegend(page, { healthy: 5, near: 0, over: 0 });
    await expect(summaryCard(page, "Total spent")).toContainText("At least ¥125,500");
    await captureAll(page, "missing-rate", card);
  });
});
