import { expect, test } from "@playwright/test";
import { APP_ORIGIN } from "./constants.mjs";

// #167: the approved logo. The bare mark (#163, F-vein leaf) is the only mark drawn in the app; the browser tab uses the
// plain leaf (src/app/icon.svg), iOS and home screens use the forest tile (src/app/apple-icon.png), and the manifest
// points at the PNG icons in public/icons. Icons and the manifest are public: they must answer without a session.
const MARK_PATH = "M21 3H17A14 14 0 0 0 3 17V21H7A14 14 0 0 0 21 7ZM9 7.5H16.5V10H11.5V12H14.5V14.5H11.5V17H9Z";
const OLD_MARK_FRAGMENT = "M5.5 14.2c0-4.4 3.1-7.3 8.8-9.4";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIGNED_OUT = { cookies: [], origins: [] };

// Paths of every drawn <path> on the page, read from the live DOM (not the source).
async function drawnPaths(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll("path"), (path) => path.getAttribute("d") ?? ""));
}

// The lockup measurement from #162: 24px mark, 7px gap, mark centre on the middle of the cap height.
async function lockupMetrics(locator) {
  return locator.evaluate(async (lockup) => {
    await document.fonts.ready;
    const mark = lockup.querySelector("svg").getBoundingClientRect();
    const word = lockup.querySelector("span");
    const style = getComputedStyle(word);
    const context = document.createElement("canvas").getContext("2d");
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const capHeight = context.measureText("H").actualBoundingBoxAscent;
    const probe = word.appendChild(document.createElement("i"));
    probe.style.display = "inline-block";
    const baseline = probe.getBoundingClientRect().bottom;
    probe.remove();
    return {
      box: [mark.width, mark.height],
      gap: word.getBoundingClientRect().left - mark.right,
      offset: mark.top + mark.height / 2 - (baseline - capHeight / 2),
      text: word.textContent,
    };
  });
}

test.describe("signed out", () => {
  test.use({ storageState: SIGNED_OUT });

  test("the tab icon, apple icon and manifest are linked from the login page and served without a session", async ({ page, request }) => {
    await page.goto("/login");
    const tabIcon = await page.locator('link[rel="icon"]').getAttribute("href");
    const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
    const manifestLink = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(tabIcon).toBeTruthy();
    expect(appleIcon).toBeTruthy();
    expect(manifestLink).toBeTruthy();

    const tab = await request.get(new URL(tabIcon, APP_ORIGIN).href, { maxRedirects: 0 });
    expect(tab.status()).toBe(200);
    expect(tab.headers()["content-type"]).toContain("image/svg+xml");

    const apple = await request.get(new URL(appleIcon, APP_ORIGIN).href, { maxRedirects: 0 });
    expect(apple.status()).toBe(200);
    expect(apple.headers()["content-type"]).toContain("image/png");

    const manifest = await request.get(new URL(manifestLink, APP_ORIGIN).href, { maxRedirects: 0 });
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()["content-type"]).toContain("application/manifest+json");
    const body = await manifest.json();
    expect(body.name).toBe("Faylo");
    for (const icon of body.icons) {
      const response = await request.get(new URL(icon.src, APP_ORIGIN).href, { maxRedirects: 0 });
      expect(response.status(), icon.src).toBe(200);
      expect(response.headers()["content-type"], icon.src).toContain("image/png");
    }
  });

  test("the login page shows the bare mark and the Faylo wordmark, with no tile", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/login");
    const lockup = page.locator('section[aria-labelledby="login-title"] > div').first();
    await expect(lockup.locator("svg path")).toHaveAttribute("d", MARK_PATH);
    await expect(lockup.locator("svg")).toHaveClass(/size-6/);
    await expect(lockup.locator("svg").locator("xpath=..")).not.toHaveClass(/bg-forest/);
    const metrics = await lockupMetrics(lockup);
    expect(metrics.text).toBe("Faylo");
    expect(metrics.box).toEqual([24, 24]);
    expect(metrics.gap).toBeCloseTo(7, 1);
    expect(Math.abs(metrics.offset), `mark centre is ${metrics.offset}px from the cap-height middle`).toBeLessThanOrEqual(0.75);
  });

  test("the login page on a phone also shows the new mark", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/login");
    await expect(page.locator('section[aria-labelledby="login-title"] svg path').first()).toHaveAttribute("d", MARK_PATH);
  });

  test("no drawn element on the login page uses the old mark", async ({ page }) => {
    await page.goto("/login");
    const paths = await drawnPaths(page);
    expect(paths.some((d) => d.includes(OLD_MARK_FRAGMENT))).toBe(false);
    expect(paths.some((d) => d === MARK_PATH)).toBe(true);
  });
});

test.describe("signed in", () => {
  test("the sidebar brand is the new mark and no drawn element uses the old one", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/transactions");
    await expect(page.locator(".app-sidebar")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Faylo dashboard" }).locator("svg path")).toHaveAttribute("d", MARK_PATH);
    const paths = await drawnPaths(page);
    expect(paths.some((d) => d.includes(OLD_MARK_FRAGMENT))).toBe(false);
  });

  test("the phone top bar brand is the new mark", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/transactions");
    await expect(page.locator(".app-sidebar")).toHaveCount(1);
    const brand = page.getByRole("link", { name: "Faylo dashboard" });
    await expect(brand.locator("svg path")).toHaveAttribute("d", MARK_PATH);
    const paths = await drawnPaths(page);
    expect(paths.some((d) => d.includes(OLD_MARK_FRAGMENT))).toBe(false);
  });
});

// The browser-tab icon is the plain leaf: forest on a light tab, mint on a dark one. Both checks read computed colour in
// an emulated scheme: the served SVG as a document (its own media query), and the pixels an <img> of it rasterises.
const TAB_FOREST = "rgb(23, 74, 57)";
const TAB_MINT = "rgb(128, 199, 162)";

async function rasterisedLeafColour(page) {
  return page.evaluate(async () => {
    const image = new Image();
    image.src = "/icon.svg";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, 32, 32);
    const pixels = context.getImageData(0, 0, 32, 32).data;
    const counts = new Map();
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] !== 255) continue;
      const key = `rgb(${pixels[index]}, ${pixels[index + 1]}, ${pixels[index + 2]})`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  });
}

// WCAG 2.x contrast ratio, written out from the spec's formula (the graphic needs 3:1).
function contrast(hexA, hexB) {
  const luminance = (hex) => {
    const [r, g, b] = [0, 2, 4].map((offset) => {
      const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test.describe("tab icon, light tab", () => {
  test.use({ storageState: SIGNED_OUT, colorScheme: "light" });

  test("the leaf is forest on a light tab and clears 3:1 against #F3F3F3", async ({ page }) => {
    await page.goto("/icon.svg");
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(false);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("path")).fill)).toBe(TAB_FOREST);
    await page.goto("/login");
    expect(await rasterisedLeafColour(page)).toBe(TAB_FOREST);
    expect(contrast("174a39", "f3f3f3")).toBeGreaterThanOrEqual(3);
  });
});

test.describe("tab icon, dark tab", () => {
  test.use({ storageState: SIGNED_OUT, colorScheme: "dark" });

  test("the leaf is mint on a dark tab and clears 3:1 against #202124", async ({ page }) => {
    await page.goto("/icon.svg");
    await expect.poll(() => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(true);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("path")).fill)).toBe(TAB_MINT);
    await page.goto("/login");
    expect(await rasterisedLeafColour(page)).toBe(TAB_MINT);
    expect(contrast("80c7a2", "202124")).toBeGreaterThanOrEqual(3);
  });
});
