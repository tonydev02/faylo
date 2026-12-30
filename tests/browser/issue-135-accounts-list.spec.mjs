import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #135: the Accounts list redesign (mockup artifacts/accounts/Accounts.html) at 1440×900 and 390×844, plus 768 and 320 for the
// default state. One serial flow over one synthetic fixture (local Supabase only). Each spec file runs with its own owner
// (tests/browser/run.mjs), so the first test really sees an owner with no accounts. Expected amounts are computed here from
// the fixture numbers, never copied from the screen. The unavailable state is injected through the local failure proxy.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "135-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const NARROW = { width: 320, height: 640 };

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

const state = {};
const consoleProblems = [];

// Every test gets its own page, so the console and page-error listeners are attached to each one.
test.beforeEach(({ page }) => {
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") consoleProblems.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => consoleProblems.push(`pageerror: ${error.message}`));
});

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const today = `${get("year")}-${get("month")}-${get("day")}`;
  const date = new Date(`${today}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

// "Dec 15": the year-less date the list and the notes box use (the mockup's form).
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

async function setFailures(request, paths) {
  const response = await request.post(`${PROXY}/__control`, { data: { fail: paths } });
  assert.ok(response.ok(), "the failure proxy accepts the control request");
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

function notesButton(page) {
  return netWorthRegion(page).getByRole("button", { name: "Net worth notes" });
}

function rowLink(page, name) {
  return listRegion(page).getByRole("link", { name: new RegExp(`^${name}\\b`) });
}

function group(page, title) {
  return listRegion(page).locator("section").filter({ has: page.getByRole("heading", { name: new RegExp(`^${title}`) }) });
}

async function saveShot(page, name, viewport = DESKTOP) {
  await mkdir(SHOTS, { recursive: true });
  // Earlier clicks in the flow scroll the page or the list; each state is shot from its top, as the mockup shows it.
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    document.querySelector("[data-master-list-scroll]")?.scrollTo({ top: 0, behavior: "instant" });
  });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

// Every money string the page exposes: text nodes (scripts and styles excluded), aria-label, title, alt, description and
// input values. A hidden amount is bullets only, so this list is empty while the toggle is off (#135).
async function moneyStringsOnPage(page) {
  return page.evaluate(() => {
    const pattern = /[¥$₫€]\s?\d|\d,\d{3}/;
    const hits = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(node.parentElement?.tagName ?? "")) continue;
      const text = node.textContent ?? "";
      if (pattern.test(text)) hits.push(`text: ${text.trim().slice(0, 80)}`);
    }
    for (const element of document.querySelectorAll("*")) {
      for (const attribute of ["aria-label", "title", "alt", "aria-description"]) {
        const value = element.getAttribute(attribute);
        if (value && pattern.test(value)) hits.push(`${attribute}: ${value.slice(0, 80)}`);
      }
      if (element instanceof HTMLInputElement && pattern.test(element.value)) hits.push(`value: ${element.value.slice(0, 80)}`);
    }
    return hits;
  });
}

// Bounding boxes of the total and the first group, read before and after an action that must not move them.
async function layoutAnchors(page) {
  const total = await netWorthRegion(page).getByTestId("accounts-net-worth-total").boundingBox();
  const firstGroup = await listRegion(page).locator(".account-workspace-group").first().boundingBox();
  return { total, firstGroup };
}

function assertNoShift(before, after, label) {
  for (const key of ["total", "firstGroup"]) {
    assert.ok(Math.abs(before[key].x - after[key].x) <= 0.5 && Math.abs(before[key].y - after[key].y) <= 0.5, `${label}: ${key} did not move`);
  }
}

test("with no accounts the card reads a dash, there is no notes button and no second empty-state button", async ({ page, request }) => {
  const token = await authorised();
  // Each spec file runs with its own owner (tests/browser/run.mjs), so this owner has no accounts: the state is always tested.
  const existing = await api(request, "GET", "/rest/v1/accounts?select=id", token);
  assert.equal(existing.length, 0, "the owner of this spec file starts with no accounts");
  await openList(page);
  await expect(page.getByRole("heading", { name: "No accounts yet" })).toBeVisible();
  await expect(netWorthRegion(page)).toContainText("—");
  await expect(notesButton(page)).toHaveCount(0);
  await expect(netWorthRegion(page)).not.toContainText("accounts counted");
  await expect(listRegion(page).getByRole("link", { name: "Create your first account" })).toHaveCount(0);
  await saveShot(page, "empty", DESKTOP);
  await openList(page, PHONE);
  await expect(page.getByRole("heading", { name: "No accounts yet" })).toBeVisible();
  await saveShot(page, "empty", PHONE);
});

test("the default fixture: total, groups, subtotals, rows, tiles, the gold row, the excluded row and the archived group", async ({ page, request }) => {
  const token = await authorised();
  const today = tokyoDate();
  const opened = tokyoDate(-120);
  const everyday = await insertAccount(request, token, { name: "Everyday", account_kind: "bank", currency_code: "JPY", opening_balance: "842310", opening_as_of: opened });
  await insertAccount(request, token, { name: "Savings", account_kind: "bank", currency_code: "JPY", opening_balance: "2500000", opening_as_of: opened });
  await insertAccount(request, token, { name: "Vietnam bank", account_kind: "bank", currency_code: "VND", opening_balance: "12000000", opening_as_of: opened });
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
  Object.assign(state, { everyday, sbi, gold, priceOn, sbiValuedOn, today });

  // Expected, from the fixture: bank and cash 842,310 + 2,500,000 + 12,000,000 × 0.006 + 18,400; investments 1,212,400 + 60 g × 14,850.
  // Gold is counted (the ticket: Investments, gold included); the mockup's numbers predate that.
  const vietnamYen = Math.round(12000000 * 0.006);
  const bankTotal = 842310 + 2500000 + vietnamYen + 18400;
  const goldValue = (50 + 20 - 10) * 14850;
  const investmentsTotal = 1212400 + goldValue;
  Object.assign(state, { bankTotal, investmentsTotal, total: bankTotal + investmentsTotal, counted: 6 });

  await openList(page);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  // Counted: Everyday, Savings, Vietnam bank, Wallet, SBI Securities and Gold 24K. Brokerage 2 (no value) and Joint account are not.
  await expect(netWorthRegion(page)).toContainText("6 accounts counted");

  const bank = group(page, "Bank & cash");
  await expect(bank.getByRole("heading", { name: /Bank & cash/ })).toBeVisible();
  await expect(bank).toContainText(yen(bankTotal));
  await expect(bank.locator("li")).toHaveCount(4);
  await expect(rowLink(page, "Everyday")).toContainText(yen(842310));
  await expect(rowLink(page, "Vietnam bank")).toContainText(`≈ ${yen(vietnamYen)}`);
  await expect(rowLink(page, "Vietnam bank")).toContainText(`As of ${shortDate(today)}`);
  await expect(rowLink(page, "Vietnam bank")).not.toContainText(/As of [A-Z][a-z]{2} \d{1,2}, \d{4}/);

  // Icons follow the data: bank blue, a non-JPY account the violet globe, cash green (the design system's one fixed tint per icon).
  await expect(rowLink(page, "Everyday").locator(".account-tile")).toHaveAttribute("data-tint", "blue");
  await expect(rowLink(page, "Vietnam bank").locator(".account-tile")).toHaveAttribute("data-tint", "violet");
  await expect(rowLink(page, "Wallet").locator(".account-tile")).toHaveAttribute("data-tint", "green");

  const investments = group(page, "Investments");
  await expect(investments).toContainText(yen(investmentsTotal));
  await expect(rowLink(page, "SBI Securities")).toContainText(`Value ${shortDate(sbiValuedOn)}`);
  await expect(rowLink(page, "SBI Securities").locator(".account-tile")).toHaveAttribute("data-tint", "teal");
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
  await expect(rowLink(page, "Old savings").locator(".account-tile")).toHaveAttribute("data-tint", "neutral");
  await archived.locator("summary").click();

  // No account is selected: the list is the page. No account drawer is open and the page, not a box, scrolls.
  await expect(page.getByRole("dialog")).toBeHidden();
  const listWidth = (await listRegion(page).boundingBox()).width;
  assert.ok(listWidth > 1000, `the list takes the content width at 1440 (was ${listWidth})`);
  const scroll = await page.evaluate(() => {
    const list = document.querySelector("[data-master-list-scroll]");
    window.scrollTo({ top: 0, behavior: "instant" });
    const before = window.scrollY;
    window.scrollTo({ top: 240, behavior: "instant" });
    const frame = document.querySelector(".master-detail-frame");
    const chain = [];
    for (let node = frame; node && chain.length < 8; node = node.parentElement) chain.push(`${node.tagName}.${String(node.className).slice(0, 30)} ov=${getComputedStyle(node).overflowY} h=${getComputedStyle(node).height}`);
    return { pageScrolls: window.scrollY === 240 && before === 0, after: window.scrollY, before, innerScrollBox: list ? list.scrollHeight > list.clientHeight + 1 : true, scrollHeight: document.documentElement.scrollHeight, clientHeight: document.documentElement.clientHeight, chain: chain.join(" | ") };
  });
  assert.equal(scroll.pageScrolls, true, `the page scrolls with no account selected (page ${scroll.scrollHeight}px, viewport ${scroll.clientHeight}px, scrollY ${scroll.before}->${scroll.after}; ${scroll.chain})`);
  assert.equal(scroll.innerScrollBox, false, "no inner scroll box with no account selected");

  await expect(notesButton(page)).toBeVisible();
  await expect(netWorthRegion(page).getByRole("button", { name: "Hide amounts" })).toBeVisible();
  await saveShot(page, "default", DESKTOP);
  await saveShot(page, "excluded", DESKTOP);
  await openList(page, PHONE);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  await saveShot(page, "default", PHONE);
  await saveShot(page, "excluded", PHONE);
  await openList(page, DESKTOP);
});

test("the ⚠ notes box sits under the label, left-aligned, and opening it moves neither the total nor the first group", async ({ page }) => {
  await openList(page);
  const button = notesButton(page);
  const before = await layoutAnchors(page);
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.hover();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const box = page.locator(`[id="${await button.getAttribute("aria-controls")}"]`);
  await expect(box).toContainText("Net worth notes");
  await expect(box).toContainText("Excludes unpaid card balances.");
  await expect(box).toContainText("Brokerage 2: no value yet, not counted");
  const label = await netWorthRegion(page).getByRole("heading", { name: "Estimated net worth" }).boundingBox();
  const boxBox = await box.boundingBox();
  assert.ok(Math.abs(boxBox.x - label.x) <= 1, "the box starts at the label's left edge");
  assert.ok(boxBox.y > label.y + label.height, "the box sits under the label");
  assertNoShift(before, await layoutAnchors(page), "hover");
  await page.mouse.move(5, 5);
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toBeFocused();
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await saveShot(page, "notes-open", DESKTOP);
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "false");
});

test("keyboard focus opens the notes box, Escape closes it and keeps focus, and leaving the button closes it", async ({ page }) => {
  await openList(page);
  const button = notesButton(page);
  await button.focus();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await expect(button).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.focus();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(button).toHaveAttribute("aria-expanded", "false");
});

test("the Dashboard's notes box keeps its place: right-aligned under the card's header row", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const button = page.getByRole("region", { name: "Estimated net worth", exact: true }).getByRole("button", { name: "Net worth notes" });
  await button.hover();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  // The box is positioned against its containing block (right-0 under the header row): its right edge meets that edge.
  const geometry = await page.evaluate((id) => {
    const box = document.getElementById(id);
    const container = box.offsetParent?.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const buttonRect = document.querySelector(`[aria-controls="${id}"]`).getBoundingClientRect();
    return { boxRight: boxRect.right, containerRight: container?.right ?? -1, boxTop: boxRect.top, buttonBottom: buttonRect.bottom };
  }, await button.getAttribute("aria-controls"));
  assert.ok(Math.abs(geometry.boxRight - geometry.containerRight) <= 1, `the Dashboard box keeps its right edge (${JSON.stringify(geometry)})`);
  assert.ok(geometry.boxTop >= geometry.buttonBottom, "the Dashboard box keeps its place under the button");
  await page.mouse.move(5, 5);
});

test("the eye toggle hides every amount on the page, including the inspector, and is shared with the Dashboard", async ({ page }) => {
  await openList(page);
  expect(await moneyStringsOnPage(page), "amounts are visible before the toggle").not.toEqual([]);
  await netWorthRegion(page).getByRole("button", { name: "Hide amounts" }).click();
  await expect(netWorthRegion(page).getByRole("button", { name: "Show amounts" })).toBeVisible();
  assert.deepEqual(await moneyStringsOnPage(page), [], "no money string on the list while hidden");
  await saveShot(page, "hidden", DESKTOP);
  await openList(page, PHONE);
  assert.deepEqual(await moneyStringsOnPage(page), [], "no money string on the phone list while hidden");
  await saveShot(page, "hidden", PHONE);
  // The drawer shows the balance and gain of a selected investment: hidden too.
  await page.setViewportSize(DESKTOP);
  await page.goto(`/accounts?selected=${state.sbi}`);
  await expect(page.getByRole("dialog")).toBeVisible();
  // The drawer has no toggle of its own: the setting is shared, so its amounts render as the hidden marker.
  await expect(page.getByRole("dialog").getByText("Amount hidden").first()).toBeAttached();
  assert.deepEqual(await moneyStringsOnPage(page), [], "no money string in the drawer while hidden");
  // Shared with the Dashboard: hidden here, hidden there; shown there, shown here.
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" })).toBeVisible();
  await waitForHydration(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" }));
  await page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" }).click();
  await openList(page);
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  assert.ok((await moneyStringsOnPage(page)).length > 0, "amounts show again after the Dashboard toggle");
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
  await expect(rowLink(page, "Euro savings")).toContainText(yen(170000));
  await expect(rowLink(page, "Euro savings")).toContainText("Stale rate");
  await expect(netWorthRegion(page)).toContainText(`EUR stale rate · ${shortDate(rateOn)} (still used)`);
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
  await notesButton(page).click();
  await expect(page.locator(`[id="${await notesButton(page).getAttribute("aria-controls")}"]`)).toContainText(`Old fund: value last updated ${shortDate(staleOn)}`);
  await notesButton(page).click();
  await saveShot(page, "stale-value", DESKTOP);
  await openList(page, PHONE);
  await saveShot(page, "stale-value", PHONE);
  await openList(page, DESKTOP);
});

test("Include in net worth on the excluded row updates the total, the groups and the Dashboard", async ({ page }) => {
  await openList(page);
  await expect(rowLink(page, "Joint account")).toBeVisible();
  await group(page, "Other accounts").getByRole("button", { name: "Include in net worth" }).click();
  await expect(page).toHaveURL(/notice=included/);
  await expect(page.getByRole("status")).toContainText("Account included in net worth");
  state.total += 350000;
  state.bankTotal += 350000;
  state.counted += 1;
  await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(state.total));
  await expect(netWorthRegion(page)).toContainText(`${state.counted} accounts counted`);
  await expect(listRegion(page).getByRole("heading", { name: /Other accounts/ })).toHaveCount(0);
  await expect(group(page, "Bank & cash")).toContainText(yen(state.bankTotal));
  await expect(rowLink(page, "Joint account")).toContainText(yen(350000));
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText(yen(state.total));
});

// #135 acceptance: an excluded row's action changes every total, at each viewport, through the existing inclusion setting.
for (const viewport of [DESKTOP, PHONE]) {
  test.describe(`Include in net worth at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test("the action on an excluded row updates the total, the group subtotal, the counts and the group, and sets include_in_assets", async ({ page, request }) => {
      const token = await authorised();
      const value = 77000;
      const accountId = await insertAccount(request, token, {
        name: `Included at ${viewport.width}`,
        account_kind: "bank",
        currency_code: "JPY",
        opening_balance: String(value),
        opening_as_of: tokyoDate(-120),
        include_in_assets: false,
      });
      const before = { total: state.total, bank: state.bankTotal, counted: state.counted };
      await openList(page, viewport);
      await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(before.total));
      await expect(netWorthRegion(page)).toContainText(`${before.counted} accounts counted`);
      await expect(group(page, "Other accounts")).toContainText("1");
      await group(page, "Other accounts").getByRole("button", { name: "Include in net worth" }).click();
      await expect(page).toHaveURL(/notice=included/);
      const after = { total: before.total + value, bank: before.bank + value, counted: before.counted + 1 };
      await expect(netWorthRegion(page).getByTestId("accounts-net-worth-total")).toHaveText(yen(after.total));
      await expect(netWorthRegion(page)).toContainText(`${after.counted} accounts counted`);
      await expect(group(page, "Bank & cash")).toContainText(yen(after.bank));
      await expect(listRegion(page).getByRole("heading", { name: /Other accounts/ })).toHaveCount(0);
      const [row] = await api(request, "GET", `/rest/v1/accounts?id=eq.${accountId}&select=include_in_assets`, token);
      assert.equal(row.include_in_assets, true, "the existing inclusion setting is set");
      state.total = after.total;
      state.bankTotal = after.bank;
      state.counted = after.counted;
    });
  });
}

