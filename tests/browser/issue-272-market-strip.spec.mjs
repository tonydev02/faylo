import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN } from "./constants.mjs";
import { freshContext } from "./session.mjs";

// #272: the market strip matches the approved mockup in every state. The four price services are answered by
// tests/browser/market-feeds.mjs; nothing here reaches a real one. All values are samples.
const FILE = process.env.FAYLO_BROWSER_MARKET_FILE ?? "";
const SHOTS = "test-results/market-strip";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 844 };
const MINT = "rgb(128, 199, 162)";
const CLAY = "rgb(230, 182, 161)";
const AMBER = "rgb(226, 210, 163)";
const RATE = "api.frankfurter.dev";
const YEN = "public.bitbank.cc";
const DOLLAR = "api.coinbase.com";
const FUND = "developer.am.mufg.jp";

function tokyoDay(daysAgo = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(Date.now() - daysAgo * 86_400_000);
}

function shortDay(day) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

const rate = (value = 159.95, day = tokyoDay()) => JSON.stringify([{ date: day, base: "JPY", quote: "VND", rate: value }]);
const yen = (last = "7886095", open = "7842544", age = 0) => JSON.stringify({ success: 1, data: { last, open, timestamp: Date.now() - age } });
const dollar = (amount = "48383.25") => JSON.stringify({ data: { amount, base: "BTC", currency: "USD" } });
const fund = (nav = 37362, change = "136", percent = "0.37", day = tokyoDay()) => JSON.stringify({ result: { status: 200 }, datasets: [{ association_fund_cd: "0331418A", base_date: day.replaceAll("-", ""), nav, cmp_prev_day: change, percentage_change: percent }] });

// Every host answers as on a normal day unless the test says otherwise; undefined means the service is down.
function prices(over = {}) {
  const answers = { [RATE]: rate(), [YEN]: yen(), [DOLLAR]: dollar(), [FUND]: fund(), ...over };
  writeFileSync(FILE, JSON.stringify({ id: randomUUID(), answers }));
}

const strip = (page) => page.getByRole("region", { name: "Market prices" });
const cell = (page, key) => strip(page).locator(`[data-market="${key}"]`);
const netWorth = (page) => page.locator('section[aria-labelledby="tracked-assets-title"]');
const allowance = (page) => page.locator('section[aria-labelledby="daily-allowance-title"]');
const summary = (page) => page.locator('section[aria-labelledby="monthly-summary-title"]');

// Crossing 1024px moves the page's side offset over 150ms (shell-frame.tsx). Wait for running transitions to end, then measure.
async function resize(page, viewport) {
  await page.setViewportSize(viewport);
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))));
}

async function open(page, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(strip(page)).toHaveCount(1);
  await expect(strip(page)).not.toHaveAttribute("aria-busy", "true");
}

// Nothing in the strip spills, overlaps or widens the page.
async function expectFits(page) {
  const problems = await strip(page).evaluate((element) => {
    const found = [];
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) found.push("the page scrolls sideways");
    for (const box of element.querySelectorAll(".market-cell")) {
      const outer = box.getBoundingClientRect();
      const label = box.querySelector("dt").getBoundingClientRect();
      const value = box.querySelector("dd").getBoundingClientRect();
      if (label.right > outer.right + 0.5 || value.right > outer.right + 0.5) found.push(`${box.dataset.market} spills`);
      if (value.left < label.right - 0.5 && value.top < label.bottom - 0.5) found.push(`${box.dataset.market} overlaps`);
    }
    return found;
  });
  expect(problems).toEqual([]);
}

