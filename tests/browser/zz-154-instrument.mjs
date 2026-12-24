// THROWAWAY (#154 reproduction). Page-side logging only: no Node 'dialog' listener, so Playwright's auto-dismiss
// behaves as in main. confirm() is wrapped as a pass-through that logs; beforeunload is observed on window.
import { test } from "@playwright/test";

const INIT = `
(() => {
  window.__154 = { confirms: 0, beforeunload: 0 };
  const originalConfirm = window.confirm.bind(window);
  window.confirm = (message) => {
    window.__154.confirms += 1;
    console.log("[154 confirm] " + String(message));
    return originalConfirm(message);
  };
  window.addEventListener("beforeunload", (event) => {
    window.__154.beforeunload += 1;
    setTimeout(() => console.log("[154 beforeunload] prevented=" + event.defaultPrevented), 0);
  }, true);
})();
`;

export function installTestLogging() {
  test.beforeEach(async ({ page }, testInfo) => {
    const tag = `[154 r${testInfo.repeatEachIndex} ${testInfo.title.slice(0, 40)}]`;
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" || message.type() === "warning" || text.startsWith("[154")) {
        console.log(`${tag} console.${message.type()}: ${text.slice(0, 300)}`);
      }
    });
    page.on("pageerror", (error) => console.log(`${tag} pageerror: ${String(error.message).slice(0, 300)}`));
    await page.addInitScript(INIT);
    testInfo.annotations.push({ type: "154-tag", description: tag });
  });

  test.afterEach(async ({ page }, testInfo) => {
    const counts = await page.evaluate(() => window.__154 ?? null).catch(() => null);
    console.log(`[154 r${testInfo.repeatEachIndex} ${testInfo.title.slice(0, 40)}] summary status=${testInfo.status} confirms=${counts?.confirms ?? "n/a"} beforeunload=${counts?.beforeunload ?? "n/a"}`);
  });
}
