// Script-level test for tests/browser/run.mjs (#216). The real runner runs, against a fixture folder and a fake
// Supabase API, so its target guard and its loop run unchanged. The fixture's `npx` answers only the Supabase status
// call, and its node_modules/@playwright/test/cli.js is a stub that models Playwright: it starts a web server in its
// own process group and, on SIGINT, shuts that server down and exits 130. No browser and no Supabase are started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const RUNNER = fileURLToPath(new URL("./browser/run.mjs", import.meta.url));
const SPEC = "tests/browser/shell.spec.mjs";
// The limit a stopped run has to meet: it must exit and take its web server down within this time.
const EXIT_LIMIT_MS = 15_000;

const STUB_PLAYWRIGHT = `const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const state = process.env.STUB_STATE_DIR;
const mode = process.env.STUB_MODE || "hold";
fs.appendFileSync(path.join(state, "invocations.log"), process.argv.slice(2).join(" ") + "\\n");
const invocation = fs.readFileSync(path.join(state, "invocations.log"), "utf8").split("\\n").filter(Boolean).length;
const server = spawn(process.execPath, [process.env.STUB_LISTENER], {
  detached: true,
  stdio: "ignore",
  env: { ...process.env, STUB_PORT_FILE: path.join(state, "port-" + invocation) },
});
fs.writeFileSync(path.join(state, "pid-" + invocation), String(server.pid));
fs.writeFileSync(path.join(state, "stub-pid-" + invocation), String(process.pid));
function teardown() {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
}
process.on("SIGINT", () => { if (mode === "hang") return; teardown(); process.exit(130); });
if (mode === "pass") setTimeout(() => { teardown(); process.exit(0); }, 300);
else if (mode === "fail") setTimeout(() => { teardown(); process.exit(1); }, 300);
else setInterval(() => {}, 1000);
`;

const LISTENER = `const http = require("node:http");
const fs = require("node:fs");
const portFile = process.env.STUB_PORT_FILE;
const server = http.createServer((req, res) => res.end("ok")).listen(0, "127.0.0.1", () => {
  fs.writeFileSync(portFile + ".tmp", String(server.address().port));
  fs.renameSync(portFile + ".tmp", portFile);
});
`;

// Answers the Supabase status call, and hands `npx playwright ...` to the stub Playwright (exec, so the stub is the
// runner's direct child, as Playwright is when the runner starts it without a shell in between).
const FAKE_NPX = `#!/bin/sh
case "$*" in
  *supabase*)
    printf 'API_URL="http://127.0.0.1:%s"\\nPUBLISHABLE_KEY="synthetic-publishable-key"\\nSERVICE_ROLE_KEY="synthetic-service-key"\\n' "$FAKE_API_PORT"
    exit 0 ;;
esac
if [ "$1" = playwright ]; then
  shift
  exec node node_modules/@playwright/test/cli.js "$@"
fi
echo "fixture npx: unexpected call: $*" >&2
exit 2
`;

function makeFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "faylo-runner-interrupt-"));
  mkdirSync(path.join(dir, "supabase"));
  mkdirSync(path.join(dir, "node_modules", "@playwright", "test"), { recursive: true });
  writeFileSync(path.join(dir, "node_modules", "@playwright", "test", "cli.js"), STUB_PLAYWRIGHT);
  writeFileSync(path.join(dir, "listener.cjs"), LISTENER);
  mkdirSync(path.join(dir, "bin"));
  writeFileSync(path.join(dir, "bin", "npx"), FAKE_NPX);
  chmodSync(path.join(dir, "bin", "npx"), 0o755);
  return dir;
}

function startFakeSupabase() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ users: [{ email: "owner@local.test" }] }));
    });
    // The guard refuses the default stack's ports, and the system may hand one out.
    const listen = () => server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      if (port >= 54320 && port <= 54329) server.close(listen);
      else resolve(server);
    });
    listen();
  });
}

