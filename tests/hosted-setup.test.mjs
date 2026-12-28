import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIRED_CHECKS } from "../scripts/release/note.mjs";
import {
  checkVercelProject, environmentProblem, inspectSetup, makeKeyPair, neededSettings, saveSettings, scramVerifier, tokenWarnings,
} from "../scripts/setup/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const needed = neededSettings([read(".github/workflows/backup.yml"), read(".github/workflows/release.yml")]);
const folder = (t) => {
  const name = mkdtempSync(path.join(tmpdir(), "faylo-setup-test-"));
  t.after(() => rmSync(name, { recursive: true, force: true }));
  return name;
};

test("the helper reads the names of all settings from the workflows (#249)", () => {
  assert.deepEqual(needed, {
    backup: {
      secrets: ["BACKUP_DB_HOST", "BACKUP_DB_PASSWORD", "BACKUP_DB_USER", "BACKUP_STORAGE_DEPLOY_KEY", "BACKUP_STORAGE_REPOSITORY"],
      variables: ["BACKUP_DB_CA_CERT"],
    },
    production: {
      secrets: ["RELEASE_APP_URL", "RELEASE_DB_HOST", "RELEASE_DB_PASSWORD", "RELEASE_DB_USER", "RELEASE_SUPABASE_PUBLISHABLE_KEY", "RELEASE_SUPABASE_URL",
        "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "VERCEL_TOKEN"],
      variables: ["RELEASE_DB_CA_CERT"],
    },
  });
});

test("the guide and the helper know every setting (#249)", () => {
  const guide = read("docs/hosted-setup.md");
  const helper = read("scripts/setup/setup.mjs");
  const names = Object.values(needed).flatMap((kinds) => [...kinds.secrets, ...kinds.variables]);
  assert.equal(names.length, 16);
  for (const name of names) {
    assert.ok(guide.includes(`\`${name}\``), `the guide names ${name}`);
    assert.ok(helper.includes(name), `the helper saves ${name}`);
  }
  for (const name of ["BACKUP_ENABLED", "RELEASE_ENABLED", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "APP_URL", "SUPABASE_OWNER_USER_ID"]) {
    assert.ok(guide.includes(`\`${name}\``), `the guide names ${name}`);
  }
  for (const command of ["backup-key", "deploy-key", "database", "release", "check"]) assert.ok(guide.includes(`node scripts/setup/setup.mjs ${command}`), command);
});

test("a password reaches the database only as a verifier (#249)", () => {
  const verifier = scramVerifier("synthetic-password");
  assert.match(verifier, /^SCRAM-SHA-256\$4096:[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/);
  assert.equal(verifier.includes("synthetic-password"), false);
  assert.notEqual(scramVerifier("synthetic-password"), verifier);
});

test("a setting goes to its environment through standard input, never as an argument (#249)", () => {
  const calls = [];
  const run = (args, input) => calls.push({ args, input });
  saveSettings(needed, "production", { secrets: { VERCEL_TOKEN: "synthetic-value" }, variables: { RELEASE_DB_CA_CERT: "synthetic-cert" } }, run);
  assert.deepEqual(calls, [
    { args: ["secret", "set", "VERCEL_TOKEN", "--env", "production", "--repo", "tonydev02/faylo"], input: "synthetic-value" },
    { args: ["variable", "set", "RELEASE_DB_CA_CERT", "--env", "production", "--repo", "tonydev02/faylo"], input: "synthetic-cert" },
  ]);
  assert.throws(() => saveSettings(needed, "backup", { secrets: { VERCEL_TOKEN: "synthetic-value" } }, run), /VERCEL_TOKEN does not belong/);
  assert.throws(() => saveSettings(needed, "backup", { secrets: { BACKUP_DB_HOST: "" } }, run), /BACKUP_DB_HOST is empty/);
  assert.equal(calls.length, 2);
});

const STORAGE = "someone/some-storage";
const KEY = `age1pq1${"q".repeat(1900)}`;
function answers() {
  const repo = "repos/tonydev02/faylo";
  const result = {
    [repo]: { security_and_analysis: { secret_scanning: { status: "enabled" }, secret_scanning_push_protection: { status: "enabled" } } },
    [`${repo}/actions/secrets?per_page=100`]: { secrets: [] },
    [`${repo}/actions/variables?per_page=100`]: { variables: [] },
    [`${repo}/contents/scripts/backup/recipient.txt?ref=main`]: { content: Buffer.from(`# comment\n${KEY}\n`).toString("base64") },
    [`${repo}/branches/main/protection`]: { required_status_checks: { contexts: [...REQUIRED_CHECKS] }, required_pull_request_reviews: {}, enforce_admins: { enabled: true } },
    [`${repo}/rulesets`]: [{ id: 1, target: "tag", enforcement: "active" }],
    [`${repo}/rulesets/1`]: { conditions: { ref_name: { include: ["refs/tags/release-*"] } }, rules: [{ type: "deletion" }, { type: "update" }] },
    [`${repo}/private-vulnerability-reporting`]: { enabled: true },
    [`repos/${STORAGE}`]: { private: true, default_branch: "main" },
    [`repos/${STORAGE}/branches/main`]: { name: "main" },
    [`repos/${STORAGE}/actions/permissions`]: { enabled: false },
    [`repos/${STORAGE}/keys`]: [{ read_only: false }],
  };
  for (const [name, kinds] of Object.entries(needed)) {
    const address = `${repo}/environments/${name}`;
    result[address] = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }, protection_rules: [{ type: "branch_policy" }] };
    result[`${address}/deployment-branch-policies`] = { branch_policies: [{ name: "main", type: "branch" }] };
    result[`${address}/secrets?per_page=100`] = { secrets: kinds.secrets.map((item) => ({ name: item })) };
    // GitHub also returns the values of variables. They must not be printed.
    result[`${address}/variables?per_page=100`] = { variables: kinds.variables.map((item) => ({ name: item, value: "VALUE-NOT-FOR-PRINTING" })) };
  }
  return result;
}
const inspect = (data) => inspectSetup({ api: (address) => data[address] ?? null, needed, storage: STORAGE });
const missing = (data) => inspect(data).filter((line) => !line.ok).map((line) => line.text);

