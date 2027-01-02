import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";
import { sessionCookie } from "./session.mjs";

// #296: the Available balance choice on the Daily allowance card, in the states of the approved mockup (artifacts/daily-allowance)
// with its invented numbers, and the behaviour of the Edit panel. The local proxy answers two reads with fixed values: the
// current period ends in 2 days (so 3 days are left), and the exchange rates (a dong rate, dated today). Accounts, balances,
// budgets, ticks and expenses are real rows of this file's own synthetic owner. Every date is today or an offset from it.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const SHOTS = "test-results/allowance-accounts";
const DESKTOP = { width: 1440, height: 1000 };
const WIDTHS = [[1440, 1000], [390, 844], [320, 700]];
const CARD_SECTION = 'section[aria-labelledby="daily-allowance-title"]';
const USED = " ÷ 3 days, divided by 3 days";
const LIMIT = 330000;
const LONG = "Main bank for salary, rent and household bills";
const LOW = { main: 18000, wallet: 6000 };
const BELOW = { main: -25000, wallet: 3000 };
const WIDE = { main: 128450000, wallet: 48000, travel: 620000, dong: 1284500000 };
// The accounts this file creates once: their first balance, their currency and their name.
const BASE = { main: 372000, wallet: 48000, travel: 620000, dong: 31990000 };
const CURRENCY = { main: "JPY", wallet: "JPY", travel: "JPY", dong: "VND" };
const NAME = { main: "Main bank", wallet: "Wallet", travel: "Travel fund", dong: "Dong account" };
const ALL_FOUR = ["main", "wallet", "travel", "dong"];
const TWO = ["main", "wallet"];

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

let token;
let period;
let categoryId;
let creditCardId;
const ids = {};
// Transactions this file posted for the state in place; voided before the next state is set up.
let temp = [];