// The runner is a process-group leader, as it is under `timeout`, which signals the whole group (not only the runner).
function startRunner(fixture, apiPort, { args, mode = "hold", graceMs }) {
  writeFileSync(path.join(fixture, "supabase", "config.toml"), `project_id = "faylo-test"\n\n[api]\nport = ${apiPort}\n\n[db]\nport = 56322\n`);
  const env = {
    ...process.env,
    PATH: `${path.join(fixture, "bin")}${path.delimiter}${process.env.PATH}`,
    FAKE_API_PORT: String(apiPort),
    STUB_STATE_DIR: fixture,
    STUB_LISTENER: path.join(fixture, "listener.cjs"),
    STUB_MODE: mode,
    FAYLO_SUPABASE_WORKDIR: fixture,
  };
  for (const key of ["CI", "FAYLO_BROWSER_SHARD", "FAYLO_BROWSER_PROXY_URL",
    "FAYLO_BROWSER_MISSING_FILTER_ERROR", "FAYLO_BROWSER_TEST_OWNER_ID", "FAYLO_BROWSER_TEST_EMAIL",
    "FAYLO_BROWSER_STOP_GRACE_MS"]) {
    delete env[key];
  }
  if (graceMs) env.FAYLO_BROWSER_STOP_GRACE_MS = String(graceMs);
  const child = spawn(process.execPath, [RUNNER, ...args], { cwd: fixture, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  return { child, exited, output: () => output };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, ms, description) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function listenerPort(fixture, invocation) {
  try {
    const port = Number(readFileSync(path.join(fixture, `port-${invocation}`), "utf8"));
    return port > 0 ? port : undefined;
  } catch {
    return undefined;
  }
}

function accepts(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

function invocationCount(fixture) {
  return readFileSync(path.join(fixture, "invocations.log"), "utf8").split("\n").filter(Boolean).length;
}

function cleanUp(fixture, fakeSupabase, run) {
  if (run && run.child.exitCode === null && run.child.signalCode === null) {
    try { process.kill(-run.child.pid, "SIGKILL"); } catch {}
  }
  // Leftovers of a failed run: each web server's own group, and each stub Playwright that a failed runner left behind.
  for (const name of readdirSync(fixture)) {
    if (!name.startsWith("pid-") && !name.startsWith("stub-pid-")) continue;
    const pid = Number(readFileSync(path.join(fixture, name), "utf8"));
    try {
      if (name.startsWith("pid-")) process.kill(-pid, "SIGKILL");
      else process.kill(pid, "SIGKILL");
    } catch {}
  }
  fakeSupabase.close();
  rmSync(fixture, { recursive: true, force: true });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`a ${signal} to the runner stops its web server and exits 130 within the limit`, { timeout: 60_000 }, async (t) => {
    const fixture = makeFixture();
    const fakeSupabase = await startFakeSupabase();
    let run;
    t.after(() => cleanUp(fixture, fakeSupabase, run));
    run = startRunner(fixture, fakeSupabase.address().port, { args: [SPEC] });

    const port = await waitFor(() => listenerPort(fixture, 1), 30_000, "the web server to listen");
    await waitFor(() => accepts(port), 10_000, "the web server to accept connections");

    process.kill(-run.child.pid, signal);
    const result = await Promise.race([run.exited, sleep(EXIT_LIMIT_MS).then(() => "timeout")]);
    assert.notEqual(result, "timeout", `runner did not exit within ${EXIT_LIMIT_MS} ms after ${signal}\n${run.output()}`);
    assert.equal(result.code, 130, run.output());
    await waitFor(async () => !(await accepts(port)), EXIT_LIMIT_MS, "the web server to stop");
  });
}

// The stub ignores SIGINT here, as a Playwright stuck in its teardown would. Its web server is in a group of its own, so
// this fails if the runner waits forever, and also if it kills only Playwright's group.
test("a Playwright that does not stop is killed with its web server", { timeout: 60_000 }, async (t) => {
  const fixture = makeFixture();
  const fakeSupabase = await startFakeSupabase();
  let run;
  t.after(() => cleanUp(fixture, fakeSupabase, run));
  run = startRunner(fixture, fakeSupabase.address().port, { args: [SPEC], mode: "hang", graceMs: 1_000 });

  const port = await waitFor(() => listenerPort(fixture, 1), 30_000, "the web server to listen");
  await waitFor(() => accepts(port), 10_000, "the web server to accept connections");

  process.kill(-run.child.pid, "SIGTERM");
  const result = await Promise.race([run.exited, sleep(EXIT_LIMIT_MS).then(() => "timeout")]);
  assert.notEqual(result, "timeout", run.output());
  assert.equal(result.code, 130, run.output());
  assert.match(run.output(), /did not stop within 1000 ms/);
  await waitFor(async () => !(await accepts(port)), EXIT_LIMIT_MS, "the web server to stop");
});

test("a stopped run does not start the next spec file", { timeout: 60_000 }, async (t) => {
  const fixture = makeFixture();
  const fakeSupabase = await startFakeSupabase();
  let run;
  t.after(() => cleanUp(fixture, fakeSupabase, run));
  // No arguments: the runner would run every spec file, one Playwright run per file.
  run = startRunner(fixture, fakeSupabase.address().port, { args: [] });

  const port = await waitFor(() => listenerPort(fixture, 1), 30_000, "the first file's web server to listen");
  await waitFor(() => accepts(port), 10_000, "the first file's web server to accept connections");

  process.kill(-run.child.pid, "SIGTERM");
  const result = await Promise.race([run.exited, sleep(EXIT_LIMIT_MS).then(() => "timeout")]);
  assert.notEqual(result, "timeout", run.output());
  assert.equal(result.code, 130, run.output());
  assert.equal(invocationCount(fixture), 1, "the runner started a second file after the stop");
});

test("a passing file keeps exit code 0 and leaves no web server behind", { timeout: 60_000 }, async (t) => {
  const fixture = makeFixture();
  const fakeSupabase = await startFakeSupabase();
  let run;
  t.after(() => cleanUp(fixture, fakeSupabase, run));
  run = startRunner(fixture, fakeSupabase.address().port, { args: [SPEC], mode: "pass" });

  const result = await Promise.race([run.exited, sleep(EXIT_LIMIT_MS).then(() => "timeout")]);
  assert.notEqual(result, "timeout", run.output());
  assert.equal(result.code, 0, run.output());
  const port = listenerPort(fixture, 1);
  assert.equal(port === undefined ? false : await accepts(port), false);
});

test("a failing file keeps a non-zero exit code", { timeout: 60_000 }, async (t) => {
  const fixture = makeFixture();
  const fakeSupabase = await startFakeSupabase();
  let run;
  t.after(() => cleanUp(fixture, fakeSupabase, run));
  run = startRunner(fixture, fakeSupabase.address().port, { args: [SPEC], mode: "fail" });

  const result = await Promise.race([run.exited, sleep(EXIT_LIMIT_MS).then(() => "timeout")]);
  assert.notEqual(result, "timeout", run.output());
  assert.equal(result.code, 1, run.output());
});
