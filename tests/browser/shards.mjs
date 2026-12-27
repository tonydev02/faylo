// CI shards for the browser suite (#148, #213). Every tests/browser/**/*.spec.mjs file belongs to exactly one shard.
// Assignment is automatic: a greedy balance over the committed durations in shard-durations.json (seconds per file).
// A spec missing from that table gets the median duration. Adding a spec needs no edit here.
// A shard runs its files one at a time, in name order, one run per file, exactly as the single-job runner did.
//
// CLI (no dependencies, so the coverage job needs no npm install):
//   node tests/browser/shards.mjs --check      prove every spec on disk is in exactly one shard; print estimates
//   node tests/browser/shards.mjs <shard>      print the files of one shard in run order
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Must equal the browser job's matrix in .github/workflows/checks.yml.
export const SHARD_COUNT = 6;

// Files that must share one shard. Within a shard files run in name order, so the zz- file runs before zzz-accounts and
// both stay last in their shard, as the zz- prefix intends. Kept together as a guard: no spec reads another spec's writes,
// because run.mjs gives every file its own synthetic owner and fx_rate_cache is owner-scoped.
export const SAME_SHARD_GROUPS = Object.freeze([
  Object.freeze(["zz-issue-8-fx-reporting.spec.mjs", "zzz-accounts.spec.mjs"]),
]);

const DURATIONS_PATH = fileURLToPath(new URL("./shard-durations.json", import.meta.url));

// Seconds per spec file, measured from the wall time of each file's Playwright run in a green CI run (see the PR for
// the source run). Returns a plain object: file name -> positive number.
export function loadShardDurations(file = DURATIONS_PATH) {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  for (const [name, seconds] of Object.entries(parsed)) {
    if (!name.endsWith(".spec.mjs") || !Number.isFinite(seconds) || seconds <= 0) {
      throw new Error(`shard-durations.json has an invalid entry: ${name}`);
    }
  }
  return parsed;
}

export function medianSeconds(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) throw new Error("Cannot take the median of an empty duration table.");
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Pure: the estimated seconds of one spec. A spec missing from the table gets the table's median.
export function specSeconds(name, durations) {
  return Object.hasOwn(durations, name) ? durations[name] : medianSeconds(Object.values(durations));
}

// Pure: assigns every spec name to one shard ("1".."shardCount") by a greedy balance. Units (a same-shard group, or one
// spec) are taken longest first, ties by the unit's first name, and each goes to the shard with the least seconds so far
// (ties to the lowest shard). The result depends only on the names and the table, never on input order or file-system order.
export function assignShards(specNames, { durations = loadShardDurations(), shardCount = SHARD_COUNT, groups = SAME_SHARD_GROUPS } = {}) {
  const names = [...new Set(specNames)].sort();
  const onDisk = new Set(names);
  const units = [];
  const grouped = new Set();
  for (const group of groups) {
    const members = group.filter((name) => onDisk.has(name));
    if (members.length === 0) continue;
    members.forEach((name) => grouped.add(name));
    units.push({ key: members[0], members, seconds: members.reduce((sum, name) => sum + specSeconds(name, durations), 0) });
  }
  for (const name of names) {
    if (!grouped.has(name)) units.push({ key: name, members: [name], seconds: specSeconds(name, durations) });
  }
  units.sort((a, b) => b.seconds - a.seconds || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const loads = Array.from({ length: shardCount }, () => ({ names: [], seconds: 0 }));
  for (const unit of units) {
    let target = 0;
    for (let index = 1; index < shardCount; index += 1) {
      if (loads[index].seconds < loads[target].seconds) target = index;
    }
    loads[target].names.push(...unit.members);
    loads[target].seconds += unit.seconds;
  }
  return Object.fromEntries(loads.map((load, index) => [String(index + 1), load.names.sort()]));
}

// Pure: estimated seconds per shard for an assignment.
export function estimateShardSeconds(assignment, durations = loadShardDurations()) {
  return Object.fromEntries(Object.entries(assignment).map(([shard, names]) => [
    shard,
    names.reduce((sum, name) => sum + specSeconds(name, durations), 0),
  ]));
}

// Pure: returns a list of problems (empty when the assignment covers every spec exactly once and keeps groups together).
export function checkShardCoverage(specNames, shards = assignShards(specNames), { groups = SAME_SHARD_GROUPS } = {}) {
  const problems = [];
  const assignments = new Map();
  for (const [shard, names] of Object.entries(shards)) {
    if (new Set(names).size !== names.length) problems.push(`shard ${shard} lists a spec more than once`);
    for (const name of names) {
      assignments.set(name, [...(assignments.get(name) ?? []), shard]);
    }
  }

  const onDisk = new Set(specNames);
  for (const name of specNames) {
    const where = assignments.get(name) ?? [];
    if (where.length === 0) problems.push(`${name} is assigned to no shard`);
    else if (where.length > 1) problems.push(`${name} is assigned to more than one shard (${where.join(", ")})`);
  }
  for (const name of assignments.keys()) {
    if (!onDisk.has(name)) problems.push(`${name} is listed in a shard but does not exist`);
  }

  for (const group of groups) {
    const groupShards = new Set(group.map((name) => assignments.get(name)?.[0]));
    if (groupShards.size > 1) problems.push(`${group.join(" and ")} must share a shard`);
  }
  return problems;
}

// Returns the spec file names of one shard, in the order they run.
export function filesForShard(shard, { specNames = listSpecNames(), ...options } = {}) {
  const key = String(shard);
  const valid = Array.from({ length: options.shardCount ?? SHARD_COUNT }, (_, index) => String(index + 1));
  if (!valid.includes(key)) throw new Error(`Unknown browser shard "${key}"; expected one of ${valid.join(", ")}.`);
  return assignShards(specNames, options)[key];
}

// Every spec under the directory, relative to it, matching Playwright's testMatch (**/*.spec.mjs).
export function listSpecNames(directory = new URL(".", import.meta.url), relative = "") {
  const root = directory instanceof URL ? fileURLToPath(directory) : directory;
  const names = [];
  for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) names.push(...listSpecNames(root, name));
    else if (entry.name.endsWith(".spec.mjs")) names.push(name);
  }
  return names.sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [argument] = process.argv.slice(2);
  const specNames = listSpecNames();
  const durations = loadShardDurations();
  const assignment = assignShards(specNames, { durations });
  if (argument === "--check") {
    const problems = checkShardCoverage(specNames, assignment);
    if (problems.length > 0) {
      console.error(`Browser shard assignment is invalid (${specNames.length} spec files):\n- ${problems.join("\n- ")}`);
      process.exitCode = 1;
    } else {
      const seconds = estimateShardSeconds(assignment, durations);
      const lines = Object.keys(assignment).map((shard) => `shard ${shard}: ${assignment[shard].length} files, ~${Math.round(seconds[shard])} s`);
      console.log(`All ${specNames.length} browser spec files run in exactly one shard (${lines.join("; ")}).`);
    }
  } else if (argument !== undefined && /^\d+$/.test(argument)) {
    for (const name of filesForShard(argument, { specNames, durations })) console.log(name);
  } else {
    console.error("Usage: node tests/browser/shards.mjs --check | <shard>");
    process.exitCode = 2;
  }
}
