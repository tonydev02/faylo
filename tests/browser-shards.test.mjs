import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { BROWSER_SHARDS, checkShardCoverage, filesForShard, listSpecNames, SAME_SHARD_GROUPS } from "./browser/shards.mjs";

test("every browser spec file on disk runs in exactly one CI shard", () => {
  assert.deepEqual(checkShardCoverage(listSpecNames()), []);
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

test("filesForShard returns the shard's files in run order and rejects unknown shards", () => {
  for (const shard of Object.keys(BROWSER_SHARDS)) {
    const files = filesForShard(shard);
    assert.deepEqual(files, [...files].sort());
  }
  assert.throws(() => filesForShard("4"), /Unknown browser shard/);
  assert.throws(() => filesForShard("constructor"), /Unknown browser shard/);
});
