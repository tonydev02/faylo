// CI shards for the browser suite (#148). Every tests/browser/*.spec.mjs file belongs to exactly one shard.
// A shard runs its files one at a time, in name order, with one run per file, exactly as the single-job runner did.
// `node tests/browser/shards.mjs --check` fails when a spec is unassigned, assigned twice, listed but missing, or
// when files that must stay together are split. The PostgreSQL and RLS integration job runs it on every push.
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

// Timings from the main push run 51222739463 (seconds per file): 1: ~242, 2: ~225, 3: ~238. The redesign specs
// (#129-#164) were spread across the shards by test count when main was merged into redesign-integration; re-time them.
export const BROWSER_SHARDS = Object.freeze({
  1: Object.freeze([
    "issue-134-transactions-filters.spec.mjs",
    "issue-135-accounts-list.spec.mjs",
    "issue-137-add-account-drawer.spec.mjs",
    "issue-144-categories-fidelity.spec.mjs",
    "issue-161-transactions-pager.spec.mjs",
    "issue-164-settings-failures.spec.mjs",
    "issue-167-logo.spec.mjs",
    "issue-108-investments-in-net-worth.spec.mjs",
    "issue-93-conversion-section.spec.mjs",
    "issue-94-suggested-rate.spec.mjs",
    "issue-95-keep-resolved-row.spec.mjs",
    "shell.spec.mjs",
    "tracked-assets-line.spec.mjs",
    "transactions.spec.mjs",
    "transactions-expense-budgets.spec.mjs",
    "transactions-corrections.spec.mjs",
    "transactions-pagination.spec.mjs",
  ]),
  2: Object.freeze([
    "issue-133-add-transaction-drawer.spec.mjs",
    "issue-130-income-per-category.spec.mjs",
    "issue-152-budget-form.spec.mjs",
    "issue-196-period-control.spec.mjs",
    "issue-131-unavailable.spec.mjs",
    "issue-132-transaction-drawer.spec.mjs",
    "issue-195-polish-round.spec.mjs",
    "issue-195-failed-load.spec.mjs",
    "issue-195-loading.spec.mjs",
    "issue-136-account-drawer.spec.mjs",
    "dashboard.spec.mjs",
    "issue-110-gold-accounts.spec.mjs",
    "issue-128-categories-redesign.spec.mjs",
    "issue-199-icons-colours.spec.mjs",
    "issue-154-pre-hydration-draft.spec.mjs",
    "issue-88-missing-jpy-conversion.spec.mjs",
    "issue-92-filter-chips.spec.mjs",
    "tracked-assets.spec.mjs",
  ]),
  3: Object.freeze([
    "issue-131-transactions-list.spec.mjs",
    "issue-145-monthly-budget.spec.mjs",
    "issue-162-sidebar.spec.mjs",
    "issue-164-settings-frame.spec.mjs",
    "issue-165-settings-methods.spec.mjs",
    "issue-165-section-nav.spec.mjs",
    "issue-155-remaining-card.spec.mjs",
    "issue-129-category-icons.spec.mjs",
    "issue-166-settings-dialog.spec.mjs",
    "issue-173-topbar-add.spec.mjs",
    "issue-209-period-title-row.spec.mjs",
    "issue-107-investment-valuations.spec.mjs",
    "issue-109-investment-gain.spec.mjs",
    "issue-111-gold-gain.spec.mjs",
    "issue-40-transaction-error.spec.mjs",
    "settings.spec.mjs",
    "zz-issue-8-fx-reporting.spec.mjs",
    "zzz-accounts.spec.mjs",
  ]),
});

// Files that must share one shard. Each run in name order, so the zz- files stay last, as in the single-job suite.
// No spec reads another spec's writes (every write is scoped to its own owner), but the grouping is kept as a guard.
export const SAME_SHARD_GROUPS = Object.freeze([
  Object.freeze(["zz-issue-8-fx-reporting.spec.mjs", "zzz-accounts.spec.mjs"]),
]);

// Pure: returns a list of problems (empty when the assignment covers every spec exactly once).
export function checkShardCoverage(specNames, shards = BROWSER_SHARDS) {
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

  for (const group of SAME_SHARD_GROUPS) {
    const groupShards = new Set(group.map((name) => assignments.get(name)?.[0]));
    if (groupShards.size > 1) problems.push(`${group.join(" and ")} must share a shard`);
  }
  return problems;
}

// Returns the spec file names of one shard, in the order they run.
export function filesForShard(shard, shards = BROWSER_SHARDS) {
  const key = String(shard);
  if (!Object.hasOwn(shards, key)) throw new Error(`Unknown browser shard "${key}"; expected one of ${Object.keys(shards).join(", ")}.`);
  return [...shards[key]].sort();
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

// `node tests/browser/shards.mjs --check`: exit code 0 only when every spec is assigned exactly once.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const specNames = listSpecNames();
  const problems = checkShardCoverage(specNames);
  if (problems.length > 0) {
    console.error(`Browser shard assignment is invalid (${specNames.length} spec files):\n- ${problems.join("\n- ")}`);
    process.exitCode = 1;
  } else {
    const counts = Object.keys(BROWSER_SHARDS).map((shard) => `shard ${shard}: ${filesForShard(shard).length}`);
    console.log(`All ${specNames.length} browser spec files run in exactly one shard (${counts.join(", ")}).`);
  }
}
