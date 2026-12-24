import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// #135: the Accounts list redesign (mockup artifacts/accounts/Accounts.html) at 1440×900 and 390×844, plus 768 and 320 for the
// default state. One serial flow over one synthetic fixture (local Supabase only): empty, default, notes, hidden amounts,
// a missing rate, a stale rate, a stale value, Include in net worth, then layout, contrast, keyboard and console checks.
// Every expected amount is computed here from the fixture numbers, never copied from the screen.

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "135-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const NARROW = { width: 320, height: 640 };
const CURRENCY_TEXT = /[¥$₫€]\s?\d/;

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

const state = {};
const consoleProblems = [];

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

// "Dec 15, 2026" as the list writes an as-of or value date, and "Dec 15" for a price or a stale note.
function longDate(isoDate) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" }).format(new Date(`${isoDate}T00:00:00Z`));
}

function shortDate(isoDate) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${isoDate}T00:00:00Z`));
}

function yen(amount) {
  return `¥${Math.round(amount).toLocaleString("en-US")}`;
}

async function authorised() {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0);
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function api(request, method, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  assert.ok(response.ok(), `${method} ${pathName} failed: ${response.status()} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// The insert grant covers the name, kind, currency, opening balance and date, and include_in_assets; status is set by an update.
async function insertAccount(request, token, { status, ...row }) {
  const [created] = await api(request, "POST", "/rest/v1/accounts", token, [{ user_id: OWNER_ID, include_in_assets: true, ...row }]);
  if (status) await api(request, "PATCH", `/rest/v1/accounts?id=eq.${created.id}`, token, { status });
  return created.id;
}

// Valuations and gold entries are written by their owner RPCs, as the app writes them.
function recordValuation(request, token, accountId, valuedOn, value) {
  return api(request, "POST", "/rest/v1/rpc/record_investment_valuation", token, { p_account_id: accountId, p_valued_on: valuedOn, p_value: String(value) });
}

function recordGold(request, token, accountId, entry) {
  return api(request, "POST", "/rest/v1/rpc/record_gold_entry", token, {
    p_account_id: accountId,
    p_kind: entry.kind,
    p_occurred_on: entry.occurredOn,
    p_grams: entry.grams === undefined ? null : String(entry.grams),
    p_price_per_gram: entry.pricePerGram === undefined ? null : String(entry.pricePerGram),
    p_total_paid: entry.totalPaid === undefined ? null : String(entry.totalPaid),
  });
}

// The Accounts list at the given viewport, once hydrated (the amount toggle and the notes box are client parts).
async function openList(page, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto("/accounts");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 1 })).toBeVisible();
}

function listRegion(page) {
  return page.getByRole("region", { name: "Accounts", exact: true });
}

function netWorthRegion(page) {
  return page.getByRole("region", { name: "Estimated net worth", exact: true });
}

function rowLink(page, name) {
  return listRegion(page).getByRole("link", { name: new RegExp(`^${name}\\b`) });
}

function group(page, title) {
  return listRegion(page).locator("section").filter({ has: page.getByRole("heading", { name: new RegExp(`^${title}`) }) });
}

