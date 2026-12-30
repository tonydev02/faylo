import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #131: the Transactions list matches the approved mockup. The owner's synthetic fixture (created through the API in
// this run's own owner's data, local Supabase only) has several days, foreign-currency rows, missing rates and a corrected
// row, plus an earlier month with 55 rows for paging. Screenshots go to the local notes folder.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "131-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const MUTED = "rgb(163, 170, 166)";

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function shiftMonthStart(value, months) {
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

function tokyoMidnight(date) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString();
}

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    data: body,
  });
  const text = await response.text();
  const value = text.length > 0 ? JSON.parse(text) : null;
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

const state = {};

// The mockup's content, dated from today: the current month up to today (no row after today), and an earlier month
// (October) with 55 rows so the list pages at 10 rows per page (#161). November stays empty.
test.describe.configure({ mode: "serial" });

test("the synthetic Transactions fixture is created through the API", async ({ request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0);
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;

  const today = tokyoToday();
  const monthStart = `${today.slice(0, 7)}-01`;
  const day = (offset) => {
    const value = shiftDate(today, -offset);
    return value < monthStart ? monthStart : value;
  };
  const october = shiftMonthStart(monthStart, -2).slice(0, 7);
  const openingAsOf = shiftMonthStart(monthStart, -6);
  state.today = today;
  state.monthKey = today.slice(0, 7);
  state.octoberKey = october;
  state.previousKey = shiftMonthStart(monthStart, -1).slice(0, 7);

  const accountRows = await apiJson(request, "/rest/v1/accounts", token, [
    { user_id: OWNER_ID, name: "Main account", account_kind: "bank", currency_code: "JPY", opening_balance: "500000", opening_as_of: openingAsOf },
    { user_id: OWNER_ID, name: "USD account", account_kind: "bank", currency_code: "USD", opening_balance: "0", opening_as_of: openingAsOf },
    { user_id: OWNER_ID, name: "VND account", account_kind: "bank", currency_code: "VND", opening_balance: "0", opening_as_of: openingAsOf },
  ]);
  const main = accountRows.find((row) => row.name === "Main account");
  const usd = accountRows.find((row) => row.name === "USD account");
  const vnd = accountRows.find((row) => row.name === "VND account");

  const methods = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Everyday", method_kind: "debit_card", linked_account_id: main.id },
    { user_id: OWNER_ID, name: "USD everyday", method_kind: "debit_card", linked_account_id: usd.id },
    { user_id: OWNER_ID, name: "Travel", method_kind: "debit_card", linked_account_id: vnd.id },
    { user_id: OWNER_ID, name: "Credit card", method_kind: "credit_card", linked_account_id: null },
  ]);
  const everyday = methods.find((row) => row.name === "Everyday").id;
  const usdMethod = methods.find((row) => row.name === "USD everyday").id;
  const travel = methods.find((row) => row.name === "Travel").id;
  const creditCard = methods.find((row) => row.name === "Credit card").id;

  const categoryRows = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "expense", name: "Dining out", icon: "fork" },
    { user_id: OWNER_ID, kind: "expense", name: "Groceries", icon: "basket" },
    { user_id: OWNER_ID, kind: "expense", name: "Entertainment", icon: "gamepad" },
    { user_id: OWNER_ID, kind: "expense", name: "Family & Hometown", icon: "heart" },
    { user_id: OWNER_ID, kind: "expense", name: "Transport", icon: "train" },
    { user_id: OWNER_ID, kind: "expense", name: "Utilities", icon: "bolt" },
    { user_id: OWNER_ID, kind: "expense", name: "Shopping", icon: "bag" },
    { user_id: OWNER_ID, kind: "expense", name: "Subscriptions", icon: "card" },
    { user_id: OWNER_ID, kind: "expense", name: "Health & fitness", icon: "pulse" },
    { user_id: OWNER_ID, kind: "expense", name: "Gifts", icon: "gift" },
    { user_id: OWNER_ID, kind: "income", name: "Salary", icon: "wallet" },
    { user_id: OWNER_ID, kind: "income", name: "Freelance", icon: "laptop" },
    { user_id: OWNER_ID, kind: "income", name: "Interest", icon: "percent" },
    { user_id: OWNER_ID, kind: "income", name: "Gifts received", icon: "gift" },
  ]);
  const category = (name) => categoryRows.find((row) => row.name === name).id;
  const coffeeRow = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "expense", name: "Coffee", icon: "cup", parent_id: category("Dining out") },
  ]);
  const coffee = coffeeRow[0].id;

  const jpyRows = [];
  const snapshot = (id, body) => apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: id,
    p_idempotency_key: randomUUID(),
    p_status: body.status,
    p_rate_to_jpy: body.rate,
    p_source_kind: body.sourceKind,
    p_provider_code: null,
    p_rate_effective_on: body.effectiveOn,
    p_fetched_at: null,
    p_provider_metadata: { fixture: "issue_131" },
    p_resolution_reason: body.reason,
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
  const post = async (input) => {
    const id = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: input.kind,
    p_occurred_on: input.date,
    p_amount: input.amount ?? null,
    p_currency_code: input.currency ?? null,
    p_category_id: input.category ?? null,
    p_payment_method_id: input.method ?? null,
    p_entries: input.entries,
    p_source: "manual",
    p_merchant: input.merchant ?? null,
    p_note: null,
    p_adjustment_reason: input.reason ?? null,
    p_occurred_at: input.occurredAt ?? null,
    });
    if (input.currency === "JPY") jpyRows.push({ id, date: input.date, kind: input.kind });
    return id;
  };
  const single = (account, method, sign, amount, currency) => [{ account_id: account.id, amount: `${sign}${amount}`, currency_code: currency }];
  const expense = (input) => post({ ...input, kind: "expense", entries: input.method ? single(input.account, input.method, "-", input.amount, input.currency) : [] });
  const income = (input) => post({ ...input, kind: "income", entries: input.method ? single(input.account, input.method, "", input.amount, input.currency) : [] });
  const override = (id, rate, effective, note) => apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, {
    p_transaction_id: id,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: rate,
    p_rate_effective_on: effective,
    p_override_note: note,
  });

  // Current month, newest first in the mockup's order.
  // No row is dated after today. Two foreign-currency expenses have no rate: Software subscription and Online course.
  await expense({ date: day(2), amount: "48.00", currency: "USD", category: category("Subscriptions"), account: usd, method: usdMethod, merchant: "Online course" });
  await expense({ date: day(0), amount: "620", currency: "JPY", category: coffee, account: main, method: everyday, merchant: "Morning coffee" });
  await expense({ date: day(0), amount: "4403", currency: "JPY", category: category("Groceries"), account: main, method: everyday, merchant: "Supermarket" });
  // Today's rows at the top of the list, as in the mockup's first screen: the own-account transfer and the foreign-currency expense.
  await post({ kind: "transfer", date: day(0), entries: [
    { account_id: main.id, amount: "-30000", currency_code: "JPY" },
    { account_id: usd.id, amount: "200.00", currency_code: "USD" },
  ], merchant: null });
  const hanoi = await expense({ date: day(0), amount: "200800", currency: "VND", category: category("Family & Hometown"), account: vnd, method: travel, merchant: "Hanoi street food" });
  await override(hanoi, "0.0062", day(0), "Synthetic fixture rate.");
  await expense({ date: day(1), amount: "2400", currency: "JPY", category: category("Entertainment"), account: main, method: everyday, merchant: "Cinema" });
  const pharmacy = await expense({ date: day(1), amount: "3200", currency: "JPY", category: category("Health & fitness"), account: main, method: everyday, merchant: "Pharmacy" });
  const correctedId = await apiJson(request, "/rest/v1/rpc/correct_transaction", token, {
    p_transaction_id: pharmacy,
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: day(1),
    p_amount: "3020",
    p_currency_code: "JPY",
    p_category_id: category("Health & fitness"),
    p_payment_method_id: everyday,
    p_entries: single(main, everyday, "-", "3020", "JPY"),
    p_reason: "Entered the wrong amount",
    p_merchant: "Pharmacy",
    p_note: null,
    p_occurred_at: null,
  });
  await expense({ date: day(4), amount: "1460", currency: "JPY", category: category("Dining out"), account: main, method: everyday, merchant: "Corner bakery" });
  await expense({ date: day(4), amount: "48.00", currency: "USD", category: category("Subscriptions"), account: usd, method: usdMethod, merchant: "Software subscription" });
  await income({ date: day(4), amount: "1240", currency: "JPY", category: category("Interest"), account: main, method: everyday, merchant: "Bank interest" });
  await expense({ date: day(5), amount: "2000", currency: "JPY", category: category("Transport"), account: main, method: everyday, merchant: "Bus pass top-up" });
  await post({ kind: "card_settlement", date: day(5), amount: "45000", currency: "JPY", method: creditCard, entries: single(main, null, "-", "45000", "JPY").map((entry) => entry), merchant: null });
  await expense({ date: day(5), amount: "5870", currency: "JPY", category: category("Groceries"), account: main, method: everyday, merchant: "Grocery delivery" });
  await expense({ date: day(7), amount: "1180", currency: "JPY", category: category("Dining out"), account: main, method: everyday, merchant: "Ramen shop" });
  await expense({ date: day(7), amount: "1500", currency: "JPY", category: category("Health & fitness"), account: main, method: everyday, merchant: "Gym day pass" });
  const game = await expense({ date: day(7), amount: "12.00", currency: "USD", category: category("Entertainment"), account: usd, method: usdMethod, merchant: "Online game" });
  await override(game, "151.42", day(7), "Synthetic fixture rate.");
  await income({ date: day(8), amount: "412000", currency: "JPY", category: category("Salary"), account: main, method: everyday, merchant: "Salary" });
  await expense({ date: day(8), amount: "3400", currency: "JPY", category: category("Transport"), account: main, method: everyday, merchant: "Train ticket" });
  await expense({ date: day(8), amount: "6800", currency: "JPY", category: category("Gifts"), account: main, method: everyday, merchant: "Gift for family" });
  await expense({ date: day(9), amount: "9820", currency: "JPY", category: category("Utilities"), account: main, method: everyday, merchant: "Electricity" });
  await expense({ date: day(9), amount: "2140", currency: "JPY", category: coffee, account: main, method: everyday, merchant: "Coffee beans" });
  await post({ kind: "balance_adjustment", date: day(10), amount: "5000", currency: "JPY", entries: [{ account_id: main.id, amount: "5000", currency_code: "JPY" }], reason: "Cash counted", merchant: null });
  await expense({ date: day(10), amount: "3650", currency: "JPY", category: category("Dining out"), account: main, method: everyday, merchant: "Team lunch" });
  const freelance = await income({ date: day(10), amount: "350.00", currency: "USD", category: category("Freelance"), account: usd, method: usdMethod, merchant: "Freelance project" });
  await override(freelance, "151.42", day(10), "Synthetic fixture rate.");
  await expense({ date: day(11), amount: "8900", currency: "JPY", category: category("Shopping"), account: main, method: everyday, merchant: "Shoes" });
  await expense({ date: day(11), amount: "4300", currency: "JPY", category: category("Utilities"), account: main, method: everyday, merchant: "Water bill" });
  await income({ date: day(11), amount: "20000", currency: "JPY", category: category("Gifts received"), account: main, method: everyday, merchant: "Birthday gift" });
  await expense({ date: day(11), amount: "4800", currency: "JPY", category: category("Dining out"), account: main, method: everyday, merchant: "Dinner out" });
  await expense({ date: day(12), amount: "5800", currency: "JPY", category: category("Subscriptions"), account: main, method: everyday, merchant: "Phone bill" });
  const taxi = await expense({ date: day(12), amount: "120000", currency: "VND", category: category("Transport"), account: vnd, method: travel, merchant: "Taxi in Vietnam" });
  await override(taxi, "0.0062", day(12), "Synthetic fixture rate.");
  await expense({ date: day(12), amount: "1320", currency: "JPY", category: coffee, account: main, method: everyday, merchant: "Pastries" });

  // The app records an identity snapshot (rate 1) for every JPY row when it resolves reporting rates; the fixture does the same.
  for (const row of jpyRows) {
    // Only income and expense rows take snapshots; the corrected original is voided and takes none.
    if (row.id === pharmacy || (row.kind !== "income" && row.kind !== "expense")) continue;
    await snapshot(row.id, { status: "resolved", rate: "1", sourceKind: "identity", effectiveOn: row.date, reason: null });
  }
  // The correction replaces the voided original and is a JPY expense, so it takes the same identity snapshot.
  await snapshot(correctedId, { status: "resolved", rate: "1", sourceKind: "identity", effectiveOn: day(1), reason: null });

  // An earlier month with 55 rows, so the list pages at 10 rows per page (#161).
  for (let index = 1; index <= 55; index += 1) {
    const date = `${october}-${String(((index - 1) % 28) + 1).padStart(2, "0")}`;
    const id = await expense({ date, amount: String(300 + index * 10), currency: "JPY", category: category("Groceries"), account: main, method: everyday, merchant: `Synthetic filler ${String(index).padStart(2, "0")}` });
    await snapshot(id, { status: "resolved", rate: "1", sourceKind: "identity", effectiveOn: date, reason: null });
  }
});

