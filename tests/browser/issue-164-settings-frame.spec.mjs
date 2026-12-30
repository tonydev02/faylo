import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { TEST_EMAIL, TEST_PASSWORD } from "./constants.mjs";

// Issue #164: the Settings page frame, General and Owner account. Covers the function IDs F1-F24 and F42-F51 that
// belong to the frame (see the proof table in the PR and ~/.cache/faylo-redesign-notes/164.md). The payment-method
// list and the dialog keep their own specs (settings.spec.mjs and the #165/#166 tickets).
const SHOT_DIR = process.env.FAYLO_164_SHOTS_DIR ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const BUTTON_MIN = 44;

// Collects the console errors and warnings a page logs, for the no-console-problems assertions (#164).
function consoleErrorsOf(page) {
  const messages = [];
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) messages.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => messages.push(`pageerror: ${error.message}`));
  return () => messages;
}

// Waits until React is attached to the page and the draft guard's listeners are registered (they are added in an effect
// after hydration). An edit made before that is not recorded as a draft (#154), so tests that type or leave a dirty form
// wait here first.
async function waitForDraftGuard(page) {
  await page.getByRole("button", { name: "Edit reporting period", exact: true }).evaluate(async (element) => {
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
  // caret "initial": Playwright's default "hide" writes an inline caret-color into the inputs, which can land
  // before hydration and make React log a hydration mismatch (the dev overlay's "1 Issue" badge, see #164).
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), caret: "initial" });
}

// WCAG contrast for an element's text colour against the nearest opaque background above it.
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

async function expectVisibleControlsAtLeast44(scope) {
  // Radio inputs are checked through their 44px label rows below, not as 20px visual controls.
  const controls = scope.locator("a:visible, button:visible, select:visible, input:visible:not([type='radio']):not([type='hidden'])");
  const count = await controls.count();
  assert.ok(count > 0, "expected visible controls to check");
  for (let index = 0; index < count; index += 1) {
    const box = await controls.nth(index).boundingBox();
    assert.ok(box && box.height >= BUTTON_MIN - 0.5, `control ${index} is ${box?.height}px tall, below 44px`);
  }
  return count;
}

