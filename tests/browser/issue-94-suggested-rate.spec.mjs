import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const ARTIFACTS = path.resolve(process.cwd(), "artifacts/issue-94");
const PROVIDERS = ["ECB", "BOJ"];

// Each scenario uses its own currency so cached rates seeded for one scenario never reach another.
// Browser runs set FAYLO_FX_PROVIDER_REFRESH=disabled: a live lookup fails without a request, so a
// suggestion exists only when the test seeds the rate cache first.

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

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// A date in the current Tokyo month, so the Dashboard's monthly missing-rate count covers it.
function dayInCurrentMonth(daysBack) {
  const today = tokyoToday();
  const day = Math.max(1, Number(today.slice(8)) - daysBack);
  return `${today.slice(0, 8)}${String(day).padStart(2, "0")}`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}

function squash(value) {
  return value.replace(/\s+/g, " ").trim();
}

async function apiJson(request, pathName, token, body = undefined) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(body === undefined ? {} : { Prefer: "return=representation" }),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  const text = await response.text();
  let value;
  try {
    value = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    value = text;
  }
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

// Full-viewport captures only. The Next.js dev indicator is hidden for the capture only.
async function capturePage(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  // Capture only: the inspector focuses its heading after it opens. Let that settle, then blur so no focus ring is drawn.
  await page.waitForTimeout(200);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(ARTIFACTS, filename) });
}

async function postSyntheticExpense(request, token, { categoryId, currency, amount, occurredOn, merchant }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 94 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

// Seeds the owner's Frankfurter rate cache for one currency and date through a resolved seed snapshot.
// Rows are ascending by effective date; the last one is the seed snapshot's own rate.
async function seedCachedRates(request, token, { categoryId, currency, occurredOn, rows }) {
  const seedId = await postSyntheticExpense(request, token, {
    categoryId,
    currency,
    amount: "1.00",
    occurredOn,
    merchant: `Issue 94 cache seed ${currency}`,
  });
  const latest = rows.at(-1);
  const fetchedAt = "2026-12-19T00:41:00.000Z";
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: seedId,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: latest.rate,
    p_source_kind: "frankfurter_blended",
    p_provider_code: "frankfurter",
    p_rate_effective_on: latest.effectiveOn,
    p_fetched_at: fetchedAt,
    p_provider_metadata: { providers: PROVIDERS },
    p_resolution_reason: null,
    p_cache_rates: rows.map((row) => ({ effective_on: row.effectiveOn, rate: row.rate, providers: PROVIDERS })),
    p_cache_requested_from: shiftDate(occurredOn, -7),
    p_cache_requested_through: occurredOn,
  });
}

async function addUnavailableSnapshot(request, token, transactionId) {
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "unavailable",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: new Date().toISOString(),
    p_provider_metadata: { fixture: "issue_94_unavailable" },
    p_resolution_reason: "Synthetic Issue 94 unavailable fixture; no live provider is used.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
}

// Every revision the owner has for a transaction. The DB-level evidence that nothing was written.
async function listSnapshots(request, token, transactionId) {
  const query = new URLSearchParams({
    // Text casts keep the exact decimal strings; PostgREST otherwise returns numeric as JSON numbers.
    select: "id,revision,status,source_kind,rate_to_jpy::text,rate_effective_on,converted_amount_jpy::text",
    transaction_id: `eq.${transactionId}`,
    order: "revision.asc",
  });
  return apiJson(request, `/rest/v1/transaction_reporting_fx_snapshots?${query.toString()}`, token);
}

async function authToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function setup(request) {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");
  const token = await authToken();
  const today = tokyoToday();
  await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID,
    name: `Synthetic Issue 94 account ${randomUUID().slice(0, 8)}`,
    account_kind: "cash",
    currency_code: "JPY",
    opening_balance: "0",
    opening_as_of: shiftDate(today, -90),
  }]);
  const categoryName = `Synthetic Issue 94 expense ${randomUUID().slice(0, 8)}`;
  const categories = await apiJson(request, "/rest/v1/categories", token, [{
    user_id: OWNER_ID,
    kind: "expense",
    name: categoryName,
  }]);
  const categoryId = categories.find((category) => category.kind === "expense")?.id;
  assert.ok(categoryId, "a synthetic expense category must be created");
  return { token, categoryId, categoryName };
}

