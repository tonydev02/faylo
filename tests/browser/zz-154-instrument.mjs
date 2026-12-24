// THROWAWAY (#154 reproduction). Logs console errors, page errors, dialogs and beforeunload per test. Not for main.
import { test } from "@playwright/test";

const dialogCounts = new WeakMap();

export function installTestLogging() {
  test.beforeEach(async ({ page }, testInfo) => {
    const tag = `[154 r${testInfo.repeatEachIndex} ${testInfo.title.slice(0, 50)}]`;
    dialogCounts.set(page, 0);
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" || message.type() === "warning" || text.startsWith("[154")) {
        console.log(`${tag} console.${message.type()}: ${text.slice(0, 300)}`);
      }
    });
    page.on("pageerror", (error) => console.log(`${tag} pageerror: ${String(error.message).slice(0, 300)}`));
    page.on("dialog", (dialog) => {
      dialogCounts.set(page, (dialogCounts.get(page) ?? 0) + 1);
      console.log(`${tag} dialog fired type=${dialog.type()} message=${dialog.message()}`);
    });
    await page.addInitScript(() => {
      window.addEventListener("beforeunload", (event) => {
        setTimeout(() => console.log(`[154 beforeunload] fired defaultPrevented=${event.defaultPrevented}`), 0);
      }, true);
    });
  });

  test.afterEach(async ({ page }, testInfo) => {
    console.log(`[154 r${testInfo.repeatEachIndex} ${testInfo.title.slice(0, 50)}] summary status=${testInfo.status} dialogs=${dialogCounts.get(page) ?? 0}`);
  });
}
