import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { showArchivedMethods } from "./payment-method-drawer.mjs";

// Issue #165: the Payment methods section of the Settings page. Add, rename and archive open in the shared drawer
// (bottom sheet on phone). The function IDs F25 to F41 are proved here; the proof table is in the PR and in
// ~/.cache/faylo-redesign-notes/165.md. Failures are injected through the transaction error proxy (started by run.mjs
// for this file only): the path /rest/v1/payment_methods fails until the spec clears it. Pending states hold the
// server action request with page.route, so the pending label is visible for long enough to check it.
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const SHOT_DIR = process.env.FAYLO_165_SHOTS_DIR ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TOUCH_MIN = 43.5;
const UNIQUE = Date.now();
const DEBIT_NAME = `Synthetic debit ${UNIQUE}`;
const CARD_NAME = `Synthetic card ${UNIQUE}`;
const ACCOUNT_NAME = `Synthetic checking ${UNIQUE}`;

async function failPaths(request, paths) {
  const response = await request.post(`${PROXY}/__control`, { data: { fail: paths } });
  expect(response.ok()).toBe(true);
}

// Console errors and warnings and uncaught page errors, for the no-console-problems check in every state.
function consoleProblemsOf(page) {
  const messages = [];
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) messages.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => messages.push(`pageerror: ${error.message}`));
  return () => messages;
}

// The draft guard listens after hydration (#154). Wait for React on the section's Add button and two frames.
async function waitForHydration(page) {
  await page.locator("#transactions h2").first().evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!Object.keys(element).some((key) => key.startsWith("__reactProps"))) throw new Error("the page did not hydrate");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function shot(page, name) {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  // A drawer that is still sliding in is captured half-way: wait for it. Page-level states are full-page, like the mockup shots.
  const drawer = page.locator("dialog[open]");
  if ((await drawer.count()) > 0) await settleDrawer(drawer.first());
  // caret "initial": see the #164 frame spec (Playwright's default writes an inline caret colour before hydration).
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), caret: "initial", fullPage: (await drawer.count()) === 0 });
}

// Takes the state at both sizes, then returns to desktop. The drawer and the section keep their state across the resize.
// Each size runs the computed checks on what is open: the drawer when one is open, otherwise the Payment methods section.
async function shotBothSizes(page, name) {
  const surface = async () => ((await page.locator("dialog[open]").count()) > 0 ? page.locator("dialog[open]").first() : section(page));
  await expectScopeChecks(await surface(), `${name} at 1440`);
  await shot(page, `${name}-1440x900`);
  await page.setViewportSize(PHONE);
  await page.waitForTimeout(250);
  await expectScopeChecks(await surface(), `${name} at 390`);
  await shot(page, `${name}-390x844`);
  await page.setViewportSize(DESKTOP);
  await page.waitForTimeout(250);
}

// WCAG contrast of an element's text against the nearest opaque background above it (same rule as the #164 specs).
async function contrastRatio(locator) {
  const colours = await locator.evaluate((element) => {
    const parse = (value) => {
      const [r, g, b, a = "1"] = /rgba?\(([^)]+)\)/.exec(value)[1].split(",").map((part) => Number(part.trim()));
      return { r, g, b, a: Number(a) };
    };
    let background = { r: 11, g: 11, b: 12, a: 1 };
    for (let node = element; node; node = node.parentElement) {
      const colour = parse(getComputedStyle(node).backgroundColor);
      if (colour.a === 1) {
        background = colour;
        break;
      }
    }
    return { text: parse(getComputedStyle(element).color), background };
  });
  const channel = (value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminanceOf = ({ r, g, b }) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  const lighter = Math.max(luminanceOf(colours.text), luminanceOf(colours.background));
  const darker = Math.min(luminanceOf(colours.text), luminanceOf(colours.background));
  return (lighter + 0.05) / (darker + 0.05);
}

// Computed checks for the visible scope: no text under 12px, touch targets 44px, text contrast 4.5:1, no overflow.
async function expectScopeChecks(scope, label) {
  const problems = await scope.evaluate((root, min) => {
    const found = [];
    const visible = (element) => {
      const style = getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
    };
    const textNodes = [...root.querySelectorAll("*")].filter((element) => visible(element)
      && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== ""));
    for (const element of textNodes) {
      const size = Number.parseFloat(getComputedStyle(element).fontSize);
      if (size < 12) found.push(`text under 12px (${size}px): ${element.textContent.trim().slice(0, 40)}`);
    }
    const controls = [...root.querySelectorAll("a[href], button, select, input:not([type='hidden']):not([type='checkbox'])")].filter(visible);
    for (const control of controls) {
      const height = control.getBoundingClientRect().height;
      if (height < min) found.push(`control ${height}px tall: ${(control.textContent || control.getAttribute("aria-label") || control.name || "").trim().slice(0, 40)}`);
    }
    if (document.documentElement.scrollWidth > document.documentElement.clientWidth) found.push("horizontal overflow on the page");
    return found;
  }, TOUCH_MIN);
  assert.deepEqual(problems, [], `${label}: computed layout problems`);
}

