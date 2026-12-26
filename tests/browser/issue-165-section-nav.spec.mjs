import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";

// Jump links (#164 section nav, changed for #165): a link marks its section current and keeps it until the owner scrolls
// with wheel, touch or a scroll key. The scroll position decides after that, and the last section wins at the bottom.
test.describe.configure({ mode: "serial" });
test.use({ storageState: AUTH_STATE_PATH, viewport: { width: 1440, height: 900 } });

const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const LINKS = [
  { label: "General", id: "general" },
  { label: "Payment methods", id: "transactions" },
  { label: "Account", id: "account" },
];

const sectionNav = (page) => page.getByRole("navigation", { name: "Settings sections" });
const navLink = (page, label) => sectionNav(page).getByRole("link", { name: label, exact: true });

// Waits until the jump links are hydrated and the section nav's effect has attached its listeners (a click before that is a
// plain anchor jump that marks nothing).
async function waitForNavHydration(page) {
  await page.getByRole("navigation", { name: "Settings sections" }).locator("a").first().evaluate(async () => {
    const links = [...document.querySelectorAll('nav[aria-label="Settings sections"] a')];
    const hydrated = (link) => Object.keys(link).some((key) => key.startsWith("__reactProps"));
    for (let attempt = 0; attempt < 400 && !(links.length === 3 && links.every(hydrated)); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (!links.every(hydrated)) throw new Error("the jump links did not hydrate");
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
}

// Waits until the window has stopped scrolling: the position is unchanged for six animation frames in a row (#187).
async function waitForScrollToSettle(page) {
  await page.evaluate(() => new Promise((resolve) => {
    let previous = window.scrollY;
    let stillFrames = 0;
    function frame() {
      const current = window.scrollY;
      stillFrames = current === previous ? stillFrames + 1 : 0;
      previous = current;
      if (stillFrames >= 6) resolve(undefined);
      else window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);
  }));
}

async function currentLinks(page) {
  return sectionNav(page).locator('a[aria-current="location"]').evaluateAll((links) => links.map((link) => link.textContent));
}

async function createCreditCard(page, name) {
  await page.goto("/settings");
  await waitForNavHydration(page);
  const drawer = await openAddPaymentMethod(page);
  await drawer.getByLabel("Method type").selectOption("credit_card");
  await drawer.getByLabel("Method name").fill(name);
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
}

// Clicks each jump link, then makes a real wheel scroll in the direction that moves the page. The clicked link must have
// been current right after the click, and must no longer be current after the owner scrolls.
async function checkJumpLinks(page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    for (const link of LINKS) {
      await page.goto("/settings");
      await waitForNavHydration(page);
      await navLink(page, link.label).click();
      await expect(navLink(page, link.label)).toHaveAttribute("aria-current", "location");
      await expect(page.locator(`#${link.id}`)).toBeInViewport({ ratio: 0.01 });
      // The jump is a smooth scroll, and the section is in view part-way through it. A wheel tick that lands while it runs cancels it
      // (#187), so the owner scrolls only once the position has stopped moving.
      await waitForScrollToSettle(page);
      // A real wheel scroll to the far end: up when the jump already reached the bottom (Account, and Payment methods at 1440 px),
      // otherwise down. The position then decides a link other than the clicked one.
      const before = await page.evaluate(() => window.scrollY);
      const atBottom = await page.evaluate(() => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2);
      await page.mouse.move(size.width / 2, size.height / 2);
      const direction = atBottom ? -1 : 1;
      for (let tick = 0; tick < 12; tick += 1) {
        await page.mouse.wheel(0, direction * 300);
        await page.waitForTimeout(50);
      }
      await expect.poll(() => page.evaluate(() => window.scrollY)).not.toBe(before);
      // The wheel scroll is animated too: the link is judged once the position has stopped moving.
      await waitForScrollToSettle(page);
      // General is the default current link: with no other section in view (the top of the page) it stays current. Anywhere else the
      // owner's scroll must have moved the current link away from the clicked one (#187).
      const atTop = await page.evaluate(() => window.scrollY === 0);
      if (link.id === "general" && atTop) await expect(navLink(page, link.label)).toHaveAttribute("aria-current", "location");
      else await expect(navLink(page, link.label)).not.toHaveAttribute("aria-current", "location");
      assert.equal((await currentLinks(page)).length, 1, `exactly one link is current at ${size.width}px after scrolling from ${link.label}`);
    }
  }
}

test("zero payment methods: each jump link is current after the click and the owner's scroll changes it (#165)", async ({ page }) => {
  await page.goto("/settings");
  await waitForNavHydration(page);
  await checkJumpLinks(page);
});

test("a hash in the URL marks its section current until the owner scrolls (#165)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings#account");
  await waitForNavHydration(page);
  await expect(navLink(page, "Account")).toHaveAttribute("aria-current", "location");
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -400);
  await expect(navLink(page, "Account")).not.toHaveAttribute("aria-current", "location");
});

test("one payment method: each jump link is current after the click and the owner's scroll changes it (#165)", async ({ page }) => {
  await createCreditCard(page, "Jump card one");
  await page.goto("/settings");
  await waitForNavHydration(page);
  await checkJumpLinks(page);
});

test("many payment methods: each jump link is current after the click and the owner's scroll changes it (#165)", async ({ page }) => {
  await createCreditCard(page, "Jump card two");
  await createCreditCard(page, "Jump card three");
  await page.goto("/settings");
  await waitForNavHydration(page);
  await checkJumpLinks(page);
});
