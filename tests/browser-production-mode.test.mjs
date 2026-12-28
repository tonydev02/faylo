import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const runner = path.join(root, "tests/browser/run.mjs");
const constants = pathToFileURL(path.join(root, "tests/browser/constants.mjs")).href;

function run(args, settings = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), "faylo-production-mode-"));
  try {
    return spawnSync(process.execPath, args, { cwd: directory, encoding: "utf8", env: { PATH: directory, FAYLO_SUPABASE_WORKDIR: directory, ...settings } });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function readConstants(settings) {
  const code = `import(${JSON.stringify(constants)}).then((all) => console.log(JSON.stringify({ origin: all.APP_ORIGIN, production: all.PRODUCTION, specs: all.PRODUCTION_SPECS })))`;
  return JSON.parse(run(["-e", code], settings).stdout);
}

test("the browser suite uses the dev server unless a production run is asked for (#253)", () => {
  assert.equal(readConstants({}).origin, "http://127.0.0.1:3115");
  assert.equal(readConstants({}).production, false);
  assert.equal(readConstants({ FAYLO_BROWSER_PRODUCTION: "1" }).origin, "https://127.0.0.1:3116");
  assert.equal(readConstants({ FAYLO_BROWSER_PRODUCTION: "1" }).production, true);
});

test("every spec of the production run exists", () => {
  const { specs } = readConstants({});
  assert.equal(specs.length, 3);
  assert.deepEqual(specs.filter((name) => !existsSync(path.join(root, name))), []);
});

test("a production run refuses a shard and any other spec before it touches Supabase", () => {
  const shard = run([runner], { FAYLO_BROWSER_PRODUCTION: "1", FAYLO_BROWSER_SHARD: "1" });
  assert.notEqual(shard.status, 0);
  assert.match(shard.stderr, /A production run has no shards/);
  for (const args of [["tests/browser/settings.spec.mjs"], ["--grep", "anything"]]) {
    const other = run([runner, ...args], { FAYLO_BROWSER_PRODUCTION: "1" });
    assert.notEqual(other.status, 0);
    assert.match(other.stderr, /A production run takes only these specs/);
  }
});