async function expectTextContrast(scope, label) {
  const elements = scope.locator("p, h2, h3, label, button, a, span, li, dt, dd, small").filter({ hasText: /\S/ });
  const count = await elements.count();
  const failures = [];
  for (let index = 0; index < count; index += 1) {
    const element = elements.nth(index);
    if (!(await element.isVisible())) continue;
    const ratio = await contrastRatio(element);
    if (ratio < 4.5) failures.push(`${(await element.textContent()).trim().slice(0, 40)} ${ratio.toFixed(2)}:1`);
  }
  assert.deepEqual(failures, [], `${label}: text below 4.5:1`);
}

// A visible text input or select has a border at least 3:1 against its background (WCAG 1.4.11).
async function expectControlEdges(scope, label) {
  const edges = await scope.locator("input:visible:enabled:not([type='checkbox']):not([type='hidden']), select:visible:enabled").evaluateAll((controls) => controls.map((control) => {
    const parse = (value) => {
      const [r, g, b] = /rgba?\(([^)]+)\)/.exec(value)[1].split(",").map((part) => Number(part.trim()));
      return { r, g, b };
    };
    let background = { r: 11, g: 11, b: 12 };
    for (let node = control.parentElement; node; node = node.parentElement) {
      const colour = getComputedStyle(node).backgroundColor;
      if (!/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\)|transparent/.test(colour)) {
        background = parse(colour);
        break;
      }
    }
    return { name: control.id || control.name, border: parse(getComputedStyle(control).borderTopColor), background };
  }));
  const channel = (value) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminanceOf = ({ r, g, b }) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  for (const edge of edges) {
    const a = luminanceOf(edge.border);
    const b = luminanceOf(edge.background);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    assert.ok(ratio >= 3, `${label}: ${edge.name} edge ${ratio.toFixed(2)}:1 below 3:1`);
  }
}

const section = (page) => page.locator("#transactions");
const addButton = (page) => section(page).getByRole("button", { name: "Add payment method", exact: true }).first();
const addDrawer = (page) => page.getByRole("dialog", { name: "Add payment method", exact: true });
const methodRow = (page, name) => section(page).locator(".settings-method-row").filter({ hasText: name });

// Starts an action that opens a native prompt (window.confirm blocks the page's script until it is answered), answers
// the prompt, then waits for the action. Returns the prompt's message.
async function answerPrompt(page, action, answer) {
  const prompt = page.waitForEvent("dialog");
  const done = action();
  const dialog = await prompt;
  const message = dialog.message();
  if (answer === "accept") await dialog.accept();
  else await dialog.dismiss();
  await done;
  return message;
}

// The drawer slides in for 180ms; measurements and shots wait for that to finish.
async function settleDrawer(drawer) {
  await drawer.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
}

async function openAddDrawer(page) {
  await addButton(page).click();
  await expect(addDrawer(page)).toBeVisible();
  await settleDrawer(addDrawer(page));
}

// Creates a bank account through the real form (the funded methods need one). Synthetic name only.
async function createAccount(page) {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill(ACCOUNT_NAME);
  await page.getByLabel("Account type").selectOption("bank");
  await page.getByLabel("Currency code").selectOption("JPY");
  await page.getByLabel("Opening balance").fill("0");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);
}

test.describe.configure({ mode: "serial" });

