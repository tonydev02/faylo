// Isolated local Supabase stack for destructive test runs. It never touches the default `faylo` project.
// It copies supabase/ into an ignored working directory with project_id `faylo-test` and remapped ports,
// then drives the Supabase CLI against that directory only (`--workdir`).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { folderProblem, ISOLATED_PROJECT_ID, overrideProblem, parseProjectId, SUPABASE_CLI } from "./target-guard.mjs";

export { ISOLATED_PROJECT_ID };
export const ISOLATED_WORKDIR_NAME = ".supabase-isolated";
export const ISOLATED_PORTS = {
  shadow: 56320,
  api: 56321,
  db: 56322,
  studio: 56323,
  smtp: 56324,
  analytics: 56327,
  inspector: 56328,
  pooler: 56329,
};

// Each entry: [section header, key, value]. Sections that already exist get the key inserted under the header.
const PORT_SETTINGS = [
  ["api", "port", ISOLATED_PORTS.api],
  ["db", "port", ISOLATED_PORTS.db],
  ["db", "shadow_port", ISOLATED_PORTS.shadow],
  ["db.pooler", "port", ISOLATED_PORTS.pooler],
  ["studio", "port", ISOLATED_PORTS.studio],
  ["local_smtp", "port", ISOLATED_PORTS.smtp],
  ["analytics", "port", ISOLATED_PORTS.analytics],
  ["edge_runtime", "inspector_port", ISOLATED_PORTS.inspector],
];

function insertUnderSection(lines, section, entries) {
  const header = `[${section}]`;
  const index = lines.indexOf(header);
  const body = entries.map(([key, value]) => `${key} = ${value}`);
  if (index === -1) return [...lines, "", header, ...body];
  return [...lines.slice(0, index + 1), ...body, ...lines.slice(index + 1)];
}

// Pure: returns the isolated config text derived from the project's supabase/config.toml.
export function renderIsolatedConfig(source) {
  let lines = source.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  lines = lines.map((line) => (/^project_id\s*=/.test(line) ? `project_id = "${ISOLATED_PROJECT_ID}"` : line));
  const sections = [...new Set(PORT_SETTINGS.map(([section]) => section))];
  for (const section of sections) {
    const entries = PORT_SETTINGS.filter(([name]) => name === section).map(([, key, value]) => [key, value]);
    lines = insertUnderSection(lines, section, entries);
  }
  return `${lines.join("\n").replace(/\n*$/, "")}\n`;
}

export function isIsolatedConfig(configText) {
  return parseProjectId(configText) === ISOLATED_PROJECT_ID;
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workdir = path.join(repoRoot, ISOLATED_WORKDIR_NAME);

// Copies supabase/ (without the CLI's .temp directory) into the workdir and writes the isolated config.
function prepare() {
  const sourceDir = path.join(repoRoot, "supabase");
  const targetDir = path.join(workdir, "supabase");
  mkdirSync(workdir, { recursive: true });
  rmSync(targetDir, { recursive: true, force: true });
  cpSync(sourceDir, targetDir, {
    recursive: true,
    filter: (source) => !source.split(path.sep).includes(".temp") && !path.basename(source).startsWith(".env") && path.basename(source) !== "config.json",
  });
  writeFileSync(path.join(targetDir, "config.toml"), renderIsolatedConfig(readFileSync(path.join(sourceDir, "config.toml"), "utf8")));
}

// Refuses to run any CLI command unless the workdir's config is the isolated project.
function assertIsolatedWorkdir() {
  const configPath = path.join(workdir, "supabase", "config.toml");
  if (!existsSync(configPath) || !isIsolatedConfig(readFileSync(configPath, "utf8"))) {
    throw new Error(`Refusing: ${ISOLATED_WORKDIR_NAME}/supabase/config.toml is missing or not the ${ISOLATED_PROJECT_ID} project. Run prepare first.`);
  }
}

function runCli(args) {
  const problem = overrideProblem() ?? folderProblem(workdir);
  if (problem) throw new Error(problem);
  const result = spawnSync("npx", [...SUPABASE_CLI, ...args, "--workdir", workdir], { cwd: repoRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Supabase CLI exited with status ${result.status}: ${args.join(" ")}`);
}

const COMMANDS = {
  prepare() {
    prepare();
    process.stdout.write(`Prepared isolated stack in ${workdir} (project ${ISOLATED_PROJECT_ID}).\n`);
  },
  start() {
    prepare();
    runCli(["start"]);
  },
  reset() {
    prepare();
    runCli(["db", "reset", "--local", "--no-seed", "--yes"]);
  },
  status() {
    assertIsolatedWorkdir();
    runCli(["status"]);
  },
  stop() {
    assertIsolatedWorkdir();
    runCli(["stop", "--no-backup"]);
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    process.stderr.write(`Usage: node tests/isolated-stack.mjs <${Object.keys(COMMANDS).join("|")}>\n`);
    process.exitCode = 2;
  } else {
    command();
  }
}
