import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Decides whether the Supabase target behind the test entries is disposable.
// Guard by data: a target is disposable only when every Auth user is synthetic (@local.test)
// and the API is loopback. The live local project has a real owner account, so it is refused.

export const SYNTHETIC_EMAIL_SUFFIX = "@local.test";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const EXPECTED_DESCRIPTION = "a disposable Supabase project: loopback API and only @local.test Auth users "
  + "(fresh CI stack, or the isolated stack from FAYLO_SUPABASE_WORKDIR, project id faylo-test)";

function refuse(detectedProjectId, reason) {
  return { allowed: false, detectedProjectId, reason, expected: EXPECTED_DESCRIPTION };
}

export function assessTestTarget(facts) {
  const detectedProjectId = facts.projectId;
  if (!facts.statusOk) return refuse(detectedProjectId, "Supabase status could not be read; target is unknown.");
  if (!detectedProjectId) return refuse(detectedProjectId, "Could not detect the Supabase project id from supabase/config.toml; run from the project folder.");

  let hostname;
  try {
    hostname = new URL(facts.apiUrl ?? "").hostname;
  } catch {
    return refuse(detectedProjectId, "Supabase API URL is missing or invalid; target is unknown.");
  }
  if (!LOOPBACK_HOSTS.has(hostname)) return refuse(detectedProjectId, `Supabase API is not loopback (${hostname}).`);

  if (!facts.authUsers || facts.authUsers.ok !== true) {
    return refuse(detectedProjectId, "Could not list Auth users; target is unknown.");
  }
  const nonSynthetic = facts.authUsers.emails.filter(
    (email) => typeof email !== "string" || !email.toLowerCase().endsWith(SYNTHETIC_EMAIL_SUFFIX),
  );
  if (nonSynthetic.length > 0) {
    return refuse(detectedProjectId, `Project has ${nonSynthetic.length} non-synthetic Auth user(s); it looks like a real project.`);
  }
  return {
    allowed: true,
    detectedProjectId,
    reason: "Loopback API and only synthetic Auth users.",
    expected: EXPECTED_DESCRIPTION,
  };
}

// ---- I/O layer: gathers facts about the target, then applies the pure decision above. ----

export const SUPABASE_CLI = ["--yes", "supabase@2.122.1"];
const USERS_PER_PAGE = 1000;
const MAX_USER_PAGES = 100;

// FAYLO_SUPABASE_WORKDIR selects an isolated stack (a directory holding a supabase/ copy).
// Unset means the normal project in the current folder, which CI uses.
export function resolveWorkdir(env = process.env) {
  const value = env.FAYLO_SUPABASE_WORKDIR;
  return value ? path.resolve(process.cwd(), value) : undefined;
}

// Appends --workdir to a supabase CLI argument list when an isolated workdir is selected.
export function supabaseCliArgs(args, workdir) {
  return workdir ? [...args, "--workdir", workdir] : [...args];
}

export function parseStatusEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z_]+)="(.*)"$/.exec(line);
    if (match) values.set(match[1], match[2]);
  }
  return values;
}

export function parseProjectId(configText) {
  const match = /^project_id\s*=\s*"([^"]+)"/m.exec(configText);
  return match ? match[1] : undefined;
}

function isLoopbackUrl(value) {
  try {
    return LOOPBACK_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

async function listAuthUserEmails(apiUrl, serviceRoleKey, fetchImpl) {
  const emails = [];
  for (let page = 1; page <= MAX_USER_PAGES; page += 1) {
    const response = await fetchImpl(`${apiUrl}/auth/v1/admin/users?page=${page}&per_page=${USERS_PER_PAGE}`, {
      headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` },
    });
    if (!response.ok) return { ok: false };
    const body = await response.json().catch(() => null);
    const users = Array.isArray(body) ? body : body?.users;
    if (!Array.isArray(users)) return { ok: false };
    for (const user of users) emails.push(typeof user?.email === "string" ? user.email : null);
    if (users.length < USERS_PER_PAGE) return { ok: true, emails };
  }
  return { ok: false };
}

// Read-only: runs `supabase status`, reads project_id, and lists Auth users with the service key.
export async function inspectTestTarget({ workdir = resolveWorkdir(), fetchImpl = fetch } = {}) {
  const configDir = workdir ?? process.cwd();
  let projectId;
  try {
    projectId = parseProjectId(readFileSync(path.join(configDir, "supabase", "config.toml"), "utf8"));
  } catch {
    projectId = undefined;
  }

  const status = spawnSync("npx", supabaseCliArgs([...SUPABASE_CLI, "status", "--output", "env"], workdir), {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  const values = status.status === 0 && !status.error ? parseStatusEnv(status.stdout) : new Map();
  const apiUrl = values.get("API_URL");
  const statusOk = Boolean(apiUrl && values.get("SERVICE_ROLE_KEY"));
  const facts = {
    statusOk,
    projectId,
    apiUrl,
    publishableKey: values.get("PUBLISHABLE_KEY") ?? values.get("ANON_KEY"),
    serviceRoleKey: values.get("SERVICE_ROLE_KEY"),
  };
  if (statusOk && isLoopbackUrl(apiUrl)) {
    facts.authUsers = await listAuthUserEmails(apiUrl, facts.serviceRoleKey, fetchImpl);
  }
  return facts;
}

// Throws before any write when the target is not disposable. Returns the facts and decision otherwise.
export async function requireDisposableTarget(options = {}) {
  const facts = await inspectTestTarget(options);
  const decision = assessTestTarget(facts);
  if (!decision.allowed) {
    throw new Error([
      `Refusing to run tests against this Supabase target; nothing was written.`,
      `Detected project: ${decision.detectedProjectId ?? "(unknown)"} at ${facts.apiUrl ?? "(unknown URL)"}.`,
      `Reason: ${decision.reason}`,
      `Expected: ${decision.expected}.`,
      `Start the isolated stack with \`npm run test:stack:start\` and run with FAYLO_SUPABASE_WORKDIR=.supabase-isolated (see docs/database.md).`,
    ].join("\n"));
  }
  // Specs that call the database container directly must use the container of the project guarded here.
  return { ...facts, decision, dbContainer: `supabase_db_${facts.projectId}` };
}

// Read-only check entry point: `npm run test:target`. Exit code 0 only when the target is disposable.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { decision, apiUrl } = await inspectTestTarget().then((facts) => ({ ...facts, decision: assessTestTarget(facts) }));
  process.stdout.write(`${JSON.stringify({ apiUrl, ...decision }, null, 2)}\n`);
  process.exitCode = decision.allowed ? 0 : 1;
}