test("the final check passes on a complete setup and prints names only (#249)", () => {
  const lines = inspect(answers());
  assert.deepEqual(lines.filter((line) => !line.ok), []);
  const text = lines.map((line) => line.text).join("\n");
  for (const hidden of ["VALUE-NOT-FOR-PRINTING", STORAGE, KEY.slice(0, 40)]) assert.equal(text.includes(hidden), false, hidden);
  assert.match(text, /BACKUP_ENABLED: off/);
});

test("the final check names each missing part (#249)", () => {
  const repo = "repos/tonydev02/faylo";
  const changed = (address, value) => ({ ...answers(), [address]: value });
  const without = (list, name) => list.filter((item) => item !== name).map((item) => ({ name: item }));
  const cases = [
    [`${repo}/environments/production/secrets?per_page=100`, { secrets: without(needed.production.secrets, "VERCEL_TOKEN") }, ["production: secret VERCEL_TOKEN"]],
    [`${repo}/environments/backup/variables?per_page=100`, { variables: [] }, ["backup: variable BACKUP_DB_CA_CERT"]],
    [`${repo}/actions/secrets?per_page=100`, { secrets: [{ name: "VERCEL_TOKEN" }] }, ["No secret outside the two environments"]],
    [`${repo}/contents/scripts/backup/recipient.txt?ref=main`, { content: Buffer.from("# comment\n").toString("base64") }, ["The public backup key is on main"]],
    [`${repo}/branches/main/protection`, null, ["main accepts only pull requests with all required checks"]],
    [`${repo}/rulesets`, [], ["Release tags cannot be moved or deleted"]],
    [`${repo}/private-vulnerability-reporting`, { enabled: false }, ["Private vulnerability reporting is on"]],
    [`repos/${STORAGE}`, { private: false, default_branch: "main" }, ["Storage repository: private"]],
    [`repos/${STORAGE}/branches/main`, null, ["Storage repository: has the branch main"]],
    [`repos/${STORAGE}/actions/permissions`, { enabled: true }, ["Storage repository: Actions switched off"]],
    [`repos/${STORAGE}/keys`, [{ read_only: true }], ["Storage repository: exactly one deploy key that can write"]],
    [`repos/${STORAGE}/keys`, [{ read_only: false }, { read_only: false }], ["Storage repository: exactly one deploy key that can write"]],
  ];
  for (const [address, value, expected] of cases) assert.deepEqual(missing(changed(address, value)), expected, address);
});