test("Issue 94 opening missing, unresolved and unavailable conversions writes nothing and leaves the Dashboard count unchanged", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(2);
  const missingId = await postSyntheticExpense(request, token, { categoryId, currency: "USD", amount: "8.12", occurredOn, merchant: "Issue 94 missing expense" });
  const unresolvedId = await postSyntheticExpense(request, token, { categoryId, currency: "USD", amount: "5.00", occurredOn, merchant: "Issue 94 unresolved expense" });
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: unresolvedId,
    p_idempotency_key: randomUUID(),
    p_status: "unresolved",
    p_rate_to_jpy: null,
    p_source_kind: "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: null,
    p_fetched_at: null,
    p_provider_metadata: { fixture: "issue_94_unresolved" },
    p_resolution_reason: "Synthetic Issue 94 unresolved fixture.",
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
  const unavailableId = await postSyntheticExpense(request, token, { categoryId, currency: "VND", amount: "200800", occurredOn, merchant: "Issue 94 unavailable expense" });
  await addUnavailableSnapshot(request, token, unavailableId);

  const before = {
    missing: await listSnapshots(request, token, missingId),
    unresolved: await listSnapshots(request, token, unresolvedId),
    unavailable: await listSnapshots(request, token, unavailableId),
  };
  assert.deepEqual(before.missing, []);
  assert.equal(before.unresolved.length, 1);
  assert.equal(before.unavailable.length, 1);

  const summary = async () => squash(await page.getByRole("region", { name: "Monthly summary" }).innerText());
  await page.goto("/");
  const summaryBefore = await summary();
  assert.match(summaryBefore, /\d+ rates? missing/, "the Dashboard must count the synthetic missing conversions");

  for (let open = 0; open < 2; open += 1) {
    await page.goto(`/transactions?selected=${missingId}`);
    const panel = page.getByRole("region", { name: "Reporting conversion" });
    await expect(panel.locator(".reporting-conversion-lead, .reporting-conversion-body").first()).toBeVisible();
    await page.goto(`/transactions?selected=${unresolvedId}`);
    await expect(page.getByRole("region", { name: "Reporting conversion" }).getByRole("button", { name: "Try again", exact: true })).toBeVisible();
    await page.goto(`/transactions?selected=${unavailableId}`);
    await expect(page.getByRole("region", { name: "Reporting conversion" }).getByRole("button", { name: "Enter rate", exact: true })).toBeVisible();
  }

  assert.deepEqual(await listSnapshots(request, token, missingId), before.missing, "opening a missing conversion must not create a snapshot");
  assert.deepEqual(await listSnapshots(request, token, unresolvedId), before.unresolved, "opening an unresolved conversion must not append a revision");
  assert.deepEqual(await listSnapshots(request, token, unavailableId), before.unavailable, "opening an unavailable conversion must not look up or append a revision");

  await page.goto("/");
  assert.equal(await summary(), summaryBefore, "the Dashboard missing-rate count must not change when transactions are opened");
});

