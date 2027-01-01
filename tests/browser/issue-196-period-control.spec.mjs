import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN, AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// Issue #196: the period control (year and month grid, arrows, bounds) on Dashboard, Categories and Transactions, and the
// Monthly summary card rework. Every figure is seeded synthetic JPY, so the expected values below are written out here.

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 640 };

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// The month key (first day) n months from a month key.
function monthKey(base, months) {
  const date = new Date(`${base.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function dayIn(monthStart, day) {
  return `${monthStart.slice(0, 7)}-${String(day).padStart(2, "0")}`;
}

function monthName(key) {
  return `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

function grouped(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function yen(value) {
  return `¥${grouped(value)}`;
}

// Synthetic history (default start day 1, so periods are calendar months). The earliest transaction is in December three
// years before the current year, so December of that year is the earliest reachable period.
function buildFixture(today) {
  const currentMonth = `${today.slice(0, 7)}-01`;
  const earliest = `${Number(today.slice(0, 4)) - 3}-12-01`;
  const months = {};
  // Income and expense per month, in yen. Months not listed have no transactions (dimmed in the grid).
  const plan = [
    { at: earliest, income: [[10, 268000]], expense: [[12, 201340]] },
    { at: monthKey(earliest, 1), income: [[5, 236000]], expense: [[9, 201200], [20, 14000]] },
    { at: monthKey(earliest, 4), expense: [[6, 45000]] },
    { at: monthKey(earliest, 6), income: [[4, 241000]], expense: [[8, 187650]] },
    { at: monthKey(currentMonth, -2), income: [[3, 260000]], expense: [[11, 230000]] },
    { at: monthKey(currentMonth, -1), income: [[5, 284000]], expense: [[7, 40740], [18, 12000]] },
    // Day 1 is never after today, so the current month has recorded rows on every day of the month.
    { at: currentMonth, income: [[1, 312000]], expense: [[1, 44860]] },
  ];
  const rows = [];
  for (const entry of plan) {
    const key = entry.at.slice(0, 7);
    months[key] = { income: 0, expense: 0 };
    for (const [day, amount] of entry.income ?? []) {
      months[key].income += amount;
      rows.push({ kind: "income", amount, day: dayIn(entry.at, day), category: "salary" });
    }
    for (const [day, amount] of entry.expense ?? []) {
      months[key].expense += amount;
      rows.push({ kind: "expense", amount, day: dayIn(entry.at, day), category: "groceries" });
    }
  }
  return { currentMonth, earliest, months, rows };
}

function authSession() {
  return readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8").then((text) => {
    const authState = JSON.parse(text);
    const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
    assert.ok(cookie, "the local synthetic owner session must exist");
    return JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  });
}

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { data: body }),
  });
  const text = await response.text();
  const value = text.length > 0 ? JSON.parse(text) : null;
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

async function createAccount(page, { name, openingDate }) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Account type").selectOption("bank");
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill("100000");
  await page.getByLabel("Opening effective date").fill(openingDate);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}