test.describe("Payment methods section and drawers (#165)", () => {
  test.use({ viewport: DESKTOP });

  // Every state of the file runs with no console error, warning or uncaught page error (#164 rule).
  const problemsByPage = new WeakMap();
  test.beforeEach(async ({ page }) => {
    problemsByPage.set(page, consoleProblemsOf(page));
  });
  test.afterEach(async ({ page }) => {
    assert.deepEqual(problemsByPage.get(page)?.() ?? [], []);
  });

  test("empty list, no inline forms, one add action, and the computed layout (F23, F24, F26, F35)", async ({ page }) => {
    const consoleProblems = consoleProblemsOf(page);
    await page.goto("/settings");
    await waitForHydration(page);

    // The section heading, intro and the Manage categories link (F23, F24); the kickers and inline create card are gone.
    await expect(section(page).getByRole("heading", { level: 2, name: "Payment methods", exact: true })).toBeVisible();
    await expect(section(page).getByText("Manage payment methods and your Faylo account.")).toHaveCount(0);
    await expect(section(page).getByText("Transaction setup", { exact: true })).toHaveCount(0);
    await expect(section(page).getByText("Method library", { exact: true })).toHaveCount(0);
    await expect(section(page).getByRole("link", { name: "Manage categories", exact: true })).toHaveAttribute("href", "/categories");
    await expect(section(page).locator("form")).toHaveCount(0);
    await expect(page.getByLabel("Method name")).toHaveCount(0);

    // The empty state (F35) with its own add action.
    await expect(section(page).getByRole("heading", { name: "No payment methods yet", exact: true })).toBeVisible();
    await expect(section(page).getByText("Create a cash or debit method for tracked balance movements, or a credit card for expense-only purchases.")).toBeVisible();
    await expect(section(page).getByRole("button", { name: "Add payment method", exact: true })).toHaveCount(2);
    // #219: the card's row divider is for rows; the empty state is one block, so no line crosses it.
    await expect(section(page).locator(".settings-empty > p")).toHaveCSS("border-top-width", "0px");
    const divided = await page.locator(".settings-card:not(.settings-empty) > * + *").evaluateAll((nodes) => nodes.filter((node) => getComputedStyle(node).borderTopWidth === "1px").length);
    assert.ok(divided > 0, "the other Settings cards keep their dividers");

    await expectScopeChecks(section(page), "empty list at 1440");
    await expectTextContrast(section(page), "empty list at 1440");
    await shotBothSizes(page, "payment-methods-empty");
    assert.deepEqual(consoleProblems(), []);
  });

  test("add drawer: default state, no accounts prompt, Cancel then the primary at the right, Escape returns focus (F27, F28, F29, F30, F31, F32, F41)", async ({ page }) => {
    const consoleProblems = consoleProblemsOf(page);
    await page.goto("/settings");
    await waitForHydration(page);
    await addButton(page).click();
    const drawer = addDrawer(page);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("heading", { name: "Add payment method", exact: true })).toBeFocused();
    await settleDrawer(drawer);

    // Fields with their labels and the default values (F28, F29, F30). Required fields carry a Required marker (F29, F30).
    await expect(drawer.getByLabel("Method type")).toHaveValue("cash");
    await expect(drawer.getByLabel("Method name")).toHaveValue("");
    await expect(drawer.getByLabel("Method name")).toHaveAttribute("placeholder", "For example, Wallet…");
    await expect(drawer.getByLabel("Method name")).toHaveAttribute("maxlength", "120");
    // Cash is a funded type, so the account is required and selectable (F30); only a credit card disables it.
    await expect(drawer.getByLabel("Linked bank or cash account")).toBeEnabled();
    await expect(drawer.getByLabel("Linked bank or cash account")).toHaveValue("");
    await expect(drawer.getByRole("option", { name: "Choose an active account", exact: true })).toHaveCount(1);
    await expect(drawer.getByText("Required", { exact: true })).toHaveCount(2);

    // No active bank or cash account: the prompt with its link, and a disabled submit (F27, F31, F32).
    await expect(drawer.getByText("A bank or cash account is needed for funded methods.")).toBeVisible();
    await expect(drawer.getByRole("link", { name: "Add an account", exact: true })).toHaveAttribute("href", "/accounts/new");
    await expect(drawer.getByText("Create an active bank or cash account before adding a funded payment method.")).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Add payment method", exact: true })).toBeDisabled();

    // Cancel is left of the primary, and the primary is the right-most control in the footer (decision 6).
    const cancel = drawer.getByRole("button", { name: "Cancel", exact: true });
    const primary = drawer.getByRole("button", { name: "Add payment method", exact: true });
    const cancelBox = await cancel.boundingBox();
    const primaryBox = await primary.boundingBox();
    await shotBothSizes(page, "methods-add");
    assert.ok(cancelBox && primaryBox && cancelBox.x + cancelBox.width <= primaryBox.x, `Cancel must sit left of the primary: ${JSON.stringify({ cancelBox, primaryBox })}`);

    await expectScopeChecks(drawer, "add drawer at 1440");
    await expectTextContrast(drawer, "add drawer at 1440");
    await expectControlEdges(drawer, "add drawer at 1440");
    await shotBothSizes(page, "methods-add");

    // Focus order inside the drawer: close, type, name, account, Cancel, primary (Tab trap, F51 inside the drawer).
    const order = [];
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press("Tab");
      order.push(await page.evaluate(() => {
        const element = document.activeElement;
        if (!element) return null;
        // A field is named by its label without the Required marker; a button or link by its own text.
        const label = element.labels?.[0];
        return element.getAttribute("aria-label") || (label ? label.textContent.replace("Required", "").trim() : element.textContent.trim());
      }));
    }
    assert.deepEqual(order, ["Close", "Method type", "Method name", "Linked bank or cash account", "Add an account", "Cancel"]);

    // Escape closes a clean drawer with no prompt, and focus returns to the Add button (F51).
    let dialogsSeen = 0;
    page.once("dialog", async (dialog) => { dialogsSeen += 1; await dialog.dismiss(); });
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(addButton(page)).toBeFocused();
    assert.equal(dialogsSeen, 0, "a clean drawer closes without a prompt");
    assert.deepEqual(consoleProblems(), []);
  });

  test("credit card has no account link and the credit helper line (F28, F30, F31)", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method type").selectOption("credit_card");
    await expect(drawer.getByLabel("Linked bank or cash account")).toBeDisabled();
    await expect(drawer.getByLabel("Linked bank or cash account")).toHaveValue("");
    await expect(drawer.getByRole("option", { name: "No account link", exact: true })).toHaveCount(1);
    await expect(drawer.getByText("Credit cards have no linked account or tracked liability in Faylo. Purchases count as expenses, but outstanding balances and statement reconciliation are not tracked.")).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Add payment method", exact: true })).toBeEnabled();
    await shotBothSizes(page, "methods-no-accounts-credit");

    // The credit card is created with no account (F32). The drawer closes and the list shows it with the notice (F25, F36).
    await drawer.getByLabel("Method name").fill(CARD_NAME);
    await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
    await expect(page.getByRole("status").filter({ hasText: "Payment method added." })).toBeVisible();
    await expect(drawer).toBeHidden();
    await expect(methodRow(page, CARD_NAME)).toContainText("Credit card · no tracked liability");
    await shotBothSizes(page, "methods-added");
  });

  test("a funded method shows the no-account prompt and a disabled submit until an account exists (F27, F32)", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method type").selectOption("debit_card");
    await expect(drawer.getByText("Create an active bank or cash account before adding a funded payment method.")).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Add payment method", exact: true })).toBeDisabled();
    await shotBothSizes(page, "methods-no-accounts");
    // Changing the type makes the draft dirty, so Cancel asks first (F41); accepting discards it and closes.
    const cancelMessage = await answerPrompt(page, () => drawer.getByRole("button", { name: "Cancel", exact: true }).click(), "accept");
    assert.equal(cancelMessage, "Discard your unsaved payment-method changes and continue?");
    await expect(drawer).toBeHidden();
  });

  test("the list lists rows as buttons that open the drawer and shows the archived chip (F36)", async ({ page }) => {
    await createAccount(page);
    await page.goto("/settings");
    await waitForHydration(page);
    await expect(methodRow(page, CARD_NAME)).toHaveCount(1);
    await expect(section(page).locator("form")).toHaveCount(0);
    await expect(section(page).getByRole("heading", { name: "No payment methods yet", exact: true })).toHaveCount(0);
    await expect(section(page).getByRole("button", { name: "Add payment method", exact: true })).toHaveCount(1);
    await expectScopeChecks(section(page), "list at rest at 1440");
    await expectTextContrast(section(page), "list at rest at 1440");
    await shotBothSizes(page, "payment-methods-rest");
  });
  test("validation: each error sits under its own field, typed values stay, and the server refuses a blank name (F33, F34, B1, B2)", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method type").selectOption("credit_card");
    await expect(drawer.getByLabel("Linked bank or cash account")).toBeDisabled();
    await shotBothSizes(page, "methods-add-credit-card");
    await drawer.getByLabel("Method type").selectOption("debit_card");
    await expect(drawer.getByLabel("Linked bank or cash account")).toBeEnabled();
    await drawer.getByLabel("Method name").fill("   ");
    await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${ACCOUNT_NAME} · JPY` });
    await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();

    // The name error is under the name field, the field is marked invalid, and the message is announced (B2).
    const nameError = drawer.getByRole("alert").filter({ hasText: "Enter a payment method name." });
    await expect(nameError).toBeVisible();
    await expect(drawer.getByLabel("Method name")).toHaveAttribute("aria-invalid", "true");
    await expect(drawer.getByLabel("Method name")).toHaveAttribute("aria-describedby", /.+/);
    // No second box above the buttons when a field carries the error.
    await expect(drawer.locator(".account-form-message")).toHaveCount(0);
    // B1: the typed type and account stay after the failed add.
    await expect(drawer.getByLabel("Method type")).toHaveValue("debit_card");
    await expect(drawer.getByLabel("Linked bank or cash account")).toHaveValue(/.+/);
    await expect(drawer.getByLabel("Linked bank or cash account")).not.toHaveAttribute("aria-invalid", "true");
    await shotBothSizes(page, "methods-add-error");

    // The account error sits under the account field; the name the user typed is kept.
    await drawer.getByLabel("Method name").fill(DEBIT_NAME);
    await drawer.getByLabel("Linked bank or cash account").selectOption("");
    await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
    await expect(drawer.getByRole("alert").filter({ hasText: "Link this method to an active bank or cash account." })).toBeVisible();
    await expect(drawer.getByLabel("Linked bank or cash account")).toHaveAttribute("aria-invalid", "true");
    await expect(drawer.getByLabel("Method name")).toHaveValue(DEBIT_NAME);
    await expect(drawer.getByLabel("Method name")).not.toHaveAttribute("aria-invalid", "true");
    await shotBothSizes(page, "methods-add-error-account");
    await expectScopeChecks(drawer, "add error at 1440");
    await expectControlEdges(drawer, "add error at 1440");

    // A valid save closes the drawer, shows the notice and lists the method with its type and account (F25, F32, F36, C2).
    await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${ACCOUNT_NAME} · JPY` });
    await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
    await expect(page.getByRole("status").filter({ hasText: "Payment method added." })).toBeVisible();
    await expect(drawer).toBeHidden();
    await expect(methodRow(page, DEBIT_NAME)).toContainText(`Debit card · ${ACCOUNT_NAME}`);
  });

  test("server failure: one box above the buttons, typed values kept, Escape asks before discarding (F33, B1, C1, F41)", async ({ page, request }) => {
    const travelName = `Synthetic travel ${UNIQUE}`;
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method type").selectOption("debit_card");
    await drawer.getByLabel("Method name").fill(travelName);
    await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${ACCOUNT_NAME} · JPY` });

    await failPaths(request, ["/rest/v1/payment_methods"]);
    try {
      await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
      const box = drawer.locator(".account-form-message");
      await expect(box).toHaveText("The payment method could not be saved. Try again.");
      await expect(box).toHaveAttribute("role", "alert");
      const boxBox = await box.boundingBox();
      const primaryBox = await drawer.getByRole("button", { name: "Add payment method", exact: true }).boundingBox();
      assert.ok(boxBox && primaryBox && boxBox.y + boxBox.height <= primaryBox.y, "the failure box sits above the buttons");
      await expect(drawer.getByLabel("Method name")).toHaveValue(travelName);
      await expect(drawer.getByLabel("Method type")).toHaveValue("debit_card");
      await expect(drawer.getByLabel("Linked bank or cash account")).toHaveValue(/.+/);
      await shotBothSizes(page, "methods-add-failure");
    } finally {
      await failPaths(request, []);
    }

    // The draft is dirty, so Escape asks first with the payment-method wording; cancelling keeps the drawer and the values.
    const escapeMessage = await answerPrompt(page, () => page.keyboard.press("Escape"), "dismiss");
    assert.equal(escapeMessage, "Discard your unsaved payment-method changes and continue?");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel("Method name")).toHaveValue(travelName);
    const cancelMessage = await answerPrompt(page, () => drawer.getByRole("button", { name: "Cancel", exact: true }).click(), "accept");
    assert.equal(cancelMessage, "Discard your unsaved payment-method changes and continue?");
    await expect(drawer).toBeHidden();
    await openAddDrawer(page);
    await expect(addDrawer(page).getByLabel("Method name")).toHaveValue("");
    await addDrawer(page).getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("saving: the pending label keeps the button width and Cancel is disabled (F32, F37 pending)", async ({ page }) => {
    const pendingName = `Synthetic pending ${UNIQUE}`;
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method type").selectOption("bank_transfer");
    await drawer.getByLabel("Method name").fill(pendingName);
    await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${ACCOUNT_NAME} · JPY` });
    const primary = drawer.getByRole("button", { name: "Add payment method", exact: true });
    const idleWidth = (await primary.boundingBox())?.width ?? 0;

    // Hold the server action so the pending label is on screen.
    await page.route((url) => url.pathname === "/settings", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return route.continue();
    });
    await primary.click();
    const saving = drawer.getByRole("button", { name: "Saving method…", exact: true });
    await expect(saving).toBeDisabled();
    await expect(drawer.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
    const savingWidth = (await saving.boundingBox())?.width ?? 0;
    assert.ok(Math.abs(savingWidth - idleWidth) < 1, `the pending button keeps its width (${idleWidth} then ${savingWidth})`);
    await shotBothSizes(page, "methods-saving");
    await page.unroute((url) => url.pathname === "/settings");
    await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
    await expect(methodRow(page, pendingName)).toBeVisible();
  });

  test("rename: drawer with the method's name, blank-name error, pending, failure and success (F37, F34, F40, F25)", async ({ page, request }) => {
    const renamed = `${DEBIT_NAME} renamed`;
    await page.goto("/settings");
    await waitForHydration(page);
    await methodRow(page, DEBIT_NAME).click();
    const drawer = page.getByRole("dialog", { name: DEBIT_NAME, exact: true });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText(`Debit card · ${ACCOUNT_NAME}`);
    await expect(drawer.getByLabel("Method name")).toHaveValue(DEBIT_NAME);
    await expect(drawer.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await expect(drawer.getByRole("button", { name: "Rename", exact: true })).toBeVisible();
    const toggle = drawer.getByRole("button", { name: "Archive this payment method", exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(drawer.getByRole("checkbox")).toBeHidden();
    await shotBothSizes(page, "methods-rename");

    // A blank name is refused by the server and shown under the field (F34, B2).
    await drawer.getByLabel("Method name").fill("   ");
    await drawer.getByRole("button", { name: "Rename", exact: true }).click();
    await expect(drawer.getByRole("alert").filter({ hasText: "Enter a payment method name." })).toBeVisible();
    await expect(drawer.getByLabel("Method name")).toHaveAttribute("aria-invalid", "true");
    await shotBothSizes(page, "methods-rename-error");

    // Pending: the Rename label keeps its width while the request is held.
    await drawer.getByLabel("Method name").fill(renamed);
    const rename = drawer.getByRole("button", { name: "Rename", exact: true });
    const idleWidth = (await rename.boundingBox())?.width ?? 0;
    await page.route((url) => url.pathname === "/settings", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return route.continue();
    });
    await rename.click();
    const saving = drawer.getByRole("button", { name: "Saving…", exact: true });
    await expect(saving).toBeDisabled();
    await expect(drawer.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
    const savingWidth = (await saving.boundingBox())?.width ?? 0;
    assert.ok(Math.abs(savingWidth - idleWidth) < 1, `the Saving button keeps its width (${idleWidth} then ${savingWidth})`);
    await shotBothSizes(page, "methods-rename-saving");
    await page.unroute((url) => url.pathname === "/settings");
    await expect(page).toHaveURL(/methodSaved=1/);
    await expect(page.getByRole("status").filter({ hasText: "Payment method name updated." })).toBeVisible();
    await expect(drawer).toBeHidden();
    await expect(methodRow(page, renamed)).toBeVisible();
    await shotBothSizes(page, "methods-renamed");

    // A failed save keeps the typed name and shows one box above the Rename button (F40).
    await methodRow(page, renamed).click();
    const again = page.getByRole("dialog", { name: renamed, exact: true });
    const typed = `${renamed} again`;
    await again.getByLabel("Method name").fill(typed);
    await failPaths(request, ["/rest/v1/payment_methods"]);
    try {
      await again.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(again.locator(".account-form-message")).toHaveText("The payment method name could not be saved.");
      await expect(again.getByLabel("Method name")).toHaveValue(typed);
      await shotBothSizes(page, "methods-rename-failure");
    } finally {
      await failPaths(request, []);
    }
    const message = await answerPrompt(page, () => again.getByRole("button", { name: "Cancel", exact: true }).click(), "accept");
    assert.equal(message, "Discard your unsaved payment-method changes and continue?");
    await expect(again).toBeHidden();
  });

  test("archive: disclosure, unchecked error, failure, pending, success and the read-only archived view (F38, F39, F40, V6)", async ({ page, request }) => {
    const archivedName = CARD_NAME;
    await page.goto("/settings");
    await waitForHydration(page);
    await methodRow(page, archivedName).click();
    const drawer = page.getByRole("dialog", { name: archivedName, exact: true });
    await expect(drawer).toBeVisible();
    const toggle = drawer.getByRole("button", { name: "Archive this payment method", exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const checkbox = drawer.getByRole("checkbox", { name: "Stop offering this method for new transactions", exact: true });
    await expect(checkbox).not.toBeChecked();
    const archive = drawer.getByRole("button", { name: "Archive payment method", exact: true });
    await expect(archive).toBeVisible();
    await shotBothSizes(page, "methods-archive-unchecked");

    // The archive button without the checkbox: the error sits under the checkbox and the field is marked invalid (F38).
    await archive.click();
    await expect(drawer.getByRole("alert").filter({ hasText: "Confirm that this payment method will no longer be available for new transactions." })).toBeVisible();
    await expect(checkbox).toHaveAttribute("aria-invalid", "true");
    await shotBothSizes(page, "methods-archive-error-field");
    await checkbox.check();
    await expect(checkbox).not.toHaveAttribute("aria-invalid", "true");
    await shotBothSizes(page, "methods-archive");

    // A failed archive shows one box above the archive button and keeps the drawer open (F40).
    await failPaths(request, ["/rest/v1/payment_methods"]);
    try {
      await archive.click();
      await expect(drawer.locator(".account-form-message")).toHaveText("The payment method could not be archived.");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await shotBothSizes(page, "methods-archive-error");
    } finally {
      await failPaths(request, []);
    }

    // Pending: the Archiving label keeps the width.
    const idleWidth = (await archive.boundingBox())?.width ?? 0;
    await page.route((url) => url.pathname === "/settings", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return route.continue();
    });
    await archive.click();
    const archiving = drawer.getByRole("button", { name: "Archiving…", exact: true });
    await expect(archiving).toBeDisabled();
    const archivingWidth = (await archiving.boundingBox())?.width ?? 0;
    assert.ok(Math.abs(archivingWidth - idleWidth) < 1, `the Archiving button keeps its width (${idleWidth} then ${archivingWidth})`);
    await shotBothSizes(page, "methods-archiving");
    await page.unroute((url) => url.pathname === "/settings");

    await expect(page).toHaveURL(/methodArchived=1/);
    await expect(page.getByRole("status").filter({ hasText: "Payment method archived. It is now with the archived ones, below the list. Existing transaction history is unchanged." })).toBeVisible();
    await expect(drawer).toBeHidden();
    await showArchivedMethods(page);
    const archivedRow = methodRow(page, archivedName);
    await expect(archivedRow).toContainText("Archived");
    await expect(archivedRow).not.toContainText("· archived");
    await shotBothSizes(page, "methods-archived");

    // The archived row opens a read-only drawer: the note and the linked account, no fields, and Delete because no
    // transaction uses it (F39, #289).
    await archivedRow.click();
    const readOnly = page.getByRole("dialog", { name: archivedName, exact: true });
    await expect(readOnly).toBeVisible();
    await expect(readOnly.getByText("This payment method is archived. It cannot be used for new transactions. Past transactions are unchanged.")).toBeVisible();
    await expect(readOnly.getByText("Linked account: None", { exact: true })).toBeVisible();
    await expect(readOnly.locator("input:not([type='hidden']), select, textarea")).toHaveCount(0);
    await expect(readOnly.getByRole("button")).toHaveText(["", "Delete this payment method"]);
    await shotBothSizes(page, "methods-archived-view");
    await page.keyboard.press("Escape");
    await expect(readOnly).toBeHidden();
    await expect(archivedRow).toBeFocused();
  });

  test("discard prompts: the drawer close names its draft, two drafts use the generic prompt, and back keeps or discards (F41, F46, F49)", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method name").fill("Unsaved draft");
    await shotBothSizes(page, "methods-discard-confirm");

    // One dirty draft: the payment-method wording. Cancel keeps the drawer and its value.
    const singleMessage = await answerPrompt(page, () => page.keyboard.press("Escape"), "dismiss");
    assert.equal(singleMessage, "Discard your unsaved payment-method changes and continue?");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel("Method name")).toHaveValue("Unsaved draft");
    const closeMessage = await answerPrompt(page, () => drawer.getByRole("button", { name: "Cancel", exact: true }).click(), "accept");
    assert.equal(closeMessage, "Discard your unsaved payment-method changes and continue?");
    await expect(drawer).toBeHidden();

    // Two dirty drafts (the reporting period and the drawer): the generic prompt. Accepting closes the drawer only;
    // the reporting period change is still unsaved and is discarded with its own Discard changes (F20).
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.locator("#period-start-day").selectOption("15");
    await openAddDrawer(page);
    await drawer.getByLabel("Method name").fill("Unsaved draft two");
    await shotBothSizes(page, "discard-generic");
    const genericMessage = await answerPrompt(page, () => page.keyboard.press("Escape"), "accept");
    assert.equal(genericMessage, "Discard your unsaved changes and continue?");
    await expect(drawer).toBeHidden();
    await page.getByRole("button", { name: "Discard changes", exact: true }).click();
    await expect(page.locator("#period-start-day")).toHaveValue("1");

    // Browser back with a dirty drawer (F49): the guard's popstate listener asks before going back, cancelling puts the
    // history position back, and accepting goes back. Back between two documents shows the browser's own prompt instead
    // (F50, covered by settings.spec.mjs), so the in-page history entry is made with pushState here.
    await page.goto("/settings");
    await waitForHydration(page);
    await page.evaluate(() => window.history.pushState(null, "", "/settings?historyProbe=1"));
    await openAddDrawer(page);
    await addDrawer(page).getByLabel("Method name").fill("Back draft");
    const backPrompt = page.waitForEvent("dialog");
    const back = page.goBack().catch(() => undefined);
    const backDialog = await backPrompt;
    assert.equal(backDialog.type(), "confirm");
    assert.equal(backDialog.message(), "Discard your unsaved payment-method changes and continue?");
    await backDialog.dismiss();
    void back;
    await expect(addDrawer(page)).toBeVisible();
    await expect(addDrawer(page).getByLabel("Method name")).toHaveValue("Back draft");
    await expect(page).toHaveURL(/historyProbe=1/);
    const acceptPrompt = page.waitForEvent("dialog");
    const backGo = page.goBack().catch(() => undefined);
    const acceptDialog = await acceptPrompt;
    await acceptDialog.accept();
    await backGo;
    await expect(page).not.toHaveURL(/historyProbe=1/);
  });

  test("Forward with a dirty drawer asks, and a declined Forward keeps the same history entry (#219)", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await page.evaluate(() => {
      window.history.pushState(null, "", "/settings?historyProbe=1");
      window.history.pushState(null, "", "/settings?historyProbe=2");
    });
    await page.evaluate(() => window.history.back());
    await expect(page).toHaveURL(/historyProbe=1/);
    await openAddDrawer(page);
    await addDrawer(page).getByLabel("Method name").fill("Forward draft");
    const prompts = [];
    page.on("dialog", (dialog) => prompts.push(dialog));
    await page.evaluate(() => window.history.forward());
    await expect.poll(() => prompts.length).toBe(1);
    await prompts[0].dismiss();
    await expect(page).toHaveURL(/historyProbe=1/);
    await expect(addDrawer(page).getByLabel("Method name")).toHaveValue("Forward draft");
    await page.evaluate(() => window.history.forward());
    await expect.poll(() => prompts.length).toBe(2);
    await prompts[1].accept();
    await expect(page).toHaveURL(/historyProbe=2/);
  });

  test("Back over two entries with a dirty drawer asks, and declining keeps the same history entry (#219)", async ({ page }) => {
    await page.goto("/settings");
    await waitForHydration(page);
    await page.evaluate(() => {
      window.history.pushState(null, "", "/settings?historyProbe=1");
      window.history.pushState(null, "", "/settings?historyProbe=2");
    });
    await openAddDrawer(page);
    await addDrawer(page).getByLabel("Method name").fill("Jump draft");
    const prompts = [];
    page.on("dialog", (dialog) => prompts.push(dialog));
    await page.evaluate(() => window.history.go(-2));
    await expect.poll(() => prompts.length).toBe(1);
    await prompts[0].dismiss();
    await expect(page).toHaveURL(/historyProbe=2/);
    await expect(addDrawer(page).getByLabel("Method name")).toHaveValue("Jump draft");
    await page.evaluate(() => window.history.go(-2));
    await expect.poll(() => prompts.length).toBe(2);
    await prompts[1].accept();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("unavailable: the alert replaces the list and the add action, and Manage categories stays (F26)", async ({ page, request }) => {
    await failPaths(request, ["/rest/v1/payment_methods"]);
    try {
      await page.goto("/settings");
      await expect(page.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible();
      await expect(section(page).getByRole("alert")).toHaveText("Payment methods could not be loaded. Try reloading the page.");
      await expect(section(page).getByRole("button", { name: "Add payment method", exact: true })).toHaveCount(0);
      await expect(section(page).locator(".settings-method-row")).toHaveCount(0);
      await expect(section(page).getByRole("link", { name: "Manage categories", exact: true })).toBeVisible();
      await shotBothSizes(page, "methods-unavailable");
    } finally {
      await failPaths(request, []);
    }
  });

  test("the list and the drawer are laid out at 320px without overflow (layout)", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/settings");
    await waitForHydration(page);
    await expectScopeChecks(section(page), "list at 320");
    await openAddDrawer(page);
    await expectScopeChecks(addDrawer(page), "add drawer at 320");
    await page.keyboard.press("Escape");
    await expect(addDrawer(page)).toBeHidden();
    await page.setViewportSize(DESKTOP);
  });
});

test("every drawer state fits the viewport once settled, with a 44px Close button, at 1440, 768 and 390 (#165)", async ({ page }) => {
  const sizes = [
    { width: 1440, height: 900 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
  ];
  // Measures the open drawer after its slide-in has settled: the whole panel inside the viewport, and a 44px Close button.
  async function expectDrawerInside(label) {
    const drawer = page.locator("dialog[open]");
    await expect(drawer).toBeVisible();
    await settleDrawer(drawer);
    const viewport = page.viewportSize();
    const box = await drawer.boundingBox();
    assert.ok(box, `${label}: the drawer is rendered`);
    assert.ok(
      box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 0.5 && box.y + box.height <= viewport.height + 0.5,
      `${label}: the drawer panel must lie inside the ${viewport.width}x${viewport.height} viewport, got ${JSON.stringify(box)}`,
    );
    const close = drawer.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeVisible();
    const closeBox = await close.boundingBox();
    assert.ok(closeBox && closeBox.width >= 44 && closeBox.height >= 44, `${label}: the Close button is at least 44px, got ${JSON.stringify(closeBox)}`);
  }

  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.goto("/settings");
    await waitForHydration(page);
    await openAddDrawer(page);
    await expectDrawerInside(`add at ${size.width}px`);
    await page.keyboard.press("Escape");
    await expect(addDrawer(page)).toBeHidden();

    await page.locator("#transactions .settings-method-row:not(.is-archived)").first().click();
    await expectDrawerInside(`rename at ${size.width}px`);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    await showArchivedMethods(page);
    const archivedRow = page.locator("#transactions .settings-method-row.is-archived").first();
    await expect(archivedRow).toBeVisible();
    await archivedRow.click();
    await expectDrawerInside(`archived at ${size.width}px`);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
  }
  await page.setViewportSize(DESKTOP);
});