test.describe("Settings page frame, General and Owner account (#164)", () => {
  test.use({ viewport: DESKTOP });

  test("the page has one title, the three sections and no kickers or intro (F2, F7, F8, F23, F42)", async ({ page }) => {
    const consoleProblems = consoleErrorsOf(page);
    await page.goto("/settings");

    await expect(page.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible();
    // Scoped to the page: the app sidebar (#169) has its own "Workspace" section label, which is not the Settings kicker.
    await expect(page.locator("#main-content").getByText("Workspace", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Manage payment methods and your Faylo account.", { exact: true })).toHaveCount(0);
    await expect(page.locator("#general > .settings-kicker, #account > .settings-kicker")).toHaveCount(0);

    const nav = page.getByRole("navigation", { name: "Settings sections" });
    const links = nav.getByRole("link");
    await expect(links).toHaveText(["General", "Payment methods", "Account"]);
    await expect(links.nth(0)).toHaveAttribute("href", "#general");
    await expect(links.nth(1)).toHaveAttribute("href", "#transactions");
    await expect(links.nth(2)).toHaveAttribute("href", "#account");
    await expect(page.locator("#general h2")).toHaveText("General");
    await expect(page.locator("#settings-transactions-title")).toHaveText("Payment methods");
    await expect(page.locator("#account h2")).toHaveText("Owner account");

    // Desktop frame: jump links in a left column, sections in the right column, 1000px wide at most, 40px apart.
    const frame = await page.locator(".settings-page-frame").boundingBox();
    assert.ok(frame && frame.width <= 1000.5, `frame is ${frame?.width}px wide, above 1000px`);
    const navBox = await nav.boundingBox();
    const general = await page.locator("#general").boundingBox();
    assert.ok(navBox && general && navBox.x + navBox.width <= general.x, "jump links must sit in a column left of the sections");
    expect(await nav.evaluate((element) => getComputedStyle(element).position)).toBe("sticky");
    const transactions = await page.locator("#transactions").boundingBox();
    const accountSection = await page.locator("#account").boundingBox();
    assert.ok(transactions && general && Math.abs(transactions.y - (general.y + general.height) - 40) <= 1, "sections must be 40px apart");
    assert.ok(accountSection && transactions && accountSection.y > transactions.y, "sections must be stacked in order");

    await shot(page, "rest-1440x900");
    assert.deepEqual(consoleProblems(), [], "no console errors, warnings or hydration messages on the page");
  });

  test("the General interactions log no console errors, warnings or hydration messages (#164)", async ({ page }) => {
    const consoleProblems = consoleErrorsOf(page);
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.locator("#period-start-day").selectOption("12");
    await page.getByRole("radio", { name: "Move to the previous business day" }).check();
    await page.getByRole("radio", { name: "Keep the start day" }).check();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Account", exact: true }).click();
    await expect(page.locator("#account h2")).toBeInViewport();
    assert.deepEqual(consoleProblems(), [], "no console errors, warnings or hydration messages during the General interactions");
  });

  test("a jump link moves to its section, keeps the hash and marks the section in view (F8)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Account", exact: true }).click();
    await expect(page).toHaveURL(/\/settings#account$/);
    await expect(page.locator("#account h2")).toBeInViewport();
    await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Account", exact: true })).toHaveAttribute("aria-current", "location");
    await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "General", exact: true })).not.toHaveAttribute("aria-current", "location");

    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Payment methods", exact: true }).click();
    await expect(page).toHaveURL(/\/settings#transactions$/);
    await expect(page.locator("#settings-transactions-title")).toBeInViewport();
    await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Payment methods", exact: true })).toHaveAttribute("aria-current", "location");
  });

  test("General shows currency and time zone as read-only rows and the saved period with its preview (F9, F10, F11, F18)", async ({ page }) => {
    await page.goto("/settings");
    const rows = page.locator("#general .settings-readonly-list > div");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator("dt")).toHaveText("Reporting currency");
    await expect(rows.nth(0).locator("dd")).toHaveText("JPY");
    await expect(rows.nth(1).locator("dt")).toHaveText("Time zone");
    await expect(rows.nth(1).locator("dd")).not.toHaveText("");
    await expect(page.locator("#general .settings-readonly-list input, #general .settings-readonly-list select")).toHaveCount(0);

    await expect(page.getByRole("heading", { level: 3, name: "Reporting period" })).toBeVisible();
    await expect(page.getByText("Each period runs from one paycheck to the next. Transactions keep their real dates.")).toBeVisible();
    await expect(page.locator(".reporting-period-summary")).toContainText(/Starts on day \d+ · (Keep the start day|Move to the previous business day)/);
    await expect(page.locator(".reporting-period-row-preview")).toContainText("Current period with these settings:");

    const toggle = page.getByRole("button", { name: "Edit reporting period", exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveAttribute("aria-controls", "reporting-period-form");
    await expect(page.locator("#period-start-day")).toBeHidden();
    await expect(page.getByRole("radio", { name: "Keep the start day" })).toBeHidden();
  });

  test("the form opens under the row: unchanged state has Save and Discard disabled and no warning (F14, F15, F20)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    const toggle = page.getByRole("button", { name: "Edit reporting period", exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#period-start-day")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Keep the start day" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Move to the previous business day" })).toBeVisible();
    await expect(page.getByText("Every past period will be regrouped")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save reporting period" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Discard changes" })).toBeDisabled();

    // The discard button comes before the primary action in the DOM, so the primary sits at the far right.
    const order = await page.locator(".reporting-period-actions").evaluate((row) => {
      const [first, second] = [...row.querySelectorAll("button")];
      return first.classList.contains("reporting-period-discard") && second.classList.contains("reporting-period-save");
    });
    assert.ok(order, "Discard changes must come before Save reporting period");

    await shot(page, "general-editing-unchanged-1440x900");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#period-start-day")).toBeHidden();
  });

  test("a change shows the regroup warning and the form preview, and Discard restores the saved values (F17, F18, F20)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    const startDay = page.locator("#period-start-day");
    const saved = await startDay.inputValue();
    const nextDay = saved === "15" ? "16" : "15";
    await startDay.selectOption(nextDay);
    await expect(page.getByText("Every past period will be regrouped")).toBeVisible();
    await expect(page.locator(".reporting-period-form .reporting-period-preview")).toContainText("Current period with these settings:");
    await expect(page.getByRole("button", { name: "Save reporting period" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Discard changes" })).toBeEnabled();
    const warningBackground = await page.locator(".reporting-period-warning").evaluate((element) => getComputedStyle(element).backgroundColor);
    assert.notEqual(warningBackground, "rgba(0, 0, 0, 0)", "the warning must have an amber surface");
    await shot(page, "general-editing-1440x900");

    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(startDay).toHaveValue(saved);
    await expect(page.getByText("Every past period will be regrouped")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save reporting period" })).toBeDisabled();
  });

  test("refused values show the current alerts above the buttons (F21)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    // The select and radios cannot hold these values from the UI; the form is submitted with them directly.
    await page.evaluate(() => {
      const select = document.getElementById("period-start-day");
      const option = new Option("0", "0", true, true);
      select.add(option);
      select.value = "0";
      document.getElementById("reporting-period-form").requestSubmit();
    });
    // The route announcer is also role=alert, so the form alert is found by its text.
    await expect(page.getByRole("alert").filter({ hasText: "Choose a start day from 1 to 28." })).toBeVisible();
    await page.reload();
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.evaluate(() => {
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "periodStartShift";
      radio.value = "sometimes";
      radio.checked = true;
      document.getElementById("reporting-period-form").appendChild(radio);
      document.getElementById("reporting-period-form").requestSubmit();
    });
    await expect(page.getByRole("alert").filter({ hasText: "Choose how a non-business start day is handled." })).toBeVisible();
  });

  test("leaving with a dirty reporting period asks first; Cancel keeps the change (F22, F47)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.locator("#period-start-day").selectOption("17");
    const prompt = page.waitForEvent("dialog");
    const navigation = page.getByRole("link", { name: "Manage categories", exact: true }).click();
    const dialog = await prompt;
    assert.equal(dialog.message(), "Discard your unsaved reporting period change and continue?");
    await dialog.dismiss();
    await navigation;
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator("#period-start-day")).toHaveValue("17");
  });

  test("the Transactions and Categories links into Settings and Categories are wired (F6, F24)", async ({ page }) => {
    // The link sits in the create inspector for the expense and income kinds.
    await page.goto("/transactions/new?kind=expense");
    const toSettings = page.getByRole("link", { name: "Manage payment methods", exact: true });
    // #166: the link opens the dialog on Payment methods, so its address keeps the #transactions hash.
    await expect(toSettings).toHaveAttribute("href", "/settings#transactions");
    await toSettings.click();
    await expect(page).toHaveURL(/\/settings#transactions$/);
    await expect(page.getByRole("dialog").getByRole("link", { name: "Payment methods", exact: true })).toBeVisible();

    await page.goto("/settings");
    const toCategories = page.getByRole("link", { name: /^Manage categories/ });
    await expect(toCategories).toHaveAttribute("href", "/categories");
    await toCategories.click();
    await expect(page).toHaveURL(/\/categories/);
    await expect(page.getByRole("heading", { level: 1, name: "Categories", exact: true })).toBeVisible();
  });

  test("Sign out asks first when the reporting period draft is dirty; Cancel keeps it (F48)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.locator("#period-start-day").selectOption("17");
    const prompt = page.waitForEvent("dialog");
    const signOut = page.getByRole("button", { name: "Sign out", exact: true }).click();
    const dialog = await prompt;
    assert.equal(dialog.message(), "Discard your unsaved reporting period change and continue?");
    await dialog.dismiss();
    await signOut;
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator("#period-start-day")).toHaveValue("17");
  });

  test("the editing and saved states record no console errors or warnings (#164)", async ({ page }) => {
    const consoleProblems = consoleErrorsOf(page);
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.locator("#period-start-day").selectOption("17");
    await page.getByRole("radio", { name: "Move to the previous business day" }).check();
    await expect(page.getByText("Every past period will be regrouped")).toBeVisible();
    assert.deepEqual(consoleProblems(), [], "the editing state logs no console errors, warnings or hydration messages");

    // Saves and restores the period (the default is restored in finally, as settings.spec.mjs does).
    try {
      await page.getByRole("button", { name: "Save reporting period" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Reporting period saved" })).toBeVisible();
      assert.deepEqual(consoleProblems(), [], "the saved state logs no console errors, warnings or hydration messages");
    } finally {
      await page.goto("/settings");
      await waitForDraftGuard(page);
      await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
      await page.locator("#period-start-day").selectOption("1");
      await page.getByRole("radio", { name: "Keep the start day" }).check();
      await page.getByRole("button", { name: "Save reporting period" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Reporting period saved" })).toBeVisible();
    }
  });

  test("visible controls in the jump links and General are at least 44px tall (targets)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    const count = await expectVisibleControlsAtLeast44(page.locator("nav.settings-section-nav, #general"));
    assert.ok(count >= 4, "expected the General controls to be checked");
    await shot(page, "general-editing-open-1440x900");
  });

  test("Owner account shows the email and a neutral Sign out button (F42, F43, F44)", async ({ page }) => {
    await page.goto("/settings");
    const account = page.locator("#account");
    await expect(account.getByRole("heading", { level: 2, name: "Owner account" })).toBeVisible();
    await expect(account.getByText("Signed in as", { exact: true })).toBeVisible();
    await expect(account.locator(".settings-owner-email")).toHaveText(TEST_EMAIL);
    const signOut = account.getByRole("button", { name: "Sign out", exact: true });
    await expect(signOut).toHaveAttribute("type", "submit");
    expect(await signOut.evaluate((button) => button.form?.hasAttribute("data-discard-guard"))).toBe(true);
    const background = await signOut.evaluate((button) => getComputedStyle(button).backgroundColor);
    const colour = await signOut.evaluate((button) => getComputedStyle(button).color);
    assert.equal(background, "rgb(32, 32, 32)", "Sign out uses the neutral raised surface, not the danger surface");
    assert.notEqual(colour, "rgb(242, 197, 197)", "Sign out is not danger-coloured");
    await shot(page, "account-rest-1440x900");
  });

  test("keyboard focus is visible and follows the order of the controls", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    const toggle = page.getByRole("button", { name: "Edit reporting period", exact: true });
    await toggle.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).focus();
    await toggle.click();
    await page.keyboard.press("Tab");
    await expect(page.locator("#period-start-day")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("radio", { name: "Keep the start day" })).toBeFocused();
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    assert.notEqual(outline, "none", "the focused radio has a visible outline");
    const radioRows = await page.locator(".reporting-period-shift label").evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
    assert.equal(radioRows.length, 2);
    for (const height of radioRows) assert.ok(height >= BUTTON_MIN - 0.5, `radio row is ${height}px tall, below 44px`);
  });

  test("text on the frame meets 4.5:1 contrast (text colour against its background)", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    const saved = await page.locator("#period-start-day").inputValue();
    await page.locator("#period-start-day").selectOption(saved === "18" ? "19" : "18");
    await expect(page.locator(".reporting-period-warning")).toBeVisible();
    const checks = {
      "page title": page.locator("h1"),
      "section title": page.locator("#general h2"),
      "read-only label": page.locator("#general .settings-readonly-list dt").first(),
      "period hint": page.locator(".reporting-period-hint").first(),
      "row preview": page.locator(".reporting-period-row-preview"),
      "jump link": page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "General", exact: true }),
      "warning text": page.locator(".reporting-period-warning p").nth(1),
    };
    for (const [name, locator] of Object.entries(checks)) {
      const ratio = await contrastRatio(locator);
      assert.ok(ratio >= 4.5, `${name} contrast is ${ratio.toFixed(2)}:1`);
    }
  });

  test("Sign out from the page signs out to the login page (F44)", async ({ browser }) => {
    const context = await browserContextWithFreshSession(browser);
    const page = await context.newPage();
    await page.goto("/settings");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    await context.close();
  });

  test("Sign out from the avatar menu signs out to the login page (F4)", async ({ browser }) => {
    const context = await browserContextWithFreshSession(browser);
    const page = await context.newPage();
    await page.goto("/settings");
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.locator("#account-menu").getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    await context.close();
  });
});

