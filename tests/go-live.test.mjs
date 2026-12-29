import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("the go-live runbook quotes the messages that the scripts really print (#270)", () => {
  const runbook = read("docs/go-live.md");
  for (const [file, messages] of Object.entries({
    "scripts/backup/create.mjs": ["still empty: "],
    "scripts/backup/store.mjs": ["Backup stored. Kept: "],
    "scripts/backup/restore.mjs": ["All row counts and fingerprints are equal."],
    "scripts/release/note.mjs": ["All nine required checks passed on this commit.", "Dry run: nothing was changed."],
    "scripts/release/hosted.mjs": ["Sign-ups are off, Email and Phone are off, only the public schema is exposed, a stranger is refused."],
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
  assert.match(read("docs/rehearsal.md").split("\n").slice(0, 5).join("\n"), /\*\*Do not follow this page\.\*\*/);
  assert.doesNotMatch(read("docs/hosted-setup.md"), /delete every branch that starts with|deleted afterwards/);
});