test("Issue 94 Use this rate saves exactly the shown rate and rate date, and a double submit saves one revision", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(4);
  const effectiveOn = shiftDate(occurredOn, -2);
  // An older row must never be chosen over the latest eligible observation.
  await seedCachedRates(request, token, {
    categoryId,
    currency: "EUR",
    occurredOn,
    rows: [
      { effectiveOn: shiftDate(occurredOn, -4), rate: "177.10" },
      { effectiveOn, rate: "178.40" },
    ],
  });
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "EUR", amount: "10.01", occurredOn, merchant: "Issue 94 suggested expense" });
  const doubleId = await postSyntheticExpense(request, token, { categoryId, currency: "EUR", amount: "3.00", occurredOn, merchant: "Issue 94 double submit expense" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-kicker")).toHaveText("Suggested · not saved");
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥1,786");
  await expect(panel.locator(".reporting-conversion-line")).toHaveText(`1 EUR = 178.40 JPY · ${formatDate(effectiveOn)} · Frankfurter`);
  await expect(panel.getByRole("button", { name: "Use this rate", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Enter my own", exact: true })).toBeVisible();
  assert.deepEqual(await listSnapshots(request, token, targetId), [], "the suggestion is shown without saving anything");
  await capturePage(page, "desktop-suggested-1440x900.png");

  // Captured before the save, so the phone shows the suggested state rather than the resolved one.
  const mobileContext = await phoneContext(page);
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions?selected=${targetId}`);
  await expect(mobile.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-amount")).toHaveText("¥1,786");
  await capturePage(mobile, "phone-suggested-390x844.png");
  await mobileContext.close();

  await panel.getByRole("button", { name: "Use this rate", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`selected=${targetId}.*fx=suggested|fx=suggested.*selected=${targetId}`));
  await expect(page.getByRole("status")).toContainText("Suggested rate saved as an automatic Frankfurter reporting rate.");
  // A saved rate keeps the success style.
  await expect(page.locator(".transaction-inspector-scroll > .cat-notice")).toHaveClass("cat-notice");
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥1,786");
  await expect(panel.locator(".reporting-conversion-line")).toHaveText(`1 EUR = 178.40 JPY · ${formatDate(effectiveOn)} · Frankfurter`);
  const saved = await listSnapshots(request, token, targetId);
  assert.equal(saved.length, 1, "Use this rate writes exactly one revision");
  assert.equal(saved[0].status, "resolved");
  assert.equal(saved[0].source_kind, "frankfurter_blended");
  assert.equal(saved[0].rate_to_jpy, "178.40", "the saved rate is the shown rate");
  assert.equal(saved[0].rate_effective_on, effectiveOn, "the saved rate date is the shown rate date");
  assert.equal(saved[0].converted_amount_jpy, "1786");

  // Two submits of the same suggestion (a double click) must leave one revision.
  await page.goto(`/transactions?selected=${doubleId}`);
  const doublePanel = page.getByRole("region", { name: "Reporting conversion" });
  await doublePanel.getByRole("button", { name: "Use this rate", exact: true }).dblclick();
  // Both submits settle on the resolved view; the second one finds the first revision and saves nothing.
  await expect(doublePanel.getByText("Edit rate", { exact: true })).toBeVisible();
  await expect(doublePanel.locator(".reporting-conversion-amount")).toHaveText("¥535");
  assert.equal((await listSnapshots(request, token, doubleId)).length, 1, "a double submit must not create a second revision");

});

test("Issue 94 a changed provider rate between view and confirm saves nothing and shows the new suggestion", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(6);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "GBP",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "205.10" }],
  });
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "GBP", amount: "20.00", occurredOn, merchant: "Issue 94 changed expense" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥4,102");

  // The provider's observation moves: a newer effective date becomes the latest eligible rate.
  await seedCachedRates(request, token, {
    categoryId,
    currency: "GBP",
    occurredOn,
    rows: [
      { effectiveOn: shiftDate(occurredOn, -2), rate: "205.10" },
      { effectiveOn: shiftDate(occurredOn, -1), rate: "205.90" },
    ],
  });

  await panel.getByRole("button", { name: "Use this rate", exact: true }).click();
  await expect(page).toHaveURL(/fx=changed/);
  await expect(page.getByRole("status")).toContainText("Frankfurter's rate changed before you confirmed, so nothing was saved.");
  // Issue 95 (owner request): a notice where nothing was saved is a warning, not the success style.
  await expect(page.locator(".transaction-inspector-scroll > .cat-notice")).toHaveClass("cat-notice is-warning");
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥4,118");
  await expect(panel.locator(".reporting-conversion-line")).toHaveText(`1 GBP = 205.90 JPY · ${formatDate(shiftDate(occurredOn, -1))} · Frankfurter`);
  assert.deepEqual(await listSnapshots(request, token, targetId), [], "a changed rate saves nothing");
  await capturePage(page, "desktop-rate-changed-1440x900.png");

  const mobileContext = await phoneContext(page);
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions?selected=${targetId}&fx=changed`);
  await expect(mobile.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-amount")).toHaveText("¥4,118");
  await capturePage(mobile, "phone-rate-changed-390x844.png");
  await mobileContext.close();
});

test("Issue 94 provider failure shows its state and saves nothing; Try again re-runs the suggestion without saving", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(8);
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "CHF", amount: "12.00", occurredOn, merchant: "Issue 94 failed expense" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-lead")).toHaveText("Couldn't reach Frankfurter");
  await expect(panel.getByRole("button", { name: "Try again", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Enter my own", exact: true })).toBeVisible();
  assert.deepEqual(await listSnapshots(request, token, targetId), [], "a provider failure saves nothing");
  await capturePage(page, "desktop-fetch-failed-1440x900.png");
  const mobileContext = await phoneContext(page);
  const mobileFailed = await mobileContext.newPage();
  await mobileFailed.goto(`/transactions?selected=${targetId}`);
  await expect(mobileFailed.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-lead")).toHaveText("Couldn't reach Frankfurter");
  await capturePage(mobileFailed, "phone-fetch-failed-390x844.png");
  await mobileContext.close();

  // The rate becomes available (seeded cache); Try again shows it but does not save it.
  await seedCachedRates(request, token, {
    categoryId,
    currency: "CHF",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -1), rate: "170.05" }],
  });
  await panel.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page).toHaveURL(/fx=retry/);
  await expect(panel.locator(".reporting-conversion-kicker")).toHaveText("Suggested · not saved");
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥2,041");
  assert.deepEqual(await listSnapshots(request, token, targetId), [], "Try again re-runs the lookup and still saves nothing");

  // Enter my own opens the existing override form; Cancel returns to the suggestion.
  await panel.getByRole("button", { name: "Enter my own", exact: true }).click();
  await expect(panel.getByLabel(/^Rate · JPY per/)).toBeVisible();
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Use this rate", exact: true })).toBeVisible();
  assert.deepEqual(await listSnapshots(request, token, targetId), []);
});

test("Issue 94 an unavailable conversion shows Enter rate and Try lookup again, with no lookup on open", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(10);
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "AUD", amount: "40.00", occurredOn, merchant: "Issue 94 unavailable state expense" });
  await addUnavailableSnapshot(request, token, targetId);
  const before = await listSnapshots(request, token, targetId);
  assert.equal(before.length, 1);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-lead")).toHaveText(`No Frankfurter rate within 7 days of ${formatDate(occurredOn)}`);
  const enterRate = panel.getByRole("button", { name: "Enter rate", exact: true });
  const tryAgain = panel.getByRole("button", { name: "Try lookup again", exact: true });
  await expect(enterRate).toBeVisible();
  await expect(tryAgain).toBeVisible();
  assert.deepEqual(await listSnapshots(request, token, targetId), before, "the stored unavailable state is shown without a new lookup or revision");
  await capturePage(page, "desktop-unavailable-1440x900.png");

  await tryAgain.click();
  await expect(page).toHaveURL(/fx=retry/);
  await expect(panel.locator(".reporting-conversion-lead")).toHaveText("Couldn't reach Frankfurter");
  assert.deepEqual(await listSnapshots(request, token, targetId), before, "Try lookup again saves nothing");

  await panel.getByRole("button", { name: "Try again", exact: true }).click();
  await panel.getByRole("button", { name: "Enter my own", exact: true }).click();
  await expect(panel.getByLabel(/^Rate · JPY per/)).toBeVisible();
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Enter my own", exact: true })).toBeVisible();

  await page.goto(`/transactions?selected=${targetId}`);
  await expect(page.getByRole("region", { name: "Reporting conversion" }).getByRole("button", { name: "Enter rate", exact: true })).toBeVisible();
  const mobileContext = await phoneContext(page);
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions?selected=${targetId}`);
  await expect(mobile.getByRole("region", { name: "Reporting conversion" }).getByRole("button", { name: "Enter rate", exact: true })).toBeVisible();
  await capturePage(mobile, "phone-unavailable-390x844.png");
  await mobileContext.close();
});

// A phone-sized context with the owner's session, for the 390×844 captures.
async function phoneContext(page) {
  return page.context().browser().newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
}

test("Issue 94 create and correct still resolve the conversion, and a future-effective event stays pending", async ({ page, request }) => {
  const { token, categoryId, categoryName } = await setup(request);
  const occurredOn = dayInCurrentMonth(12);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "CAD",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -1), rate: "112.40" }],
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?create=expense`);
  await page.getByLabel("Amount", { exact: true }).fill("15.00");
  await page.getByLabel("Currency", { exact: true }).selectOption("CAD");
  await page.getByLabel("Transaction date").fill(occurredOn);
  await page.getByLabel("Category").selectOption({ label: categoryName });
  await page.getByLabel(/Merchant or source/).fill("Issue 94 created CAD expense");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect(page.getByRole("status")).toContainText("Transaction posted.", { timeout: 30_000 });
  const createdId = new URL(page.url()).searchParams.get("selected");
  assert.ok(createdId, "the created transaction is selected");
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥1,686");
  const created = await listSnapshots(request, token, createdId);
  assert.equal(created.length, 1, "create writes one resolved revision from the cached rate");
  assert.equal(created[0].status, "resolved");
  assert.equal(created[0].converted_amount_jpy, "1686");

  await page.goto(`/transactions?selected=${createdId}`);
  await page.getByRole("link", { name: "Correct transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("20.00");
  await page.getByLabel("Why is this being corrected?").fill("Synthetic Issue 94 correction amount");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByRole("status")).toContainText("Correction saved.", { timeout: 30_000 });
  const replacementId = new URL(page.url()).searchParams.get("selected");
  assert.ok(replacementId && replacementId !== createdId, "the correction selects its replacement");
  await expect(page.getByRole("region", { name: "Reporting conversion" }).locator(".reporting-conversion-amount")).toHaveText("¥2,248");
  const corrected = await listSnapshots(request, token, replacementId);
  assert.equal(corrected.length, 1, "the correction resolves the replacement from the cached rate");
  assert.equal(corrected[0].status, "resolved");
  assert.equal(corrected[0].converted_amount_jpy, "2248");

  // A future-effective event is pending: no lookup, and opening it changes nothing.
  const futureOn = shiftDate(tokyoToday(), 3);
  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill("9.00");
  await page.getByLabel("Currency", { exact: true }).selectOption("CAD");
  await page.getByLabel("Transaction date").fill(futureOn);
  await page.getByLabel("Category").selectOption({ label: categoryName });
  await page.getByLabel(/Merchant or source/).fill("Issue 94 future CAD expense");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect(page.getByRole("status")).toContainText("Transaction posted.", { timeout: 30_000 });
  const futureId = new URL(page.url()).searchParams.get("selected");
  const futureBefore = await listSnapshots(request, token, futureId);
  assert.equal(futureBefore.length, 1);
  assert.equal(futureBefore[0].status, "pending_future");
  await page.goto(`/transactions?selected=${futureId}`);
  const futurePanel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(futurePanel.getByText("Rate pending · future-effective", { exact: true }).first()).toBeVisible();
  await expect(futurePanel.getByRole("button", { name: "Use this rate", exact: true })).toHaveCount(0);
  assert.deepEqual(await listSnapshots(request, token, futureId), futureBefore, "a future-effective event stays pending and is not looked up");
});

