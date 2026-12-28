import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { NEXT, PREVIOUS, startFakeApp, TOKEN } from "./release/fake-app.mjs";

const script = fileURLToPath(new URL("../scripts/release/app.mjs", import.meta.url));

async function run(t, command, changes, env = {}) {
  const app = await startFakeApp(changes);
  t.after(() => app.close());
  const output = path.join(app.root, "output.txt");
  const summary = path.join(app.root, "summary.md");
  // Not spawnSync: the web server above runs in this process and has to answer.
  const child = spawn(process.execPath, [script, command, "--root", app.root], { env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...app.env, ...env } });
  let text = "";
  child.stdout.on("data", (part) => { text += part; });
  child.stderr.on("data", (part) => { text += part; });
  const status = await new Promise((resolve) => child.on("close", resolve));
  text += readFileSync(summary, "utf8");
  for (const secret of [TOKEN, app.origin, "synthetic248", "project.example.invalid", "b2480000"]) assert.equal(text.includes(secret), false, `the log holds ${secret}`);
  const state = app.state();
  assert.equal(state.calls.some((call) => call.includes(TOKEN)), false, "the token is in a command line");
  return { status, text, state, live: existsSync(output) ? readFileSync(output, "utf8").trim() : "", calls: state.calls.map((call) => call.split(" ")[0]) };
}

test("the check builds the app and puts nothing online (#248)", async (t) => {
  const { status, state, calls } = await run(t, "check");
  assert.equal(status, 0);
  assert.deepEqual(calls, ["inspect", "pull", "build"]);
  assert.equal(state.current, PREVIOUS);
});

test("a missing, unreadable or wrong setting stops the release by name (#248)", async (t) => {
  for (const [name, value] of [["APP_URL", "https://other.example.invalid"], ["SUPABASE_OWNER_USER_ID", ""], ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_secret_synthetic"], ["NEXT_PUBLIC_SUPABASE_URL", "https://other.example.invalid"]]) {
    const { status, text, calls } = await run(t, "check", { settings: { [name]: value } });
    assert.equal(status, 1);
    assert.match(text, new RegExp(`missing or wrong: ${name}\\.`));
    assert.equal(calls.includes("build"), false);
  }
});

test("a refused token and an unreadable live version stop the release (#248)", async (t) => {
  assert.match((await run(t, "check", { fail: ["pull"], message: "The token provided is not valid" })).text, /Vercel refused the token/);
  assert.match((await run(t, "check", { fail: ["inspect"] })).text, /live version could not be read/);
});

test("the new version is staged, made live and tested (#248)", async (t) => {
  const { status, state, live, calls } = await run(t, "deploy");
  assert.equal(status, 0);
  assert.equal(state.current, NEXT);
  assert.equal(live, "state=new");
  assert.ok(state.calls.includes("deploy --prebuilt --prod --skip-domain --json --yes"));
  assert.ok(calls.indexOf("deploy") < calls.indexOf("promote"));
  assert.equal(calls.includes("rollback"), false);
  assert.equal(state.withToken.includes("build"), false, "the app's packages do not see the token");
  assert.ok(["inspect", "pull", "deploy", "promote"].every((command) => state.withToken.includes(command)));
});

test("a failed build, deploy or switch leaves the previous version live (#248)", async (t) => {
  for (const step of ["build", "deploy", "promote"]) {
    const { status, state, live } = await run(t, "deploy", { fail: [step] });
    assert.equal(status, 1, step);
    assert.equal(state.current, PREVIOUS, step);
    assert.equal(live, "state=previous", step);
  }
});

test("a new version that fails the smoke test is replaced by the previous one (#248)", async (t) => {
  const { status, state, live, text } = await run(t, "deploy", { broken: NEXT });
  assert.equal(status, 1);
  assert.ok(state.calls.some((call) => call.startsWith(`rollback ${PREVIOUS} `)));
  assert.equal(state.current, PREVIOUS);
  assert.equal(live, "state=previous");
  assert.match(text, /previous version of the app is live/);
});

test("an expired certificate is not taken for an expired token (#248)", async (t) => {
  assert.match((await run(t, "check", { fail: ["pull"], message: "The token has expired" })).text, /Vercel refused the token/);
  assert.doesNotMatch((await run(t, "check", { fail: ["pull"], message: "The certificate has expired" })).text, /Vercel refused the token/);
});

test("a return that fails is said plainly (#248)", async (t) => {
  const { status, live, text } = await run(t, "deploy", { broken: NEXT, fail: ["rollback"] });
  assert.equal(status, 1);
  assert.equal(live, "state=unknown");
  assert.match(text, /could not be put back/);
});

test("the first release has no earlier version (#248)", async (t) => {
  const good = await run(t, "deploy", { current: null }, { RELEASE_FIRST: "true" });
  assert.equal(good.status, 0);
  assert.equal(good.live, "state=new");
  const bad = await run(t, "deploy", { current: null, broken: NEXT }, { RELEASE_FIRST: "true" });
  assert.equal(bad.live, "state=none");
  assert.match(bad.text, /no earlier version/);
  const unbuilt = await run(t, "deploy", { current: null, fail: ["build"] }, { RELEASE_FIRST: "true" });
  assert.equal(unbuilt.live, "state=none");
});

test("an old run that is started again does nothing (#248)", async (t) => {
  const { status, state, text, live, calls } = await run(t, "deploy", {}, { GITHUB_RUN_ATTEMPT: "2" });
  assert.equal(status, 1);
  assert.deepEqual(calls, []);
  assert.equal(state.current, PREVIOUS);
  assert.equal(live, "");
  assert.match(text, /Start a new release/);
});

test("a sign-in page with a setup problem fails the smoke test (#248)", async (t) => {
  const { status, state, text } = await run(t, "deploy", { unconfigured: NEXT });
  assert.equal(status, 1);
  assert.equal(state.current, PREVIOUS);
  assert.match(text, /the sign-in page is not configured/);
  // The words are the app's own.
  assert.ok(readFileSync(new URL("../src/lib/auth/login-message.ts", import.meta.url), "utf8").includes("Sign-in isn't available right now"));
});