const dateIn = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
function day(offset = 0) {
  const date = new Date(`${dateIn("Asia/Tokyo")}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function api(method, pathName, body) {
  const response = await fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${pathName} failed: ${response.status} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// A rate is the yen value of one unit.
function world({ daysLeft = 3, fail = [] } = {}) {
  const rate = { base_currency: "VND", rate: "0.0062519537", effective_on: day(), fetched_at: new Date().toISOString() };
  const respond = {
    "/rest/v1/rpc/get_latest_reporting_fx_rates": [rate],
    "/rest/v1/rpc/reporting_periods": [{ ...period, end_on: day(daysLeft - 1) }],
  };
  return fetch(`${PROXY}/__control`, { method: "POST", body: JSON.stringify({ listTransactions: "ok", fail, respond }) })
    .then((response) => assert.equal(response.status, 200, "the local proxy accepts the control request"));
}

function post(kind, offset, fields = {}) {
  return api("POST", "/rest/v1/rpc/post_transaction", {
    p_idempotency_key: randomUUID(), p_transaction_kind: kind, p_occurred_on: day(offset), p_amount: null, p_currency_code: null, p_category_id: null,
    p_payment_method_id: null, p_entries: [], p_source: "manual", p_merchant: null, p_note: null, p_adjustment_reason: null, p_occurred_at: null, ...fields,
  });
}

// One posted expense. from: a key of NAME (its account is debited), "card" (a credit card purchase), or none (budget only).
async function postLater({ offset, amount, currency = "JPY", from }) {
  const fields = { p_amount: amount, p_currency_code: currency, p_category_id: categoryId, p_merchant: "Sample expense" };
  if (from === "card") fields.p_payment_method_id = creditCardId;
  else if (from) fields.p_entries = [{ account_id: ids[from], amount: `-${amount}`, currency_code: currency }];
  temp.push(await post("expense", offset, fields));
}

// A balance change dated today, so the balance the card reads is the base plus this change.
async function adjust(key, delta) {
  temp.push(await post("balance_adjustment", 0, {
    p_amount: String(delta), p_currency_code: CURRENCY[key], p_adjustment_reason: "Synthetic #296 fixture",
    p_entries: [{ account_id: ids[key], amount: String(delta), currency_code: CURRENCY[key] }],
  }));
}

async function voidTemp() {
  for (const id of temp.splice(0)) await api("POST", "/rest/v1/rpc/void_transaction", { p_transaction_id: id, p_reason: "Synthetic #296 fixture" });
}

async function setLimit(limit) {
  await api("DELETE", `/rest/v1/monthly_budgets?user_id=eq.${OWNER_ID}`);
  if (limit !== null) await api("POST", "/rest/v1/monthly_budgets", { user_id: OWNER_ID, period_key: period.period_key, limit_jpy: limit });
}

// Sets the whole state: balances (changed from the base by adjustments), later expenses, the ticks (keys of NAME, or null for
// All accounts), the overall budget, the period's days left, and the reads that fail. Everything of the last state is voided.
async function arrange({ balances = {}, later = [], ticks = null, limit = LIMIT, daysLeft = 3, long = false, fail = [] } = {}) {
  await voidTemp();
  await api("PATCH", `/rest/v1/accounts?id=eq.${ids.main}`, { name: long ? LONG : NAME.main });
  for (const [key, target] of Object.entries(balances)) {
    const delta = target - BASE[key];
    if (delta !== 0) await adjust(key, delta);
  }
  for (const expense of later) await postLater(expense);
  await api("POST", "/rest/v1/rpc/set_allowance_accounts", { p_account_ids: ticks === null ? null : ticks.map((key) => ids[key]) });
  await setLimit(limit);
  await world({ daysLeft, fail });
}

// Every expense of the day-one and day-two kind is a fixture: one is posted for today (the budget's 280,000 yen spent).
async function expenseToday(amount) {
  const id = await post("expense", 0, { p_amount: amount, p_currency_code: "JPY", p_category_id: categoryId, p_merchant: "Sample expense" });
  await api("POST", "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", {
    p_transaction_id: id, p_idempotency_key: randomUUID(), p_status: "resolved", p_rate_to_jpy: "1", p_source_kind: "identity", p_provider_code: null,
    p_rate_effective_on: day(), p_fetched_at: null, p_provider_metadata: {}, p_resolution_reason: null, p_cache_rates: [], p_cache_requested_from: null, p_cache_requested_through: null,
  });
  return id;
}

const card = (page) => page.getByRole("region", { name: "Daily allowance", exact: true });
const figure = (page) => card(page).getByTestId("daily-allowance-figure");
const warning = (page) => card(page).getByTestId("daily-allowance-warning");
const line = (page) => card(page).getByTestId("daily-allowance-later");
const row = (page, label) => card(page).locator("dl > div").filter({ hasText: label });
const editButton = (page) => card(page).getByRole("button", { name: /^Edit/ });
const panel = (page) => page.getByRole("dialog", { name: "Available balance", exact: true });
const box = (page, name) => panel(page).getByRole("checkbox", { name: new RegExp(`^${name}`) });
const allRadio = (page) => panel(page).getByRole("radio", { name: /^All accounts/ });
const onlyRadio = (page) => panel(page).getByRole("radio", { name: /^Only ticked accounts/ });
const saveButton = (page) => panel(page).getByRole("button", { name: "Save", exact: true });

async function open(page) {
  await page.goto("/");
  await expect(card(page)).toBeVisible();
}

// Hides the amounts the way the owner does (the Net worth toggle), then reloads the Dashboard.
async function hideAmounts(page) {
  const toggle = page.locator('section[aria-labelledby="tracked-assets-title"]').getByRole("button", { name: "Hide amounts" });
  await open(page);
  await waitForHydration(toggle);
  await toggle.click();
  await page.reload();
  await expect(card(page)).toBeVisible();
}

async function openEditor(page) {
  await open(page);
  await waitForHydration(editButton(page));
  await editButton(page).click();
  await expect(panel(page)).toBeVisible();
}

// After a resize: the real font is in, and the shell's padding transition (1440 to phone) has ended.
async function settled(page) {
  await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map((animation) => animation.finished.catch(() => {}))]));
}

// The card's texts: the figure, the warning and the line when they are named, else they are absent; then the two rows.
async function expectCard(page, { figure: figureText, warning: warningText = null, line: lineText = null, budget, balance }) {
  await expect(figure(page)).toHaveText(figureText);
  if (warningText === null) await expect(warning(page)).toHaveCount(0);
  else await expect(warning(page)).toHaveText(warningText);
  if (lineText === null) await expect(line(page)).toHaveCount(0);
  else await expect(line(page)).toHaveText(lineText);
  await expect(row(page, budget.startsWith("No budget") ? "No budget set" : "Budget left")).toHaveText(budget);
  await expect(row(page, "Available balance")).toHaveText(balance);
}

// Nothing in the card spills past its box. The same for the open panel, and its body does not scroll sideways.
async function expectCardFits(page) {
  const problems = await page.evaluate((selector) => {
    const box = document.querySelector(selector);
    const edge = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight);
    return [...box.querySelectorAll("*")]
      .filter((element) => !element.closest(".sr-only") && element.getClientRects().length > 0 && element.getBoundingClientRect().right > edge + 0.5)
      .map((element) => `${element.tagName} "${element.textContent.slice(0, 40)}" spills`);
  }, CARD_SECTION);
  expect(problems).toEqual([]);
}

async function expectPanelFits(page) {
  const problems = await page.evaluate(() => {
    const dialog = document.querySelector("dialog[open]");
    const body = dialog.querySelector(".app-drawer-body");
    const found = [];
    if (body.scrollWidth > body.clientWidth) found.push(`body scrollWidth ${body.scrollWidth} > clientWidth ${body.clientWidth}`);
    const edge = body.getBoundingClientRect().right;
    for (const element of body.querySelectorAll("*")) {
      if (element.getClientRects().length > 0 && element.getBoundingClientRect().right > edge + 0.5) found.push(`${element.tagName} "${element.textContent.slice(0, 40)}" spills`);
    }
    return found;
  });
  expect(problems).toEqual([]);
}

async function expectNoSideScroll(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

// The label and the amount of each row are separate boxes of text: they never overlap (also "At least" and long amounts).
async function expectNoOverlap(page) {
  const problems = await page.evaluate((selector) => {
    const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const boxes = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()];
    };
    const found = [];
    for (const rowElement of document.querySelectorAll(`${selector} dl > div`)) {
      const label = rowElement.querySelector("dt")?.firstChild;
      const amount = rowElement.querySelector(":scope > dd");
      if (!label || label.nodeType !== Node.TEXT_NODE || !amount) continue;
      const labelBoxes = boxes(label);
      const amountBoxes = boxes(amount);
      for (const a of labelBoxes) {
        for (const b of amountBoxes) if (overlap(a, b)) found.push(`"${label.textContent}" overlaps "${amount.textContent}"`);
      }
    }
    return found;
  }, CARD_SECTION);
  expect(problems).toEqual([]);
}

// On a phone (a card under 400px wide) the count, the days and Edit take the second line; on desktop they share the label's line.
async function expectCountLine(page, narrow) {
  const result = await page.evaluate((selector) => {
    const rowElement = [...document.querySelectorAll(`${selector} dl > div`)].find((div) => div.querySelector("dt")?.textContent.includes("Available balance"));
    const dt = rowElement.querySelector("dt");
    const textRect = (text) => {
      const walker = document.createTreeWalker(dt, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.textContent.indexOf(text);
        if (index >= 0) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          return range.getBoundingClientRect();
        }
      }
      return null;
    };
    // The words' own boxes: the Edit button's box is taller than its text, so its box is not compared.
    const label = textRect("Available balance");
    const count = textRect("account");
    const edit = textRect("Edit");
    return { labelTop: label.top, labelBottom: label.bottom, countTop: count.top, editTop: edit.top };
  }, CARD_SECTION);
  if (narrow) {
    expect(result.countTop).toBeGreaterThanOrEqual(result.labelBottom - 1);
    expect(result.editTop).toBeGreaterThanOrEqual(result.labelBottom - 1);
  } else {
    expect(Math.abs(result.countTop - result.labelTop)).toBeLessThanOrEqual(3);
    expect(Math.abs(result.editTop - result.labelTop)).toBeLessThanOrEqual(12);
  }
}

// Layout of the two rows at this width: Edit sits on the label's line when no count is shown, and the Budget left row is one
// line tall. Rows that are not on the card are skipped by counting them, not by catching an error.
async function expectRowLines(page, width) {
  const found = await page.evaluate((selector) => {
    const rows = [...document.querySelectorAll(`${selector} dl > div`)];
    const rowOf = (label) => rows.find((div) => div.querySelector("dt")?.textContent.includes(label));
    const textRect = (root, text) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.textContent.indexOf(text);
        if (index >= 0) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + text.length);
          return range.getBoundingClientRect();
        }
      }
      return null;
    };
    const result = {};
    const available = rowOf("Available balance");
    const availableDt = available?.querySelector("dt");
    if (availableDt && availableDt.querySelector("button") && !availableDt.textContent.includes("account")) {
      result.editOffset = Math.abs(textRect(availableDt, "Edit").top - textRect(availableDt, "Available balance").top);
    }
    const budgetDt = rowOf("Budget left")?.querySelector("dt");
    if (budgetDt) {
      const range = document.createRange();
      range.selectNodeContents(budgetDt);
      const boxes = [...range.getClientRects()];
      result.budgetHeight = Math.max(...boxes.map((box) => box.bottom)) - Math.min(...boxes.map((box) => box.top));
    }
    return result;
  }, CARD_SECTION);
  if (found.editOffset !== undefined) expect(found.editOffset, `${width}px: Edit sits on the label's line`).toBeLessThanOrEqual(12);
  if (found.budgetHeight !== undefined) expect(found.budgetHeight, `${width}px: Budget left row is one line`).toBeLessThanOrEqual(25);
}

// The card at each width, with pictures for the review against the mockup. Below 1000px the card's top is at y=200.
async function shots(page, id, { count = false } = {}) {
  mkdirSync(SHOTS, { recursive: true });
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await settled(page);
    await expectCardFits(page);
    await expectNoOverlap(page);
    await expectNoSideScroll(page);
    await expectRowLines(page, width);
    if (count) await expectCountLine(page, width < 1000);
    if (width < 1000) await page.evaluate((selector) => window.scrollTo(0, document.querySelector(selector).getBoundingClientRect().top + window.scrollY - 200), CARD_SECTION);
    await page.screenshot({ path: path.join(SHOTS, `accounts-${id}-${width}.png`) });
    // Clear of the phone's bottom bar.
    await card(page).evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
    await card(page).screenshot({ path: path.join(SHOTS, `accounts-${id}-card-${width}.png`) });
  }
  await page.setViewportSize(DESKTOP);
}

