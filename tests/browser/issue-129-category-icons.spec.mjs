import { expect, test } from "@playwright/test";

// #129: category icons. The icon comes from the name by default, the owner can pick another one in Add category and in
// Category settings, and the saved pick shows in the list and the drawer header after a reload. Fixtures are synthetic
// and created through the page, in this run's own owner's data.
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: "serial" });

function rowFor(page, name) {
  return page.locator(".cat-row").filter({ has: page.locator(".cat-row-name", { hasText: name }) });
}

function drawerFor(page, name) {
  return page.getByRole("dialog", { name, exact: true });
}

async function openDrawer(page, name) {
  await rowFor(page, name).click();
  const dialog = drawerFor(page, name);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function createCategory(page, { name, kind = "expense" }) {
    // The type comes from the active tab (#200): an income category is added from the Income tab.
  await page.goto(kind === "income" ? "/categories?tab=income&create=category" : "/categories?create=category");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

function defineSuite(name, viewport) {
  // Both suites share one owner in this run, so every category name carries the suite name.
  test.describe(`category icons at ${name} ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("a new category shows the icon picked from its name, and the add form highlights that icon as the name is typed", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      await expect(dialog).toBeVisible();
      // #199: groups other than Most used are collapsed, so the default icon is checked in its open group.
      await dialog.getByLabel("Name", { exact: true }).fill("Dining shop");
      await expect(dialog.getByRole("button", { name: "Dining", exact: true })).toHaveAttribute("aria-pressed", "true");
      await dialog.getByLabel("Name", { exact: true }).fill("Zebra");
      // The neutral icon (tag) is in the Shopping group.
      await dialog.getByRole("button", { name: /^Shopping \d+ icons$/ }).click();
      await expect(dialog.getByRole("button", { name: "General", exact: true })).toHaveAttribute("aria-pressed", "true");
      await dialog.getByLabel("Name", { exact: true }).fill(`Dining out ${name}`);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page).toHaveURL(/categoryCreated=1/);
      await expect(rowFor(page, `Dining out ${name}`).locator("svg[data-icon]")).toHaveAttribute("data-icon", "fork");
    });

    test("a picked icon is saved, shows in the list and the drawer header, and survives a reload", async ({ page }) => {
      const label = `Dining saved ${name}`;
      await createCategory(page, { name: label });
      await page.goto("/categories");
      const dialog = await openDrawer(page, label);
      await expect(dialog.locator(".cat-tile-lg svg")).toHaveAttribute("data-icon", "fork");
      await dialog.getByRole("button", { name: "Category settings", exact: true }).click();
      const picker = dialog.getByRole("group", { name: "Icon", exact: true });
      await picker.getByRole("button", { name: "Subscriptions", exact: true }).click();
      await expect(picker.getByRole("button", { name: "Subscriptions", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(picker.getByRole("button", { name: "Dining", exact: true })).toHaveAttribute("aria-pressed", "false");
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      // Saving keeps the drawer open on the same category (its URL keeps ?selected).
      await expect(page).toHaveURL(/categorySaved=1/);
      await expect(dialog.locator(".cat-tile-lg svg")).toHaveAttribute("data-icon", "card");

      await page.reload();
      await expect(rowFor(page, label).locator("svg[data-icon]")).toHaveAttribute("data-icon", "card");
      await expect(drawerFor(page, label).locator(".cat-tile-lg svg")).toHaveAttribute("data-icon", "card");
      await drawerFor(page, label).getByRole("button", { name: "Category settings", exact: true }).click();
      await expect(drawerFor(page, label).getByRole("group", { name: "Icon", exact: true }).getByRole("button", { name: "Subscriptions", exact: true })).toHaveAttribute("aria-pressed", "true");
    });

    test("an unsaved icon pick is guarded like any other draft when the drawer closes", async ({ page }) => {
      const label = `Groceries guard ${name}`;
      await createCategory(page, { name: label });
      await page.goto("/categories");
      const dialog = await openDrawer(page, label);
      await dialog.getByRole("button", { name: "Category settings", exact: true }).click();
      // #199: Gifts sits in the collapsed Shopping group.
      await dialog.getByRole("group", { name: "Icon", exact: true }).getByRole("button", { name: /^Shopping \d+ icons$/ }).click();
      await dialog.getByRole("group", { name: "Icon", exact: true }).getByRole("button", { name: "Gifts", exact: true }).click();
      const discard = page.waitForEvent("dialog");
      const escape = page.keyboard.press("Escape");
      (await discard).dismiss();
      await escape;
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("group", { name: "Icon", exact: true }).getByRole("button", { name: "Gifts", exact: true })).toHaveAttribute("aria-pressed", "true");
    });
  });
}

defineSuite("desktop", DESKTOP);
defineSuite("phone", PHONE);
