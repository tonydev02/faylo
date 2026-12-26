import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assignShards,
  checkShardCoverage,
  estimateShardSeconds,
  filesForShard,
  listSpecNames,
  loadShardDurations,
  medianSeconds,
  SAME_SHARD_GROUPS,
  SHARD_COUNT,
  specSeconds,
} from "./browser/shards.mjs";

const durations = loadShardDurations();
const diskSpecs = listSpecNames();
const shardNumbers = Array.from({ length: SHARD_COUNT }, (_, index) => String(index + 1));

test("the CI matrix runs exactly the shards that the assignment fills", () => {
  const workflow = readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8");
  const matrix = /^\s+shard: \[([\d, ]+)\]$/m.exec(workflow);
  assert.ok(matrix, "checks.yml has a shard matrix");
  assert.deepEqual(matrix[1].split(",").map((value) => value.trim()), shardNumbers);
  assert.ok(workflow.includes(`name: Browser suite shard \${{ matrix.shard }} of ${SHARD_COUNT}`));
});

test("every browser spec file on disk runs in exactly one CI shard", () => {
  assert.deepEqual(checkShardCoverage(diskSpecs), []);
  const assignment = assignShards(diskSpecs);
  assert.deepEqual(Object.keys(assignment), shardNumbers);
  assert.deepEqual(Object.values(assignment).flat().sort(), diskSpecs);
});

test("assignment is deterministic: input order and repeated calls give the same shards", () => {
  const expected = assignShards(diskSpecs);
  assert.deepEqual(assignShards([...diskSpecs].reverse()), expected);
  assert.deepEqual(assignShards([...diskSpecs, ...diskSpecs]), expected);
  assert.deepEqual(assignShards(diskSpecs), expected);
});

test("a spec that is new to the table lands in exactly one shard and is run by the shard that owns it", () => {
  const added = "issue-999-new-feature.spec.mjs";
  const assignment = assignShards([...diskSpecs, added]);
  const owners = shardNumbers.filter((shard) => assignment[shard].includes(added));
  assert.equal(owners.length, 1);
  assert.deepEqual(Object.values(assignment).flat().sort(), [...diskSpecs, added].sort());
  assert.deepEqual(checkShardCoverage([...diskSpecs, added], assignment), []);
  assert.ok(filesForShard(owners[0], { specNames: [...diskSpecs, added] }).includes(added));
});

test("a spec missing from the table is estimated at the median duration", () => {
  const table = { "a.spec.mjs": 10, "b.spec.mjs": 30, "c.spec.mjs": 20 };
  assert.equal(medianSeconds(Object.values(table)), 20);
  assert.equal(medianSeconds([10, 40]), 25);
  assert.equal(specSeconds("unknown.spec.mjs", table), 20);
  assert.equal(specSeconds("b.spec.mjs", table), 30);
});

test("the greedy balance is exact on a small table and breaks ties by name", () => {
  const table = { "a.spec.mjs": 100, "b.spec.mjs": 60, "c.spec.mjs": 60, "d.spec.mjs": 40 };
  const assignment = assignShards(Object.keys(table), { durations: table, shardCount: 2, groups: [] });
  assert.deepEqual(assignment, { 1: ["a.spec.mjs", "d.spec.mjs"], 2: ["b.spec.mjs", "c.spec.mjs"] });
  assert.deepEqual(estimateShardSeconds(assignment, table), { 1: 140, 2: 120 });
});

test("the largest shard's estimate is within 25% of the smallest for the current table", () => {
  const seconds = Object.values(estimateShardSeconds(assignShards(diskSpecs), durations));
  assert.ok(Math.max(...seconds) <= Math.min(...seconds) * 1.25, `shard estimates ${seconds.join(", ")}`);
});

test("a spec in a subdirectory is listed as Playwright matches it, and a shard that omits it fails the check", () => {
  // Playwright's testMatch is **/*.spec.mjs, so a nested spec runs even though the top level does not list it.
  const directory = mkdtempSync(path.join(tmpdir(), "browser-specs-"));
  mkdirSync(path.join(directory, "nested"));
  writeFileSync(path.join(directory, "top.spec.mjs"), "");
  writeFileSync(path.join(directory, "nested", "deep.spec.mjs"), "");
  const specNames = listSpecNames(directory);
  assert.deepEqual(specNames, ["nested/deep.spec.mjs", "top.spec.mjs"]);
  assert.deepEqual(checkShardCoverage(specNames, { 1: ["top.spec.mjs"] }), ["nested/deep.spec.mjs is assigned to no shard"]);
  assert.deepEqual(Object.values(assignShards(specNames, { durations: { "top.spec.mjs": 5 } })).flat().sort(), specNames);
});

test("a spec that no shard lists is reported", () => {
  const problems = checkShardCoverage(["a.spec.mjs", "b.spec.mjs"], { 1: ["a.spec.mjs"], 2: [] });
  assert.deepEqual(problems, ["b.spec.mjs is assigned to no shard"]);
});

test("a spec listed in two shards is reported", () => {
  const problems = checkShardCoverage(["a.spec.mjs"], { 1: ["a.spec.mjs"], 2: ["a.spec.mjs"] });
  assert.deepEqual(problems, ["a.spec.mjs is assigned to more than one shard (1, 2)"]);
});

test("a spec listed twice in one shard is reported", () => {
  const problems = checkShardCoverage(["a.spec.mjs"], { 1: ["a.spec.mjs", "a.spec.mjs"] });
  assert.ok(problems.includes("shard 1 lists a spec more than once"));
  assert.ok(problems.includes("a.spec.mjs is assigned to more than one shard (1, 1)"));
});

test("a listed spec that is missing on disk is reported", () => {
  const problems = checkShardCoverage(["a.spec.mjs"], { 1: ["a.spec.mjs", "gone.spec.mjs"] });
  assert.deepEqual(problems, ["gone.spec.mjs is listed in a shard but does not exist"]);
});

test("files that must stay together cannot be split across shards", () => {
  const [group] = SAME_SHARD_GROUPS;
  const shards = { 1: [group[0]], 2: [group[1]] };
  const problems = checkShardCoverage(group, shards);
  assert.deepEqual(problems, [`${group.join(" and ")} must share a shard`]);
});

test("the zz- pair shares a shard and runs last there, zz-issue-8 before zzz-accounts", () => {
  const [group] = SAME_SHARD_GROUPS;
  assert.deepEqual(group, ["zz-issue-8-fx-reporting.spec.mjs", "zzz-accounts.spec.mjs"]);
  const owner = shardNumbers.find((shard) => filesForShard(shard).includes(group[0]));
  const files = filesForShard(owner);
  assert.ok(files.includes(group[1]), "the group's second file is in the same shard");
  assert.deepEqual(files.slice(-2), group);
});

test("filesForShard returns the shard's files in run order and rejects unknown shards", () => {
  for (const shard of shardNumbers) {
    const files = filesForShard(shard);
    assert.deepEqual(files, [...files].sort());
  }
  for (const shard of ["0", "7", "constructor"]) {
    assert.throws(() => filesForShard(shard), /Unknown browser shard/);
  }
});
