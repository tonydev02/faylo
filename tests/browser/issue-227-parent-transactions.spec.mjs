// Issue #227: after the one-time setup a transaction goes under a subcategory, never directly under a top-level category. The
// fixture is synthetic yen, seeded through the local database container (psql) and the owner's own transaction RPC, as in #201.
// Console errors and page errors fail every test. The runner gives each file a new owner; the seed runs only while it has none.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const VIEWPORTS = [["desktop", DESKTOP], ["phone", PHONE]];
// The amount test 4 corrects the older row to, per size: the desktop run changes the row that the phone run then corrects.
const CORRECTED_AMOUNT = { desktop: "650", phone: "660" };

function authSession() {
  return readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8").then((text) => {
    const authState = JSON.parse(text);
    const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
    assert.ok(cookie, "the local synthetic owner session must exist");
    return JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  });
}

function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function tokyoMidnight(date) {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString();
}

async function apiJson(api, pathName, token, body) {
  const response = await api.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// A transaction of the owner, posted through the app's own RPC. A yen amount is converted at 1 (the identity snapshot the app
// records for yen); a foreign amount without a snapshot stays unconverted.
async function postTransaction(api, token, { kind, categoryId, amount, currency, merchant, snapshot, occurredOn: onDay = null }) {
  const occurredOn = onDay ?? tokyoToday();
  const id = await apiJson(api, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: kind,
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 227 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: tokyoMidnight(occurredOn),
  });
  if (snapshot) {
    await apiJson(api, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
      p_transaction_id: id,
      p_idempotency_key: randomUUID(),
      p_status: "resolved",
      p_rate_to_jpy: "1",
      p_source_kind: "identity",
      p_provider_code: null,
      p_rate_effective_on: occurredOn,
      p_fetched_at: null,
      p_provider_metadata: {},
      p_resolution_reason: null,
      p_cache_rates: [],
      p_cache_requested_from: null,
      p_cache_requested_through: null,
    });
  }
  return id;
}

function setSetUp(ownerId, isSetUp) {
  if (isSetUp) {
    psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${ownerId}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  } else {
    psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  }
}

// Console errors, warnings and page errors fail the test.
function guardConsole(page) {
  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") problems.push(`${message.type()}: ${message.text()}`);
  });
  return () => assert.deepEqual(problems, [], "no console errors, warnings or page errors");
}

const drawerName = (name) => ({ name, exact: true });
const addDrawer = (page) => page.getByRole("dialog", drawerName("Add expense"));
const correctDrawer = (page) => page.getByRole("dialog", drawerName("Correct transaction"));
const incomeDrawer = (page) => page.getByRole("dialog", drawerName("Add income"));
const field = (page) => page.locator("button#transaction-category");
// The picker's own listbox. Scoped, because the drawer's native selects also have options (role option).
const listbox = (page) => page.getByRole("listbox", drawerName("Category"));
const filterBox = (page) => page.getByRole("combobox", drawerName("Filter categories"));

// The fixture's categories. Education, Hobbies and Pets are top-level; Hobbies' only subcategory is archived after the seed.
const FIXTURE_EXPENSE = [
  { name: "Education", icon: "book", subs: ["Books", "Other Education"] },
  { name: "Food & Drinks", icon: "fork", subs: ["Lunch"] },
  { name: "Hobbies", icon: "heart", subs: ["Painting"] },
  { name: "Pets", icon: "card", subs: [] },
];
const FIXTURE_INCOME = [{ name: "Employment", icon: "briefcase", subs: ["Salary"] }];

// The owner's category ids, read by name.
function fixtureIds(ownerId) {
  const parentId = (name) => psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = '${name}' AND parent_id IS NULL`);
  return {
    education: parentId("Education"),
    food: parentId("Food & Drinks"),
    hobbies: parentId("Hobbies"),
    pets: parentId("Pets"),
    lunch: psql(`SELECT child.id FROM public.categories AS child JOIN public.categories AS parent ON parent.id = child.parent_id WHERE child.user_id = '${ownerId}' AND parent.name = 'Food & Drinks' AND child.name = 'Lunch'`),
    salary: psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Salary'`),
  };
}

