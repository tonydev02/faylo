import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";
import { sessionCookie } from "./session.mjs";

// #279: the Daily allowance card in every state of the approved mockup, with the mockup's invented numbers. The local proxy
// answers two reads with fixed values: the current period ends in 2 days (so 3 days are left on any date this runs), and
// the exchange rates. Accounts, budgets and expenses are real rows of this file's own synthetic owner.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const SHOTS = "test-results/daily-allowance";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const APRICOT = "rgb(223, 170, 113)";
const ROSE = "rgb(223, 133, 128)";
const INK = "rgb(241, 243, 242)";
const AMBER = "rgb(226, 210, 163)";
const PERIODS = "/rest/v1/rpc/reporting_periods";
const RATES = "/rest/v1/rpc/get_latest_reporting_fx_rates";
const DONG = ["Dong account", "bank", "VND", "31990000"];
const PLENTY = [["Savings", "bank", "JPY", "620000"], ["Everyday bank", "bank", "JPY", "372000"], ["Wallet", "cash", "JPY", "48000"], DONG];
const LOW = [["Savings", "bank", "JPY", "10000"], ["Everyday bank", "bank", "JPY", "8000"], ["Wallet", "cash", "JPY", "6000"]];
const BELOW = [["Savings", "bank", "JPY", "10000"], ["Everyday bank", "bank", "JPY", "-25000"], ["Wallet", "cash", "JPY", "3000"]];

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

let token;
let period;
let categoryId;

function day(offset = 0) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function api(method, pathName, body, prefer = "return=representation") {
  const response = await fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: prefer },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${pathName} failed: ${response.status} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

async function control(data) {
  const response = await fetch(`${PROXY}/__control`, { method: "POST", body: JSON.stringify({ listTransactions: "ok", ...data }) });
  assert.equal(response.status, 200, "the local proxy accepts the control request");
}

const rateOf = (daysAgo) => [{ base_currency: "VND", rate: "0.0062519537", effective_on: day(-daysAgo), fetched_at: new Date().toISOString() }];

// daysLeft null leaves the owner's real period in place.
function world({ daysLeft = 3, rates = rateOf(0), fail = [] } = {}) {
  const respond = { [RATES]: rates };
  if (daysLeft !== null) respond[PERIODS] = [{ ...period, end_on: day(daysLeft - 1) }];
  return control({ fail, respond });
}

async function setAccounts(rows) {
  await api("DELETE", `/rest/v1/accounts?user_id=eq.${OWNER_ID}`);
  if (rows.length === 0) return;
  await api("POST", "/rest/v1/accounts", rows.map(([name, kind, currency, balance], index) => ({
    user_id: OWNER_ID, name, account_kind: kind, currency_code: currency, opening_balance: balance, opening_as_of: day(-40), include_in_assets: index !== 0,
  })));
}

async function setLimit(limit) {
  await api("DELETE", `/rest/v1/monthly_budgets?user_id=eq.${OWNER_ID}`);
  if (limit !== null) await api("POST", "/rest/v1/monthly_budgets", { user_id: OWNER_ID, period_key: period.period_key, limit_jpy: limit });
}

async function postExpense(amount, currency) {
  const id = await api("POST", "/rest/v1/rpc/post_transaction", {
    p_idempotency_key: randomUUID(), p_transaction_kind: "expense", p_occurred_on: day(), p_amount: amount, p_currency_code: currency, p_category_id: categoryId,
    p_payment_method_id: null, p_entries: [], p_source: "manual", p_merchant: "Sample expense", p_note: null, p_adjustment_reason: null, p_occurred_at: null,
  });
  if (currency === "JPY") {
    // The identity conversion the app records for yen.
    await api("POST", "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", {
      p_transaction_id: id, p_idempotency_key: randomUUID(), p_status: "resolved", p_rate_to_jpy: "1", p_source_kind: "identity", p_provider_code: null,
      p_rate_effective_on: day(), p_fetched_at: null, p_provider_metadata: {}, p_resolution_reason: null, p_cache_rates: [], p_cache_requested_from: null, p_cache_requested_through: null,
    });
    return;
  }
  await api("POST", "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", {
    p_transaction_id: id, p_idempotency_key: randomUUID(), p_status: "unavailable", p_rate_to_jpy: null, p_source_kind: "unresolved", p_provider_code: "frankfurter",
    p_rate_effective_on: null, p_fetched_at: new Date().toISOString(), p_provider_metadata: { fixture: "unavailable_fx" },
    p_resolution_reason: "No synthetic quote was supplied for this fixture.", p_cache_rates: [], p_cache_requested_from: null, p_cache_requested_through: null,
  });
}