// Pictures for the review against the mockup, in the ignored test-results folder.
async function shots(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  for (const viewport of [DESKTOP, PHONE, NARROW]) {
    await resize(page, viewport);
    await expectFits(page);
    await strip(page).scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}.png`) });
    await strip(page).screenshot({ path: path.join(SHOTS, `${name}-strip-${viewport.width}.png`) });
  }
}

test.beforeAll(() => {
  expect(FILE, "run.mjs sets the stand-in file").not.toBe("");
});

test("on a normal day the four prices show with their source, date and change", async ({ page }) => {
  prices();
  await open(page);
  const day = shortDay(tokyoDay());
  await expect(cell(page, "exchange-rate").locator("dt")).toHaveText(`1 JPY in VNDFrankfurter ·\u00a0${day}`);
  await expect(cell(page, "exchange-rate").locator("dd")).toHaveText("159.95 VND¥10,000 = ₫1,599,500");
  await expect(cell(page, "bitcoin").locator("dt")).toHaveText(/^Bitcoinbitbank ·\u00a0\d\d:\d\d ·\u00a024h$/);
  await expect(cell(page, "bitcoin").locator("dd")).toHaveText("¥7,886,095+0.55%up 0.55% in 24 hours$48,383 · Coinbase");
  await expect(cell(page, "fund").locator("dt")).toHaveText(`eMAXIS Slim All CountryMUFG AM ·\u00a0${day} ·\u00a01 day`);
  await expect(cell(page, "fund").locator("dd")).toHaveText("¥37,362+0.37%up 0.37% in 1 day+¥136");
  await expect(cell(page, "bitcoin").locator(".market-change")).toHaveCSS("color", MINT);
  await expect(strip(page).locator(".market-value").first()).toHaveCSS("font-variant-numeric", "tabular-nums");
  // Display only.
  await expect(strip(page).locator("a, button, input, [tabindex]")).toHaveCount(0);
  await shots(page, "fresh");
});

test("the strip is above the cards on desktop and below net worth and the daily allowance on phone, and moves nothing else", async ({ page }) => {
  prices();
  await open(page);
  const box = async (locator) => locator.boundingBox();
  let [market, worth, daily, month] = [await box(strip(page)), await box(netWorth(page)), await box(allowance(page)), await box(summary(page))];
  expect(Math.round(market.height)).toBe(70);
  expect(Math.round(worth.y - (market.y + market.height))).toBe(16);
  expect(Math.round(worth.y)).toBe(Math.round(daily.y));
  expect(Math.round(month.y - (daily.y + daily.height))).toBe(16);
  expect(Math.round(market.x)).toBe(Math.round(worth.x));
  expect(Math.round(market.x + market.width)).toBe(Math.round(month.x + month.width));
  await resize(page, PHONE);
  [market, worth, daily, month] = [await box(strip(page)), await box(netWorth(page)), await box(allowance(page)), await box(summary(page))];
  expect(Math.round(market.height)).toBe(190);
  expect(Math.round(daily.y - (worth.y + worth.height))).toBe(16);
  expect(Math.round(market.y - (daily.y + daily.height))).toBe(16);
  expect(Math.round(month.y - (market.y + market.height))).toBe(16);
});

test("falling prices show a minus sign and clay text", async ({ page }) => {
  prices({ [YEN]: yen("7704210", "7886400"), [DOLLAR]: dollar("47262.10"), [FUND]: fund(37048, "-314", "-0.84") });
  await open(page);
  await expect(cell(page, "bitcoin").locator("dd")).toHaveText("¥7,704,210−2.31%down 2.31% in 24 hours$47,262 · Coinbase");
  await expect(cell(page, "fund").locator("dd")).toHaveText("¥37,048−0.84%down 0.84% in 1 day−¥314");
  await expect(cell(page, "bitcoin").locator(".market-change")).toHaveCSS("color", CLAY);
  await shots(page, "falling");
});

for (const [name, host, key, text] of [
  ["out-vnd", RATE, "exchange-rate", "Rate unavailable"],
  ["out-btc-jpy", YEN, "bitcoin", "JPY price unavailable$48,383 · Coinbase"],
  ["out-btc-usd", DOLLAR, "bitcoin", "¥7,886,095+0.55%up 0.55% in 24 hoursUSD price unavailable"],
  ["out-fund", FUND, "fund", "Price unavailable"],
]) {
  test(`one source down (${name}) changes only its own place`, async ({ page }) => {
    prices({ [host]: undefined });
    await open(page);
    await expect(cell(page, key).locator("dd")).toHaveText(text);
    const normal = { "exchange-rate": "159.95 VND", bitcoin: "¥7,886,095", fund: "¥37,362" };
    for (const [other, value] of Object.entries(normal)) {
      if (other !== key) await expect(cell(page, other).locator("dd")).toContainText(value);
    }
    await expect(netWorth(page)).toBeVisible();
    await shots(page, name);
  });
}

test("with every source down or answering nonsense the strip is one line", async ({ page }) => {
  prices({ [RATE]: rate(0), [YEN]: undefined, [DOLLAR]: "<html>", [FUND]: fund(0) });
  await open(page);
  await expect(strip(page)).toHaveText("Market prices are unavailable. Try reloading the Dashboard.");
  await expect(strip(page)).not.toContainText("0.00");
  await shots(page, "out-all");
});

test("the Dashboard shows before the prices arrive, and the strip keeps its size", async ({ page }) => {
  // Warm the page first, so the time limit of the silent services is the only wait.
  prices();
  await open(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const [viewport, height] of [[DESKTOP, 70], [PHONE, 190]]) {
    await page.setViewportSize(viewport);
    prices({ [RATE]: "hang", [YEN]: "hang", [DOLLAR]: "hang", [FUND]: "hang" });
    await page.goto("/", { waitUntil: "commit" });
    const waiting = page.locator('section[aria-label="Market prices"][aria-busy="true"]');
    await expect(waiting).toBeVisible();
    await expect(summary(page)).toBeVisible();
    expect(Math.round((await waiting.boundingBox()).height)).toBe(height);
    await page.screenshot({ path: path.join(SHOTS, `loading-${viewport.width}.png`) });
    await expect(strip(page)).toHaveText("Market prices are unavailable. Try reloading the Dashboard.");
    await expect(waiting).toHaveCount(0);
  }
});

test("on a holiday the fund keeps the date of its last business day", async ({ page }) => {
  prices({ [FUND]: fund(37415, "53", "0.14", tokyoDay(4)) });
  await open(page);
  await expect(cell(page, "fund").locator("dt")).toContainText(shortDay(tokyoDay(4)));
  await expect(strip(page).getByText("Stale", { exact: false })).toHaveCount(0);
  await shots(page, "holiday");
});

test("an old rate and an old fund price say so; an old Bitcoin price is not shown", async ({ page }) => {
  prices({ [RATE]: rate(161.3, tokyoDay(11)), [FUND]: fund(35480, "75", "0.21", tokyoDay(11)) });
  await open(page);
  await expect(cell(page, "exchange-rate").getByText("Stale rate", { exact: true })).toHaveCSS("color", AMBER);
  await expect(cell(page, "exchange-rate").locator("dd")).toContainText("161.30 VND");
  await expect(cell(page, "fund").getByText("Stale price", { exact: true })).toHaveCSS("color", AMBER);
  await shots(page, "stale");
  prices({ [YEN]: yen("7886095", "7842544", 16 * 60_000) });
  await open(page);
  await expect(cell(page, "bitcoin").locator("dd")).toHaveText("JPY price unavailable$48,383 · Coinbase");
});

test("very long numbers fit at every width", async ({ page }) => {
  prices({ [RATE]: rate(1159.95), [YEN]: yen("128450000", "146884000"), [DOLLAR]: dollar("1048383.10"), [FUND]: fund(1137362, "106862", "10.36") });
  await open(page);
  await expect(cell(page, "bitcoin").locator("dd")).toContainText("¥128,450,000−12.55%");
  for (const width of [1920, 1440, 1360, 1280, 1024, 1023, 768, 701, 390, 375, 360, 320]) {
    await resize(page, { width, height: 900 });
    await expectFits(page);
  }
  await shots(page, "long");
});

test("market prices stay visible while amounts are hidden", async ({ page, context }) => {
  prices();
  await context.addCookies([{ name: "faylo_hide_amounts", value: "1", url: APP_ORIGIN }]);
  await open(page);
  await expect(cell(page, "bitcoin").locator("dd")).toContainText("¥7,886,095");
});

test("without scripts the strip shows the prices, or says why it cannot", async ({ browser }) => {
  const context = await freshContext(browser, { javaScriptEnabled: false, viewport: DESKTOP });
  try {
    const page = await context.newPage();
    prices();
    await page.goto("/");
    await expect(cell(page, "bitcoin").locator("dd")).toContainText("¥7,886,095");
    prices({ [YEN]: "hang" });
    await page.goto("/");
    const shown = page.locator('section[aria-label="Market prices"]').filter({ visible: true });
    await expect(shown).toHaveCount(1);
    await expect(shown.getByText("Market prices need JavaScript, which is off in this browser.")).toBeVisible();
    await expect(shown.locator(".market-cells")).toBeHidden();
    await expect(netWorth(page)).toBeVisible();
  } finally {
    await context.close();
  }
});