async function createCategory(page, { name, kind }) {
    // The type comes from the active tab (#200): an income category is added from the Income tab.
  await page.goto(kind === "income" ? "/categories?tab=income&create=category" : "/categories?create=category");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

// Seeds the fixture through the owner's session: one account before the earliest month, two categories, and the rows.
async function seedHistory(page, request) {
  const session = await authSession();
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;
  const fixture = buildFixture(tokyoToday());
  const openingDate = `${Number(fixture.earliest.slice(0, 4)) - 1}-01-01`;
  await createAccount(page, { name: "Period control account", openingDate });
  await createCategory(page, { name: "Period salary", kind: "income" });
  await createCategory(page, { name: "Period groceries", kind: "expense" });
  const categories = await apiJson(request, "/rest/v1/categories?select=id,name,kind", token);
  const categoryId = (name) => {
    const category = categories.find((row) => row.name === name);
    assert.ok(category, `synthetic category ${name} must exist`);
    return category.id;
  };
  const ids = { salary: categoryId("Period salary"), groceries: categoryId("Period groceries") };
  for (const row of fixture.rows) {
    const transactionId = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
      p_idempotency_key: randomUUID(),
      p_transaction_kind: row.kind,
      p_occurred_on: row.day,
      p_amount: String(row.amount),
      p_currency_code: "JPY",
      p_category_id: ids[row.category],
      p_payment_method_id: null,
      p_entries: [],
      p_source: "manual",
      p_merchant: "Synthetic period row",
      p_note: "Synthetic fixture for the period control.",
      p_adjustment_reason: null,
      p_occurred_at: null,
    });
    // A JPY row is reported at rate one, as the app records it on save (the identity snapshot).
    await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
      p_transaction_id: transactionId,
      p_idempotency_key: randomUUID(),
      p_status: "resolved",
      p_rate_to_jpy: 1,
      p_source_kind: "identity",
      p_provider_code: null,
      p_rate_effective_on: row.day,
      p_fetched_at: null,
      p_provider_metadata: {},
      p_resolution_reason: null,
      p_cache_rates: [],
      p_cache_requested_from: null,
      p_cache_requested_through: null,
    });
  }
  return { ...fixture, categoryIds: ids };
}

function periodPanel(page) {
  return page.getByRole("dialog", { name: "Choose a period" });
}

// The control's name button (aria-haspopup="dialog"), inside the reporting period group of the current card or toolbar.
function nameButton(scope) {
  return scope.getByRole("group", { name: "Reporting period" }).locator('button[aria-haspopup="dialog"]');
}

async function openPanel(page, scope = page) {
  await waitForHydration(nameButton(scope));
  await nameButton(scope).click();
  await expect(periodPanel(page)).toBeVisible();
}

// Year and month keys as the panel names them: "December 2023" for a tile, "December 2023, no transactions" when dimmed.
function tileLabel(key, suffix = "") {
  return `${monthName(key)}${suffix}`;
}

const WIDE = { width: 1920, height: 1000 };

// The full and the short name of a month, as the control shows them (the current month reads "so far").
function fullLabel(key, currentKey) {
  return `${monthName(key)}${key === currentKey ? " · so far" : ""}`;
}

function shortLabel(key, currentKey) {
  const short = `${MONTH_NAMES[Number(key.slice(5, 7)) - 1].slice(0, 3)} ${key.slice(0, 4)}`;
  return `${short}${key === currentKey ? " · so far" : ""}`;
}

// Sets the sidebar choice the way the app saves it (a cookie read on the next page load), without clicking the toggle.
async function setSidebar(page, expanded) {
  await page.context().addCookies([{ name: "faylo-sidebar", value: expanded ? "expanded" : "collapsed", url: APP_ORIGIN }]);
}

// The card's title box, the control's box and the card's content edges, read in one call so the layout cannot move between them.
async function cardLayout(page) {
  return page.evaluate(() => {
    const title = document.getElementById("monthly-summary-title");
    const card = title.closest("section");
    const style = getComputedStyle(card);
    const box = card.getBoundingClientRect();
    const group = card.querySelector('[role="group"][aria-label="Reporting period"]').getBoundingClientRect();
    const t = title.getBoundingClientRect();
    const inset = (name) => parseFloat(style.getPropertyValue(name));
    return {
      title: [t.left, t.top, t.right, t.bottom],
      control: [group.left, group.top, group.right, group.bottom],
      contentLeft: box.left + inset("border-left-width") + inset("padding-left"),
      contentRight: box.right - inset("border-right-width") - inset("padding-right"),
    };
  });
}

let fixture;