async function saveShot(page, name, viewport = DESKTOP) {
  await mkdir(SHOTS, { recursive: true });
  // Earlier clicks in the flow scroll the list; each state is shot from its top, as the mockup shows it.
  await page.evaluate(() => document.querySelector("[data-master-list-scroll]")?.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

async function noAmountDigitsVisible(page) {
  const text = await listRegion(page).innerText();
  assert.equal(CURRENCY_TEXT.test(text), false, `an amount is visible while hidden: ${text.match(CURRENCY_TEXT)?.[0]}`);
  assert.ok(text.includes("••••"), "hidden amounts show bullets");
}

// Every test gets its own page, so the console and page-error listeners are attached to each one.
test.beforeEach(({ page }) => {
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") consoleProblems.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => consoleProblems.push(`pageerror: ${error.message}`));
});

test("with no accounts the list shows the net worth card as a dash and the empty state", async ({ page, request }) => {
  const token = await authorised();
  const existing = await api(request, "GET", "/rest/v1/accounts?select=id", token);
  test.skip(existing.length > 0, "the flow needs an owner with no accounts at its start (run after a database reset)");
  await openList(page);
  await expect(page.getByRole("heading", { name: "No accounts yet" })).toBeVisible();
  await expect(netWorthRegion(page)).toContainText("—");
  await expect(netWorthRegion(page).getByRole("button", { name: "Net worth notes" })).toHaveCount(0);
  await expect(netWorthRegion(page)).not.toContainText("accounts counted");
  await saveShot(page, "empty", DESKTOP);
  await openList(page, PHONE);
  await expect(page.getByRole("heading", { name: "No accounts yet" })).toBeVisible();
  await saveShot(page, "empty", PHONE);
  await openList(page, DESKTOP);
});

test("the default fixture: total, groups, subtotals, rows, the gold row, the excluded row and the archived group", async ({ page, request }) => {
  const token = await authorised();
  const today = tokyoDate();
  const opened = tokyoDate(-120);
  const everyday = await insertAccount(request, token, { name: "Everyday", account_kind: "bank", currency_code: "JPY", opening_balance: "842310", opening_as_of: opened });
  const savings = await insertAccount(request, token, { name: "Savings", account_kind: "bank", currency_code: "JPY", opening_balance: "2500000", opening_as_of: opened });
  const vietnam = await insertAccount(request, token, { name: "Vietnam bank", account_kind: "bank", currency_code: "VND", opening_balance: "12000000", opening_as_of: opened });
  await insertAccount(request, token, { name: "Wallet", account_kind: "cash", currency_code: "JPY", opening_balance: "18400", opening_as_of: opened });
  const sbi = await insertAccount(request, token, { name: "SBI Securities", account_kind: "investment", currency_code: "JPY", opening_balance: "1000000", opening_as_of: opened });
  await insertAccount(request, token, { name: "Brokerage 2", account_kind: "investment", currency_code: "JPY", opening_balance: "0", opening_as_of: tokyoDate(-20) });
  await insertAccount(request, token, { name: "Joint account", account_kind: "bank", currency_code: "JPY", opening_balance: "350000", opening_as_of: opened, include_in_assets: false });
  await insertAccount(request, token, { name: "Old savings", account_kind: "bank", currency_code: "JPY", opening_balance: "120000", opening_as_of: opened, status: "archived" });
  const gold = await insertAccount(request, token, { name: "Gold 24K", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: tokyoDate(-120) });
  const sbiValuedOn = tokyoDate(-7);
  await recordValuation(request, token, sbi, sbiValuedOn, 1212400);
  const priceOn = tokyoDate(-10);
  await recordGold(request, token, gold, { kind: "starting", occurredOn: tokyoDate(-60), grams: 50, totalPaid: 550000 });
  await recordGold(request, token, gold, { kind: "buy", occurredOn: tokyoDate(-50), grams: 20, totalPaid: 290000 });
  await recordGold(request, token, gold, { kind: "sell", occurredOn: tokyoDate(-40), grams: 10 });
  await recordGold(request, token, gold, { kind: "price", occurredOn: priceOn, pricePerGram: 14850 });
  await api(request, "POST", "/rest/v1/rpc/record_fx_rate_observations", token, {
    p_base_currency: "VND",
    p_requested_from: tokyoDate(-7),
    p_requested_through: today,
    p_fetched_at: new Date().toISOString(),
    p_observations: [{ effective_on: tokyoDate(-1), rate: "0.006", providers: ["frankfurter"] }],
  });
  Object.assign(state, { everyday, savings, vietnam, sbi, gold, priceOn, sbiValuedOn, today });

  // Expected, from the fixture: bank and cash 842,310 + 2,500,000 + 12,000,000 × 0.006 + 18,400; investments 1,212,400 + 60 g × 14,850.
  const vietnamYen = Math.round(12000000 * 0.006);
  const bankTotal = 842310 + 2500000 + vietnamYen + 18400;
  const goldValue = (50 + 20 - 10) * 14850;
  const investmentsTotal = 1212400 + goldValue;
  const total = bankTotal + investmentsTotal;
  Object.assign(state, { bankTotal, investmentsTotal, total, counted: 6 });

  await openList(page);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(total));
  // Counted: Everyday, Savings, Vietnam bank, Wallet, SBI Securities and Gold 24K. Brokerage 2 (no value) and Joint account are not.
  await expect(netWorthRegion(page)).toContainText("6 accounts counted");

  const bank = group(page, "Bank & cash");
  await expect(bank.getByRole("heading", { name: /Bank & cash/ })).toBeVisible();
  await expect(bank).toContainText(yen(bankTotal));
  await expect(bank.locator("li")).toHaveCount(4);
  await expect(rowLink(page, "Everyday")).toContainText(yen(842310));
  await expect(rowLink(page, "Vietnam bank")).toContainText(`≈ ${yen(vietnamYen)}`);
  await expect(rowLink(page, "Vietnam bank")).toContainText(`As of ${longDate(today)}`);

  const investments = group(page, "Investments");
  await expect(investments).toContainText(yen(investmentsTotal));
  await expect(rowLink(page, "SBI Securities")).toContainText(`Value ${longDate(sbiValuedOn)}`);
  await expect(rowLink(page, "Brokerage 2")).toContainText("No value yet");
  await expect(rowLink(page, "Brokerage 2")).toContainText("Ledger balance");
  await expect(rowLink(page, "Gold 24K")).toContainText("Gold · 60 g");
  await expect(rowLink(page, "Gold 24K")).toContainText(yen(goldValue));
  await expect(rowLink(page, "Gold 24K")).toContainText(`Price ${shortDate(priceOn)}`);
  await expect(investments).toContainText("1 no value yet");

  const excluded = group(page, "Other accounts");
  await expect(excluded).toContainText("Not in net worth");
  await expect(excluded.getByRole("button", { name: "Include in net worth" })).toBeVisible();
  await expect(rowLink(page, "Joint account")).toContainText("Not in net worth");
  // The excluded row still shows its own native balance (as the mockup does); it is not in the total.
  await expect(rowLink(page, "Joint account")).toContainText(yen(350000));

  const archived = listRegion(page).locator("details#archived");
  await expect(archived).not.toHaveAttribute("open", "");
  await expect(archived.locator("summary")).toContainText("Archived");
  await expect(archived.locator("summary")).toContainText("Not in net worth");
  await archived.locator("summary").click();
  await expect(rowLink(page, "Old savings")).toContainText("Read-only");
  await archived.locator("summary").click();

  await expect(page.getByRole("button", { name: "Net worth notes" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hide amounts" })).toBeVisible();
  await saveShot(page, "default", DESKTOP);
  await openList(page, PHONE);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(total));
  await saveShot(page, "default", PHONE);
  await openList(page, DESKTOP);
});

test("the ⚠ notes open on hover, on a click, close with Escape, and never shift the total", async ({ page }) => {
  await openList(page);
  const total = netWorthRegion(page).getByTestId("accounts-net-worth-total");
  const before = await total.boundingBox();
  const button = netWorthRegion(page).getByRole("button", { name: "Net worth notes" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.hover();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const boxId = await button.getAttribute("aria-controls");
  const box = page.locator(`[id="${boxId}"]`);
  await expect(box).toContainText("Excludes unpaid card balances.");
  await expect(box).toContainText("Brokerage 2: no value yet, not counted");
  const after = await total.boundingBox();
  assert.deepEqual({ x: after.x, y: after.y }, { x: before.x, y: before.y }, "the total does not move");
  await page.mouse.move(5, 5);
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await saveShot(page, "notes-open", DESKTOP);
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await saveShot(page, "notes-open", DESKTOP);
  await button.click();
  // The button is a native button: the keyboard opens it with Enter.
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
});

test.describe("touch on a phone", () => {
  test.use({ hasTouch: true, viewport: PHONE });

  test("the ⚠ notes open on tap and close on a second tap, with no shift of the total", async ({ page }) => {
    await openList(page, PHONE);
    const total = netWorthRegion(page).getByTestId("accounts-net-worth-total");
    const before = await total.boundingBox();
    const button = netWorthRegion(page).getByRole("button", { name: "Net worth notes" });
    await button.tap();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const after = await total.boundingBox();
    assert.deepEqual({ x: after.x, y: after.y }, { x: before.x, y: before.y }, "the total does not move on phone");
    await saveShot(page, "notes-open", PHONE);
    await button.tap();
    await expect(button).toHaveAttribute("aria-expanded", "false");
  });
});

test("the eye toggle hides every amount on the page and shares the Dashboard setting", async ({ page }) => {
  await openList(page);
  await netWorthRegion(page).getByRole("button", { name: "Hide amounts" }).click();
  await expect(netWorthRegion(page).getByRole("button", { name: "Show amounts" })).toBeVisible();
  await noAmountDigitsVisible(page);
  await saveShot(page, "hidden", DESKTOP);
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" })).toBeVisible();
  await openList(page);
  await expect(netWorthRegion(page).getByRole("button", { name: "Show amounts" })).toBeVisible();
  await noAmountDigitsVisible(page);
  await openList(page, PHONE);
  await noAmountDigitsVisible(page);
  await saveShot(page, "hidden", PHONE);
  await openList(page, DESKTOP);
  await netWorthRegion(page).getByRole("button", { name: "Show amounts" }).click();
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
});

test("a missing rate is excluded, named, and shown as Rate missing; the total does not change", async ({ page, request }) => {
  const token = await authorised();
  await insertAccount(request, token, { name: "Travel cash", account_kind: "cash", currency_code: "USD", opening_balance: "225.32", opening_as_of: tokyoDate(-120) });
  await openList(page);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  await expect(netWorthRegion(page)).toContainText("Excludes $225.32 · rate missing");
  await expect(netWorthRegion(page)).toContainText(`${state.counted} accounts counted`);
  await expect(rowLink(page, "Travel cash")).toContainText("Rate missing");
  await expect(rowLink(page, "Travel cash")).toContainText("Not in total");
  await expect(rowLink(page, "Travel cash")).toContainText("$225.32");
  await expect(group(page, "Bank & cash").locator("li")).toHaveCount(5);
  await saveShot(page, "missing-rate", DESKTOP);
  await openList(page, PHONE);
  await expect(rowLink(page, "Travel cash")).toContainText("Rate missing");
  await saveShot(page, "missing-rate", PHONE);
  await openList(page, DESKTOP);
});

test("a stale rate is still used and marked Stale rate, and the footer names its date", async ({ page, request }) => {
  const token = await authorised();
  const rateOn = tokyoDate(-10);
  await insertAccount(request, token, { name: "Euro savings", account_kind: "bank", currency_code: "EUR", opening_balance: "1000.00", opening_as_of: tokyoDate(-120) });
  await api(request, "POST", "/rest/v1/rpc/record_fx_rate_observations", token, {
    p_base_currency: "EUR",
    p_requested_from: tokyoDate(-17),
    p_requested_through: rateOn,
    p_fetched_at: new Date().toISOString(),
    p_observations: [{ effective_on: rateOn, rate: "170", providers: ["frankfurter"] }],
  });
  state.total += 170000;
  state.bankTotal += 170000;
  state.counted += 1;
  await openList(page);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  await expect(netWorthRegion(page)).toContainText(`${state.counted} accounts counted`);
  await expect(rowLink(page, "Euro savings")).toContainText(yen(170000));
  await expect(rowLink(page, "Euro savings")).toContainText("Stale rate");
  await expect(netWorthRegion(page)).toContainText(`EUR stale rate · ${longDate(rateOn)} (still used)`);
  // Travel cash still has no USD rate, so the exclusion line stays for it; the EUR amount is not excluded.
  await expect(netWorthRegion(page)).not.toContainText("Excludes €");
  await saveShot(page, "stale-rate", DESKTOP);
  await openList(page, PHONE);
  await saveShot(page, "stale-rate", PHONE);
  await openList(page, DESKTOP);
});

test("a value older than 30 days is marked Stale value, still counts, and is named in the notes", async ({ page, request }) => {
  const token = await authorised();
  const staleOn = tokyoDate(-40);
  const oldFundValue = 500000;
  const fund = await insertAccount(request, token, { name: "Old fund", account_kind: "investment", currency_code: "JPY", opening_balance: "0", opening_as_of: tokyoDate(-120) });
  await recordValuation(request, token, fund, staleOn, oldFundValue);
  state.total += oldFundValue;
  state.investmentsTotal += oldFundValue;
  state.counted += 1;
  await openList(page);
  await expect(rowLink(page, "Old fund")).toContainText("Stale value");
  await expect(rowLink(page, "Old fund")).toContainText(yen(oldFundValue));
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  await expect(netWorthRegion(page)).toContainText(`${state.counted} accounts counted`);
  const notes = netWorthRegion(page).getByRole("button", { name: "Net worth notes" });
  await notes.click();
  await expect(page.locator(`[id="${await notes.getAttribute("aria-controls")}"]`)).toContainText(`Old fund: value last updated ${shortDate(staleOn)}`);
  await notes.click();
  await saveShot(page, "stale-value", DESKTOP);
  await openList(page, PHONE);
  await saveShot(page, "stale-value", PHONE);
  await openList(page, DESKTOP);
});

test("Include in net worth on an excluded row updates the total, the groups and the Dashboard", async ({ page }) => {
  await openList(page);
  const joint = rowLink(page, "Joint account");
  await expect(joint).toBeVisible();
  await group(page, "Other accounts").getByRole("button", { name: "Include in net worth" }).click();
  await expect(page).toHaveURL(/notice=included/);
  await expect(page.getByRole("status")).toContainText("Account included in net worth");
  const after = state.total + 350000;
  state.total = after;
  state.bankTotal += 350000;
  state.counted += 1;
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(after));
  await expect(netWorthRegion(page)).toContainText(`${state.counted} accounts counted`);
  await expect(listRegion(page).getByRole("heading", { name: /Other accounts/ })).toHaveCount(0);
  await expect(group(page, "Bank & cash")).toContainText(yen(state.bankTotal));
  await expect(rowLink(page, "Joint account")).toContainText(yen(350000));
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText(yen(after));
});

test("the layout holds at 768, 390 and 320: no sideways overflow, text 12px or larger, 44px targets, readable contrast", async ({ page }) => {
  for (const viewport of [TABLET, PHONE, NARROW]) {
    await openList(page, viewport);
    const report = await page.evaluate(() => {
      const root = document.querySelector(".account-workspace-list");
      if (!root) return { missing: true };
      const scroller = document.querySelector("[data-master-list-scroll]");
      const overflowX = document.documentElement.scrollWidth > document.documentElement.clientWidth || (scroller && scroller.scrollWidth > scroller.clientWidth + 1);
      const parse = (value) => value.match(/[\d.]+/g).map(Number);
      const luminance = ([r, g, b]) => [r, g, b].map((channel) => {
        const c = channel / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
      const contrast = (a, b) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const backgroundOf = (element) => {
        for (let node = element; node; node = node.parentElement) {
          const [r, g, b, a = 1] = parse(getComputedStyle(node).backgroundColor);
          if (a > 0.5 && node !== document.body) return [r, g, b];
        }
        return [11, 11, 12];
      };
      const small = [];
      const lowContrast = [];
      const textNodes = [...root.querySelectorAll("*")].filter((element) => [...element.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim().length > 0));
      for (const element of textNodes) {
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden") continue;
        if (Number.parseFloat(style.fontSize) < 12) small.push(`${element.textContent.trim().slice(0, 40)}: ${style.fontSize}`);
        const [r, g, b] = parse(style.color);
        const ratio = contrast([r, g, b], backgroundOf(element));
        if (ratio < 4.5) lowContrast.push(`${element.textContent.trim().slice(0, 40)}: ${ratio.toFixed(2)}`);
      }
      const targets = [...root.querySelectorAll("a[href], button, summary, input[type=submit]")]
        .filter((element) => element.offsetParent !== null)
        .map((element) => ({ label: (element.getAttribute("aria-label") || element.textContent || "").trim().slice(0, 40), height: element.getBoundingClientRect().height }))
        .filter((target) => target.height < 44);
      return { overflowX: Boolean(overflowX), small, lowContrast, shortTargets: targets };
    });
    assert.equal(report.missing, undefined, "the list is rendered");
    assert.equal(report.overflowX, false, `no sideways overflow at ${viewport.width}`);
    assert.deepEqual(report.small, [], `no text under 12px at ${viewport.width}`);
    assert.deepEqual(report.lowContrast, [], `text contrast at least 4.5:1 at ${viewport.width}`);
    assert.deepEqual(report.shortTargets, [], `touch targets at least 44px at ${viewport.width}`);
    if (viewport.width !== PHONE.width) await saveShot(page, "default", viewport);
  }
  await openList(page, DESKTOP);
});

test("keyboard order goes Add account, the scrolling list, Net worth notes, Hide amounts, then the first account row", async ({ page }) => {
  await openList(page);
  await page.getByRole("link", { name: "Add account", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(page.locator("[data-master-list-scroll]")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(netWorthRegion(page).getByRole("button", { name: "Net worth notes" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(netWorthRegion(page).getByRole("button", { name: "Hide amounts" })).toBeFocused();
  await page.keyboard.press("Tab");
  // The first account row in the list is the first stop after the amount toggle.
  await expect(page.locator("a.account-workspace-row").first()).toBeFocused();
});

test("the flow ran without console errors or warnings on any page", async () => {
  assert.deepEqual(consoleProblems, []);
});
