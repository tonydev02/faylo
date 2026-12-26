import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #200: the two-layer Categories page. Parents are collapsed by default; the far-left expander is the only expander;
// the rest of a row opens its drawer. The fixture is synthetic yen, seeded through the local database container (psql), so
// every expected figure below is written out here. Console errors and page errors fail every test.

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const FOOD = "Food & Drinks";
const HOUSING = "Housing & Utilities";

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

function currentMonthStart() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-01`;
}

// The owner's categories: two parents with subcategories (Food & Drinks has an archived Snacks with a budget), a parent with
// its own budget, and an income parent. Budgets are written for the current period.
function seedTwoLayer(ownerId) {
  const month = currentMonthStart();
  psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}'`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IS NOT NULL`);
  psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}'`);
  psql(`DELETE FROM public.category_setups WHERE user_id = '${ownerId}'`);
  const insert = (kind, name, parentSql, icon, tint) => psql(`INSERT INTO public.categories (user_id, kind, name, parent_id, icon, tint) VALUES ('${ownerId}', '${kind}', '${name}', ${parentSql}, '${icon}', ${tint ? `'${tint}'` : "NULL"}) RETURNING id`);
  const food = insert("expense", FOOD, "NULL", "fork", "green");
  const lunch = insert("expense", "Lunch", `'${food}'`, "sandwich", null);
  const dinner = insert("expense", "Dinner", `'${food}'`, "soup", null);
  insert("expense", `Other ${FOOD}`, `'${food}'`, "fork", null);
  const snacks = insert("expense", "Snacks", `'${food}'`, "cookie", null);
  const housing = insert("expense", HOUSING, "NULL", "house", "blue");
  insert("expense", "Rent", `'${housing}'`, "house", null);
  insert("expense", `Other ${HOUSING}`, `'${housing}'`, "house", null);
  const employment = insert("income", "Employment", "NULL", "briefcase", "green");
  insert("income", "Salary", `'${employment}'`, "banknote", null);
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${ownerId}', '${food}', '${month}', 50000), ('${ownerId}', '${lunch}', '${month}', 9000), ('${ownerId}', '${dinner}', '${month}', 12000), ('${ownerId}', '${snacks}', '${month}', 2000)`);
  psql(`UPDATE public.categories SET archived_at = now() WHERE id = '${snacks}'`);
  return { food, lunch, dinner, snacks, housing };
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