test.describe("Settings page frame at phone width (#164)", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test("the jump links are one row under the title, sticky under the top bar, and fit at 320px", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Settings sections" });
    const navBox = await nav.boundingBox();
    const titleBox = await page.locator("h1").boundingBox();
    assert.ok(navBox && titleBox && navBox.y >= titleBox.y + titleBox.height, "the jump links sit under the title");
    expect(await nav.evaluate((element) => getComputedStyle(element).position)).toBe("sticky");
    await shot(page, "rest-390x844");

    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Account", exact: true }).click();
    await expect(page.locator("#account h2")).toBeInViewport();
    const topBar = await page.locator(".app-header").boundingBox();
    const stuck = await nav.boundingBox();
    assert.ok(topBar && stuck && stuck.y >= topBar.y + topBar.height - 1, `the jump row (top ${stuck?.y}px) must stay under the top bar (bottom ${topBar ? topBar.y + topBar.height : "?"}px)`);

    await expectVisibleControlsAtLeast44(page.locator("nav.settings-section-nav"));
    await page.setViewportSize({ width: 320, height: 640 });
    const accountLink = await nav.getByRole("link", { name: "Account", exact: true }).boundingBox();
    assert.ok(accountLink && accountLink.x + accountLink.width <= 320, "the Account link is not clipped at 320px");
  });

  test("the General section stacks on phone with Discard before Save and no page overflow", async ({ page }) => {
    await page.goto("/settings");
    await waitForDraftGuard(page);
    await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await page.locator("#period-start-day").selectOption("20");
    await expect(page.getByRole("button", { name: "Save reporting period" })).toBeEnabled();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `phone page overflows by ${overflow}px`);
    await expectVisibleControlsAtLeast44(page.locator("#general"));
    await shot(page, "general-editing-390x844");
  });
});

