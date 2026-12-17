// Saves private.owner_allowlist before a browser run and restores it afterwards, including after failures.
// Only local-stack CLI commands are used; callers must have passed the disposable-target guard first.
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { SUPABASE_CLI, supabaseCliArgs } from "../target-guard.mjs";
import { AUTH_STATE_PATH } from "./constants.mjs";

export const SNAPSHOT_PATH = path.join(path.dirname(AUTH_STATE_PATH), "owner-allowlist-snapshot.json");
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function runSql(workdir, sql) {
  const result = spawnSync("npx", supabaseCliArgs([...SUPABASE_CLI, "db", "query", "--local", "--output-format", "json", sql], workdir), {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Local owner allowlist query failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

// Returns { ownerUserId: string | null } for the single allowlist row.
export function parseAllowlistOutput(stdout) {
  const body = JSON.parse(stdout);
  const rows = Array.isArray(body) ? body : body?.rows;
  if (!Array.isArray(rows)) throw new Error("Unexpected owner allowlist query output.");
  if (rows.length === 0) return { ownerUserId: null };
  if (rows.length > 1 || typeof rows[0]?.owner_user_id !== "string") throw new Error("Unexpected owner allowlist rows.");
  return { ownerUserId: rows[0].owner_user_id };
}

export function readOwnerAllowlist(workdir) {
  return parseAllowlistOutput(runSql(workdir, "SELECT owner_user_id::text AS owner_user_id FROM private.owner_allowlist"));
}

export function writeOwnerAllowlist(workdir, ownerUserId) {
  if (ownerUserId === null) {
    runSql(workdir, "DELETE FROM private.owner_allowlist");
    return;
  }
  if (!UUID_PATTERN.test(ownerUserId)) throw new Error("Owner allowlist value must be a UUID.");
  runSql(workdir, `INSERT INTO private.owner_allowlist (singleton, owner_user_id) VALUES (true, '${ownerUserId}') ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;`);
}

export async function saveSnapshot(snapshot) {
  await mkdir(path.dirname(path.resolve(process.cwd(), SNAPSHOT_PATH)), { recursive: true });
  await writeFile(path.resolve(process.cwd(), SNAPSHOT_PATH), JSON.stringify(snapshot));
}

// Restores the saved allowlist (if a snapshot exists) and removes the snapshot only after a successful write.
export async function restoreOwnerAllowlist(workdir) {
  const snapshotFile = path.resolve(process.cwd(), SNAPSHOT_PATH);
  let text;
  try {
    text = await readFile(snapshotFile, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  const snapshot = JSON.parse(text);
  if (snapshot.ownerUserId !== null && !UUID_PATTERN.test(snapshot.ownerUserId)) throw new Error("Owner allowlist snapshot is invalid.");
  writeOwnerAllowlist(workdir, snapshot.ownerUserId);
  await rm(snapshotFile, { force: true });
  return true;
}
