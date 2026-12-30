import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN, AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #285: an opening balance or opening date is corrected from Account settings, and the old values stay in its history.
// One serial flow over synthetic fixtures seeded through the REST API (local Supabase only), at 1440×900 and 390×844.
// The refusal test makes one save fail through the local proxy (FAYLO_BROWSER_PROXY_URL). The shots save screenshots
// when FAYLO_285_SHOTS names a folder.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [DESKTOP, PHONE];
const CORRECTION_PATH = "/rest/v1/rpc/correct_account_opening";

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

const state = { accounts: {} };

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

// The page's own wording of a date (formatOpeningDate): "Dec 1, 2026".
function longDate(value) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC", year: "numeric" }).format(new Date(`${value}T00:00:00.000Z`));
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

async function send(request, method, pathName, token, body) {
  return request.fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
}

async function api(request, method, pathName, token, body) {
  const response = await send(request, method, pathName, token, body);
  const text = await response.text();
  assert.ok(response.ok(), `${method} ${pathName} failed: ${response.status()} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

async function insertAccount(request, token, { status, ...row }) {
  const [created] = await api(request, "POST", "/rest/v1/accounts", token, [{ user_id: OWNER_ID, include_in_assets: true, ...row }]);
  if (status) await api(request, "PATCH", `/rest/v1/accounts?id=eq.${created.id}`, token, { status });
  return created.id;
}

// The proxy's failure list. listTransactions stays "ok": the proxy fails it by default.
async function control(data) {
  const response = await fetch(`${PROXY}/__control`, { method: "POST", body: JSON.stringify({ listTransactions: "ok", ...data }) });
  assert.ok(response.ok, "the local proxy accepts its control call");
}

function drawer(page) {
  return page.getByRole("dialog");
}

// Console errors, warnings and page errors of the test (issue-201's rule).
function consoleProblems(page) {
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") problems.push(`${message.type()}: ${message.text()}`);
  });
  return problems;
}

async function maybeShot(page, name, viewport) {
  if (!process.env.FAYLO_285_SHOTS) return;
  await mkdir(process.env.FAYLO_285_SHOTS, { recursive: true });
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  await page.screenshot({ path: path.join(process.env.FAYLO_285_SHOTS, `${name}-${viewport.width}.png`) });
}

// Opens the account's drawer and its Account settings, then the correction form from the link under the facts.
async function openCorrection(page, accountId, { shotEntry = false } = {}) {
  await page.goto(`/accounts?selected=${accountId}`);
  await page.waitForLoadState("networkidle");
  const toggle = drawer(page).getByRole("button", { name: "Account settings", exact: true });
  await waitForHydration(toggle);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const link = drawer(page).getByRole("link", { name: "Correct opening balance", exact: true });
  if (shotEntry) {
    await link.scrollIntoViewIfNeeded();
    await maybeShot(page, "entry", viewportOf(page));
  }
  await link.click();
  const amount = page.locator("#correct-opening-balance");
  await expect(amount).toBeVisible();
  await waitForHydration(amount);
  return amount;
}

function viewportOf(page) {
  const size = page.viewportSize();
  return size?.width === PHONE.width ? PHONE : DESKTOP;
}

// Days left in the calendar month in Tokyo, today included: the default reporting period.
function daysLeftInMonth() {
  const [year, month, day] = tokyoDate(0).split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate() - day + 1;
}

// The whole Dashboard for the two JPY bank balances: the net worth adds the two funds, and the daily allowance (no budget)
// divides the bank balances by the days left. The dollar accounts have no rate, so the allowance is a lower limit.
// Returns the text of the Monthly summary, for a comparison.
async function expectDashboard(page, bankTotal) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const days = daysLeftInMonth();
  const yen = (value) => `¥${value.toLocaleString("en-US")}`;
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText(yen(bankTotal + 2 * 1100000));
  await expect(page.getByTestId("daily-allowance-figure")).toHaveText(`At least ${yen(Math.floor(bankTotal / days))} ${days === 1 ? "for today" : "a day"}`);
  return page.locator('section[aria-labelledby="monthly-summary-title"]').innerText();
}

test("seed: per width a bank with a posted adjustment, a dollar cash account and an investment with a value; a gold and an archived account", async ({ request }) => {
  const token = await authorised();
  const opened = tokyoDate(-30);
  state.token = token;
  state.opened = opened;
  for (const viewport of VIEWPORTS) {
    const main = await insertAccount(request, token, { name: `Main ${viewport.width}`, account_kind: "bank", currency_code: "JPY", opening_balance: "500000", opening_as_of: opened });
    await api(request, "POST", "/rest/v1/rpc/post_transaction", token, {
      p_idempotency_key: randomUUID(),
      p_transaction_kind: "balance_adjustment",
      p_occurred_on: tokyoDate(-20),
      p_amount: "-87700",
      p_currency_code: "JPY",
      p_entries: [{ account_id: main, amount: "-87700", currency_code: "JPY" }],
      p_adjustment_reason: "Synthetic adjustment",
    });
    const travel = await insertAccount(request, token, { name: `Travel ${viewport.width}`, account_kind: "cash", currency_code: "USD", opening_balance: "100.50", opening_as_of: opened });
    const fund = await insertAccount(request, token, { name: `Fund ${viewport.width}`, account_kind: "investment", currency_code: "JPY", opening_balance: "1000000", opening_as_of: opened });
    await api(request, "POST", "/rest/v1/rpc/record_investment_valuation", token, { p_account_id: fund, p_valued_on: tokyoDate(-10), p_value: "1100000" });
    state.accounts[viewport.width] = { main, travel, fund };
  }
  state.gold = await insertAccount(request, token, { name: "Gold bar", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  state.archived = await insertAccount(request, token, { name: "Old wallet", account_kind: "bank", currency_code: "JPY", opening_balance: "1000", opening_as_of: opened, status: "archived" });
});

test("a correction from Account settings is saved with its history and moves today's balance and the Dashboard", async ({ page, request }) => {
  const problems = consoleProblems(page);
  let bankTotal = 2 * (500000 - 87700);
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].main;
    await page.setViewportSize(viewport);
    const summaryBefore = await expectDashboard(page, bankTotal);
    const amount = await openCorrection(page, id, { shotEntry: true });
    const form = page.locator("form.opening-correction-form");
    await expect(amount).toHaveValue("500,000");
    await expect(page.locator("#correct-opening-date")).toHaveValue(state.opened);
    await expect(form.locator(".opening-correction-result")).toHaveText("Today’s balance stays ¥412,300.");
    await maybeShot(page, "form", viewport);

    await amount.fill("480,000");
    await expect(form.locator(".opening-correction-result")).toHaveText("Today’s balance becomes ¥392,300, ¥20,000 lower than now.");
    await expect(form.locator(".opening-correction-note")).toHaveText(`Every balance since ${longDate(state.opened)} moves by the same amount. Income, expenses and budgets do not change.`);
    await page.locator("#correct-opening-reason").fill("Counted the late money twice");
    await maybeShot(page, "amount", viewport);
    if (viewport.width === PHONE.width) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    }

    await page.getByRole("button", { name: "Save correction", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "opening-corrected" && url.searchParams.get("selected") === id);
    await expect(drawer(page).getByRole("status")).toContainText("Opening balance corrected. The old value is kept under Account settings.");
    await expect(drawer(page).getByRole("region", { name: "Current account balance", exact: true })).toContainText("¥392,300");
    const settings = drawer(page).getByRole("region", { name: "Account settings", exact: true });
    const corrections = settings.getByRole("region", { name: "Corrections", exact: true });
    await expect(corrections).toContainText("Opening balance from ¥500,000 to ¥480,000");
    await expect(corrections).toContainText(`${longDate(tokyoDate(0))} · by owner`);
    await expect(corrections).toContainText("Counted the late money twice");
    await corrections.scrollIntoViewIfNeeded();
    await maybeShot(page, "saved", viewport);

    bankTotal -= 500000 - 480000;
    assert.equal(await expectDashboard(page, bankTotal), summaryBefore, "income and expenses do not change");
    const dashboardRow = page.locator("li").filter({ has: page.locator(`a[href="/accounts/${id}"]`) });
    await expect(dashboardRow).toHaveCount(1);
    await expect(dashboardRow).toContainText("¥392,300");

    const history = await api(request, "GET", `/rest/v1/account_opening_corrections?account_id=eq.${id}&select=id`, state.token);
    assert.equal(history.length, 1, "one correction is kept for the account");
  }
  expect(problems).toEqual([]);
});

test("refusals: a date after an entry, an unchanged save and an amount with decimals are refused, and nothing is saved", async ({ page, request }) => {
  const problems = consoleProblems(page);
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].main;
    await page.setViewportSize(viewport);
    const amount = await openCorrection(page, id);
    const form = page.locator("form.opening-correction-form");
    const date = page.locator("#correct-opening-date");

    await date.fill(tokyoDate(-19));
    await page.getByRole("button", { name: "Save correction", exact: true }).click();
    await expect(page.locator("#correct-opening-date-error")).toHaveText(`1 entry is dated before this. Choose ${longDate(tokyoDate(-20))} or earlier.`);
    await expect(date).toBeFocused();
    await expect(form.locator(".opening-correction-result")).toHaveCount(0);
    await maybeShot(page, "date-refused", viewport);

    await date.fill(tokyoDate(-20));
    await expect(page.locator("#correct-opening-date-error")).toHaveCount(0);
    await expect(form.locator(".opening-correction-result")).toBeVisible();

    await date.fill(state.opened);
    await page.getByRole("button", { name: "Save correction", exact: true }).click();
    await expect(page.locator("#correct-opening-balance-error")).toHaveText("Change the amount or the date first.");

    await amount.fill("480000.5");
    await page.getByRole("button", { name: "Save correction", exact: true }).click();
    await expect(page.locator("#correct-opening-balance-error")).toHaveText("JPY amounts must be whole numbers.");

    const history = await api(request, "GET", `/rest/v1/account_opening_corrections?account_id=eq.${id}&select=id`, state.token);
    assert.equal(history.length, 1, "no refusal wrote a history row");
  }
  expect(problems).toEqual([]);
});

test("a failed save keeps the typed values and says that nothing was changed", async ({ page }) => {
  assert.ok(PROXY, "this file needs the local proxy");
  const problems = consoleProblems(page);
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].travel;
    await page.setViewportSize(viewport);
    await control({ fail: [CORRECTION_PATH] });
    const amount = await openCorrection(page, id);
    await amount.fill("90");
    await page.getByRole("button", { name: "Save correction", exact: true }).click();
    await expect(page.locator("form.opening-correction-form [data-refusal-message]")).toHaveText("The correction could not be saved. Nothing was changed. Try again.");
    await expect(amount).toHaveValue("90");
    await maybeShot(page, "error", viewport);
    await control({ fail: [] });
  }
  expect(problems).toEqual([]);
});

test("dollars keep their two decimals in the result line", async ({ page }) => {
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].travel;
    await page.setViewportSize(viewport);
    const amount = await openCorrection(page, id);
    await expect(amount).toHaveValue("100.50");
    await amount.fill("100.4");
    await expect(page.locator("form.opening-correction-form .opening-correction-result")).toHaveText("Today’s balance becomes $100.40, $0.10 lower than now.");
  }
});

test("an investment keeps its value: the note names the typed value, then the value and the history after the save", async ({ page }) => {
  const problems = consoleProblems(page);
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].fund;
    await page.setViewportSize(viewport);
    const amount = await openCorrection(page, id);
    const form = page.locator("form.opening-correction-form");
    const note = form.locator(".opening-correction-warning");
    await expect(note.locator("p")).toHaveText(`This does not change the account’s value. It comes from the ¥1,100,000 you typed for ${longDate(tokyoDate(-10))}, plus later transfers and adjustments.`);
    await expect(note.getByRole("link", { name: "Was that amount wrong? Change it", exact: true })).toBeVisible();
    await expect(form.locator(".opening-correction-intro")).toHaveCount(0);
    await amount.fill("900,000");
    await expect(form.locator(".opening-correction-result")).toHaveCount(0);
    await maybeShot(page, "investment", viewport);

    await page.getByRole("button", { name: "Save correction", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "opening-corrected" && url.searchParams.get("selected") === id);
    await expect(drawer(page).getByRole("region", { name: "Current account value", exact: true })).toContainText("¥1,100,000");
    const corrections = drawer(page).getByRole("region", { name: "Account settings", exact: true }).getByRole("region", { name: "Corrections", exact: true });
    await expect(corrections).toContainText("Opening balance from ¥1,000,000 to ¥900,000");
  }
  expect(problems).toEqual([]);
});

test("the note hides the typed amount while amounts are hidden (#285)", async ({ page }) => {
  // Runs before the link test changes the fund's value, so the typed value is still the one the note would name.
  await page.context().addCookies([{ name: "faylo_hide_amounts", value: "1", url: APP_ORIGIN }]);
  await openCorrection(page, state.accounts[DESKTOP.width].fund);
  const note = page.locator("form.opening-correction-form .opening-correction-warning p");
  await expect(note).toContainText("Amount hidden");
  await expect(note).not.toContainText("1,100,000");
});

test("gold and archived accounts have no correction link, and the correction address shows the normal drawer", async ({ page }) => {
  for (const id of [state.gold, state.archived]) {
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      await page.goto(`/accounts?selected=${id}`);
      await page.waitForLoadState("networkidle");
      const toggle = drawer(page).getByRole("button", { name: "Account settings", exact: true });
      await waitForHydration(toggle);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(drawer(page).getByRole("link", { name: "Correct opening balance", exact: true })).toHaveCount(0);

      await page.goto(`/accounts?selected=${id}&correct=1`);
      await page.waitForLoadState("networkidle");
      await expect(drawer(page).getByRole("region", { name: "Account settings", exact: true })).toBeVisible();
      await expect(page.locator("#correct-opening-balance")).toHaveCount(0);
    }
  }
});

test("the database refuses a direct change of the opening, and a history row written by the owner (PostgREST)", async ({ request }) => {
  const token = await authorised();
  const id = state.accounts[DESKTOP.width].main;
  const writes = [
    ["PATCH", `/rest/v1/accounts?id=eq.${id}`, { opening_balance: 1 }],
    ["PATCH", `/rest/v1/accounts?id=eq.${id}`, { opening_as_of: tokyoDate(-25) }],
    ["POST", "/rest/v1/account_opening_corrections", {
      user_id: OWNER_ID, account_id: id, currency_code: "JPY", old_opening_balance: "480000", new_opening_balance: "1",
      old_opening_as_of: state.opened, new_opening_as_of: state.opened,
    }],
  ];
  for (const [method, pathName, body] of writes) {
    const response = await send(request, method, pathName, token, body);
    assert.equal(response.status(), 403, `${method} ${pathName} is refused`);
    assert.equal((await response.json()).code, "42501");
  }
});

test("the note's link opens the typed value's edit form, where the value is changed (#285)", async ({ page }) => {
  const problems = consoleProblems(page);
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].fund;
    await page.setViewportSize(viewport);
    await openCorrection(page, id);
    const form = page.locator("form.opening-correction-form");
    if (viewport.width === PHONE.width) {
      // The sticky action row bleeds 16px past the form on a phone by design, so the check leaves it out.
      const overflowing = await form.evaluate((element) => {
        const right = element.getBoundingClientRect().right;
        return [...element.querySelectorAll("*")].filter((node) => !node.closest(".transaction-drawer-actions") && node.getBoundingClientRect().right > right + 0.5).length;
      });
      expect(overflowing).toBe(0);
      const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(pageOverflow).toBeLessThanOrEqual(0);
    }
    await page.locator("#correct-opening-balance").fill("900,001");
    page.once("dialog", (dialog) => dialog.dismiss());
    await form.getByRole("link", { name: "Was that amount wrong? Change it", exact: true }).click();
    await expect(page.locator("#correct-opening-balance")).toHaveValue("900,001");
    page.once("dialog", (dialog) => dialog.accept());
    await form.getByRole("link", { name: "Was that amount wrong? Change it", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.has("value") && url.searchParams.get("selected") === id);
    const row = page.locator("li.investment-history-edit");
    await expect(row).toHaveCount(1);
    await expect(row).toBeInViewport();
    await expect(row.getByLabel("Date", { exact: true })).toHaveValue(tokyoDate(-10));
    await expect(row.getByLabel("Value in JPY", { exact: true })).toHaveValue("1100000");
    await maybeShot(page, "investment-value", viewport);

    await row.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(row).toHaveCount(0);
    await page.waitForURL((url) => !url.searchParams.has("value"));

    await openCorrection(page, id);
    await page.locator("form.opening-correction-form").getByRole("link", { name: "Was that amount wrong? Change it", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.has("value") && url.searchParams.get("selected") === id);
    const reopened = page.locator("li.investment-history-edit");
    await expect(reopened).toHaveCount(1);
    await reopened.getByLabel("Value in JPY", { exact: true }).fill("1,000,000");
    await reopened.getByRole("button", { name: "Save value", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "value-saved" && url.searchParams.get("selected") === id);
    await expect(drawer(page).getByRole("region", { name: "Current account value", exact: true })).toContainText("¥1,000,000");
    await expect(page.locator("li.investment-history-edit")).toHaveCount(0);
  }
  expect(problems).toEqual([]);
});

test("a bank account has no warning box and keeps its sentence (#285)", async ({ page }) => {
  for (const viewport of VIEWPORTS) {
    const id = state.accounts[viewport.width].main;
    await page.setViewportSize(viewport);
    await openCorrection(page, id);
    const form = page.locator("form.opening-correction-form");
    await expect(form.locator(".opening-correction-warning")).toHaveCount(0);
    await expect(form.locator(".opening-correction-intro")).toHaveText("What the account held at the start of its opening day.");
  }
});

test("an investment without a value has no link, and its ledger balance is the result line (#285)", async ({ page, request }) => {
  const problems = consoleProblems(page);
  const token = await authorised();
  for (const viewport of VIEWPORTS) {
    const id = await insertAccount(request, token, { name: `New fund ${viewport.width}`, account_kind: "investment", currency_code: "JPY", opening_balance: "300000", opening_as_of: state.opened });
    await page.setViewportSize(viewport);
    const amount = await openCorrection(page, id);
    const form = page.locator("form.opening-correction-form");
    const note = form.locator(".opening-correction-warning");
    await expect(note.locator("p")).toHaveText("This account has no value yet. Its value will come from the first value you type.");
    await expect(note.getByRole("link")).toHaveCount(0);
    await expect(form.locator(".opening-correction-intro")).toHaveCount(0);
    await expect(form.locator(".opening-correction-result")).toHaveText(/^Ledger balance /);
    await maybeShot(page, "investment-none", viewport);
    await expect(amount).toHaveValue("300,000");
  }
  expect(problems).toEqual([]);
});