test.describe("Dashboard period control and Monthly summary (#196)", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({ storageState: path.resolve(process.cwd(), AUTH_STATE_PATH), viewport: DESKTOP });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
    fixture = await seedHistory(page, context.request);
    await context.close();
  });

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`the seeded history: arrows walk one month, the URL carries it, and the figures match at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const currentKey = fixture.currentMonth;
      await page.goto(`/?month=${currentKey.slice(0, 7)}`);
      const card = page.getByRole("region", { name: "Monthly summary" });
      await expect(nameButton(card)).toHaveAccessibleName(`${monthName(currentKey)} · so far`);

      await card.getByRole("link", { name: "Previous period" }).click();
      const previousKey = monthKey(currentKey, -1);
      await expect(page).toHaveURL(new RegExp(`month=${previousKey.slice(0, 7)}$`));
      await expect(nameButton(card)).toHaveAccessibleName(monthName(previousKey));

      const figures = fixture.months[previousKey.slice(0, 7)];
      await expect(card.getByText(yen(figures.income), { exact: true })).toBeVisible();
      await expect(card.getByText(yen(figures.expense), { exact: true })).toBeVisible();
      // Income spent: expenses over income, two decimals truncated.
      const spent = Math.floor((figures.expense * 10000) / figures.income) / 100;
      await expect(card.getByText(`${spent.toFixed(2)}%`, { exact: true })).toBeVisible();
      // Comparison with the period before: the signed JPY difference of each kind.
      const before = fixture.months[monthKey(previousKey, -1).slice(0, 7)];
      await expect(card.getByText(`Income vs ${MONTH_NAMES[Number(monthKey(previousKey, -1).slice(5, 7)) - 1]}`, { exact: true })).toBeVisible();
      await expect(card.getByText(`+${yen(figures.income - before.income)}`, { exact: true })).toBeVisible();
      await expect(card.getByText(`−${yen(before.expense - figures.expense)}`, { exact: true })).toBeVisible();
      // The current period is compared only when it ends.
      await page.goto(`/?month=${currentKey.slice(0, 7)}`);
      await expect(card.getByText("Compared when this period ends", { exact: true })).toBeVisible();
      await expect(card.getByRole("link", { name: "Next period" })).toHaveCount(0);
      await expect(card.getByRole("button", { name: "Next period" })).toBeDisabled();
    });
  }

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`the earliest transaction's period has no earlier period to compare, and a month without income reads dash at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const card = page.getByRole("region", { name: "Monthly summary" });
      const earliestKey = fixture.earliest;
      await page.goto(`/?month=${earliestKey.slice(0, 7)}`);
      await expect(nameButton(card)).toHaveAccessibleName(monthName(earliestKey));
      await expect(card.getByText("No earlier period to compare", { exact: true })).toBeVisible();
      await expect(card.getByRole("button", { name: "Previous period" })).toBeDisabled();

      // April of the earliest year has expenses only: income reads a dash with the no-income note.
      const expenseOnly = monthKey(earliestKey, 4);
      await page.goto(`/?month=${expenseOnly.slice(0, 7)}`);
      await expect(card.getByText("No income in this period", { exact: true })).toBeVisible();
      await expect(card.getByText("—", { exact: true }).first()).toBeVisible();
    });
  }

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`mouse: December of the earliest year is reachable and months before it are disabled at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const currentKey = fixture.currentMonth;
      await page.goto(`/?month=${currentKey.slice(0, 7)}`);
      const card = page.getByRole("region", { name: "Monthly summary" });
      await openPanel(page, card);
      const earliestYear = Number(fixture.earliest.slice(0, 4));
      const currentYear = Number(currentKey.slice(0, 4));
      for (let year = currentYear; year > earliestYear; year -= 1) {
        await periodPanel(page).getByRole("button", { name: "Previous year" }).click();
      }
      await expect(periodPanel(page).getByText(String(earliestYear), { exact: true })).toBeVisible();
      await expect(periodPanel(page).getByRole("button", { name: "Previous year" })).toBeDisabled();
      for (const month of MONTH_NAMES.slice(0, 11)) {
        await expect(periodPanel(page).getByRole("button", { name: new RegExp(`^${month} ${earliestYear}`) })).toBeDisabled();
      }
      // Dimmed but selectable: March of the earliest year has no transactions.
      const march = periodPanel(page).getByRole("button", { name: tileLabel(`${earliestYear}-03-01`, ", before first transaction") });
      await expect(march).toBeDisabled();
      await periodPanel(page).getByRole("button", { name: "Next year" }).click();
      const dimmed = periodPanel(page).getByRole("button", { name: tileLabel(`${earliestYear + 1}-03-01`, ", no transactions") });
      await expect(dimmed).toBeEnabled();
      await periodPanel(page).getByRole("button", { name: "Previous year" }).click();
      await periodPanel(page).getByRole("button", { name: tileLabel(fixture.earliest, "") }).click();
      await expect(page).toHaveURL(new RegExp(`month=${fixture.earliest.slice(0, 7)}$`));
      await expect(nameButton(card)).toHaveAccessibleName(monthName(fixture.earliest));
    });
  }

  test("keyboard only: the name opens the panel, years step back, and December is chosen with Enter", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const currentKey = fixture.currentMonth;
    await page.goto(`/?month=${currentKey.slice(0, 7)}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await waitForHydration(nameButton(card));
    await nameButton(card).focus();
    await page.keyboard.press("Enter");
    await expect(periodPanel(page)).toBeVisible();
    // Focus moves into the grid on open: the selected month.
    await expect(periodPanel(page).getByRole("button", { name: tileLabel(currentKey, ", so far") })).toBeFocused();
    // Shift+Tab from the grid reaches Next year, which is enabled in the current year (#231: the picker offers next year's
    // greyed months); the next Shift+Tab reaches Previous year.
    await page.keyboard.press("Shift+Tab");
    await expect(periodPanel(page).getByRole("button", { name: "Next year" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(periodPanel(page).getByRole("button", { name: "Previous year" })).toBeFocused();
    const earliestYear = Number(fixture.earliest.slice(0, 4));
    for (let year = Number(currentKey.slice(0, 4)); year > earliestYear; year -= 1) await page.keyboard.press("Enter");
    // At the earliest year the Previous year button is disabled, so focus moves to Next year.
    await expect(periodPanel(page).getByRole("button", { name: "Next year" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(periodPanel(page).getByRole("button", { name: tileLabel(fixture.earliest) })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`month=${fixture.earliest.slice(0, 7)}$`));
    await expect(nameButton(card)).toHaveAccessibleName(monthName(fixture.earliest));
  });

  test("the panel closes with Escape and returns focus to the name", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
    await openPanel(page, card);
    await page.keyboard.press("Escape");
    await expect(periodPanel(page)).toHaveCount(0);
    await expect(nameButton(card)).toBeFocused();
    await expect(nameButton(card)).toHaveAttribute("aria-expanded", "false");
  });

  // Wrap-up B1: the selected current month is the default selection, so its "so far" caption must read in canvas on mint.
  test("the selected current month's so far caption is canvas on mint", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const currentKey = fixture.currentMonth;
    await page.goto(`/?month=${currentKey.slice(0, 7)}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await openPanel(page, card);
    const tile = periodPanel(page).getByRole("button", { name: tileLabel(currentKey, ", so far") });
    await expect(tile).toHaveAttribute("aria-pressed", "true");
    await expect(tile.locator("span", { hasText: "so far" })).toHaveCSS("color", "rgb(11, 11, 12)");
  });

  // Wrap-up S14: the phone sheet holds the page scroll while it is open and gives it back when it closes.
  test("S14: on a phone the period sheet holds the page scroll, and releases it on close", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    const pageOverflow = () => page.evaluate(() => document.documentElement.style.overflow);
    const before = await pageOverflow();
    await openPanel(page, card);
    expect(await pageOverflow()).toBe("hidden");
    await page.keyboard.press("Escape");
    await expect(periodPanel(page)).toHaveCount(0);
    expect(await pageOverflow()).toBe(before);
  });

  // Within each mode the control keeps one width: the short form beside the title on the narrow card, the full name on a wide one.
  for (const [label, viewport, expectedName] of [
    ["the short form on the 7:5 card (1440)", DESKTOP, "short"],
    ["the full name on a wide card (1920)", WIDE, "full"],
  ]) {
    test(`the control width is the same for every period name: ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const card = page.getByRole("region", { name: "Monthly summary" });
      const widths = [];
      for (const key of [fixture.earliest, monthKey(fixture.earliest, 4), fixture.currentMonth]) {
        await page.goto(`/?month=${key.slice(0, 7)}`);
        const box = await nameButton(card).boundingBox();
        widths.push(Math.round(box.width));
        const visible = expectedName === "short" ? shortLabel(key, fixture.currentMonth) : fullLabel(key, fixture.currentMonth);
        await expect(card.getByText(visible, { exact: true })).toBeVisible();
      }
      assert.equal(new Set(widths).size, 1, `control widths ${widths.join(", ")}`);
    });
  }

  // The title and the control share one row at the 7:5 card widths (expanded and collapsed sidebar), the control sits at
  // the card's right edge and clears the title by at least 12px. The accessible name always carries the full month.
  for (const [label, viewport, expanded] of [
    ["1440 with the sidebar expanded", DESKTOP, true],
    ["1440 with the sidebar collapsed", DESKTOP, false],
  ]) {
    test(`the Monthly summary title and the control share one row at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await setSidebar(page, expanded);
      await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
      const card = page.getByRole("region", { name: "Monthly summary" });
      await expect(nameButton(card)).toBeVisible();
      const layout = await cardLayout(page);
      assert.ok(layout.control[1] < layout.title[3] && layout.control[3] > layout.title[1], `control ${layout.control} is not in the title's row ${layout.title}`);
      assert.ok(Math.abs(layout.control[2] - layout.contentRight) <= 1, `control right ${layout.control[2]} is not the content edge ${layout.contentRight}`);
      assert.ok(layout.control[0] - layout.title[2] >= 12, `control starts ${layout.control[0] - layout.title[2]}px after the title`);
      await expect(nameButton(card)).toHaveAccessibleName(fullLabel(fixture.currentMonth, fixture.currentMonth));
      await expect(card.getByText(shortLabel(fixture.currentMonth, fixture.currentMonth), { exact: true })).toBeVisible();
    });
  }

  // Owner decision 15 (#196): at 1280 with the sidebar expanded the control takes its own full-width row under the title.
  test("the control takes a full-width row under the title at 1280 with the sidebar expanded", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setSidebar(page, true);
    await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await expect(nameButton(card)).toBeVisible();
    const layout = await cardLayout(page);
    assert.ok(Math.abs(layout.control[0] - layout.contentLeft) <= 1, `control starts ${layout.control[0]} not at the content edge ${layout.contentLeft}`);
    assert.ok(Math.abs(layout.control[2] - layout.contentRight) <= 1, `control ends ${layout.control[2]} not at the content edge ${layout.contentRight}`);
    assert.ok(layout.control[1] >= layout.title[3] - 0.5, `control ${layout.control} is not under the title ${layout.title}`);
  });

  test("on a phone the control spans the card's content width, under the title", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await expect(nameButton(card)).toBeVisible();
    const layout = await cardLayout(page);
    assert.ok(Math.abs(layout.control[0] - layout.contentLeft) <= 1, `control starts ${layout.control[0]} not at the content edge ${layout.contentLeft}`);
    assert.ok(Math.abs(layout.control[2] - layout.contentRight) <= 1, `control ends ${layout.control[2]} not at the content edge ${layout.contentRight}`);
    assert.ok(layout.control[1] >= layout.title[3] - 0.5, `control ${layout.control} is not under the title ${layout.title}`);
  });

  test("a deep link to an older month and other URL parameters survive", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const card = page.getByRole("region", { name: "Monthly summary" });
    const key = monthKey(fixture.earliest, 1);
    await page.goto(`/?month=${key.slice(0, 7)}&probe=kept`);
    await expect(nameButton(card)).toHaveAccessibleName(monthName(key));
    await card.getByRole("link", { name: "Next period" }).click();
    await expect(page).toHaveURL(/month=\d{4}-\d{2}&probe=kept$/);
  });

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE], ["320", NARROW]]) {
    test(`the open panel stays inside the ${label} viewport and the page does not scroll sideways`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const card = page.getByRole("region", { name: "Monthly summary" });
      await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
      await openPanel(page, card);
      const box = await periodPanel(page).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `panel x ${box.x} width ${box.width} at ${label}`);
      assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, `panel y ${box.y} height ${box.height} at ${label}`);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(scrollWidth <= viewport.width, `scrollWidth ${scrollWidth} at ${label}`);
    });
  }

  test("on a phone the panel is a bottom sheet and Tab stays inside it", async ({ page }) => {
    await page.setViewportSize(PHONE);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
    await openPanel(page, card);
    const box = await periodPanel(page).boundingBox();
    assert.ok(box.y + box.height >= PHONE.height - 1, "the sheet sits on the bottom edge");
    for (let press = 0; press < 25; press += 1) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      assert.ok(inside, `focus left the sheet after ${press + 1} Tab presses`);
    }
  });

  // The chevrons sit at the centre of their buttons (the mockup centres both; a flex/grid conflict had pushed them left).
  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`the previous and next chevrons are centred in their buttons at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
      const group = page.getByRole("region", { name: "Monthly summary" }).getByRole("group", { name: "Reporting period" });
      for (const name of ["Previous period", "Next period"]) {
        const control = group.locator(`[aria-label="${name}"]`);
        await expect(control).toBeVisible();
        // Both boxes are read in one call, so the layout cannot move between the two measurements.
        const { dx, dy, button, icon } = await control.evaluate((element) => {
          const svg = element.querySelector("svg");
          const box = element.getBoundingClientRect();
          const glyph = svg.getBoundingClientRect();
          return {
            dx: Math.abs(glyph.x + glyph.width / 2 - (box.x + box.width / 2)),
            dy: Math.abs(glyph.y + glyph.height / 2 - (box.y + box.height / 2)),
            button: [box.x, box.y, box.width, box.height],
            icon: [glyph.x, glyph.y, glyph.width, glyph.height],
          };
        });
        assert.ok(dx <= 1 && dy <= 1, `${name} chevron is off centre by ${dx.toFixed(2)}px across and ${dy.toFixed(2)}px down at ${label}; button ${JSON.stringify(button)} icon ${JSON.stringify(icon)}`);
      }
    });
  }

  // A month with no transactions is dimmed and captioned "No activity"; the caption must stay inside its tile and readable
  // on the narrow sizes, and the tile stays at least 44px tall.
  for (const [label, viewport] of [["390", PHONE], ["320", NARROW]]) {
    test(`the "No activity" caption fits its month tile at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/?month=${fixture.currentMonth.slice(0, 7)}`);
      await openPanel(page, page.getByRole("region", { name: "Monthly summary" }));
      const dimmedKey = monthKey(fixture.currentMonth, -3);
      // The panel opens on the current year; from January to March this month is in the previous one.
      if (dimmedKey.slice(0, 4) !== fixture.currentMonth.slice(0, 4)) await periodPanel(page).getByRole("button", { name: "Previous year" }).click();
      const tile = periodPanel(page).locator(`button[data-key="${dimmedKey}"]`);
      await expect(tile).toBeVisible();
      await expect(tile.getByText("No activity", { exact: true })).toBeVisible();
      const box = await tile.boundingBox();
      const caption = await tile.getByText("No activity", { exact: true }).boundingBox();
      assert.ok(box && caption, "tile and caption have boxes");
      assert.ok(box.height >= 44, `tile is ${box.height}px tall at ${label}`);
      assert.ok(caption.x >= box.x - 0.5 && caption.x + caption.width <= box.x + box.width + 0.5, `caption spans ${caption.x}..${caption.x + caption.width} in a tile ${box.x}..${box.x + box.width} at ${label}`);
      assert.ok(caption.y + caption.height <= box.y + box.height + 0.5, `caption runs below its tile at ${label}`);
      const fontSize = await tile.getByText("No activity", { exact: true }).evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
      assert.ok(fontSize >= 11, `caption is ${fontSize}px at ${label}`);
    });
  }

  // The panel note appears only for a period that does not start on the 1st, and it gives the owner's start day and the
  // selected period's real range. The start day is set through Settings and restored to the 1st at the end.
  test("the panel note names the start day and the period's real range, and only shows when the start day is not the 1st", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const currentKey = fixture.currentMonth.slice(0, 7);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await page.goto(`/?month=${currentKey}`);
    await openPanel(page, card);
    await expect(periodPanel(page).getByText(/^Periods start on the/)).toHaveCount(0);
    await page.keyboard.press("Escape");

    const setStartDay = async (day) => {
      await page.goto("/settings");
      await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
      await waitForHydration(page.getByRole("button", { name: "Edit reporting period", exact: true }));
      await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
      await page.locator("#period-start-day").selectOption(day);
      await page.getByRole("button", { name: "Save reporting period" }).click();
      await expect(page).toHaveURL(/periodSaved=1/);
    };
    try {
      await setStartDay("25");
      const range = /[A-Z][a-z]{2} \d{1,2} – [A-Z][a-z]{2} \d{1,2}/;
      await page.goto(`/?month=${currentKey}`);
      const cardRange = (await card.getByText(range).first().textContent())?.match(range)?.[0];
      assert.ok(cardRange, "the card shows the period's exact range");
      await openPanel(page, card);
      await expect(periodPanel(page).getByText(`Periods start on the 25th. ${monthName(fixture.currentMonth)} runs ${cardRange}.`, { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");

      await page.goto(`/categories?month=${currentKey}`);
      await openPanel(page);
      await expect(periodPanel(page).getByText(/^Periods start on the 25th\./)).toBeVisible();
      await page.keyboard.press("Escape");

      await page.goto(`/transactions?period=${currentKey}`);
      await openPanel(page);
      await expect(periodPanel(page).getByText(/^Periods start on the 25th\./)).toBeVisible();
    } finally {
      await setStartDay("1");
    }
  });

  // Owner decision 14 (#196): a period chosen with the control is not a filter. It adds no chip, no count and no Clear all.
  // Only custom From/To dates count, one chip each, and Clear all returns to the period the control shows.
  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`Transactions: a chosen period is not a filter, and custom dates count once at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const current = fixture.currentMonth.slice(0, 7);
      const control = page.getByRole("group", { name: "Reporting period" });
      await page.goto(`/transactions?period=${current}`);
      await expect(nameButton(page)).toHaveAccessibleName(fullLabel(fixture.currentMonth, fixture.currentMonth));
      await expect(page.locator(".tx-chips")).toHaveCount(0);
      await expect(page.locator(".tx-chip")).toHaveCount(0);
      await expect(page.locator(".tx-filter-count")).toHaveCount(0);
      await expect(page.locator(".tx-chip-clear")).toHaveCount(0);
      await expect(control).toBeVisible();

      await page.goto(`/transactions?from=${current}-01&to=${current}-10`);
      await expect(nameButton(page)).toHaveAccessibleName("Custom dates");
      await expect(page.locator(".tx-chip")).toHaveCount(1);
      await expect(page.locator(".tx-filter-count")).toHaveText("1");
      await expect(page.locator(".tx-chip-clear")).toHaveCount(1);

      await page.goto(`/transactions?from=${current}-01&to=${current}-10&category=${fixture.categoryIds.groceries}`);
      await expect(page.locator(".tx-chip")).toHaveCount(2);
      await expect(page.locator(".tx-filter-count")).toHaveText("2");

      // Clear all removes a filter and keeps the period the control shows.
      await page.goto(`/transactions?period=${current}&kind=expense`);
      await expect(page.locator(".tx-filter-count")).toHaveText("1");
      await waitForHydration(page.locator(".tx-chip-clear"));
      await page.locator(".tx-chip-clear").click();
      await expect(page).toHaveURL(new RegExp(`period=${current}`));
      await expect(page).not.toHaveURL(/kind=/);
      await expect(nameButton(page)).toHaveAccessibleName(fullLabel(fixture.currentMonth, fixture.currentMonth));
      await expect(page.locator(".tx-filter-count")).toHaveCount(0);
    });
  }
});

