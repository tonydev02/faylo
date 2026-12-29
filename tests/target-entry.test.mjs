import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ENTRIES = ["tests/run-db-tests.mjs", "tests/migration-upgrade.mjs", "tests/backup/roundtrip.mjs", "tests/release/run.mjs", "tests/browser/run.mjs", "tests/target-guard.mjs"];

// The stand-ins are the only programs the command can find, so not even a broken guard reaches a real stack.
function start(t, entry, prepare = () => ({})) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-target-entry-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = path.join(folder, "calls.log");
  for (const tool of ["npx", "npm", "docker", "supabase"]) {
    writeFileSync(path.join(folder, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\nexit 1\n`);
    chmodSync(path.join(folder, tool), 0o700);
  }
  const result = spawnSync(process.execPath, [entry], { cwd: root, encoding: "utf8", env: { PATH: folder, HOME: folder, ...prepare(folder) } });
  return { result, calls: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

// The workdir is a subfolder: the stand-in named `supabase` already sits in the PATH folder.
function workdirWith(config) {
  return (folder) => {
    const workdir = path.join(folder, "project");
    mkdirSync(path.join(workdir, "supabase"), { recursive: true });
    writeFileSync(path.join(workdir, "supabase/config.toml"), config);
    return { FAYLO_SUPABASE_WORKDIR: workdir };
  };
}

for (const entry of ENTRIES) {
  test(`${entry} starts no program without a named test stack`, (t) => {
    // CI=true alone is no permission.
    const { result, calls } = start(t, entry, () => ({ CI: "true" }));
    assert.equal(calls, "");
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, /FAYLO_SUPABASE_WORKDIR is not set, so no Supabase stack was contacted/);
  });

  test(`${entry} refuses a folder of the default project or with its ports`, (t) => {
    for (const config of ['project_id = "faylo"\n[api]\nport = 56321\n[db]\nport = 56322\n', 'project_id = "faylo-test"\n[api]\nport = 54321\n[db]\nport = 54322\n', 'project_id = "faylo-test"\n']) {
      const { result, calls } = start(t, entry, workdirWith(config));
      assert.equal(calls, "", config);
      assert.notEqual(result.status, 0);
    }
  });

  // Lasting proof that the stand-ins record: an empty log is also what a stand-in that cannot run leaves.
  test(`${entry} asks only the named test stack`, (t) => {
    const { result, calls } = start(t, entry, workdirWith('project_id = "faylo-test"\n[api]\nport = 56321\n[db]\nport = 56322\n'));
    assert.match(calls, /^npx --yes supabase@[\d.]+ status --output env --workdir \S+\/project\n$/);
    assert.notEqual(result.status, 0);
  });
}

// Scripts that start no test against a named target. test:stack:* and review:capture use the fixed test folder.
const OTHER_SCRIPTS = ["dev", "build", "start", "test", "test:production", "icons", "lint", "typecheck",
  "test:stack:start", "test:stack:reset", "test:stack:status", "test:stack:stop", "review:capture"];

test("every npm script is a guarded entry or is listed as one that needs no target", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  for (const [name, command] of Object.entries(scripts)) {
    if (OTHER_SCRIPTS.includes(name)) continue;
    const file = /^(?:[A-Z_]+=\S+ )*node (\S+)$/.exec(command)?.[1];
    assert.ok(ENTRIES.includes(file), `${name}: call requireDisposableTarget first and add its file to ENTRIES`);
  }
});

test("test:stack:reset leaves redirecting files out of the copy and refuses them in the test folder", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-stack-entry-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = path.join(folder, "calls.log");
  mkdirSync(path.join(folder, "bin"));
  writeFileSync(path.join(folder, "bin/npx"), `#!/bin/sh\necho "npx $*" >> "${log}"\n`);
  chmodSync(path.join(folder, "bin/npx"), 0o700);
  mkdirSync(path.join(folder, "tests"));
  for (const name of ["isolated-stack.mjs", "target-guard.mjs"]) copyFileSync(path.join(root, "tests", name), path.join(folder, "tests", name));
  mkdirSync(path.join(folder, "scripts/backup"), { recursive: true });
  copyFileSync(path.join(root, "scripts/backup/machine.mjs"), path.join(folder, "scripts/backup/machine.mjs"));
  mkdirSync(path.join(folder, "supabase"));
  writeFileSync(path.join(folder, "supabase/config.toml"), 'project_id = "faylo"\n');
  writeFileSync(path.join(folder, "supabase/.env"), "SUPABASE_PROJECT_ID=faylo\n");
  writeFileSync(path.join(folder, "supabase/config.json"), "{}");
  const reset = (extra = {}) => {
    rmSync(log, { force: true });
    const result = spawnSync(process.execPath, ["tests/isolated-stack.mjs", "reset"], { cwd: folder, encoding: "utf8", env: { PATH: path.join(folder, "bin"), HOME: folder, ...extra } });
    return { status: result.status, calls: existsSync(log) ? readFileSync(log, "utf8") : "" };
  };

  const allowed = reset();
  assert.equal(allowed.status, 0);
  assert.match(allowed.calls, /^npx --yes supabase@[\d.]+ db reset --local --no-seed --yes --workdir \S+\/\.supabase-isolated\n$/);
  for (const name of [".env", "config.json"]) assert.equal(existsSync(path.join(folder, ".supabase-isolated/supabase", name)), false, name);

  assert.deepEqual(reset({ SUPABASE_PROJECT_ID: "faylo" }), { status: 1, calls: "" });
  writeFileSync(path.join(folder, ".supabase-isolated/.env"), "");
  assert.deepEqual(reset(), { status: 1, calls: "" });
});