test("an environment must allow main only and must not wait for anybody (#249)", () => {
  const address = "repos/tonydev02/faylo/environments/backup";
  const problem = (changes) => { const data = { ...answers(), ...changes }; return environmentProblem((item) => data[item] ?? null, "backup"); };
  assert.equal(problem({}), null);
  assert.match(problem({ [address]: null }), /does not exist/);
  assert.match(problem({ [address]: { deployment_branch_policy: null, protection_rules: [] } }), /only main/);
  assert.match(problem({ [`${address}/deployment-branch-policies`]: { branch_policies: [{ name: "main", type: "branch" }, { name: "*", type: "branch" }] } }), /only main/);
  assert.match(problem({ [`${address}/deployment-branch-policies`]: { branch_policies: [{ name: "main", type: "tag" }] } }), /only main/);
  const waiting = { ...answers()[address], protection_rules: [{ type: "branch_policy" }, { type: "required_reviewers" }] };
  assert.match(problem({ [address]: waiting }), /reviewer/);
});

test("the Vercel token must open the project, and no Git repository may be connected (#249)", async () => {
  const settings = { project: "prj_synthetic", team: "team_synthetic", token: "vcp_synthetic" };
  const answer = (status, body) => async (address, options) => {
    assert.equal(address, "https://api.vercel.com/v9/projects/prj_synthetic");
    assert.equal(options.headers.Authorization, "Bearer vcp_synthetic");
    return { status, json: async () => body };
  };
  await assert.doesNotReject(checkVercelProject(settings, answer(200, { id: "prj_synthetic", accountId: "team_synthetic" })));
  await assert.rejects(checkVercelProject(settings, answer(200, { id: "prj_synthetic", accountId: "team_other" })), /team id/);
  await assert.rejects(checkVercelProject(settings, answer(200, { id: "prj_synthetic", accountId: "team_synthetic", link: { type: "github" } })), /Disconnect/);
  await assert.rejects(checkVercelProject(settings, answer(403, {})), (error) => {
    assert.match(error.message, /refused the token or the project id/);
    assert.doesNotMatch(error.message, /synthetic/);
    return true;
  });
});

test("a new key pair is read from the tool's output and is of the new kind (#249)", (t) => {
  const tool = path.join(folder(t), "age-keygen");
  const secret = `AGE-SECRET-KEY-PQ-1${"Q".repeat(58)}`;
  const write = (lines) => { writeFileSync(tool, `#!/bin/sh\nprintf '%s\\n' ${lines.map((line) => `'${line}'`).join(" ")}\n`); chmodSync(tool, 0o700); };
  write(["# created: 2027-01-01T00:00:00Z", `# public key: ${KEY}`, secret]);
  assert.deepEqual(makeKeyPair(tool), { privateKey: secret, publicKey: KEY });
  write(["# public key: age1old", `AGE-SECRET-KEY-1${"Q".repeat(58)}`]);
  assert.throws(() => makeKeyPair(tool), /could not be made/);
});

test("the helper refuses to run without a terminal (#249)", () => {
  for (const command of ["backup-key", "deploy-key", "database", "release", "check"]) {
    const result = spawnSync(process.execPath, ["scripts/setup/setup.mjs", command], { cwd: root, encoding: "utf8", stdio: "pipe" });
    assert.equal(result.status, 1, command);
    assert.match(result.stderr, /in your own terminal/);
    assert.equal(result.stdout, "");
  }
});

test("a hidden answer is not shown while it is typed (#249)", { timeout: 20_000 }, async (t) => {
  const file = path.join(folder(t), "question.mjs");
  writeFileSync(file, `import { ask } from ${JSON.stringify(new URL("../scripts/setup/ask.mjs", import.meta.url).href)};
const answer = await ask("Synthetic question", { hidden: true });
process.stdout.write("length " + answer.length + "\\n");
`);
  // `script` gives the program a terminal of its own.
  const child = spawn("script", ["-qec", `"${process.execPath}" "${file}"`, "/dev/null"], { stdio: ["pipe", "pipe", "inherit"] });
  let text = "";
  let typed = false;
  child.stdout.on("data", (chunk) => {
    text += chunk;
    if (!typed && text.includes("(hidden)")) { typed = true; child.stdin.write("typed-secret\r"); }
    if (text.includes("length")) child.stdin.end();
  });
  await once(child, "close");
  assert.match(text, /length 12/);
  assert.doesNotMatch(text, /typed|secret/);
});

test("the helper uses no package (#249)", () => {
  for (const file of ["lib", "ask", "setup"]) {
    for (const [, name] of read(`scripts/setup/${file}.mjs`).matchAll(/from "([^"]+)"/g)) assert.match(name, /^(node:|\.\/|\.\.\/(backup|release)\/)/, file);
  }
});