// The open panel at each width, with its picture. The panel stays open while the window changes size.
async function panelShots(page, id) {
  mkdirSync(SHOTS, { recursive: true });
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await settled(page);
    await expectPanelFits(page);
    await expectNoSideScroll(page);
    await page.screenshot({ path: path.join(SHOTS, `accounts-${id}-${width}.png`) });
  }
  await page.setViewportSize(DESKTOP);
}

test.beforeAll(async () => {
  assert.ok(PROXY && ["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname), "this file needs the local proxy and local Supabase");
  token = JSON.parse(Buffer.from((await sessionCookie()).value.slice("base64-".length), "base64url").toString("utf8")).access_token;
  [period] = await api("POST", "/rest/v1/rpc/reporting_periods", { p_count: 1 });
  [{ id: categoryId }] = await api("POST", "/rest/v1/categories", { user_id: OWNER_ID, kind: "expense", name: "Groceries" });
  [{ id: creditCardId }] = await api("POST", "/rest/v1/payment_methods", [{ user_id: OWNER_ID, name: "Sample credit card", method_kind: "credit_card", linked_account_id: null }]);
  const created = await api("POST", "/rest/v1/accounts", [
    { user_id: OWNER_ID, name: NAME.main, account_kind: "bank", currency_code: "JPY", opening_balance: String(BASE.main), opening_as_of: day(-40), include_in_assets: true },
    { user_id: OWNER_ID, name: NAME.wallet, account_kind: "cash", currency_code: "JPY", opening_balance: String(BASE.wallet), opening_as_of: day(-40), include_in_assets: true },
    { user_id: OWNER_ID, name: NAME.travel, account_kind: "bank", currency_code: "JPY", opening_balance: String(BASE.travel), opening_as_of: day(-40), include_in_assets: false },
    { user_id: OWNER_ID, name: NAME.dong, account_kind: "bank", currency_code: "VND", opening_balance: String(BASE.dong), opening_as_of: day(-40), include_in_assets: true },
  ]);
  for (const key of ALL_FOUR) ids[key] = created.find((account) => account.name === NAME[key]).id;
  await expenseToday("280000");
  await setLimit(LIMIT);
  await world();
});

test.afterAll(async () => {
  await voidTemp();
  await fetch(`${PROXY}/__control`, { method: "POST", body: "{}" });
});

// ---- The states of the mockup ----

test("all accounts: every row counts, the figure is the budget left over three days", async ({ page }) => {
  await arrange();
  await open(page);
  await expectCard(page, {
    figure: "¥16,666 a day",
    budget: `Budget left${USED}¥50,000`,
    balance: "Available balanceEdit¥1,240,000",
  });
  await shots(page, "all");
});

test("picked: two accounts chosen, the label says how many count", async ({ page }) => {
  await arrange({ ticks: TWO });
  await open(page);
  await expectCard(page, {
    figure: "¥16,666 a day",
    budget: `Budget left${USED}¥50,000`,
    balance: "Available balance · 2 accountsEdit¥420,000",
  });
  await shots(page, "picked", { count: true });
});

test("later-yen: a ¥20,000 bill on day 1 from Main bank is set aside from both rows", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "20000", from: "main" }] });
  await open(page);
  await expectCard(page, {
    figure: "¥10,000 a day",
    line: "Already set aside: ¥20,000 of expenses later this period",
    budget: `Budget left${USED}¥30,000`,
    balance: "Available balanceEdit¥1,220,000",
  });
  await shots(page, "later-yen");
});