test("the default state holds at 768, 390 and 320: no sideways overflow, text 12px or larger, 44px targets, readable contrast", async ({ page }) => {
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

test.describe("touch on a phone", () => {
  test.use({ hasTouch: true, viewport: PHONE });

  test("a tap opens the ⚠ notes box and a second tap closes it, with no shift of the total or the first group", async ({ page }) => {
    await openList(page, PHONE);
    const button = notesButton(page);
    const before = await layoutAnchors(page);
    await button.tap();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    assertNoShift(before, await layoutAnchors(page), "tap");
    await saveShot(page, "notes-open", PHONE);
    await button.tap();
    await expect(button).toHaveAttribute("aria-expanded", "false");
  });
});

test("the keyboard reaches Add account, then the notes button, the amount toggle and the first account row, in that order", async ({ page }) => {
  await openList(page);
  await page.getByRole("link", { name: "Add account", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(notesButton(page)).toBeFocused();
  await expect(notesButton(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(netWorthRegion(page).getByRole("button", { name: "Hide amounts" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("a.account-workspace-row").first()).toBeFocused();
});

test("when the balances cannot be read, the card reads Unavailable and the list says so (fault injection)", async ({ page, request }) => {
  assert.ok(PROXY.length > 0, "tests/browser/run.mjs starts the failure proxy for this spec");
  await setFailures(request, ["/rest/v1/rpc/account_balances_as_of"]);
  try {
    await openList(page);
    await expect(page.getByRole("alert").filter({ hasText: "Accounts unavailable" })).toBeVisible();
    await expect(netWorthRegion(page)).toContainText("Unavailable");
    await expect(netWorthRegion(page)).toContainText("Balances could not be loaded.");
    await expect(notesButton(page)).toHaveCount(0);
    await saveShot(page, "unavailable", DESKTOP);
    await openList(page, PHONE);
    await saveShot(page, "unavailable", PHONE);
  } finally {
    await setFailures(request, []);
    await openList(page, DESKTOP);
  }
});

// The computed colour a token resolves to, read from a probe element so it is compared as the browser paints it.
async function tokenColour(page, variable, property) {
  return page.evaluate(([name, prop]) => {
    const probe = document.createElement("span");
    probe.style[prop] = `var(${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe)[prop];
    probe.remove();
    return value;
  }, [variable, property]);
}

test("row tiles and icons take the mockup's tint for each kind, from the computed colours", async ({ page }) => {
  await openList(page);
  const cases = [
    { row: "Everyday", bg: "--color-tint-blue-bg", ink: "--color-tint-blue" },
    { row: "Vietnam bank", bg: "--color-tint-violet-bg", ink: "--color-tint-violet" },
    { row: "Wallet", bg: "--color-tint-green-bg", ink: "--color-tint-green" },
    { row: "SBI Securities", bg: "--color-tint-teal-bg", ink: "--color-tint-teal" },
    { row: "Gold 24K", bg: "--color-chip-neutral", ink: "--color-chip-neutral-ink" },
    { row: "Old savings", bg: "--color-chip-neutral", ink: "--color-chip-neutral-ink", archived: true },
  ];
  for (const { row, bg, ink } of cases) {
    const tile = page.locator("a.account-workspace-row", { hasText: row }).locator(".account-tile");
    const computed = await tile.evaluate((element) => {
      const icon = element.querySelector("svg");
      return { background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color, icon: getComputedStyle(icon).color };
    });
    const expectedBackground = await tokenColour(page, bg, "backgroundColor");
    const expectedInk = await tokenColour(page, ink, "color");
    assert.equal(computed.background, expectedBackground, `${row}: tile background is ${bg}`);
    assert.equal(computed.color, expectedInk, `${row}: tile ink is ${ink}`);
    assert.equal(computed.icon, expectedInk, `${row}: icon takes the tile ink`);
  }
  // The foreign-currency globe is violet, not the neutral grey it was before the violet rule existed.
  assert.notEqual(await tokenColour(page, "--color-tint-violet", "color"), await tokenColour(page, "--color-chip-neutral-ink", "color"));
});

test("the phone gutter is 16px on each side at 390 and 320, and nothing overflows sideways", async ({ page }) => {
  for (const viewport of [PHONE, NARROW]) {
    await openList(page, viewport);
    const card = await netWorthRegion(page).boundingBox();
    const title = await page.getByRole("heading", { name: "Accounts", exact: true, level: 1 }).boundingBox();
    const group = await listRegion(page).locator(".account-workspace-group").first().boundingBox();
    assert.ok(Math.abs(card.x - 16) <= 0.5, `${viewport.width}: card starts 16px from the left (was ${card.x})`);
    assert.ok(Math.abs(card.x + card.width - (viewport.width - 16)) <= 0.5, `${viewport.width}: card ends 16px from the right`);
    assert.ok(Math.abs(title.x - 16) <= 0.5, `${viewport.width}: title starts at the gutter (was ${title.x})`);
    assert.ok(Math.abs(group.x - 16) <= 0.5, `${viewport.width}: first group starts at the gutter (was ${group.x})`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, `${viewport.width}: no horizontal overflow (${overflow}px)`);
  }
  await openList(page, DESKTOP);
});

test("the ⚠ trigger's 44px box clears the Estimated net worth label, on Accounts and on the Dashboard", async ({ page }) => {
  const clears = async (heading, trigger, label) => {
    const h = await heading.boundingBox();
    const t = await trigger.boundingBox();
    assert.ok(t.width >= 44 && t.height >= 44, `${label}: trigger is a 44px target (${t.width}×${t.height})`);
    const intersects = t.x < h.x + h.width && t.x + t.width > h.x && t.y < h.y + h.height && t.y + t.height > h.y;
    assert.equal(intersects, false, `${label}: the trigger box does not intersect the label`);
  };
  await openList(page);
  await clears(netWorthRegion(page).getByRole("heading", { name: "Estimated net worth" }), notesButton(page), "Accounts 1440");
  await openList(page, PHONE);
  await clears(netWorthRegion(page).getByRole("heading", { name: "Estimated net worth" }), notesButton(page), "Accounts 390");
  await openList(page, DESKTOP);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const dashboard = page.getByRole("region", { name: "Estimated net worth", exact: true });
  await clears(dashboard.getByRole("heading", { name: "Estimated net worth" }), dashboard.getByRole("button", { name: "Net worth notes" }), "Dashboard 1440");
});

test("the flow ran without console errors or warnings on any page", async () => {
  assert.deepEqual(consoleProblems, []);
});