test.describe("Transactions go under a subcategory after the setup", () => {
  let ownerId;
  let ids;

  // Seeded with the setup off: the older row is filed under Hobbies, a top-level category, as the rule allowed before the setup.
  test.beforeAll(async () => {
    const session = await authSession();
    ownerId = session.user.id;
    setSetUp(ownerId, false);
    const seeded = psql(`SELECT count(*) FROM public.categories WHERE user_id = '${ownerId}'`) !== "0";
    if (!seeded) {
      psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) SELECT '${ownerId}', 'Synthetic cash', 'cash', 'JPY', 0, current_date - 365, true WHERE NOT EXISTS (SELECT 1 FROM public.accounts WHERE user_id = '${ownerId}')`);
      const insert = (kind, name, parentSql, icon) => psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon) VALUES ('${ownerId}', '${kind}', '${name.replace(/'/g, "''")}', ${parentSql}, ${icon ? `'${icon}'` : "NULL"}) RETURNING id`);
      for (const [kind, groups] of [["expense", FIXTURE_EXPENSE], ["income", FIXTURE_INCOME]]) {
        for (const group of groups) {
          const parentId = insert(kind, group.name, "NULL", group.icon);
          for (const name of group.subs) insert(kind, name, `'${parentId}'`, null);
        }
      }
      // Painting is archived, so Hobbies has no active subcategory; then one expense is filed directly under Hobbies.
      psql(`UPDATE public.categories SET archived_at = now() WHERE user_id = '${ownerId}' AND name = 'Painting'`);
      const hobbies = psql(`SELECT id FROM public.categories WHERE user_id = '${ownerId}' AND name = 'Hobbies' AND parent_id IS NULL`);
      const api = await playwrightRequest.newContext();
      try {
        await postTransaction(api, session.access_token, { kind: "expense", categoryId: hobbies, amount: "500", currency: "JPY", merchant: "Synthetic older row", snapshot: true });
      } finally {
        await api.dispose();
      }
    }
    setSetUp(ownerId, true);
    ids = fixtureIds(ownerId);
  });

  test.beforeEach(async () => {
    setSetUp(ownerId, true);
    psql(`UPDATE public.categories SET archived_at = now() WHERE user_id = '${ownerId}' AND parent_id = '${ids.education}' AND archived_at IS NULL`);
    // Restoring a category runs a trigger that reads the signed-in owner, so the statement sets the owner's JWT subject first (#227).
    psql(`SET request.jwt.claim.sub = '${ownerId}'; UPDATE public.categories SET archived_at = NULL WHERE user_id = '${ownerId}' AND name = 'Salary'`);
  });

  for (const [label, viewport] of VIEWPORTS) {
    test.describe(`both sizes, ${label}`, () => {
      test.use({ viewport });

      test("1 a parent whose subcategories are archived is not offered until it gets one", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await field(page).click();
        await expect(filterBox(page)).toBeVisible();
        await expect(listbox(page).getByRole("group", drawerName("Education"))).toHaveCount(0);
        await expect(listbox(page).getByRole("option", drawerName("Education"))).toHaveCount(0);
        await expect(listbox(page).getByRole("option", drawerName("Hobbies"))).toHaveCount(0);
        await expect(listbox(page).getByRole("option", drawerName("Pets"))).toHaveCount(0);
        await expect(listbox(page).getByRole("group", drawerName("Food & Drinks"))).toBeVisible();
        await filterBox(page).fill("educ");
        await expect(page.getByText("No category matches “educ”. Add it from Categories.")).toBeVisible();

        // Education gets a subcategory on the Categories page; the picker then offers it under its heading.
        await page.goto("/categories?create=category");
        const createDialog = page.getByRole("dialog", drawerName("Add category"));
        await expect(createDialog).toBeVisible();
        await createDialog.getByRole("radio", drawerName("Subcategory")).check();
        await createDialog.getByLabel("Under").selectOption({ label: "Education" });
        await createDialog.getByLabel("Name", { exact: true }).fill("Seminars");
        await createDialog.getByRole("button", drawerName("Save")).click();
        await expect(createDialog).toBeHidden();

        await page.goto("/transactions?create=expense");
        await expect(addDrawer(page)).toBeVisible();
        await field(page).click();
        await expect(listbox(page).getByRole("group", drawerName("Education"))).toBeVisible();
        await expect(listbox(page).getByRole("option", drawerName("Seminars"))).toBeVisible();
        await filterBox(page).fill("Seminars");
        await filterBox(page).press("Enter");
        await expect(field(page)).toHaveText("Education › Seminars");
        await page.locator("#transaction-amount").fill("700");
        await page.getByRole("button", drawerName("Save transaction")).click();
        await expect(page.locator(".transaction-inspector-facts dd").first()).toHaveText("Education › Seminars");
        assertNoProblems();
      });

      test("3 no subcategory of a kind at all", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        psql(`UPDATE public.categories SET archived_at = now() WHERE user_id = '${ownerId}' AND name = 'Salary'`);
        await page.goto("/transactions?create=income");
        await expect(incomeDrawer(page)).toBeVisible();
        await expect(page.locator("button#transaction-category")).toHaveCount(0);
        const options = page.locator("select#transaction-category option");
        await expect(options).toHaveCount(1);
        await expect(options).toHaveText("Choose category");
        await expect(page.getByText("Add an income subcategory in Categories before saving.")).toBeVisible();
        await expect(page.getByRole("button", drawerName("Save transaction"))).toBeDisabled();
        assertNoProblems();
      });

      test("4 an older row directly under a parent keeps its category when the amount is corrected", async ({ page }) => {
        const assertNoProblems = guardConsole(page);
        const postedId = psql(`SELECT id FROM public.transactions WHERE user_id = '${ownerId}' AND category_id = '${ids.hobbies}' AND status = 'posted'`);
        await page.goto(`/transactions?selected=${postedId}&edit=1`);
        await expect(correctDrawer(page)).toBeVisible();
        await expect(field(page)).toHaveText("Hobbies");
        await expect(page.locator('input[name="categoryId"]')).toHaveValue(ids.hobbies);
        await expect(page.locator("#transaction-category-hint")).toHaveCount(0);
        const amount = CORRECTED_AMOUNT[label];
        await page.locator("#transaction-amount").fill(amount);
        await page.locator("#correction-reason").fill("Synthetic correction");
        await page.getByRole("button", drawerName("Save correction")).click();
        await expect(page.locator(".transaction-inspector-facts dd").first()).toHaveText("Hobbies");
        assert.equal(Number(psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}' AND category_id = '${ids.hobbies}' AND status = 'posted'`)), 1);
        assert.equal(Number(psql(`SELECT sum(amount) FROM public.transactions WHERE user_id = '${ownerId}' AND category_id = '${ids.hobbies}' AND status = 'posted'`)), Number(amount));
        assertNoProblems();
      });
    });
  }

  test.describe("desktop only", () => {
    test.use({ viewport: DESKTOP });

    test("2 a save from a page opened before the setup is refused with the reason", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      const transactionCount = () => psql(`SELECT count(*) FROM public.transactions WHERE user_id = '${ownerId}'`);
      setSetUp(ownerId, false);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      await page.locator("select#transaction-category").selectOption(ids.education);
      await page.locator("#transaction-amount").fill("300");
      // The setup is run after the page has read the categories.
      setSetUp(ownerId, true);
      const before = transactionCount();
      await page.getByRole("button", drawerName("Save transaction")).click();
      await expect(page.locator("#transaction-category-error")).toHaveText("This category has no active subcategories. Add one in Categories, or choose another category.");
      await expect(page.locator("#transaction-category")).toBeFocused();
      await expect(page.locator("#transaction-amount")).toHaveValue("300");
      assert.equal(transactionCount(), before, "no transaction was added");
      assertNoProblems();
    });

    test("5 before the setup the select is unchanged", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      setSetUp(ownerId, false);
      await page.goto("/transactions?create=expense");
      await expect(addDrawer(page)).toBeVisible();
      const select = page.locator("select#transaction-category");
      await expect(select).toBeVisible();
      const texts = await select.locator("option").allTextContents();
      assert.ok(texts.includes("Education") && texts.includes("Pets") && texts.includes("Food & Drinks › Lunch"), texts.join(" | "));
      await select.selectOption(ids.pets);
      await page.locator("#transaction-amount").fill("200");
      await page.getByRole("button", drawerName("Save transaction")).click();
      await expect(page.locator(".transaction-inspector-facts dd").first()).toHaveText("Pets");
      assertNoProblems();
    });
  });
});