// A click before React hydrates submits the form natively and drops the server action. Wait until the control has React props first.
async function clickHydrated(locator) {
  await locator.evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("the control did not hydrate");
  });
  await locator.click();
}

// Cache rows for one owner and currency, removed through the local database container (the test's own fixture).
function deleteCachedRates(currency) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  assert.match(OWNER_ID, /^[0-9a-f-]{36}$/i);
  assert.match(currency, /^[A-Z]{3}$/);
  const result = spawnSync("docker", [
    "exec", container, "psql", "-X", "-q", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1",
    "-c", `DELETE FROM public.fx_rate_cache WHERE user_id = '${OWNER_ID}' AND base_currency = '${currency}'`,
  ], { encoding: "utf8" });
  assert.equal(result.status, 0, `the cache fixture could not be removed: ${result.stderr}`);
}

test("Issue 94 Use this rate, then Edit rate and Save, makes exactly one more revision", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(8);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "SEK",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "11.20" }],
  });
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "SEK", amount: "12.00", occurredOn, merchant: "Issue 94 override after confirm" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=suggested/, { timeout: 30_000 });
  assert.equal((await listSnapshots(request, token, targetId)).length, 1, "Use this rate writes the first revision");

  // The override is a new request with its own key; it must not reuse the confirm's key.
  await clickHydrated(panel.getByRole("button", { name: "Edit rate", exact: true }));
  await panel.getByLabel(/^Rate · JPY per/).fill("11.35");
  await panel.getByLabel("Rate effective date").fill(shiftDate(occurredOn, -1));
  await panel.getByLabel("Explanation · required").fill("Synthetic override after a confirmed suggestion.");
  await clickHydrated(panel.getByRole("button", { name: "Save rate", exact: true }));
  await expect(page).toHaveURL(/fx=updated/, { timeout: 30_000 });
  await expect(page.getByRole("status")).toContainText("Manual reporting rate saved as a new immutable FX revision.", { timeout: 30_000 });
  const revisions = await listSnapshots(request, token, targetId);
  assert.equal(revisions.length, 2, "the override after Use this rate saves exactly one more revision");
  assert.equal(revisions[1].source_kind, "manual");
  assert.equal(revisions[1].rate_to_jpy, "11.35");
});