// Runs a copy of the helper in a terminal of its own. Stand-ins: gh, age-keygen and every website. Nothing real is reached.
const PRIVATE = `AGE-SECRET-KEY-PQ-1${"Q".repeat(46)}ENDOFTHEKEY7`;
async function drive(t, command, steps) {
  const home = folder(t);
  const code = path.join(home, "code");
  cpSync(path.join(root, "scripts"), path.join(code, "scripts"), { recursive: true });
  cpSync(path.join(root, ".github/workflows"), path.join(code, ".github/workflows"), { recursive: true });
  const recipient = path.join(code, "scripts/backup/recipient.txt");
  writeFileSync(recipient, "# comment\n");
  for (const name of ["bin", "faylo-tools"]) mkdirSync(path.join(home, name));
  const program = (file, text) => { writeFileSync(path.join(home, file), text); chmodSync(path.join(home, file), 0o700); };
  program("faylo-tools/age-keygen", `#!/bin/sh\nprintf '%s\\n' '# public key: ${KEY}' '${PRIVATE}'\n`);
  writeFileSync(path.join(home, "answers.json"), JSON.stringify({ ...answers(), [`repos/${STORAGE}/keys`]: [] }));
  program("bin/gh", `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const reads = args[0] === "api" && args.length === 2;
appendFileSync(${JSON.stringify(path.join(home, "gh.log"))}, JSON.stringify({ args, input: reads ? "" : readFileSync(0, "utf8") }) + "\\n");
if (reads) {
  const found = JSON.parse(readFileSync(${JSON.stringify(path.join(home, "answers.json"))}, "utf8"))[args[1]];
  if (found === undefined) { process.stderr.write("HTTP 404"); process.exit(1); }
  process.stdout.write(JSON.stringify(found));
}
`);
  writeFileSync(path.join(home, "web.mjs"), `const body = (address) => {
  if (address.startsWith("https://github.com/")) return [404, null];
  if (address.endsWith("/auth/v1/settings")) return [200, { disable_signup: true, external: { google: true, email: false, phone: false } }];
  if (address.includes("/rest/v1/")) return [406, { code: "PGRST106", message: "The schema must be one of the following: public" }];
  if (address.includes("/v9/projects/")) return [200, { accountId: "team_synthetic" }];
  if (address.includes("/v5/user/tokens/current")) return [200, { token: { expiresAt: Date.now() + 86400000, scopes: [] } }];
  throw new Error("unexpected address");
};
globalThis.fetch = async (address) => { const [status, json] = body(String(address)); return { status, json: async () => json }; };
`);
  const line = `stty echo; "${process.execPath}" --import "${path.join(home, "web.mjs")}" "${path.join(code, "scripts/setup/setup.mjs")}" ${command}; echo "ended $?"; if stty -a | tr -s ' ;\\r\\n' '\\n' | grep -qx echo; then echo ECHO_IS_ON; else echo ECHO_IS_OFF; fi; echo FINISHED`;
  const child = spawn("script", ["-qec", line, "/dev/null"], {
    stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, HOME: home, PATH: `${path.join(home, "bin")}:${process.env.PATH}`, SHELL: "/bin/sh" },
  });
  // A test that fails while a question is open must not leave the program waiting.
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let text = "";
  let seen = 0;
  child.stdout.on("data", (chunk) => {
    text += chunk;
    while (steps.length > 0 && text.indexOf(steps[0][0], seen) >= 0) {
      const [question, reply] = steps.shift();
      seen = text.indexOf(question, seen) + question.length;
      child.stdin.write(reply);
    }
    if (text.includes("FINISHED")) child.stdin.end();
  });
  await once(child, "close");
  assert.equal(steps.length, 0, "every question was asked");
  assert.match(text, /ECHO_IS_ON/, "the terminal shows typed text again");
  assert.doesNotMatch(text, /ECHO_IS_OFF/);
  const log = existsSync(path.join(home, "gh.log")) ? readFileSync(path.join(home, "gh.log"), "utf8").trim().split("\n").map((item) => JSON.parse(item)) : [];
  return { text, log, code, recipient: readFileSync(recipient, "utf8") };
}

