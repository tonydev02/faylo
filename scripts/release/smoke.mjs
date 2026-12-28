// Looks at the live app from outside, without any secret (#248).
import { BackupError } from "../backup/lib.mjs";
import { pause } from "./lib.mjs";

async function look(origin, fetchImpl) {
  const get = (address) => fetchImpl(`${origin}${address}`, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
  const problems = [];
  const expect = (ok, text) => { if (!ok) problems.push(text); };
  const nonces = [];
  for (let visit = 0; visit < 2; visit += 1) {
    const response = await get("/login");
    const page = await response.text();
    const nonce = /'nonce-([^']+)'/.exec(response.headers.get("content-security-policy") ?? "")?.[1];
    expect(response.status === 200, "the sign-in page does not open");
    expect(page.includes("Sign in to Faylo") && !page.includes("Sign-in is not configured"), "the sign-in page is not configured");
    expect(Boolean(nonce) && page.includes(`nonce="${nonce}"`), "the scripts do not carry the page's nonce");
    expect(Number(/max-age=(\d+)/.exec(response.headers.get("strict-transport-security") ?? "")?.[1]) >= 31_536_000, "HTTPS is not pinned");
    expect(response.headers.get("x-frame-options") === "DENY", "the security headers are missing");
    expect(!response.headers.has("x-powered-by"), "the framework is named");
    nonces.push(nonce);
  }
  expect(nonces[0] !== nonces[1], "two visits got the same nonce, so the page is cached");
  const home = await get("/");
  expect(home.status === 307 && /\/login\?error=session$/.test(home.headers.get("location") ?? ""), "a private page does not send a stranger to the sign-in page");
  expect((await get("/api/auth/session")).status === 401, "the session address does not refuse a stranger");
  return [...new Set(problems)];
}

export async function smokeTest(origin, fetchImpl = fetch) {
  let problems = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    problems = await look(origin, fetchImpl).catch(() => ["the app does not answer"]);
    if (problems.length === 0) return;
    if (attempt < 3) await pause();
  }
  throw new BackupError(`The smoke test failed: ${problems.join("; ")}.`);
}