test("later-dong: a dong expense is counted at today's rate, and the line says so", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "20000", from: "main" }, { offset: 2, amount: "800000", currency: "VND", from: "dong" }] });
  await open(page);
  // 50,000 − 20,000 − 5,002 = 24,998, and 24,998 ÷ 3 days. The dong account is 31,190,000 ₫ after the bill: ¥194,998.
  await expectCard(page, {
    figure: "¥8,332 a day",
    line: "Already set aside: ¥20,000 and ₫800,000 (at today’s rate) of expenses later this period",
    budget: `Budget left${USED}¥24,998`,
    balance: "Available balanceEdit¥1,214,998",
  });
  await shots(page, "later-dong");
});

test("later-split: a card purchase is named by the part that the balance does not lose", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "14000", from: "main" }, { offset: 2, amount: "6000", from: "card" }] });
  await open(page);
  await expectCard(page, {
    figure: "¥10,000 a day",
    line: "Already set aside: ¥20,000 of expenses later this period, ¥14,000 of it from the available balance",
    budget: `Budget left${USED}¥30,000`,
    balance: "Available balanceEdit¥1,226,000",
  });
  await shots(page, "later-split");
});

test("later-card: a card purchase lowers only the budget left", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "6000", from: "card" }] });
  await open(page);
  await expectCard(page, {
    figure: "¥14,666 a day",
    line: "Already set aside: ¥6,000 of expenses later this period, from the budget only",
    budget: `Budget left${USED}¥44,000`,
    balance: "Available balanceEdit¥1,240,000",
  });
  await shots(page, "later-card");
});

test("apricot: the chosen accounts hold less than the budget left", async ({ page }) => {
  await arrange({ balances: LOW, ticks: TWO });
  await open(page);
  await expectCard(page, {
    figure: "¥8,000 a day",
    warning: "Balance is less than budget left, based on recorded balances",
    budget: "Budget left¥50,000",
    balance: `Available balance · 2 accounts${USED}Edit¥24,000`,
  });
  await shots(page, "apricot", { count: true });
});

test("rose: the chosen accounts are below zero", async ({ page }) => {
  await arrange({ balances: BELOW, ticks: TWO });
  await open(page);
  // −22,000 ÷ 3 days, rounded down.
  await expectCard(page, {
    figure: "−¥7,334 a day",
    warning: "Balance is below zero, based on recorded balances",
    budget: "Budget left¥50,000",
    balance: `Available balance · 2 accounts${USED}Edit−¥22,000`,
  });
  await shots(page, "rose", { count: true });
});

