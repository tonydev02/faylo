import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { checksProblem, describeRelease, REQUIRED_CHECKS } from "../scripts/release/note.mjs";
import { conclude, nextTag } from "../scripts/release/result.mjs";

function repository(t) {
  const root = mkdtempSync(path.join(tmpdir(), "faylo-note-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@local.test", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  git("init", "--quiet", "--initial-branch=main");
  mkdirSync(path.join(root, "supabase/migrations"), { recursive: true });
  const migration = (version, text = "SELECT 1;") => writeFileSync(path.join(root, `supabase/migrations/${version}_step.sql`), text);
  const commit = (message) => { git("add", "-A"); git("commit", "--quiet", "--allow-empty", "-m", message); };
  const merge = (number, title, change) => {
    git("switch", "--quiet", "-c", `issue-${number}`);
    change();
    commit("work");
    git("switch", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", `issue-${number}`, "-m", `Merge pull request #${number} from someone/issue-${number}`, "-m", title);
  };
  migration("20270101000000");
  commit("start");
  return { root, git, migration, commit, merge };
}

test("the note lists the pull requests and migrations since the last release (#248)", (t) => {
  const { root, git, migration, merge } = repository(t);
  assert.equal(describeRelease(root).last, null);
  git("tag", "release-20270102-2");
  git("tag", "release-20270102-10");
  git("tag", "release-note-draft");
  merge(7, "feat: a synthetic change\u001b[31m <b>", () => migration("20270103000000"));
  const note = describeRelease(root);
  assert.equal(note.last, "release-20270102-10");
  assert.equal(note.previousMigration, "20270101000000");
  assert.deepEqual(note.pulls, ["#7 feat: a synthetic change[31m b"]);
  assert.deepEqual(note.migrations, ["20270103000000_step.sql"]);
  assert.deepEqual(note.rewritten, []);
  assert.equal(note.commits, 2);
});

test("a change to an already released migration is found (#248)", (t) => {
  const { root, git, migration, commit } = repository(t);
  git("tag", "release-20270102-1");
  migration("20270101000000", "SELECT 2;");
  commit("rewrite");
  assert.deepEqual(describeRelease(root).rewritten, ["20270101000000_step.sql"]);
});

test("a release needs all nine checks green on its commit (#248)", async () => {
  const runs = (conclusion = "success") => REQUIRED_CHECKS.map((name) => ({ name, status: "completed", conclusion, app: { slug: "github-actions" } }));
  const ask = (list, status = 200) => checksProblem({ api: "https://api.example.invalid", repository: "o/r", sha: "abc", token: "x" }, async () => ({ ok: status === 200, json: async () => ({ check_runs: list }) }));
  assert.equal(REQUIRED_CHECKS.length, 9);
  assert.equal(await ask(runs()), null);
  assert.match(await ask(runs().slice(1)), /not finished/);
  assert.match(await ask([...runs().slice(1), { ...runs()[0], status: "in_progress", conclusion: null }]), /not finished/);
  assert.match(await ask([...runs(), { ...runs()[0], conclusion: "failure" }]), /failed/);
  assert.match(await ask(runs().map((run) => ({ ...run, app: { slug: "other" } }))), /not finished/);
  assert.match(await ask([], 500), /could not be read/);
});

test("the required checks are the ones in checks.yml (#248)", () => {
  const workflow = readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8");
  for (const name of REQUIRED_CHECKS) {
    const written = name.replace(/shard \d of/, "shard ${{ matrix.shard }} of");
    assert.ok(workflow.includes(`    name: ${written}\n`), name);
  }
});

test("the next tag counts up within the Tokyo day (#248)", () => {
  const evening = new Date("2027-01-04T15:30:00Z");
  assert.equal(nextTag([], evening), "release-20270105-1");
  assert.equal(nextTag(["release-20270105-9", "release-20270105-10", "release-20270104-30"], evening), "release-20270105-11");
});

test("the result says what was changed and who has to act (#248)", () => {
  const good = { backup: "success", preChecks: "success", appCheck: "success", database: "success", app: "success", changed: "yes", state: "new" };
  assert.equal(conclude(good).ok, true);
  const nothing = /Nothing was changed/;
  const owner = /needs the owner/;
  const cases = [
    [{ backup: "failure", preChecks: "skipped", appCheck: "skipped", database: "skipped", app: "skipped", changed: "", state: "" }, nothing, null],
    [{ preChecks: "failure", database: "skipped", app: "skipped", changed: "", state: "" }, nothing, null],
    [{ appCheck: "cancelled", database: "skipped", app: "skipped", changed: "", state: "" }, nothing, null],
    [{ database: "failure", app: "skipped", changed: "no", state: "" }, nothing, null],
    [{ database: "failure", app: "skipped", changed: "yes", state: "" }, /The app was not touched/, owner],
    [{ database: "failure", app: "skipped", changed: "", state: "" }, /not known whether the database was changed/, owner],
    [{ app: "failure", state: "previous" }, /previous version of the app is live/, owner],
    [{ app: "failure", changed: "no", state: "previous" }, /The database was not changed/, null],
    [{ app: "failure", state: "unknown" }, /by hand/, owner],
    [{ app: "cancelled", state: "" }, /by hand/, owner],
    [{ app: "failure", state: "none" }, /no earlier version/, owner],
  ];
  for (const [change, expected, restore] of cases) {
    const { ok, lines } = conclude({ ...good, ...change });
    const text = lines.join(" ");
    assert.equal(ok, false);
    assert.match(text, expected);
    if (restore) assert.match(text, restore);
    else assert.doesNotMatch(text, owner);
  }
  const unknown = conclude({ ...good, database: "failure", app: "skipped", changed: "", state: "" }).lines.join(" ");
  assert.match(unknown, /If it was changed/);
  assert.doesNotMatch(unknown, /keeps the changes/);
  const again = conclude({ ...good, app: "failure", state: "", rerun: true });
  assert.equal(again.ok, false);
  assert.match(again.lines.join(" "), /old run.*Nothing was done.*first attempt/);
  // Only the tag was missing: that may be tried again.
  assert.equal(conclude({ ...good, rerun: true }).ok, true);
});