test("backup-key writes only the public key, after both copies were proven (#249)", { timeout: 30_000 }, async (t) => {
  const { text, recipient, code } = await drive(t, "backup-key", [
    ["Press Enter to show it: ", "\r"], ["Press Enter when both copies exist", "\r"],
    ["paste it here (hidden): ", "wrong\r"], ["paste it here (hidden): ", `${PRIVATE}\r`],
    ["last 12 characters (hidden): ", "wrong\r"], ["last 12 characters (hidden): ", `${PRIVATE.slice(-12)}\r`],
  ]);
  assert.match(text, /ended 0/);
  assert.match(text, /This is not the same key/);
  assert.equal(recipient, `# comment\n${KEY}\n`);
  const files = readdirSync(code, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  for (const entry of files) assert.equal(readFileSync(path.join(entry.parentPath, entry.name), "utf8").includes(PRIVATE), false, entry.name);
  assert.equal(text.split(PRIVATE).length, 2, "the private key is shown once");
  assert.ok(text.indexOf(PRIVATE) > text.indexOf("\u001b[?1049h") && text.indexOf(PRIVATE) < text.indexOf("\u001b[?1049l"), "only on the second screen");
});

test("a Vercel token without an end date or for the whole account gives a warning (#249)", async () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 1_800_000_000_000;
  const answer = (status, token) => async (address, options) => {
    assert.equal(address, "https://api.vercel.com/v5/user/tokens/current");
    assert.equal(options.headers.Authorization, "Bearer vcp_synthetic");
    return { status, json: async () => ({ token }) };
  };
  const warnings = (status, token) => tokenWarnings("vcp_synthetic", answer(status, token), now);
  assert.deepEqual(await warnings(200, { expiresAt: now + 90 * day, scopes: [{ type: "team" }] }), []);
  assert.match((await warnings(200, { scopes: [{ type: "team" }] })).join(), /no end date/);
  assert.match((await warnings(200, { expiresAt: now + 365 * day, scopes: [] })).join(), /longer than 90 days/);
  assert.match((await warnings(200, { expiresAt: now + 90 * day, scopes: [{ type: "user" }] })).join(), /whole account/);
  assert.match((await warnings(403, null)).join(), /could not be read/);
});

test("Ctrl-C while the private key is checked writes nothing and gives the terminal back (#249)", { timeout: 30_000 }, async (t) => {
  const { text, recipient } = await drive(t, "backup-key", [["Press Enter to show it: ", "\r"], ["Press Enter when both copies exist", "\r"], ["paste it here (hidden): ", "\u0003"]]);
  assert.match(text, /Stopped\. Run the same command again/);
  assert.match(text, /ended 1/);
  assert.equal(recipient, "# comment\n");
});

test("deploy-key keeps the private half out of arguments, screen and disk (#249)", { timeout: 30_000 }, async (t) => {
  const left = () => readdirSync("/dev/shm").filter((name) => name.startsWith("faylo-setup-"));
  const before = left();
  const { text, log } = await drive(t, "deploy-key", [["Storage repository (owner/name): ", `${STORAGE}\r`]]);
  assert.match(text, /ended 0/);
  assert.deepEqual(left(), before);
  const saved = log.find((call) => call.args[2] === "BACKUP_STORAGE_DEPLOY_KEY");
  assert.match(saved.input, /BEGIN OPENSSH PRIVATE KEY/);
  assert.ok(log.some((call) => call.args.includes(`repos/${STORAGE}/keys`) && call.args.includes("read_only=false")));
  assert.equal(`${text}${JSON.stringify(log.map((call) => call.args))}`.includes("PRIVATE KEY"), false);
});

test("release stores six settings and never shows the token (#249)", { timeout: 30_000 }, async (t) => {
  const { text, log } = await drive(t, "release", [
    ["Supabase project address: ", `https://${"a".repeat(20)}.supabase.co\r`], ["Supabase publishable key: ", "sb_publishable_synthetic\r"],
    ["App address: ", "https://app.example.invalid\r"], ["Vercel team id: ", "team_synthetic\r"], ["Vercel project id: ", "prj_synthetic\r"],
    ["Vercel token (hidden): ", "vcp_hiddenvalue\r"],
  ]);
  assert.match(text, /Six settings were saved/);
  assert.equal(log.filter((call) => call.args[0] === "secret").length, 6);
  assert.equal(log.find((call) => call.args[2] === "VERCEL_TOKEN").input, "vcp_hiddenvalue");
  assert.equal(`${text}${JSON.stringify(log.map((call) => call.args))}`.includes("hiddenvalue"), false);
});