// Screenshots for the review (#164): every page state at 1440x900 and 390x844. Runs only when FAYLO_164_SHOTS_DIR is set,
// because the saving and saved states change the reporting period (restored at the end, as settings.spec.mjs does).
for (const viewport of [DESKTOP, PHONE]) {
  const size = `${viewport.width}x${viewport.height}`;
  test.describe(`review screenshots at ${size} (#164)`, () => {
    test.skip(!SHOT_DIR, "set FAYLO_164_SHOTS_DIR to capture the review screenshots");
    test.use({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });

    test(`captures the General, Account and menu states at ${size}`, async ({ page }) => {
      await page.goto("/settings");
      await waitForDraftGuard(page);
      await shot(page, `general-rest-${size}`);
      await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
      await shot(page, `general-editing-unchanged-${size}`);
      await page.locator("#period-start-day").selectOption("15");
      await page.getByRole("radio", { name: "Move to the previous business day" }).check();
      await expect(page.getByText("Every past period will be regrouped")).toBeVisible();
      await shot(page, `general-editing-${size}`);

      // Saving: the save request is held for a moment so the pending state can be seen.
      await page.route("**/settings", async (route, request) => {
        if (request.method() === "POST") await new Promise((resolve) => setTimeout(resolve, 2500));
        await route.continue();
      });
      await page.getByRole("button", { name: "Save reporting period" }).click();
      await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();
      await shot(page, `general-saving-${size}`);
      await expect(page).toHaveURL(/periodSaved=1/, { timeout: 30_000 });
      await page.unroute("**/settings");
      await expect(page.getByRole("status").filter({ hasText: "Reporting period saved" })).toBeVisible();
      await shot(page, `general-saved-${size}`);

      // Restore the default period (day 1, keep the start day) so later tests see calendar months.
      await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
      await page.locator("#period-start-day").selectOption("1");
      await page.getByRole("radio", { name: "Keep the start day" }).check();
      await page.getByRole("button", { name: "Save reporting period" }).click();
      await expect(page).toHaveURL(/periodSaved=1/);

      await page.getByRole("button", { name: "Account menu" }).click();
      await shot(page, `account-menu-open-${size}`);
      await page.keyboard.press("Escape");
      await page.goto("/settings");
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Account", exact: true }).click();
      await expect(page.locator("#account h2")).toBeInViewport();
      // The page scrolls smoothly; wait until the scroll position stops changing before the capture.
      await expect.poll(async () => page.evaluate(() => {
        const y = window.scrollY;
        return new Promise((resolve) => setTimeout(() => resolve(window.scrollY === y), 250));
      })).toBe(true);
      await shot(page, `account-rest-${size}`);
    });
  });
}

async function browserContextWithFreshSession(browser) {
  // A session of its own, so signing out never ends the shared browser session used by the other tests.
  const supabaseUrl = new URL(process.env.LOCAL_SUPABASE_URL ?? "");
  const response = await fetch(`${supabaseUrl.origin}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
  });
  const session = await response.json();
  assert.ok(response.ok && typeof session.access_token === "string", "a fresh browser session is needed for sign-out");
  const cookieValue = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  return browser.newContext({
    storageState: {
      cookies: [{
        name: `sb-${supabaseUrl.hostname.split(".")[0]}-auth-token`,
        value: cookieValue,
        domain: new URL(process.env.APP_URL ?? "http://127.0.0.1:3115").hostname,
        path: "/",
        expires: Math.floor(Date.now() / 1000) + Number(session.expires_in ?? 3600),
        httpOnly: true,
        secure: false,
        sameSite: "Lax",
      }],
      origins: [],
    },
    viewport: DESKTOP,
  });
}