const card = (page) => page.getByRole("region", { name: "Daily allowance", exact: true });
const figure = (page) => card(page).getByTestId("daily-allowance-figure");
const warning = (page) => card(page).getByTestId("daily-allowance-warning");
const row = (page, label) => card(page).locator("dl > div").filter({ hasText: label });
const section = (page, id) => page.locator(`section[aria-labelledby="${id}"]`);

async function open(page, query = "") {
  await page.goto(`/${query}`);
  await expect(section(page, "monthly-summary-title")).toBeVisible();
}

async function expectFits(page) {
  const problems = await page.evaluate(() => {
    const found = [];
    const box = document.querySelector('section[aria-labelledby="daily-allowance-title"]');
    const edge = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight);
    for (const element of box.querySelectorAll("*")) {
      if (element.closest(".sr-only") || element.getClientRects().length === 0) continue;
      if (element.getBoundingClientRect().right > edge + 0.5) found.push(`${element.tagName} "${element.textContent.slice(0, 40)}" spills`);
    }
    return found;
  });
  expect(problems).toEqual([]);
}

// The card fits at every width, and pictures for the review against the mockup go to the ignored test-results folder.
async function shots(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: width > 1000 ? 900 : 844 });
    await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map((animation) => animation.finished.catch(() => {}))]));
    await expectFits(page);
    if (width === 1024) continue;
    await page.screenshot({ path: path.join(SHOTS, `${name}-${width}.png`) });
    // Clear of the phone's bottom bar.
    await card(page).evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
    await card(page).screenshot({ path: path.join(SHOTS, `${name}-card-${width}.png`) });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  }
  await page.setViewportSize(DESKTOP);
}

async function expectCard(page, { figure: figureText, color = INK, warning: warningText = null, budget, balance }) {
  await expect(figure(page)).toHaveText(figureText);
  if (color !== null) await expect(figure(page).getByText(/^−?¥/)).toHaveCSS("color", color);
  if (warningText === null) await expect(warning(page)).toHaveCount(0);
  else await expect(warning(page)).toHaveText(warningText);
  await expect(row(page, budget.startsWith("No budget") ? "No budget set" : "Budget left")).toHaveText(budget);
  await expect(row(page, "Available balance")).toHaveText(balance);
}

const USED = " ÷ 3 days, divided by 3 days";