// Wrap-up S12: a refused override describes its refused field, so the error is read with the field.
test("Issue 94 a refused override describes the explanation field's error", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(8);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "SEK",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "11.20" }],
  });
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "SEK", amount: "12.00", occurredOn, merchant: "Issue 94 refused override" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=suggested/, { timeout: 30_000 });
  await clickHydrated(panel.getByRole("button", { name: "Edit rate", exact: true }));
  // The browser's required check is lifted for the explanation only, so the server's own rule answers.
  const explanation = panel.getByLabel("Explanation · required");
  await explanation.evaluate((element) => element.removeAttribute("required"));
  await panel.getByLabel(/^Rate · JPY per/).fill("11.35");
  await panel.getByLabel("Rate effective date").fill(shiftDate(occurredOn, -1));
  await clickHydrated(panel.getByRole("button", { name: "Save rate", exact: true }));
  await expect(explanation).toHaveAttribute("aria-invalid", "true", { timeout: 30_000 });
  await expect(explanation).toHaveAccessibleDescription(/^Explain the manual reporting rate/);
  assert.equal((await listSnapshots(request, token, targetId)).length, 1, "a refused override saves no revision");
});

test("Issue 94 a stored unavailable conversion whose rate changed shows the new suggestion and saves nothing", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(10);
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "NZD", amount: "40.00", occurredOn, merchant: "Issue 94 unavailable then changed" });
  await addUnavailableSnapshot(request, token, targetId);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-lead")).toHaveText(/^No Frankfurter rate within 7 days of /);

  await seedCachedRates(request, token, {
    categoryId,
    currency: "NZD",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "95.10" }],
  });
  await clickHydrated(panel.getByRole("button", { name: "Try lookup again", exact: true }));
  await expect(page).toHaveURL(/fx=retry/, { timeout: 30_000 });
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥3,804");
  await expect(panel.locator(".reporting-conversion-line")).toHaveText(`1 NZD = 95.10 JPY · ${formatDate(shiftDate(occurredOn, -2))} · Frankfurter`);

  // The provider's latest observation moves before the owner confirms the 95.10 they saw.
  await seedCachedRates(request, token, {
    categoryId,
    currency: "NZD",
    occurredOn,
    rows: [
      { effectiveOn: shiftDate(occurredOn, -2), rate: "95.10" },
      { effectiveOn: shiftDate(occurredOn, -1), rate: "95.90" },
    ],
  });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=changed/, { timeout: 30_000 });
  await expect(page.getByRole("status")).toContainText("Frankfurter's rate changed before you confirmed, so nothing was saved.", { timeout: 30_000 });
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥3,836");
  await expect(panel.locator(".reporting-conversion-line")).toHaveText(`1 NZD = 95.90 JPY · ${formatDate(shiftDate(occurredOn, -1))} · Frankfurter`);
  const stored = await listSnapshots(request, token, targetId);
  assert.equal(stored.length, 1, "nothing was saved after the change");
  assert.equal(stored[0].status, "unavailable");
});

