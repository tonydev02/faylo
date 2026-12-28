// The parts of the owner's setup helper that need no question (#249). Only `node:` modules, like the backup scripts.
// Nothing here prints a value: messages hold names from the public code only.
import { spawnSync } from "node:child_process";
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BackupError, classifyDatabaseError, CLIENT_MAJOR, readRecipient, runClient, runTool } from "../backup/lib.mjs";
import { REQUIRED_CHECKS } from "../release/note.mjs";

export const REPOSITORY = "tonydev02/faylo";
const PSQL = ["psql", "-X", "-q", "-A", "-t", "-w", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate"];
const GITHUB_PROBLEM = "GitHub refused a step or did not answer. Run `gh auth status`, then run this command again.";

// The workflows are the source of the names, so the helper cannot ask for a setting that no job reads.
export function neededSettings(workflows) {
  const found = { backup: { secrets: new Set(), variables: new Set() }, production: { secrets: new Set(), variables: new Set() } };
  for (const workflow of workflows) {
    for (const job of workflow.split(/^(?= {2}[a-z-]+:$)/m)) {
      const environment = /^ {4}environment: (\w+)$/m.exec(job)?.[1];
      if (!environment) continue;
      for (const [, kind, name] of job.matchAll(/\$\{\{ (secrets|vars)\.([A-Z_]+) \}\}/g)) found[environment][kind === "secrets" ? "secrets" : "variables"].add(name);
    }
  }
  return Object.fromEntries(Object.entries(found).map(([name, kinds]) => [name, { secrets: [...kinds.secrets].sort(), variables: [...kinds.variables].sort() }]));
}

export function gh(args, input = "") {
  const result = spawnSync("gh", args, { encoding: "utf8", input, maxBuffer: 16 * 1024 * 1024 });
  if (result.error?.code === "ENOENT") throw new BackupError("The GitHub tool gh is not installed.");
  if (result.error || result.status !== 0) throw new BackupError(GITHUB_PROBLEM);
  return result.stdout;
}

// Reads one GitHub address. Returns null when it does not exist.
export function api(address) {
  const result = spawnSync("gh", ["api", address], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.error?.code === "ENOENT") throw new BackupError("The GitHub tool gh is not installed.");
  if (result.status !== 0 && /HTTP 404/.test(result.stderr ?? "")) return null;
  if (result.error || result.status !== 0) throw new BackupError(GITHUB_PROBLEM);
  return JSON.parse(result.stdout);
}

// The value goes through standard input, so it is in no process list. gh encrypts it before sending.
export function saveSettings(needed, environment, { secrets = {}, variables = {} }, run = gh) {
  for (const [kind, command, values] of [["secrets", "secret", secrets], ["variables", "variable", variables]]) {
    for (const [name, value] of Object.entries(values)) {
      if (!needed[environment][kind].includes(name)) throw new BackupError(`${name} does not belong to the environment ${environment}.`);
      if (!value) throw new BackupError(`${name} is empty.`);
      run([command, "set", name, "--env", environment, "--repo", REPOSITORY], value);
    }
  }
}

export function environmentProblem(read, name) {
  const address = `repos/${REPOSITORY}/environments/${name}`;
  const environment = read(address);
  if (!environment) return "does not exist";
  const branches = read(`${address}/deployment-branch-policies`)?.branch_policies ?? [];
  const onlyMain = environment.deployment_branch_policy?.custom_branch_policies === true && branches.length === 1 && branches[0].name === "main" && branches[0].type === "branch";
  if (!onlyMain) return "must allow only main";
  if ((environment.protection_rules ?? []).some((rule) => rule.type !== "branch_policy")) return "must have no reviewer and no wait timer";
  return null;
}

function hasPublicKey(content) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-setup-"));
  try {
    const file = path.join(folder, "recipient.txt");
    writeFileSync(file, Buffer.from(content ?? "", "base64"));
    readRecipient(file);
    return true;
  } catch {
    return false;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// The final check. Each line has a fixed text or a name from the public code, never a value.
export function inspectSetup({ api: read, needed, storage }) {
  const lines = [];
  const add = (ok, text) => lines.push({ ok: Boolean(ok), text });
  const names = (address, kind) => (read(`${address}/${kind}?per_page=100`)?.[kind] ?? []);
  const repo = `repos/${REPOSITORY}`;

  for (const [environment, kinds] of Object.entries(needed)) {
    const problem = environmentProblem(read, environment);
    add(!problem, `Environment ${environment}: ${problem ?? "only main, no reviewer"}`);
    for (const kind of ["secrets", "variables"]) {
      const there = names(`${repo}/environments/${environment}`, kind).map((item) => item.name);
      for (const name of kinds[kind]) add(there.includes(name), `${environment}: ${kind === "secrets" ? "secret" : "variable"} ${name}`);
    }
  }
  add(names(`${repo}/actions`, "secrets").length === 0, "No secret outside the two environments");
  add(hasPublicKey(read(`${repo}/contents/scripts/backup/recipient.txt?ref=main`)?.content), "The public backup key is on main");

  const protection = read(`${repo}/branches/main/protection`);
  add(REQUIRED_CHECKS.every((name) => protection?.required_status_checks?.contexts?.includes(name)) && protection.required_pull_request_reviews && protection.enforce_admins?.enabled,
    "main accepts only pull requests with all required checks");
  const tagRules = (read(`${repo}/rulesets`) ?? []).filter((rule) => rule.target === "tag" && rule.enforcement === "active").map((rule) => read(`${repo}/rulesets/${rule.id}`));
  add(tagRules.some((rule) => rule?.conditions?.ref_name?.include?.includes("refs/tags/release-*") && ["deletion", "update"].every((type) => rule.rules.some((item) => item.type === type))),
    "Release tags cannot be moved or deleted");
  const analysis = read(repo)?.security_and_analysis;
  add(analysis?.secret_scanning?.status === "enabled" && analysis?.secret_scanning_push_protection?.status === "enabled", "Secret scanning and push protection are on");
  add(read(`${repo}/private-vulnerability-reporting`)?.enabled, "Private vulnerability reporting is on");

  const store = read(`repos/${storage}`);
  add(store?.private === true, "Storage repository: private");
  add(store?.default_branch === "main" && read(`repos/${storage}/branches/main`), "Storage repository: has the branch main");
  add(read(`repos/${storage}/actions/permissions`)?.enabled === false, "Storage repository: Actions switched off");
  add((read(`repos/${storage}/keys`) ?? []).filter((key) => key.read_only === false).length === 1, "Storage repository: exactly one deploy key that can write");

  // For information: both may be off or on at this point.
  for (const name of ["BACKUP_ENABLED", "RELEASE_ENABLED"]) {
    add(true, `Switch ${name}: ${names(`${repo}/actions`, "variables").some((item) => item.name === name && item.value === "true") ? "on" : "off"}`);
  }
  return lines;
}

// PostgreSQL accepts this in place of a password, so the password itself is in no SQL text and no server log.
export function scramVerifier(password) {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
  const sign = (text) => createHmac("sha256", salted).update(text).digest();
  const stored = createHash("sha256").update(sign("Client Key")).digest("base64");
  return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${sign("Server Key").toString("base64")}`;
}

function explainRoleError(stderr) {
  if (/ERROR:\s+42501\b|permission denied/i.test(stderr)) return "The database refused to make the backup role. Stop here and report it. Do not use the postgres user for the nightly backup.";
  return classifyDatabaseError(stderr);
}

function runSql(connection, text) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-setup-"));
  try {
    writeFileSync(path.join(folder, "step.sql"), text);
    return runClient(folder, [...PSQL, "-f", "/work/step.sql"], connection, explainRoleError).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Makes the read-only role, or gives an existing one a new password. The password is random and returned to the caller only.
export function setUpBackupRole(connection) {
  const [user, major, exists] = runSql(connection, `SELECT current_user, current_setting('server_version_num')::integer / 10000,
    EXISTS (SELECT FROM pg_roles WHERE rolname = 'faylo_backup');`).split("|");
  if (user !== "postgres") throw new BackupError("This step needs the postgres user.");
  if (Number(major) > CLIENT_MAJOR) throw new BackupError(`The database runs Postgres ${major}, the backup tools are version ${CLIENT_MAJOR}. Stop here: the pinned image must be updated first.`);
  const password = randomBytes(32).toString("base64url");
  const role = exists === "t" ? "" : readFileSync(new URL("../backup/backup-role.sql", import.meta.url), "utf8");
  runSql(connection, `BEGIN;\n${role}\nALTER ROLE faylo_backup PASSWORD '${scramVerifier(password)}';\nCOMMIT;\n`);
  const safe = runSql(connection, `SELECT rolcanlogin AND rolbypassrls AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
    AND pg_has_role('faylo_backup', 'pg_read_all_data', 'member') AND NOT pg_has_role('faylo_backup', 'pg_write_all_data', 'member')
    FROM pg_roles WHERE rolname = 'faylo_backup';`);
  if (safe !== "t") throw new BackupError("The backup role does not have the expected rights. Stop here and report it.");
  return { created: exists !== "t", password };
}

export function loginAsBackupRole(connection) {
  if (runSql(connection, "SHOW default_transaction_read_only;") !== "on") throw new BackupError("The backup role is not read-only. Stop here and report it.");
}

// The tool writes to its output, not to a file, so the private key stays in this program's memory.
export function makeKeyPair(tool) {
  const text = runTool(tool, [], "The key pair could not be made.");
  const privateKey = /^AGE-SECRET-KEY-PQ-1[0-9A-Z]+$/m.exec(text)?.[0];
  const publicKey = /^# public key: (age1pq1[0-9a-z]+)$/m.exec(text)?.[1];
  if (!privateKey || !publicKey) throw new BackupError("The key pair could not be made.");
  return { privateKey, publicKey };
}

export async function checkVercelProject({ project, team, token }, fetchImpl = fetch) {
  let status = 0;
  let body = null;
  try {
    const response = await fetchImpl(`https://api.vercel.com/v9/projects/${project}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    status = response.status;
    body = await response.json();
  } catch { /* reported below */ }
  if (status !== 200) throw new BackupError("Vercel refused the token or the project id, or did not answer. Nothing was saved.");
  if (body?.accountId !== team) throw new BackupError("The Vercel team id is not the one of this project. Nothing was saved.");
  if (body.link) throw new BackupError("The Vercel project is connected to a Git repository. Disconnect it: Settings, Git. Nothing was saved.");
}

// Only warnings: Vercel does not document how a token for one project looks here.
export async function tokenWarnings(token, fetchImpl = fetch, now = Date.now()) {
  let info = null;
  try {
    const response = await fetchImpl("https://api.vercel.com/v5/user/tokens/current", { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
    if (response.status === 200) info = (await response.json())?.token ?? null;
  } catch { /* reported below */ }
  if (!info) return ["The end date and the scope of the token could not be read. Compare them by eye: one project, 90 days."];
  const warnings = [];
  if (!info.expiresAt) warnings.push("The token has no end date. Make a new one with 90 days.");
  else if (Number(info.expiresAt) - now > 91 * 24 * 60 * 60 * 1000) warnings.push("The token is valid for longer than 90 days. Make a new one.");
  if ((info.scopes ?? []).some((scope) => scope?.type === "user")) warnings.push("The token may open your whole account. Its scope must be this one project.");
  return warnings;
}