async function openCategories(page, query = "") {
  await page.goto(`/categories${query}`);
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`);

// The name of one row, matched exactly (so "Food & Drinks" does not match "Other Food & Drinks"), and the row's link.
function nameCell(page, name) {
  return page.locator(".cat-row-name").filter({ hasText: new RegExp(`^${escapeRe(name)}$`) });
}

function rowLink(page, name) {
  return page.locator(".cat-row-open").filter({ has: nameCell(page, name) });
}

function expanderFor(page, name) {
  return page.getByRole("button", { name: new RegExp(`^(Expand|Collapse) ${escapeRe(name)}$`) });
}

test.describe.configure({ mode: "serial" });

for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  test.describe(`Categories two layers (${label})`, () => {
    test.use({ viewport });

    let ownerId;
    let ids;

    test.beforeAll(async () => {
      const session = await authSession();
      ownerId = session.user.id;
      ids = seedTwoLayer(ownerId);
      setSetUp(ownerId, true);
    });

    test("parents are collapsed by default, and the far-left expander is the only expander", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page);
      await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "false");
      await expect(nameCell(page, "Lunch")).toBeHidden();
      // The rest of the row opens the drawer and does not expand the parent.
      await rowLink(page, FOOD).click();
      await expect(page).toHaveURL(/selected=/);
      await expect(page.getByRole("dialog", { name: FOOD, exact: true })).toBeVisible();
      assertNoProblems();
    });

    test("one expander opens its subcategories, Expand all opens every parent, and Collapse all closes them", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page);
      await expanderFor(page, FOOD).click();
      await expect(page).toHaveURL(new RegExp(`open=${ids.food}`));
      await expect(expanderFor(page, FOOD)).toHaveAttribute("aria-expanded", "true");
      await expect(nameCell(page, "Lunch")).toBeVisible();
      await expect(nameCell(page, "Rent")).toBeHidden();
      await page.getByRole("link", { name: "Expand all", exact: true }).click();
      await expect(nameCell(page, "Rent")).toBeVisible();
      await page.getByRole("link", { name: "Collapse all", exact: true }).click();
      await expect(nameCell(page, "Rent")).toBeHidden();
      assertNoProblems();
    });

    test("the list columns do not move when a parent expands", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page);
      const spentX = () => page.locator(".cat-row-spent").first().evaluate((node) => Math.round(node.getBoundingClientRect().left));
      const before = await spentX();
      await expanderFor(page, FOOD).click();
      await expect(nameCell(page, "Lunch")).toBeVisible();
      expect(await spentX()).toBe(before);
      assertNoProblems();
    });

    test("the expanded state survives a drawer and a close", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page);
      await expanderFor(page, FOOD).click();
      await expect(page).toHaveURL(new RegExp(`open=${ids.food}`));
      await rowLink(page, "Lunch").click();
      await expect(page.getByRole("dialog", { name: "Lunch", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(nameCell(page, "Lunch")).toBeVisible();
      assertNoProblems();
    });

    test("the parent drawer shows the subcategory line and Category transactions with the period", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
      const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText("3 subcategories · ¥23,000 budgeted across them")).toBeVisible();
      const link = drawer.getByRole("link", { name: /Category transactions/ });
      await expect(link).toHaveAttribute("href", new RegExp(`/transactions\\?category=${ids.food}&period=\\d{4}-\\d{2}$`));
      assertNoProblems();
    });

    test("the subcategory drawer offers Move to another category in its settings", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
      const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
      await drawer.getByRole("button", { name: "Category settings" }).click();
      await expect(drawer.getByLabel("Move to another category")).toBeVisible();
      assertNoProblems();
    });

    test("a parent budget below its subcategories is refused with the real numbers on the field", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page, `?selected=${ids.food}&open=${ids.food}`);
      const drawer = page.getByRole("dialog", { name: FOOD, exact: true });
      await drawer.getByRole("button", { name: "Edit budget" }).click();
      const field = drawer.getByLabel("Monthly limit · JPY").first();
      await field.fill("15,000");
      await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
      await expect(drawer.getByRole("alert")).toContainText("Food & Drinks has ¥23,000 in subcategory budgets. Set at least ¥23,000, or lower a subcategory first.");
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("15,000");
      assertNoProblems();
    });

    test("a subcategory that takes the sum over its parent is refused with the real numbers", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page, `?selected=${ids.lunch}&open=${ids.food}`);
      const drawer = page.getByRole("dialog", { name: "Lunch", exact: true });
      await drawer.getByRole("button", { name: "Edit budget" }).click();
      await drawer.getByLabel("Monthly limit · JPY").first().fill("40,000");
      await drawer.getByRole("button", { name: "Save", exact: true }).first().click();
      // Lunch 40,000 + Dinner 12,000 + archived Snacks 2,000 = 54,000, which is 4,000 over the parent's 50,000.
      await expect(drawer.getByRole("alert")).toContainText("Food & Drinks’ subcategory budgets would add up to ¥54,000, more than its ¥50,000 budget.");
      await expect(drawer.getByRole("alert")).toContainText("Lower another subcategory by ¥4,000");
      assertNoProblems();
    });

    test("a subcategory is added under a parent, and a name already used there is refused on its field", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page, `?create=category&open=${ids.food}`);
      const drawer = page.getByRole("dialog", { name: "Add category", exact: true });
      await expect(drawer.getByRole("radio", { name: "Subcategory", exact: true })).toHaveAttribute("aria-checked", "true");
      await drawer.getByLabel("Under").selectOption({ label: FOOD });
      await drawer.getByLabel("Name").fill("lunch");
      await drawer.getByRole("button", { name: "Add subcategory", exact: true }).click();
      await expect(drawer.getByRole("alert")).toContainText("already used");
      await expect(drawer.getByLabel("Name")).toBeFocused();
      assertNoProblems();
    });

    test("the income tab lists parents with Received at the right and no budgets", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      await openCategories(page, "?tab=income");
      await expect(page.getByRole("tab", { name: /Income/ })).toHaveAttribute("aria-selected", "true");
      await expect(nameCell(page, "Employment")).toBeVisible();
      await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();
      assertNoProblems();
    });

    test("before the one-time setup a quiet line says subcategories come later, and the list has no expander", async ({ page }) => {
      const assertNoProblems = guardConsole(page);
      // Before the one-time setup an owner has no subcategories (setup creates them), so the not-set-up fixture is flat.
      psql(`DELETE FROM public.category_budgets WHERE user_id = '${ownerId}'`);
      psql(`DELETE FROM public.categories WHERE user_id = '${ownerId}' AND parent_id IS NOT NULL`);
      setSetUp(ownerId, false);
      try {
        await openCategories(page);
        await expect(page.getByText("Subcategories are available once your categories are set up.")).toBeVisible();
        // The shell's "Collapse sidebar" button shares the wording, so the check is on the list's own expander class.
        await expect(page.locator(".cat-expander")).toHaveCount(0);
      } finally {
        ids = seedTwoLayer(ownerId);
        setSetUp(ownerId, true);
      }
      assertNoProblems();
    });
  });
}
