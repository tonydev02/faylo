import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";

// The Tracked assets eye toggle (R1.2, #68): the preference is a per-device cookie read by the server, so the first
// paint hides amounts. This is a privacy screen, not confidentiality. The toggle states its action and hidden values
// are hidden from screen readers too.
const COOKIE = "faylo_hide_amounts";

test("the Tracked assets eye toggle hides amounts on first paint and from screen readers, and persists per device", async ({ page, browser }) => {
  await page.goto("/accounts/new");
  await page.getByLabel("Account name").fill("Eye toggle cash account");
  await page.getByLabel("Account type").selectOption("cash");
  await page.getByLabel("Opening balance").fill("12345");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/accounts\?selected=[0-9a-f-]+&notice=created/);

  await page.goto("/");
  const card = page.getByRole("region", { name: "Estimated net worth" });
  await expect(card.getByTestId("tracked-assets-total")).toHaveText("¥12,345");

  await waitForHydration(card.getByRole("button", { name: "Hide amounts" }));
  await card.getByRole("button", { name: "Hide amounts" }).click();

  // The action is stated in the name, and no amount text remains for screen readers.
  await expect(card.getByRole("button", { name: "Show amounts" })).toBeVisible();
  await expect(card.getByText("Amount hidden", { exact: true }).first()).toBeAttached();
  const hiddenText = await card.innerText();
  assert.doesNotMatch(hiddenText, /[¥₫$]\s?\d/, "no amount is visible in the card while hidden");
  await expect(page.locator('[data-amounts-hidden="true"]')).toHaveCount(1);
  const cookies = await page.context().cookies();
  const preference = cookies.find((cookie) => cookie.name === COOKIE);
  assert.equal(preference?.value, "1");
  assert.equal(preference?.sameSite, "Lax");
  assert.ok((preference?.expires ?? 0) > Date.now() / 1000 + 300 * 24 * 60 * 60, "the preference lasts most of a year");

  // First paint, before any client JavaScript runs: with scripts disabled, the server-rendered page shows no amount
  // text and exposes the hidden label to assistive technology.
  const noScript = await browser.newContext({ javaScriptEnabled: false });
  try {
    await noScript.addCookies(await page.context().cookies());
    const firstPaint = await noScript.newPage();
    await firstPaint.goto("/");
    const firstPaintCard = firstPaint.getByRole("region", { name: "Estimated net worth" });
    await expect(firstPaintCard.getByRole("button", { name: "Show amounts" })).toBeAttached();
    await expect(firstPaintCard.getByText("Amount hidden", { exact: true }).first()).toBeAttached();
    const firstPaintText = await firstPaintCard.innerText();
    assert.doesNotMatch(firstPaintText, /[¥₫$]\s?\d/, "no amount is visible on first paint");
    assert.equal((await firstPaint.locator("body").innerText()).includes("¥12,345"), false, "no value of this account is visible on first paint");
  } finally {
    await noScript.close();
  }

  // The choice survives a reload on the same device.
  await page.reload();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).not.toContainText("¥12,345");

  await waitForHydration(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" }));
  await page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Show amounts" }).click();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByRole("button", { name: "Hide amounts" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥12,345");
  const shown = (await page.context().cookies()).find((cookie) => cookie.name === COOKIE);
  assert.equal(shown?.value, "0");
});
