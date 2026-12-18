// Saves private.owner_allowlist before a browser run and restores it afterwards, including after failures.
// Snapshots live outside Playwright's output folder (which is cleared per run), keyed by project id,
// so a run killed mid-suite is recovered at the next start on the same guarded target only.
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requireDisposableTarget, SUPABASE_CLI, supabaseCliArgs } from "../target-guard.mjs";

export const SNAPSHOT_DIR = fileURLToPath(new URL("../../.faylo-test-state/", import.meta.url));
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function snapshotPathFor(projectId) {
  if (typeof projectId !== "string" || !PROJECT_ID_PATTERN.test(projectId)) {
    throw new Error("Owner allowlist snapshot needs a plain project id.");
  }
  return path.join(SNAPSHOT_DIR, `owner-allowlist-${projectId}.json`);
}

export function assertUuidOrNull(value) {
  if (value === null) return;
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new Error("Owner allowlist value must be a UUID or null.");
  }
}

export function parseAllowlistOutput(stdout) {
  const body = JSON.parse(stdout);
  const rows = Array.isArray(body) ? body : body?.rows;
  if (!Array.isArray(rows)) throw new Error("Unexpected owner allowlist query output.");
  if (rows.length === 0) return { ownerUserId: null };
  if (rows.length > 1 || typeof rows[0]?.owner_user_id !== "string") throw new Error("Unexpected owner allowlist rows.");
  return { ownerUserId: rows[0].owner_user_id };
}

// Pure: a snapshot may only be applied to the same project and API origin it was taken from.
export function assertSnapshotMatchesTarget(snapshot, target) {
  if (!snapshot || typeof snapshot.projectId !== "string" || typeof snapshot.apiUrl !== "string" || snapshot.ownerUserId === undefined) {
    throw new Error("Owner allowlist snapshot is malformed; delete it manually after checking the local stack.");
  }
  if (snapshot.projectId !== target.projectId) {
    throw new Error(`Owner allowlist snapshot belongs to project ${snapshot.projectId}, not ${target.projectId}; refusing to restore.`);
  }
  if (new URL(snapshot.apiUrl).origin !== new URL(target.apiUrl).origin) {
    throw new Error(`Owner allowlist snapshot API ${snapshot.apiUrl} does not match ${target.apiUrl}; refusing to restore.`);
  }
}

// Pure apart from the injected write: checks the match and the value, then applies the saved owner.
export function applySavedAllowlist(snapshot, target, write) {
  assertSnapshotMatchesTarget(snapshot, target);
  assertUuidOrNull(snapshot.ownerUserId);
  write(snapshot.ownerUserId);
  return true;
}

// Runs the setup task. If it fails, restores the allowlist; a failing restore is reported alongside the
// original error (never instead of it) and the snapshot is kept for the next run.
export async function runWithAllowlistRestore(task, restore) {
  try {
    return await task();
  } catch (error) {
    try {
      await restore();
    } catch (restoreError) {
      throw new AggregateError(
        [error, restoreError],
        "Browser setup failed, and restoring the owner allowlist also failed. The snapshot is kept for the next run.",
      );
    }
    throw error;
  }
}

function runSql(workdir, sql) {
  const result = spawnSync("npx", supabaseCliArgs([...SUPABASE_CLI, "db", "query", "--local", "--output-format", "json", sql], workdir), {
    cwd: process.cwd(),
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Local owner allowlist query failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}

export function readOwnerAllowlist(workdir) {
  return parseAllowlistOutput(runSql(workdir, "SELECT owner_user_id::text AS owner_user_id FROM private.owner_allowlist"));
}

export function writeOwnerAllowlist(workdir, ownerUserId) {
  assertUuidOrNull(ownerUserId);
  if (ownerUserId === null) {
    runSql(workdir, "DELETE FROM private.owner_allowlist");
    return;
  }
  runSql(workdir, `INSERT INTO private.owner_allowlist (singleton, owner_user_id) VALUES (true, '${ownerUserId}') ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;`);
}

export async function saveSnapshot(snapshot) {
  await mkdir(SNAPSHOT_DIR, { recursive: true });
  await writeFile(snapshotPathFor(snapshot.projectId), JSON.stringify(snapshot));
}

export async function readSnapshot(projectId) {
  let text;
  try {
    text = await readFile(snapshotPathFor(projectId), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return JSON.parse(text);
}

// Re-runs the guard (unless the caller just ran it), restores the saved owner onto the matching target,
// then removes the snapshot. A failed write leaves the snapshot in place.
export async function restoreSavedAllowlist(workdir, target) {
  const current = target ?? await requireDisposableTarget({ workdir });
  const snapshot = await readSnapshot(current.projectId);
  if (!snapshot) return false;
  applySavedAllowlist(snapshot, current, (ownerUserId) => writeOwnerAllowlist(workdir, ownerUserId));
  await rm(snapshotPathFor(current.projectId), { force: true });
  return true;
}