test("rose-later: below zero only after a later bill; the sentence gives the reason", async ({ page }) => {
  await arrange({ balances: LOW, ticks: TWO, later: [{ offset: 1, amount: "30000", from: "main" }] });
  await open(page);
  await expectCard(page, {
    figure: "−¥2,000 a day",
    warning: "Balance is below zero after expenses later this period",
    line: "Already set aside: ¥30,000 of expenses later this period",
    budget: "Budget left¥20,000",
    balance: `Available balance · 2 accounts${USED}Edit−¥6,000`,
  });
  await shots(page, "rose-later", { count: true });
});

test("over-later: over budget only after a later bill", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "62000", from: "main" }] });
  await open(page);
  await expectCard(page, {
    figure: "−¥4,000 a day",
    warning: "Over budget by ¥12,000 after expenses later this period",
    line: "Already set aside: ¥62,000 of expenses later this period",
    budget: `Budget left${USED}−¥12,000`,
    balance: "Available balanceEdit¥1,178,000",
  });
  await shots(page, "over-later");
});

test("failed: the card says it is unavailable, and the rest of the Dashboard stands", async ({ page }) => {
  await arrange({ fail: ["/rest/v1/rpc/budgets_in_effect"] });
  await open(page);
  await expect(card(page).getByRole("alert")).toHaveText("Daily allowance is unavailable. Try reloading the Dashboard.");
  await expect(editButton(page)).toHaveCount(0);
  await expect(page.locator('section[aria-labelledby="tracked-assets-title"]').getByTestId("tracked-assets-total")).toHaveText("¥620,000");
  await expect(page.locator('section[aria-labelledby="monthly-summary-title"]')).toBeVisible();
  await shots(page, "failed");
  await world();
});

test("later-failed: the later expenses could not be read, so both figures are upper limits", async ({ page }) => {
  await arrange({ ticks: TWO, fail: ["/rest/v1/transactions"] });
  await open(page);
  await expectCard(page, {
    figure: "At most ¥16,666 a day",
    line: "Expenses later this period could not be loaded, so none are set aside.",
    budget: `Budget left${USED}At most ¥50,000`,
    balance: "Available balance · 2 accountsEditAt most ¥420,000",
  });
  await shots(page, "later-failed", { count: true });
  await world();
});

test("hidden: amounts are dots and the words stay", async ({ page }) => {
  await arrange({ ticks: TWO, later: [{ offset: 1, amount: "20000", from: "main" }] });
  await hideAmounts(page);
  await expectCard(page, {
    figure: "••••Amount hidden a day",
    line: "Already set aside: ••••Amount hidden of expenses later this period",
    budget: `Budget left${USED}••••Amount hidden`,
    balance: "Available balance · 2 accountsEdit••••Amount hidden",
  });
  expect(await card(page).innerText()).not.toMatch(/[¥₫$]\s?\d/);
  await shots(page, "hidden", { count: true });
  await open(page);
});

test("nobudget: no overall budget, so the balance is divided and a link sets one", async ({ page }) => {
  await arrange({ ticks: TWO, later: [{ offset: 1, amount: "20000", from: "main" }], limit: null });
  await open(page);
  await expectCard(page, {
    figure: "¥133,333 a day",
    line: "Already set aside: ¥20,000 of expenses later this period",
    budget: "No budget setSet a budget",
    balance: `Available balance · 2 accounts${USED}Edit¥400,000`,
  });
  await shots(page, "nobudget", { count: true });
});

test("wide: long names and long amounts fit, and the label never runs into an amount", async ({ page }) => {
  await arrange({
    balances: WIDE,
    ticks: TWO,
    long: true,
    later: [{ offset: 1, amount: "12800000", from: "main" }, { offset: 1, amount: "1284500000", currency: "VND", from: "dong" }, { offset: 2, amount: "1600000", from: "card" }],
  });
  await open(page);
  // 50,000 − 12,800,000 − 8,030,635 − 1,600,000 = −22,380,635, and that ÷ 3 days, rounded down.
  await expectCard(page, {
    figure: "−¥7,460,212 a day",
    warning: "Over budget by ¥22,380,635 after expenses later this period",
    line: "Already set aside: ¥14,400,000 and ₫1,284,500,000 (at today’s rate) of expenses later this period, ¥12,800,000 of it from the available balance",
    budget: `Budget left${USED}−¥22,380,635`,
    balance: "Available balance · 2 accountsEdit¥115,698,000",
  });
  await shots(page, "wide", { count: true });
});

// ---- The panel ----

