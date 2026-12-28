// Says what a release contains before anything is changed, and whether it may start (#248).
// Settings: GITHUB_TOKEN (read only), RELEASE_DRY_RUN, RELEASE_ENABLED, and GitHub's own GITHUB_REF, GITHUB_SHA, GITHUB_REPOSITORY.
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BackupError } from "../backup/lib.mjs";
import { refuseRerun, runStage, say, setOutput } from "./lib.mjs";

export const REQUIRED_CHECKS = [
  "Test, lint, typecheck, and build", "Database tests (pgTAP and FX upgrade)", "PostgreSQL and RLS integration",
  ...[1, 2, 3, 4, 5, 6].map((shard) => `Browser suite shard ${shard} of 6`),
];
const MIGRATIONS = "supabase/migrations";

// Titles are public, but they are not ours to trust: no control characters and no markup.
const clean = (text) => text.replace(/[\u0000-\u001f\u007f<>`[\]|]/g, (letter) => (letter === "[" ? "[" : "")).trim().slice(0, 150);

export function releaseTags(names) {
  return names.map((name) => /^release-(\d{8})-(\d+)$/.exec(name)).filter(Boolean)
    .sort((left, right) => left[1].localeCompare(right[1]) || Number(left[2]) - Number(right[2])).map((match) => match[0]);
}

export function describeRelease(root) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const lines = (text) => text.split("\n").filter(Boolean);
  const base = (file) => path.posix.basename(file);
  const last = releaseTags(lines(git("tag", "--list", "release-*", "--merged", "HEAD"))).at(-1) ?? null;
  const range = last ? `${last}..HEAD` : "HEAD";
  const pulls = git("log", "--first-parent", "--merges", "--format=%s%x1f%b%x1e", range).split("\u001e").map((item) => {
    const [subject, body = ""] = item.trim().split("\u001f");
    const number = /^Merge pull request #(\d+) /.exec(subject)?.[1];
    return number ? `#${number} ${clean(body.trim().split("\n")[0])}` : null;
  }).filter(Boolean);
  const changes = last ? lines(git("diff", "--name-status", "--no-renames", last, "HEAD", "--", MIGRATIONS)).map((line) => line.split("\t")) : [];
  const released = last ? lines(git("ls-tree", "--name-only", last, `${MIGRATIONS}/`)).filter((file) => file.endsWith(".sql")).sort() : [];
  return {
    last, pulls, commits: Number(git("rev-list", "--count", range)),
    migrations: changes.filter(([kind]) => kind === "A").map(([, file]) => base(file)),
    rewritten: changes.filter(([kind]) => kind !== "A").map(([, file]) => base(file)),
    previousMigration: released.length > 0 ? base(released.at(-1)).split("_")[0] : "",
  };
}

export async function checksProblem({ api, repository, sha, token }, fetchImpl = fetch) {
  let runs;
  try {
    const response = await fetchImpl(`${api}/repos/${repository}/commits/${sha}/check-runs?per_page=100`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } });
    if (!response.ok) throw new Error();
    runs = (await response.json()).check_runs.filter((run) => run.app?.slug === "github-actions");
  } catch {
    return "The state of the checks could not be read from GitHub.";
  }
  const wanted = REQUIRED_CHECKS.map((name) => runs.filter((run) => run.name === name));
  if (wanted.some((list) => list.some((run) => run.status === "completed" && run.conclusion !== "success"))) return "A required check failed on this commit.";
  if (wanted.some((list) => list.length === 0 || list.some((run) => run.status !== "completed"))) return "The required checks are not finished on this commit. Wait for them and start again.";
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runStage("Release note", async () => {
    const { env } = process;
    if (env.GITHUB_REF !== "refs/heads/main") throw new BackupError("A release starts from main only. Choose the branch main under Run workflow.");
    const note = describeRelease(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
    say(note.last ? `Since ${note.last}: ${note.commits} commits, ${note.pulls.length} pull requests.` : `First release: ${note.commits} commits, ${note.pulls.length} pull requests.`);
    if (note.last) for (const pull of note.pulls) say(pull);
    if (note.last) say(note.migrations.length > 0 ? `This release changes the database. New migrations: ${note.migrations.length}.` : "No new migration since the last release.");
    else say("The database pre-checks will list the pending migrations.");
    for (const file of note.migrations) say(file);
    if (note.rewritten.length > 0) throw new BackupError(`Already released migrations were changed or removed: ${note.rewritten.join(", ")}. Put them back and write a new migration.`);
    const problem = await checksProblem({ api: env.GITHUB_API_URL, repository: env.GITHUB_REPOSITORY, sha: env.GITHUB_SHA, token: env.GITHUB_TOKEN });
    say(problem ?? "All nine required checks passed on this commit.");

    // Only the exact word false starts a release.
    if (env.RELEASE_DRY_RUN !== "false") {
      setOutput("proceed", "false");
      say("Dry run: nothing was changed. To release, start the workflow again and untick the dry run.");
      return;
    }
    // A dry run may be repeated; a release may not start again from an old run.
    refuseRerun();
    if (problem) throw new BackupError(problem);
    if (env.RELEASE_ENABLED !== "true") throw new BackupError("Releases are switched off. Finish the setup guide, then set the repository variable RELEASE_ENABLED to true.");
    setOutput("first", note.last ? "false" : "true");
    setOutput("previous_migration", note.previousMigration);
    setOutput("proceed", "true");
  });
}
