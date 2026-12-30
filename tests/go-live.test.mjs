import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("the go-live runbook quotes the messages that the scripts really print (#270)", () => {
  const runbook = read("docs/go-live.md");
  for (const [file, messages] of Object.entries({
    "scripts/backup/create.mjs": ["still empty: "],
    "scripts/backup/store.mjs": ["Backup stored. Kept: "],
    "scripts/backup/restore.mjs": ["All row counts and fingerprints are equal."],
    "scripts/release/note.mjs": ["All nine required checks passed on this commit.", "Dry run: nothing was changed."],
    "scripts/release/hosted.mjs": ["Sign-ups are off, Email and Phone are off, only the public schema is exposed, a stranger is refused.", "The data API did not refuse a stranger"],
    "scripts/backup/lib.mjs": ["The database answered, but it holds no Faylo data yet."],
    "scripts/release/database.mjs": ["Trial run passed and rolled back. The database is unchanged.", "Migrations applied: "],
    "scripts/release/app.mjs": ["There is a live version to go back to.", "The new version is live and passed the smoke test."],
    "src/lib/auth/login-message.ts": ["Sign-in did not finish", "This account is not approved"],
    "tests/backup/rehearsal.mjs": ["Left out on purpose, for the first release: "],
    ".github/workflows/release.yml": ["Only after restoring a backup"],
  })) {
    for (const message of messages) {
      assert.ok(read(file).includes(message), `${file} prints: ${message}`);
      assert.ok(runbook.includes(message), `the runbook quotes: ${message}`);
    }
  }
});

test("the go-live runbook loads no invented entry and has its ten steps (#270)", () => {
  const runbook = read("docs/go-live.md");
  assert.ok(runbook.includes("node tests/backup/rehearsal.mjs --empty-start"));
  assert.equal(runbook.includes("--invented"), false);
  assert.deepEqual([...runbook.matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1])), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("no guide sends the owner to delete the real project or its backups (#270)", () => {
  const rehearsal = read("docs/rehearsal.md");
  assert.match(rehearsal.split("\n").slice(0, 5).join("\n"), /\*\*Do not follow this page\.\*\*/);
  for (const text of [rehearsal, read("docs/hosted-setup.md"), read("docs/go-live.md")]) {
    assert.doesNotMatch(text, /delete every branch that starts with|deleted afterwards|delete projects \*\*A|\| delete A\.|\| delete the project, then/);
    assert.doesNotMatch(text, /\brm\b.*faylo-((rehearsal|online)-)?backups/);
  }
});

test("every copy command names its folder, so the old real backup is never cleaned up (#270)", () => {
  for (const file of ["docs/go-live.md", "docs/hosted-setup.md", "docs/backup-and-restore.md"]) {
    const copies = read(file).split("\n").filter((line) => line.includes("FAYLO_BACKUP_REMOTE="));
    assert.ok(copies.length > 0, file);
    for (const line of copies) assert.ok(line.includes("FAYLO_BACKUP_FOLDER=~/faylo-online-backups "), `${file}: ${line}`);
  }
  // The rule that protects the folder may name it; no command may use a file in it.
  assert.doesNotMatch(read("docs/go-live.md"), /~\/faylo-backups\//);
});

test("the guides name one folder for the online copies, and never the folder of the old backup (#276)", () => {
  for (const name of readdirSync(new URL("../docs/", import.meta.url)).filter((file) => file.endsWith(".md"))) {
    for (const line of read(`docs/${name}`).split("\n")) {
      assert.doesNotMatch(line, /FAYLO_BACKUP_FOLDER=\S*\/faylo-backups/, name);
      assert.doesNotMatch(line, /faylo-backups\.log/, name);
      // The old name stays on the retired page. Elsewhere it appears only where the folder gets its new name.
      if (name !== "rehearsal.md" && line.includes("faylo-rehearsal-backups")) {
        assert.ok(line.includes("`mv -T ~/faylo-rehearsal-backups ~/faylo-online-backups`"), `${name}: ${line}`);
      }
    }
  }
});

test("the only project the go-live runbook deletes is the restore test (#270)", () => {
  const runbook = read("docs/go-live.md");
  const lines = runbook.split("\n").filter((line) => /delete project|delete "?restore test|delete the project/i.test(line));
  assert.ok(lines.length > 0);
  const step = runbook.slice(runbook.indexOf("\n## 9. "), runbook.indexOf("\n## 10. "));
  for (const line of lines) assert.ok(step.includes(line), `outside step 9: ${line}`);
  assert.match(runbook, /FAYLO REAL/);
  assert.match(step, /Pause Project/);
});

test("the go-live runbook counts the users and sign-ins after the first sign-in (#270)", () => {
  const runbook = read("docs/go-live.md");
  const step = runbook.slice(runbook.indexOf("\n## 5. "), runbook.indexOf("\n## 6. "));
  assert.ok(step.includes("from auth.identities") && step.includes("from auth.users"));
  assert.match(step, /users 2 \| stop/);
});