test("panel, all accounts: every row is ticked and All accounts is chosen", async ({ page }) => {
  await arrange();
  await openEditor(page);
  await expect(allRadio(page)).toBeChecked();
  for (const name of Object.values(NAME)) await expect(box(page, name)).toBeChecked();
  await expect(saveButton(page)).toBeEnabled();
  await panelShots(page, "panel-all");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

test("panel, two ticked: Only ticked accounts is chosen, and the card behind is unchanged until Save", async ({ page }) => {
  await arrange({ ticks: TWO });
  await openEditor(page);
  await expect(onlyRadio(page)).toBeChecked();
  await expect(box(page, NAME.main)).toBeChecked();
  await expect(box(page, NAME.wallet)).toBeChecked();
  await expect(box(page, NAME.travel)).not.toBeChecked();
  await expect(box(page, NAME.dong)).not.toBeChecked();
  await panelShots(page, "panel-picked");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

test("panel, nothing ticked: Save is off and the panel says why", async ({ page }) => {
  await arrange();
  await openEditor(page);
  for (const name of Object.values(NAME)) await box(page, name).uncheck();
  await expect(panel(page).getByRole("status")).toHaveText("Tick at least one account to save.");
  await expect(saveButton(page)).toBeDisabled();
  await panelShots(page, "panel-none");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

test("panel with amounts hidden: only the currency shows, as in the other account lists", async ({ page }) => {
  await arrange({ ticks: TWO });
  await hideAmounts(page);
  await waitForHydration(editButton(page));
  await editButton(page).click();
  await expect(panel(page)).toBeVisible();
  const text = await panel(page).innerText();
  expect(text).not.toMatch(/[¥₫$]\s?\d/);
  expect(text).toContain("JPY");
  expect(text).toContain("VND");
  await panelShots(page, "panel-hidden");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await open(page);
});

test("panel with a long account name and long amounts fits at every width", async ({ page }) => {
  await arrange({ balances: WIDE, ticks: TWO, long: true });
  await openEditor(page);
  await expect(box(page, "Main bank for salary")).toBeChecked();
  await panelShots(page, "panel-long");
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

// A saved choice is refused by the database: the message shows, the ticks stay, the card is unchanged. The next save works.
test("panel, a failed save: the message is focused, the ticks stay, and the next save works", async ({ page }) => {
  await arrange({ ticks: TWO });
  await openEditor(page);
  await world({ fail: ["/rest/v1/rpc/set_allowance_accounts"] });
  await saveButton(page).click();
  const message = panel(page).getByRole("alert");
  await expect(message).toHaveText("Your choice was not saved. Nothing changed on the card. Try again.");
  await expect(message).toBeFocused();
  await expect(box(page, NAME.main)).toBeChecked();
  await expect(box(page, NAME.wallet)).toBeChecked();
  await expect(onlyRadio(page)).toBeChecked();
  await expect(card(page).getByTestId("daily-allowance-figure")).toHaveText("¥16,666 a day");
  await expect(row(page, "Available balance")).toHaveText("Available balance · 2 accountsEdit¥420,000");
  await panelShots(page, "panel-error");
  await world();
  await saveButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(row(page, "Available balance")).toHaveText("Available balance · 2 accountsEdit¥420,000");
  await expect(editButton(page)).toBeFocused();
});

// ---- The panel's behaviour ----

test("Edit is a 44px button that opens the panel; Escape, Cancel, Close and the scrim close it without saving", async ({ page }) => {
  await arrange();
  await open(page);
  const edit = editButton(page);
  await expect(edit).toHaveAttribute("aria-label", "Edit which accounts count in Available balance");
  expect((await edit.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await waitForHydration(edit);
  await edit.click();
  await expect(panel(page)).toBeVisible();
  expect(await panel(page).evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(edit).toBeFocused();

  await edit.click();
  await box(page, NAME.dong).uncheck();
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel(page)).toBeHidden();
  await expect(edit).toBeFocused();

  await edit.click();
  await box(page, NAME.dong).uncheck();
  await panel(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel(page)).toBeHidden();
  await expect(edit).toBeFocused();

  await edit.click();
  await box(page, NAME.dong).uncheck();
  await page.mouse.click(2, 2);
  await expect(panel(page)).toBeHidden();
  await expect(edit).toBeFocused();

  // Nothing was saved, and reopening starts from the saved choice: every row ticked.
  await expect(row(page, "Available balance")).toHaveText("Available balanceEdit¥1,240,000");
  const ticked = await api("GET", `/rest/v1/accounts?select=name&user_id=eq.${OWNER_ID}&counts_in_allowance=eq.true`);
  expect(ticked).toEqual([]);
  await edit.click();
  for (const name of Object.values(NAME)) await expect(box(page, name)).toBeChecked();
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

test("from All accounts: a change moves the choice to Only ticked, All ticks every row again, and nothing ticked blocks Save", async ({ page }) => {
  await arrange();
  await openEditor(page);
  await box(page, NAME.dong).uncheck();
  await expect(onlyRadio(page)).toBeChecked();
  await expect(box(page, NAME.dong)).not.toBeChecked();
  await allRadio(page).check();
  for (const name of Object.values(NAME)) await expect(box(page, name)).toBeChecked();
  for (const name of Object.values(NAME)) await box(page, name).uncheck();
  await expect(panel(page).getByRole("status")).toHaveText("Tick at least one account to save.");
  await expect(saveButton(page)).toBeDisabled();
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

// Tab until the element has focus. The rows are listed in the order the accounts are read, so the count is not fixed.
async function tabTo(page, locator) {
  for (let step = 0; step < 12 && !(await locator.evaluate((element) => element === document.activeElement)); step += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(locator).toBeFocused();
}

test("keyboard only: open with Enter, move with Tab, untick with Space, save", async ({ page }) => {
  await arrange();
  await open(page);
  const edit = editButton(page);
  await waitForHydration(edit);
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: "Available balance" })).toBeFocused();
  await tabTo(page, box(page, NAME.wallet));
  await page.keyboard.press("Space");
  await expect(box(page, NAME.wallet)).not.toBeChecked();
  await expect(onlyRadio(page)).toBeChecked();
  await tabTo(page, saveButton(page));
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeHidden();
  await expect(row(page, "Available balance")).toHaveText("Available balance · 3 accountsEdit¥1,192,000");
  await expect(edit).toBeFocused();
});

test("save two: the panel closes, the label says 2 accounts, the database has those two, and it stays after a reload", async ({ page }) => {
  await arrange();
  await openEditor(page);
  await box(page, NAME.travel).uncheck();
  await box(page, NAME.dong).uncheck();
  await saveButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(row(page, "Available balance")).toHaveText("Available balance · 2 accountsEdit¥420,000");
  const ticked = await api("GET", `/rest/v1/accounts?select=name&user_id=eq.${OWNER_ID}&counts_in_allowance=eq.true&order=name`);
  expect(ticked.map((account) => account.name)).toEqual([NAME.main, NAME.wallet]);
  await open(page);
  await expect(row(page, "Available balance")).toHaveText("Available balance · 2 accountsEdit¥420,000");
});

test("All accounts saves no tick at all", async ({ page }) => {
  await arrange({ ticks: TWO });
  await openEditor(page);
  await allRadio(page).check();
  await saveButton(page).click();
  await expect(panel(page)).toBeHidden();
  const ticked = await api("GET", `/rest/v1/accounts?select=name&user_id=eq.${OWNER_ID}&counts_in_allowance=eq.true`);
  expect(ticked).toEqual([]);
  await open(page);
  await expect(row(page, "Available balance")).toHaveText("Available balanceEdit¥1,240,000");
});

test("a new account counts while All accounts is chosen, and stays out once a choice is saved", async ({ page }) => {
  await arrange();
  await api("POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: "New bank", account_kind: "bank", currency_code: "JPY", opening_balance: "5000", opening_as_of: day(-40), include_in_assets: true }]);
  await open(page);
  await expect(row(page, "Available balance")).toHaveText("Available balanceEdit¥1,245,000");
  await openEditor(page);
  await box(page, "New bank").uncheck();
  await box(page, NAME.travel).uncheck();
  await box(page, NAME.dong).uncheck();
  await saveButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(row(page, "Available balance")).toHaveText("Available balance · 2 accountsEdit¥420,000");
  await api("POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: "Later bank", account_kind: "bank", currency_code: "JPY", opening_balance: "7000", opening_as_of: day(-40), include_in_assets: true }]);
  await open(page);
  await expect(row(page, "Available balance")).toHaveText("Available balance · 2 accountsEdit¥420,000");
  await openEditor(page);
  await expect(box(page, "Later bank")).not.toBeChecked();
  await panel(page).getByRole("button", { name: "Cancel", exact: true }).click();
  for (const name of ["New bank", "Later bank"]) {
    const [account] = await api("GET", `/rest/v1/accounts?select=id&user_id=eq.${OWNER_ID}&name=eq.${encodeURIComponent(name)}`);
    await api("PATCH", `/rest/v1/accounts?id=eq.${account.id}`, { status: "archived" });
  }
});

test("an account archived while the panel is open: the save is refused, then the next save works", async ({ page }) => {
  await arrange();
  const [spare] = await api("POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: "Spare bank", account_kind: "bank", currency_code: "JPY", opening_balance: "0", opening_as_of: day(-40), include_in_assets: true }]);
  await openEditor(page);
  await box(page, NAME.travel).uncheck();
  await box(page, NAME.dong).uncheck();
  await box(page, NAME.wallet).uncheck();
  await expect(box(page, "Spare bank")).toBeChecked();
  await api("PATCH", `/rest/v1/accounts?id=eq.${spare.id}`, { status: "archived" });
  await saveButton(page).click();
  await expect(panel(page).getByRole("alert")).toHaveText("Your choice was not saved. Nothing changed on the card. Try again.");
  // The page refreshes: the archived account is no longer listed, and Main bank is still ticked.
  await expect(box(page, "Spare bank")).toHaveCount(0);
  await expect(box(page, NAME.main)).toBeChecked();
  await saveButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(row(page, "Available balance")).toHaveText("Available balance · 1 accountEdit¥372,000");
  await expect(figure(page)).toHaveText("¥16,666 a day");
});

test("an expense from an account that is not ticked lowers only the budget left", async ({ page }) => {
  await arrange({ ticks: TWO, later: [{ offset: 1, amount: "10000", from: "travel" }] });
  await open(page);
  // 50,000 − 10,000 = 40,000, and 40,000 ÷ 3 days. The balance of the two ticked accounts is not taken from.
  await expectCard(page, {
    figure: "¥13,333 a day",
    line: "Already set aside: ¥10,000 of expenses later this period, from the budget only",
    budget: `Budget left${USED}¥40,000`,
    balance: "Available balance · 2 accountsEdit¥420,000",
  });
});

test("without an overall budget a card purchase is not named, and the balance is unchanged", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "6000", from: "card" }], limit: null });
  await open(page);
  await expectCard(page, {
    figure: "¥413,333 a day",
    budget: "No budget setSet a budget",
    balance: `Available balance${USED}Edit¥1,240,000`,
  });
});

test("without an overall budget, an expense in a category without a budget lowers only the balance", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "20000", from: "main" }], limit: null });
  await open(page);
  // 1,240,000 − 20,000 = 1,220,000, and 1,220,000 ÷ 3 days, rounded down.
  await expectCard(page, {
    figure: "¥406,666 a day",
    line: "Already set aside: ¥20,000 of expenses later this period",
    budget: "No budget setSet a budget",
    balance: `Available balance${USED}Edit¥1,220,000`,
  });
});

test("two days left: only the expense on day 1 counts, the day after is outside", async ({ page }) => {
  await arrange({ daysLeft: 2, later: [{ offset: 1, amount: "10000", from: "main" }, { offset: 2, amount: "7000", from: "main" }] });
  await open(page);
  await expect(card(page)).toContainText("2 days left");
  // 50,000 − 10,000 = 40,000, and 40,000 ÷ 2 days.
  await expectCard(page, {
    figure: "¥20,000 a day",
    line: "Already set aside: ¥10,000 of expenses later this period",
    budget: `Budget left ÷ 2 days, divided by 2 days¥40,000`,
    balance: "Available balanceEdit¥1,230,000",
  });
});

test("one day left: no line, and the figure is everything left, for today", async ({ page }) => {
  await arrange({ daysLeft: 1, later: [{ offset: 1, amount: "10000", from: "main" }] });
  await open(page);
  await expect(card(page)).toContainText("1 day left");
  await expectCard(page, {
    figure: "¥50,000 for today",
    budget: "Budget left¥50,000",
    balance: "Available balanceEdit¥1,240,000",
  });
});

test("when the choice cannot be read the card is unavailable, and the rest of the Dashboard stands", async ({ page }) => {
  await arrange({ ticks: TWO, fail: ["/rest/v1/accounts"] });
  await open(page);
  await expect(card(page).getByRole("alert")).toHaveText("Daily allowance is unavailable. Try reloading the Dashboard.");
  await expect(editButton(page)).toHaveCount(0);
  await expect(page.locator('section[aria-labelledby="tracked-assets-title"]').getByTestId("tracked-assets-total")).toHaveText("¥620,000");
  await world();
  await page.reload();
  await expect(figure(page)).toHaveText("¥16,666 a day");
});

test("Remaining on Categories does not change with a later expense", async ({ page }) => {
  await arrange({ later: [{ offset: 1, amount: "10000", from: "main" }] });
  const remaining = page.getByRole("region", { name: "Monthly budget summary", exact: true }).locator(".cat-stat").filter({ hasText: "Remaining" });
  await page.goto("/categories");
  await expect(remaining).toContainText("¥50,000");
  await open(page);
  await expect(row(page, "Budget left")).toHaveText(`Budget left${USED}¥40,000`);
});

// ---- The archived choices. These run last: they archive Wallet and the extra accounts. ----

test("one of two ticked accounts archived: the count drops and there is no note", async ({ page }) => {
  await arrange();
  const [oldBank] = await api("POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: "Old bank", account_kind: "bank", currency_code: "JPY", opening_balance: "0", opening_as_of: day(-40), include_in_assets: true }]);
  await api("POST", "/rest/v1/rpc/set_allowance_accounts", { p_account_ids: [oldBank.id, ids.wallet] });
  await open(page);
  await expect(row(page, "Available balance")).toHaveText(`Available balance · 2 accounts${USED}Edit¥48,000`);
  await api("PATCH", `/rest/v1/accounts?id=eq.${oldBank.id}`, { status: "archived" });
  await open(page);
  await expectCard(page, {
    figure: "¥16,000 a day",
    warning: "Balance is less than budget left, based on recorded balances",
    budget: "Budget left¥50,000",
    balance: `Available balance · 1 account${USED}Edit¥48,000`,
  });
});

test("every ticked account archived: all accounts count again, with a grey note until Edit and Save", async ({ page }) => {
  await arrange();
  await api("POST", "/rest/v1/rpc/set_allowance_accounts", { p_account_ids: [ids.wallet] });
  await api("PATCH", `/rest/v1/accounts?id=eq.${ids.wallet}`, { status: "archived" });
  await open(page);
  // Wallet is gone, so Main bank, Travel fund and the dong account count: 372,000 + 620,000 + 200,000.
  await expectCard(page, {
    figure: "¥16,666 a day",
    budget: `Budget left${USED}¥50,000`,
    balance: "Available balanceEdit¥1,192,000The accounts you ticked are archived, so all accounts count again.",
  });
  await shots(page, "archived");
  await openEditor(page);
  await allRadio(page).check();
  await saveButton(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(row(page, "Available balance")).toHaveText("Available balanceEdit¥1,192,000");
});