test("Issue 94 a confirm whose re-run fails says nothing was saved, and the desktop and phone notice are captured", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(11);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "SGD",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "112.40" }],
  });
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "SGD", amount: "25.00", occurredOn, merchant: "Issue 94 failed re-run" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥2,810");

  // The rate the owner saw is no longer reachable: the cache row goes and the live provider is switched off in tests.
  deleteCachedRates("SGD");
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=unconfirmed/, { timeout: 30_000 });
  await expect(page.getByRole("status")).toContainText("Couldn't confirm the rate with Frankfurter. Nothing was saved.", { timeout: 30_000 });
  await expect(page.locator(".transaction-inspector-scroll > .cat-notice")).toHaveClass("cat-notice is-warning");
  await expect(panel.locator(".reporting-conversion-lead")).toHaveText("Couldn't reach Frankfurter");
  assert.deepEqual(await listSnapshots(request, token, targetId), [], "a failed re-run saves nothing");
  await capturePage(page, "desktop-unconfirmed-1440x900.png");

  const mobileContext = await phoneContext(page);
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions?selected=${targetId}&fx=unconfirmed`);
  await expect(mobile.getByRole("status")).toContainText("Couldn't confirm the rate with Frankfurter. Nothing was saved.");
  await capturePage(mobile, "phone-unconfirmed-390x844.png");
  await mobileContext.close();
});

test("Issue 94 a stale confirm after a manual override saves nothing and says a rate already exists", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(12);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "HKD",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "19.80" }],
  });
  const targetId = await postSyntheticExpense(request, token, { categoryId, currency: "HKD", amount: "30.00", occurredOn, merchant: "Issue 94 stale confirm" });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${targetId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.getByRole("button", { name: "Use this rate", exact: true })).toBeVisible();

  // Another revision (a manual override from another tab) lands while this suggestion is still on screen.
  await apiJson(request, "/rest/v1/rpc/override_transaction_reporting_fx", token, {
    p_transaction_id: targetId,
    p_idempotency_key: randomUUID(),
    p_rate_to_jpy: "19.50",
    p_rate_effective_on: shiftDate(occurredOn, -1),
    p_override_note: "Synthetic stale-confirm fixture; not real financial data.",
  });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=already/, { timeout: 30_000 });
  await expect(page.getByRole("status")).toContainText("This transaction already has a rate. Nothing was saved.", { timeout: 30_000 });
  await expect(page.locator(".transaction-inspector-scroll > .cat-notice")).toHaveClass("cat-notice is-warning");
  const revisions = await listSnapshots(request, token, targetId);
  assert.equal(revisions.length, 1, "the stale confirm adds no revision");
  assert.equal(revisions[0].source_kind, "manual");
  await capturePage(page, "desktop-already-1440x900.png");

  const mobileContext = await phoneContext(page);
  const mobile = await mobileContext.newPage();
  await mobile.goto(`/transactions?selected=${targetId}&fx=already`);
  await expect(mobile.getByRole("status")).toContainText("This transaction already has a rate. Nothing was saved.");
  await capturePage(mobile, "phone-already-390x844.png");
  await mobileContext.close();
});

test("Issue 94 Use this rate and Try lookup again show a pending label and are disabled while the request runs", async ({ page, request }) => {
  const { token, categoryId } = await setup(request);
  const occurredOn = dayInCurrentMonth(13);
  await seedCachedRates(request, token, {
    categoryId,
    currency: "NOK",
    occurredOn,
    rows: [{ effectiveOn: shiftDate(occurredOn, -2), rate: "14.50" }],
  });
  const confirmId = await postSyntheticExpense(request, token, { categoryId, currency: "NOK", amount: "10.00", occurredOn, merchant: "Issue 94 pending confirm" });
  const retryId = await postSyntheticExpense(request, token, { categoryId, currency: "PLN", amount: "10.00", occurredOn, merchant: "Issue 94 pending retry" });
  await addUnavailableSnapshot(request, token, retryId);

  // Server actions are held at the network layer so the pending state can be observed before the response arrives.
  let release = () => {};
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/transactions**", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) await gate;
    await route.continue();
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/transactions?selected=${confirmId}`);
  const panel = page.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  const saving = panel.getByRole("button", { name: "Saving…", exact: true });
  await expect(saving).toBeDisabled();
  await expect(saving).toHaveAttribute("aria-busy", "true");
  await capturePage(page, "desktop-pending-saving-1440x900.png");
  release();
  await expect(page).toHaveURL(/fx=suggested/, { timeout: 30_000 });

  await page.goto(`/transactions?selected=${retryId}`);

  const retryPanel = page.getByRole("region", { name: "Reporting conversion" });
  await expect(retryPanel.locator(".reporting-conversion-lead")).toHaveText(/^No Frankfurter rate within 7 days of /);
  let releaseRetry = () => {};
  const retryGate = new Promise((resolve) => { releaseRetry = resolve; });
  await page.unroute("**/transactions**");
  await page.route("**/transactions**", async (route) => {
    if (route.request().method() === "POST" && route.request().headers()["next-action"]) await retryGate;
    await route.continue();
  });
  await clickHydrated(retryPanel.getByRole("button", { name: "Try lookup again", exact: true }));
  const looking = retryPanel.getByRole("button", { name: "Looking up rate…", exact: true });
  await expect(looking).toBeDisabled();
  await expect(looking).toHaveAttribute("aria-busy", "true");
  releaseRetry();
  await expect(page).toHaveURL(/fx=retry/, { timeout: 30_000 });
  await page.unroute("**/transactions**");
});