test.beforeAll(async () => {
  assert.ok(PROXY && ["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname), "this file needs the local proxy and local Supabase");
  token = JSON.parse(Buffer.from((await sessionCookie()).value.slice("base64-".length), "base64url").toString("utf8")).access_token;
  [period] = await api("POST", "/rest/v1/rpc/reporting_periods", { p_count: 1 });
  [{ id: categoryId }] = await api("POST", "/rest/v1/categories", { user_id: OWNER_ID, kind: "expense", name: "Groceries" });
});

test.afterAll(() => control({}));

test("without a bank or cash account the card offers to add one", async ({ page }) => {
  await world();
  await open(page);
  await expect(card(page)).toHaveText("Daily allowance3 days leftNo bank or cash account yet. Add an account");
  const link = card(page).getByRole("link");
  await expect(link).toHaveAttribute("href", "/accounts/new");
  expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await shots(page, "noaccount");
});

test("on the first day the whole budget is spread over every day", async ({ page }) => {
  await setAccounts(PLENTY);
  await setLimit(330000);
  await world({ daysLeft: 31 });
  await open(page);
  await expect(card(page)).toContainText("31 days left");
  await expect(figure(page)).toHaveText("¥10,645 a day");
  await shots(page, "firstday");
});

test("the budget left is divided by the days left, next to net worth on desktop and under it on phone", async ({ page }) => {
  await postExpense("280000", "JPY");
  await world();
  await open(page);
  await expect(card(page)).toContainText("3 days left");
  // Savings is left out of net worth and still counts here.
  await expectCard(page, { figure: "¥16,666 a day", budget: `Budget left${USED}¥50,000`, balance: "Available balanceEdit¥1,240,000" });
  // The only control is Edit (#296): one button, no link, no input.
  await expect(card(page).locator("button")).toHaveCount(1);
  await expect(card(page).locator("button")).toHaveText("Edit");
  await expect(card(page).locator("a, input, [tabindex]")).toHaveCount(0);

  const box = (id) => section(page, id).boundingBox();
  const boxes = async () => Promise.all([box("tracked-assets-title"), box("daily-allowance-title"), box("monthly-summary-title"), page.getByRole("region", { name: "Market prices" }).boundingBox()]);
  const bottom = (rect) => Math.round(rect.y + rect.height);
  let [worth, daily, month, market] = await boxes();
  expect(Math.round(daily.y)).toBe(Math.round(worth.y));
  expect(daily.x).toBeGreaterThan(worth.x + worth.width);
  expect(Math.round(month.y)).toBe(bottom(daily) + 16);
  expect(bottom(month)).toBe(bottom(worth));
  expect(Math.round(worth.y)).toBe(bottom(market) + 16);
  // The net worth chart fills the taller row, so the card has no gap: its last row ends at the card's padding.
  const gap = await section(page, "tracked-assets-title").evaluate((element) => {
    const list = [...element.children].filter((child) => child.getClientRects().length > 0 && getComputedStyle(child).position !== "absolute").at(-1);
    return element.getBoundingClientRect().bottom - parseFloat(getComputedStyle(element).paddingBottom) - 1 - list.getBoundingClientRect().bottom;
  });
  expect(Math.abs(gap)).toBeLessThanOrEqual(1);
  // The footer keeps its distance from the allocation row, although the chart takes the spare height.
  const footerGap = await section(page, "tracked-assets-title").evaluate((element) => element.lastElementChild.getBoundingClientRect().top - element.querySelector(":scope > ul").getBoundingClientRect().bottom);
  expect(Math.round(footerGap)).toBeGreaterThanOrEqual(20);
  const chart = page.getByRole("group", { name: /Estimated net worth balance by day/ });
  const drawn = await chart.evaluate((element) => [element.getBoundingClientRect().height, element.querySelector("svg").viewBox.baseVal.height]);
  expect(drawn[0]).toBeGreaterThan(120);
  expect(Math.abs(drawn[0] - drawn[1])).toBeLessThanOrEqual(1);
  // A balance that never changed is drawn in the middle, not on the bottom edge of a tall chart.
  const flat = await chart.evaluate((element) => Number(element.querySelector("circle").getAttribute("cy")) / element.querySelector("svg").viewBox.baseVal.height);
  expect(flat).toBeGreaterThan(0.4);
  expect(flat).toBeLessThan(0.6);

  await page.setViewportSize(PHONE);
  await expect.poll(async () => (await chart.boundingBox()).height).toBe(120);
  [worth, daily, month, market] = await boxes();
  expect(Math.round(daily.y)).toBe(bottom(worth) + 16);
  expect(Math.round(market.y)).toBe(bottom(daily) + 16);
  expect(Math.round(month.y)).toBe(bottom(market) + 16);
  await shots(page, "normal");
});

test("the Categories page shows the same budget left", async ({ page }) => {
  await world();
  const remaining = page.getByRole("region", { name: "Monthly budget summary", exact: true }).locator(".cat-stat").filter({ hasText: "Remaining" });
  await page.goto("/categories");
  await expect(remaining).toContainText("¥50,000");
  // Without an overall budget both read the category budgets.
  await setLimit(null);
  await api("POST", "/rest/v1/category_budgets", { user_id: OWNER_ID, category_id: categoryId, month_start: period.period_key, limit_jpy: 300500 });
  await page.goto("/categories");
  await expect(remaining).toContainText("¥20,500");
  await open(page);
  await expect(row(page, "Budget left")).toHaveText(`Budget left${USED}¥20,500`);
  await api("DELETE", `/rest/v1/category_budgets?user_id=eq.${OWNER_ID}`);
});

test("a stale rate is marked beside the balance", async ({ page }) => {
  await setLimit(330000);
  await world({ rates: rateOf(11) });
  await open(page);
  const text = new RegExp(`^Available balanceEdit¥1,240,000VND [A-Z][a-z]{2} \\d{1,2}(, \\d{4})? \\(stale rate\\)$`);
  await expectCard(page, { figure: "¥16,666 a day", budget: `Budget left${USED}¥50,000`, balance: text });
  await expect(row(page, "Available balance").locator("dd").last()).toHaveCSS("color", AMBER);
  await shots(page, "stale");
});

test("over budget is rose and says by how much; a ¥0 budget is a budget", async ({ page }) => {
  await setLimit(265000);
  await world();
  await open(page);
  await expectCard(page, { figure: "−¥5,000 a day", color: ROSE, warning: "Over budget by ¥15,000", budget: `Budget left${USED}−¥15,000`, balance: "Available balanceEdit¥1,240,000" });
  await expect(warning(page).locator('svg[aria-hidden="true"]')).toBeVisible();
  await shots(page, "over");
  await setLimit(0);
  await open(page);
  await expectCard(page, { figure: "−¥93,334 a day", color: ROSE, warning: "Over budget by ¥280,000", budget: `Budget left${USED}−¥280,000`, balance: "Available balanceEdit¥1,240,000" });
  await shots(page, "zerobudget");
});

test("without a budget the balance is divided and a link sets a budget", async ({ page }) => {
  await setLimit(null);
  await world();
  await open(page);
  await expectCard(page, { figure: "¥413,333 a day", budget: "No budget setSet a budget", balance: `Available balance${USED}Edit¥1,240,000` });
  const link = card(page).getByRole("link", { name: "Set a budget" });
  await expect(link).toHaveAttribute("href", `/categories?month=${period.period_key.slice(0, 7)}&selected=monthly`);
  expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await shots(page, "nobudget");
  await waitForHydration(link);
  await link.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("an account without a rate: a plain figure when the rest covers the budget left", async ({ page }) => {
  await setLimit(330000);
  await world({ rates: [] });
  await open(page);
  await expectCard(page, { figure: "¥16,666 a day", budget: `Budget left${USED}¥50,000`, balance: "Available balanceEditAt least ¥1,040,000Excludes ₫31,990,000 · rate missing" });
  await shots(page, "account-exact");
});

test("an account without a rate: at least, when the rest does not cover it", async ({ page }) => {
  await setAccounts([...LOW, DONG]);
  await world({ rates: [] });
  await open(page);
  await expectCard(page, { figure: "At least ¥8,000 a day", budget: "Budget left¥50,000", balance: `Available balance${USED}EditAt least ¥24,000Excludes ₫31,990,000 · rate missing` });
  await shots(page, "account-atleast");
});

test("nothing can be claimed without a budget or a rate", async ({ page }) => {
  await setAccounts([DONG]);
  await setLimit(null);
  await world({ rates: [] });
  await open(page);
  await expectCard(page, { figure: "Rate missing", color: null, budget: "No budget setSet a budget", balance: "Available balanceEditRate missingExcludes ₫31,990,000 · rate missing" });
  await shots(page, "unknown");
});

test("a balance below the budget left is divided instead, in apricot; hidden amounts keep the words", async ({ page }) => {
  await setAccounts(LOW);
  await setLimit(330000);
  await world();
  await open(page);
  const text = "Balance is less than budget left, based on recorded balances";
  await expectCard(page, { figure: "¥8,000 a day", color: APRICOT, warning: text, budget: "Budget left¥50,000", balance: `Available balance${USED}Edit¥24,000` });
  await expect(warning(page)).toHaveCSS("color", APRICOT);
  await shots(page, "balance");

  const toggle = section(page, "tracked-assets-title").getByRole("button", { name: "Hide amounts" });
  await waitForHydration(toggle);
  await toggle.click();
  await expect(figure(page)).toHaveText("••••Amount hidden a day");
  await expect(warning(page)).toHaveText(text);
  expect(await card(page).innerText()).not.toMatch(/[¥₫$]\s?\d/);
  await page.reload();
  await expect(figure(page)).toHaveText("••••Amount hidden a day");
  await shots(page, "hidden");
});

test("a balance below zero is rose, also together with an overspent budget", async ({ page }) => {
  await setAccounts(BELOW);
  await world();
  await open(page);
  await expectCard(page, { figure: "−¥4,000 a day", color: ROSE, warning: "Balance is below zero, based on recorded balances", budget: "Budget left¥50,000", balance: `Available balance${USED}Edit−¥12,000` });
  await shots(page, "belowzero");
  await setLimit(265000);
  await open(page);
  await expectCard(page, { figure: "−¥5,000 a day", color: ROSE, warning: "Over budget by ¥15,000, and balance is below zero", budget: `Budget left${USED}−¥15,000`, balance: "Available balanceEdit−¥12,000" });
  await shots(page, "both");
});

test("on the last day the figure is everything left, for today", async ({ page }) => {
  await setAccounts(PLENTY);
  await setLimit(330000);
  await world({ daysLeft: 1 });
  await open(page);
  await expect(card(page)).toContainText("1 day left");
  await expectCard(page, { figure: "¥50,000 for today", budget: "Budget left¥50,000", balance: "Available balanceEdit¥1,240,000" });
  await shots(page, "lastday");
});

test("the days left follow the owner's real period", async ({ page }) => {
  await world({ daysLeft: null });
  await open(page);
  const days = Math.round((Date.parse(period.end_on) - Date.parse(day())) / 86_400_000) + 1;
  await expect(card(page)).toContainText(`${days} ${days === 1 ? "day" : "days"} left`);
  await expect(figure(page)).toHaveText(`¥${Math.floor(50000 / days).toLocaleString("en-US")} ${days === 1 ? "for today" : "a day"}`);
});

test("a past period has no card and the first row is as before", async ({ page }) => {
  await world();
  const previous = new Date(`${period.period_key}T00:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  await open(page, `?month=${previous.toISOString().slice(0, 7)}`);
  await expect(card(page)).toHaveCount(0);
  const [worth, month] = await Promise.all(["tracked-assets-title", "monthly-summary-title"].map((id) => section(page, id).boundingBox()));
  expect(Math.round(worth.y)).toBe(Math.round(month.y));
  expect(Math.round(worth.height)).toBe(Math.round(month.height));
});

test("a budget that cannot be read breaks only this card", async ({ page }) => {
  await world({ fail: ["/rest/v1/rpc/budgets_in_effect"] });
  await open(page);
  await expect(card(page).getByRole("alert")).toHaveText("Daily allowance is unavailable. Try reloading the Dashboard.");
  await expect(card(page)).not.toContainText("¥");
  await expect(section(page, "tracked-assets-title").getByTestId("tracked-assets-total")).toHaveText("¥620,000");
  await expect(section(page, "monthly-summary-title")).toContainText("280,000");
  await expect(section(page, "budget-progress-title")).toBeVisible();
  await shots(page, "failed");
  await world();
  await page.reload();
  await expect(figure(page)).toHaveText("¥16,666 a day");
});

test("very long amounts fit", async ({ page }) => {
  await postExpense("128500000", "JPY");
  await world();
  await open(page);
  await expect(warning(page)).toHaveText("Over budget by ¥128,450,000");
  await expect(figure(page)).toHaveText("−¥42,816,667 a day");
  await shots(page, "long");
});

test("an expense without a rate makes the figure an upper limit", async ({ page }) => {
  await setLimit(128830000);
  await postExpense("46.80", "USD");
  await world();
  await open(page);
  const budget = (amount) => `Budget left${USED}At most ${amount}1 expense not counted · rate missing`;
  await expectCard(page, { figure: "At most ¥16,666 a day", budget: budget("¥50,000"), balance: "Available balanceEdit¥1,240,000" });
  await shots(page, "spend-atmost");
  await setLimit(128765000);
  await open(page);
  await expectCard(page, { figure: "At most −¥5,000 a day", color: ROSE, warning: "Over budget by at least ¥15,000", budget: budget("−¥15,000"), balance: "Available balanceEdit¥1,240,000" });
  await shots(page, "spend-over");
});
