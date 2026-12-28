import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Decides whether the Supabase target behind the test entries is disposable.
// A target must be named, be the project faylo-test on its own ports, and hold only synthetic Auth users (@local.test).

export const SYNTHETIC_EMAIL_SUFFIX = "@local.test";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
export const ISOLATED_PROJECT_ID = "faylo-test";
// The default local stack holds the owner's real data. Its container and ports are refused whatever else looks right.
const DEFAULT_CONTAINER = "supabase_db_faylo";
const isDefaultPort = (port) => port >= 54320 && port <= 54329;
// A machine that GitHub makes for one job and throws away. Only there may the default stack be used.
// The place of the checkout counts too: variables can be copied to a PC, this folder cannot.
const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const claimsGitHub = (env) => env.GITHUB_ACTIONS === "true" && env.RUNNER_ENVIRONMENT === "github-hosted";
const isThrowawayMachine = (env, checkout) => claimsGitHub(env) && !env.ACT && checkout.startsWith("/home/runner/work/");

function configPort(config, section) {
  const body = config.split(/^(?=\[)/m).find((part) => part.startsWith(`[${section}]`)) ?? "";
  return Number(/^port\s*=\s*(\d+)\s*$/m.exec(body)?.[1] ?? 0);
}

const readConfig = (workdir) => readFileSync(path.join(workdir, "supabase", "config.toml"), "utf8");

// The Supabase tool lets such variables win over config.toml.
export function overrideProblem(env = process.env) {
  const name = ["SUPABASE_PROJECT_ID", "SUPABASE_WORKDIR", "SUPABASE_API_PORT", "SUPABASE_DB_PORT", "SUPABASE_DB_SHADOW_PORT"].find((item) => env[item] !== undefined);
  return name ? `The variable ${name} is set and could point the Supabase tool at another stack. Unset it.` : null;
}

// First barrier, before any program starts and any address is asked. Null means: go on.
export function targetProblem({ workdir, env = process.env, checkout = CHECKOUT }) {
  if (!workdir) {
    if (isThrowawayMachine(env, checkout)) return null;
    return `FAYLO_SUPABASE_WORKDIR is not set, so no Supabase stack was contacted.${claimsGitHub(env) ? " GITHUB_ACTIONS and RUNNER_ENVIRONMENT do not help: this is not a GitHub machine." : ""}`;
  }
  const override = overrideProblem(env);
  if (override) return override;
  let config;
  try {
    config = readConfig(workdir);
  } catch {
    return "The folder in FAYLO_SUPABASE_WORKDIR has no supabase/config.toml.";
  }
  if (parseProjectId(config) !== ISOLATED_PROJECT_ID) return `The folder in FAYLO_SUPABASE_WORKDIR belongs to another project than ${ISOLATED_PROJECT_ID}.`;
  if (["api", "db"].some((section) => !configPort(config, section) || isDefaultPort(configPort(config, section)))) return "The folder in FAYLO_SUPABASE_WORKDIR has no ports of its own.";
  return folderProblem(workdir);
}

// The Supabase tool also reads these files, and they win over config.toml.
export function folderProblem(workdir) {
  const supabase = path.join(workdir, "supabase");
  const found = [...readdirSync(workdir), ...readdirSync(supabase).map((name) => `supabase/${name}`)]
    .find((name) => path.basename(name).startsWith(".env") || name === "supabase/config.json");
  return found ? `The test folder holds ${found}, which could point the Supabase tool at another stack. Remove it.` : null;
}

// Second barrier: the addresses the Supabase tool computed must be those of the folder. It does not ask the containers.
export function resolvedProblem({ workdir, env = process.env, dbContainer, apiUrl, dbUrl }) {
  if (!workdir) return targetProblem({ workdir, env });
  if (dbContainer === DEFAULT_CONTAINER || dbContainer !== `supabase_db_${ISOLATED_PROJECT_ID}`) return "The database container is not the one of the test stack.";
  const config = readConfig(workdir);
  for (const [address, section] of [[apiUrl, "api"], [dbUrl, "db"]]) {
    if (section === "db" && !address) continue;
    const port = Number(URL.parse(address)?.port);
    if (!port || isDefaultPort(port) || port !== configPort(config, section)) return "The addresses that answered are not those of the test stack.";
  }
  return null;
}

const EXPECTED_DESCRIPTION = "a disposable Supabase project: loopback API and only @local.test Auth users "
  + "(the stack of a GitHub-hosted CI job, or the isolated stack from FAYLO_SUPABASE_WORKDIR, project id faylo-test)";

function refuse(detectedProjectId, reason) {
  return { allowed: false, detectedProjectId, reason, expected: EXPECTED_DESCRIPTION };
}

export function assessTestTarget(facts) {
  const detectedProjectId = facts.projectId;
  if (facts.refusal) return refuse(detectedProjectId, facts.refusal);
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
// Unset is accepted only on a GitHub-hosted CI machine.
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
export async function inspectTestTarget({ workdir = resolveWorkdir(), env = process.env, fetchImpl = fetch, spawnImpl = spawnSync } = {}) {
  const refusal = targetProblem({ workdir, env });
  if (refusal) return { statusOk: false, refusal };
  const configDir = workdir ?? process.cwd();
  let projectId;
  try {
    projectId = parseProjectId(readFileSync(path.join(configDir, "supabase", "config.toml"), "utf8"));
  } catch {
    projectId = undefined;
  }

  const status = spawnImpl("npx", supabaseCliArgs([...SUPABASE_CLI, "status", "--output", "env"], workdir), {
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
  if (statusOk) facts.refusal = resolvedProblem({ workdir, env, dbContainer: `supabase_db_${projectId}`, apiUrl, dbUrl: values.get("DB_URL") }) ?? undefined;
  if (statusOk && !facts.refusal && isLoopbackUrl(apiUrl)) {
    facts.authUsers = await listAuthUserEmails(apiUrl, facts.serviceRoleKey, fetchImpl);
  }
  return facts;
}

// Throws before any write when the target is not disposable. Returns the facts and decision otherwise.
export async function requireDisposableTarget(options = {}) {
  const facts = await inspectTestTarget(options);
  const decision = assessTestTarget(facts);
  if (facts.refusal) {
    throw new Error([
      `Refused; nothing was written. ${facts.refusal}`,
      "Database and browser tests run only on the isolated test stack:",
      "  npm run test:stack:start",
      "  FAYLO_SUPABASE_WORKDIR=.supabase-isolated npm run <the same command>",
      "See docs/database.md, \"Test target guard and isolated test stack\".",
    ].join("\n"));
  }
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