test.describe("Transactions list at 1440x900", () => {
  test.use({ viewport: DESKTOP });

  test("search applies on Enter only, and the Enter hint shows while the text is not yet applied", async ({ page }) => {
    await page.goto(`/transactions?period=${state.monthKey}`);
    await expect(page.locator(".tx-page h1")).toHaveText("Transactions");
    const search = page.locator("#header-search-input");
    await search.fill("coffee");
    await expect(page.getByRole("search").getByText("Enter", { exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("q")).toBeNull();
    await search.press("Enter");
    await expect(page).toHaveURL(/q=coffee/);
    await expect(page.getByRole("search").getByText("Enter", { exact: true })).toHaveCount(0);
    await expect(search).toHaveValue("coffee");
  });

  test("the native amount comes first and the JPY reference second, muted; there is no hide-amounts toggle", async ({ page }) => {
    // Searched, so the row is on the first page of ten (#161).
    await page.goto(`/transactions?period=${state.monthKey}&q=Online%20game`);
    const game = page.locator(".tx-row").filter({ hasText: "Online game" });
    await expect(game.locator(".tx-amount-primary")).toHaveText("−$12.00");
    const amount = game.locator(".tx-amount");
    await expect(amount.locator(".tx-amount-secondary")).toHaveText(/^≈ ¥/);
    const order = await amount.evaluate((element) => [...element.children].map((child) => child.className));
    expect(order).toEqual(["tx-amount-primary", "tx-amount-secondary"]);
    const colours = await amount.evaluate((element) => ({
      primary: getComputedStyle(element.querySelector(".tx-amount-primary")).color,
      secondary: getComputedStyle(element.querySelector(".tx-amount-secondary")).color,
    }));
    expect(colours.secondary).toBe(MUTED);
    expect(colours.primary).not.toBe(MUTED);
    await expect(page.getByRole("button", { name: /^(Hide|Show) amounts$/ })).toHaveCount(0);
  });

  test("a missing rate reads At least in the total and Net is a dash with a link to the Missing JPY filter", async ({ page }) => {
    await page.goto(`/transactions?period=${state.monthKey}`);
    await expect(page.locator("#v-expense")).toContainText("At least");
    await expect(page.locator("#v-net")).toHaveText("—");
    await expect(page.locator("#f-expense")).toContainText("2 rates missing");
    await page.locator("#f-net").getByRole("link", { name: "2 rates missing" }).click();
    await expect(page).toHaveURL(/missingJpy=1/);
    await expect(page.locator(".tx-chips").getByText("Missing JPY conversion", { exact: true })).toBeVisible();
    await expect(page.locator(".tx-row").filter({ hasText: "Software subscription" })).toContainText("Rate missing"); // #195 (P-029): one wording for a missing rate
  });

  test("the filters are a popover with chips, and the list shows the count", async ({ page }) => {
    await page.goto(`/transactions?period=${state.monthKey}&kind=expense&missingJpy=1`);
    await expect(page.locator(".tx-count")).toHaveText(/^Showing 2 of \d+ transactions$/);
    await expect(page.locator(".tx-row")).toHaveCount(2);
    // Two chips: the kind and the Missing JPY conversion filter. The chosen period is the control's, not a filter (#196, decision 14),
    // so it adds no chip and no count.
    await expect(page.locator(".tx-filter-count")).toHaveText("2");
    await expect(page.locator(".tx-chip")).toHaveCount(2);
    // Chips alone do not make the button green: only an open popover does (the mockup's aria-expanded state).
    await expect(page.locator("#filter-btn")).not.toHaveClass(/is-open/);
    await expect(page.locator("#filter-btn")).toHaveAttribute("aria-expanded", "false");
    await waitForHydration(page.locator("#filter-btn"));
    await page.locator("#filter-btn").click();
    await expect(page.locator("#filter-btn")).toHaveClass(/is-open/);
    await expect(page.getByRole("dialog", { name: "Filter transactions" })).toBeVisible();
  });

  test("an empty range shows its message in the list card with no count line, and an invalid range is a full-width notice", async ({ page }) => {
    const year = state.monthKey.slice(0, 4);
    await page.goto("/transactions?from=2000-11-01&to=2000-11-30");
    const card = page.locator(".tx-list-card");
    await expect(card.getByRole("heading", { name: "No matching transactions" })).toBeVisible();
    await expect(card.locator("svg")).toHaveCount(0);
    await expect(page.locator(".tx-count")).toHaveCount(0);
    const emptyBox = await card.boundingBox();
    assert.ok(emptyBox && emptyBox.height < 240, `empty card should be at its natural height, got ${emptyBox?.height}px`);

    await page.goto(`/transactions?from=${year}-12-22&to=${year}-12-01`);
    const notice = page.getByRole("alert").filter({ hasText: "Search or date range is invalid" });
    await expect(notice).toBeVisible();
    // The notice has the 1px danger edge of every notice (#195, card 8).
    await expect(notice).toHaveCSS("border-top-width", "1px");
    const noticeBox = await notice.boundingBox();
    const toolbarBox = await page.locator(".tx-toolbar").boundingBox();
    assert.ok(noticeBox && toolbarBox, "the notice and toolbar must be laid out");
    assert.ok(Math.abs(noticeBox.x - toolbarBox.x) < 2 && Math.abs(noticeBox.width - toolbarBox.width) < 2, `the notice spans the toolbar width, got x ${noticeBox.x} width ${noticeBox.width} against ${toolbarBox.x}/${toolbarBox.width}`);
  });
});

test.describe("Transactions list at 390x844", () => {
  test.use({ viewport: PHONE });

  test("the top-bar search icon opens the field, and search applies on Enter", async ({ page }) => {
    await page.goto(`/transactions?period=${state.monthKey}`);
    await page.getByRole("button", { name: "Search transactions" }).click();
    const search = page.locator("#header-search-input");
    await expect(search).toBeVisible();
    await search.fill("coffee");
    await expect(page.getByRole("search").getByText("Enter", { exact: true })).toBeVisible();
    await search.press("Enter");
    await expect(page).toHaveURL(/q=coffee/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("the summary is one card, Filters opens a bottom sheet, and there is no hide-amounts toggle", async ({ page }) => {
    await page.goto(`/transactions?period=${state.monthKey}`);
    await expect(page.locator(".tx-summary")).toBeVisible();
    await waitForHydration(page.locator("#filter-btn"));
    await page.locator("#filter-btn").click();
    await expect(page.getByRole("dialog", { name: "Filter transactions" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Hide|Show) amounts$/ })).toHaveCount(0);
  });
});

// Screenshots of the mockup's states at the three sizes, into the local notes folder. The files are named as the mockup's.
test("the mockup states are captured at 1440x900, 1920x1000 and 390x844", async ({ page }) => {
  await mkdir(SHOTS, { recursive: true });
  const states = [
    ["default", `/transactions?period=${state.monthKey}`, null],
    ["paged", `/transactions?period=${state.octoberKey}`, null],
    ["invalid-filters", `/transactions?from=${state.monthKey}-22&to=${state.monthKey}-01`, null],
    ["filters-open", `/transactions?period=${state.monthKey}`, "#filter-btn"],
    ["filtered", `/transactions?period=${state.monthKey}&kind=expense&missingJpy=1`, null],
    ["search", `/transactions?period=${state.monthKey}&q=coffee`, null],
    ["empty-period", `/transactions?period=${state.previousKey}`, null],
  ];
  const viewports = [
    ["1440x900", { width: 1440, height: 900 }],
    ["1920x1000", { width: 1920, height: 1000 }],
    ["390x844", { width: 390, height: 844 }],
  ];
  for (const [label, size] of viewports) {
    await page.setViewportSize(size);
    for (const [name, url, open] of states) {
      await page.goto(url);
      await expect(page.locator(".tx-page h1")).toBeVisible();
      await page.addStyleTag({ content: "nextjs-portal, [data-nextjs-dev-tools-button] { display: none !important; }" });
      if (open) {
        await waitForHydration(page.locator(open));
        await page.locator(open).click();
      }
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`) });
    }
  }
});