test.describe("Categories and Transactions use the same period control (#196)", () => {
  test.describe.configure({ mode: "serial" });

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`Categories: the control reaches the earliest period and keeps the tab parameter at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const currentKey = fixture.currentMonth;
      await page.goto(`/categories?month=${currentKey.slice(0, 7)}&tab=income`);
      const header = page.locator(".cat-header");
      await expect(nameButton(header)).toHaveAccessibleName(`${monthName(currentKey)} · so far`);
      await header.getByRole("link", { name: "Previous period" }).click();
      await expect(page).toHaveURL(new RegExp(`month=${monthKey(currentKey, -1).slice(0, 7)}`));
      await expect.poll(() => new URL(page.url()).searchParams.get("tab")).toBe("income");

      await openPanel(page, header);
      const earliestYear = Number(fixture.earliest.slice(0, 4));
      // The panel opens on the previous period's year, which in January is the year before the current one.
      for (let year = Number(monthKey(currentKey, -1).slice(0, 4)); year > earliestYear; year -= 1) {
        await periodPanel(page).getByRole("button", { name: "Previous year" }).click();
      }
      await periodPanel(page).getByRole("button", { name: tileLabel(fixture.earliest) }).click();
      await expect(page).toHaveURL(new RegExp(`month=${fixture.earliest.slice(0, 7)}$`));
      await expect.poll(() => new URL(page.url()).searchParams.get("tab")).toBe("income");
      await expect(nameButton(header)).toHaveAccessibleName(monthName(fixture.earliest));
      await expect(header.getByRole("button", { name: "Previous period" })).toBeDisabled();
    });
  }

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`Transactions: All dates, a picked period, the kept filters and a custom range at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const currentKey = fixture.currentMonth;
      await page.goto("/transactions");
      await expect(nameButton(page)).toHaveAccessibleName("All dates");
      await page.goto(`/transactions?kind=expense&period=${currentKey.slice(0, 7)}`);
      await expect(nameButton(page)).toHaveAccessibleName(`${monthName(currentKey)} · so far`);

      // The previous arrow keeps the expense filter, drops the page and the range, and sets the period.
      await page.getByRole("link", { name: "Previous period" }).click();
      await expect(page).toHaveURL(new RegExp(`kind=expense&period=${monthKey(currentKey, -1).slice(0, 7)}$`));
      await expect(nameButton(page)).toHaveAccessibleName(monthName(monthKey(currentKey, -1)));

      // The panel offers All dates; choosing it clears the period.
      await openPanel(page);
      await expect(periodPanel(page).getByRole("button", { name: "All dates", exact: true })).toHaveAttribute("aria-pressed", "false");
      await periodPanel(page).getByRole("button", { name: "All dates", exact: true }).click();
      await expect(page).toHaveURL(/\/transactions\?kind=expense$/);
      await expect(nameButton(page)).toHaveAccessibleName("All dates");

      // A custom From/To range without a period reads Custom dates, and both arrows are disabled.
      await page.goto("/transactions?from=2026-11-01&to=2026-11-15");
      await expect(nameButton(page)).toHaveAccessibleName("Custom dates");
      await expect(page.getByRole("button", { name: "Previous period" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "Next period" })).toBeDisabled();
    });
  }

  for (const [label, viewport] of [["1440", DESKTOP], ["390", PHONE]]) {
    test(`Transactions: the month grid reaches the earliest period by mouse at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const currentKey = fixture.currentMonth;
      await page.goto(`/transactions?period=${currentKey.slice(0, 7)}`);
      await openPanel(page);
      const earliestYear = Number(fixture.earliest.slice(0, 4));
      for (let year = Number(currentKey.slice(0, 4)); year > earliestYear; year -= 1) {
        await periodPanel(page).getByRole("button", { name: "Previous year" }).click();
      }
      await periodPanel(page).getByRole("button", { name: tileLabel(fixture.earliest) }).click();
      await expect(page).toHaveURL(new RegExp(`period=${fixture.earliest.slice(0, 7)}$`));
      await expect(nameButton(page)).toHaveAccessibleName(monthName(fixture.earliest));
    });
  }
});
