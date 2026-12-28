// Everything that must not happen on a page of the production build (#253). Returns a list that fills while the page lives.
export async function watchPage(page) {
  const problems = [];
  await page.exposeBinding("__faylo253Violation", (_source, entry) => { problems.push(`policy: ${entry}`); });
  await page.addInitScript(() => {
    window.addEventListener("securitypolicyviolation", (event) => {
      window.__faylo253Violation(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  page.on("console", (message) => { if (message.type() === "error") problems.push(`console: ${message.text()}`); });
  page.on("pageerror", (error) => { problems.push(`page error: ${error.message}`); });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`status ${response.status()}: ${new URL(response.url()).pathname}`);
  });
  return problems;
}

// Lets late requests and errors arrive before the list is read or the page is left.
export async function settle(page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
