import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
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

test("step 5 has the repair list after a wrong Client ID (#283)", () => {
  const runbook = read("docs/go-live.md");
  const step = runbook.slice(runbook.indexOf("\n## 5. "), runbook.indexOf("\n## 6. "));
  assert.ok(step.includes('Repair after "401: invalid_client":'));
});

test("a wrong Client ID has its row, and the guides name the two Google fields (#283)", () => {
  const runbook = read("docs/go-live.md");
  const step = runbook.slice(runbook.indexOf("\n## 5. "), runbook.indexOf("\n## 6. "));
  const row = step.split("\n").find((line) => line.startsWith("|") && line.includes("401: invalid_client"));
  assert.ok(row, "step 5 has the row");
  for (const text of [row, read("docs/hosted-setup.md"), read("docs/authentication.md")]) {
    for (const words of ["**Client IDs**", "**Client Secret (for OAuth)**", "`.apps.googleusercontent.com`"]) assert.ok(text.includes(words), words);
  }
});

// Every place where the owner saves the key and the certificate. All values below are invented.
const KEY_CHECK = `grep -Eqx 'AGE-SECRET-KEY-PQ-1[0-9A-Z]{58}' ~/faylo-key.txt && echo "KEY: yes" || echo "KEY: no"`;
const KEY_SAVE = `(umask 077; rm -f ~/faylo-key.txt; trap 'stty echo 2>/dev/null' EXIT; stty -echo 2>/dev/null; grep -Ex 'AGE-SECRET-KEY-PQ-1[0-9A-Z]{58}' > ~/faylo-key.txt)`;
const certificateCheck = (file) => `grep -q '^-----BEGIN CERTIFICATE-----' ~/${file} && echo "CERTIFICATE: yes" || echo "CERTIFICATE: no"`;
const PLACES = [
  ["docs/go-live.md", "\n## 2. ", "\n## 3. ", "prod-ca-2021.crt"],
  ["docs/go-live.md", "\n## 9. ", "\n## 10. ", "restore-test-certificate.crt"],
  ["docs/backup-and-restore.md", "\n## Restore", "\n## The private key", "restore-certificate.crt"],
];

test("the key and the certificate are two points with two files, and a check follows each (#283)", () => {
  for (const [file, from, to, certificate] of PLACES) {
    const text = read(file);
    const step = text.slice(text.indexOf(from), text.indexOf(to));
    const points = step.split(/\n(?=\d+\. )/);
    const key = points.findIndex((point) => point.includes(KEY_SAVE));
    assert.ok(key > 0, `${file}: the key has a point`);
    assert.match(points[key], /^\d+\. \*\*The key file, `~\/faylo-key\.txt`\.\*\*/);
    assert.ok(points[key].indexOf(KEY_CHECK) > points[key].indexOf(KEY_SAVE), `${file}: the check follows the key`);
    assert.equal(points[key].includes(".crt"), false, `${file}: no certificate file in the point of the key`);
    assert.ok(points[key + 1].includes(`**The certificate file, \`~/${certificate}\`.**`), `${file}: the certificate has the next point`);
    assert.ok(points[key + 1].includes(certificateCheck(certificate)), `${file}: the check follows the certificate`);
    assert.ok(step.includes(`export RESTORE_DB_CA_CERT="$(cat ~/${certificate})"`), `${file}: the same certificate file is used`);
  }
});

test("the two checks tell the files apart and print nothing of them (#283)", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "faylo-guide-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const run = (command, input = "") => {
    const result = spawnSync("bash", ["-c", command], { env: { ...process.env, HOME: home }, input, encoding: "utf8" });
    return `${result.stdout}${result.stderr}`;
  };
  const key = `AGE-SECRET-KEY-PQ-1${"Q".repeat(58)}`;
  const certificate = "-----BEGIN CERTIFICATE-----\nSYNTHETIC\n-----END CERTIFICATE-----";
  const checkCertificate = certificateCheck("restore-certificate.crt");
  assert.equal(run(KEY_SAVE, `${key}\n`), "", "saving shows nothing");
  assert.equal(readFileSync(path.join(home, "faylo-key.txt"), "utf8"), `${key}\n`);
  assert.equal(statSync(path.join(home, "faylo-key.txt")).mode & 0o777, 0o600, "only the owner can read it");
  assert.equal(run(KEY_CHECK), "KEY: yes\n");
  writeFileSync(path.join(home, "restore-certificate.crt"), `${certificate}\n`);
  assert.equal(run(checkCertificate), "CERTIFICATE: yes\n");
  // Swapped, and a key with a missing letter.
  writeFileSync(path.join(home, "restore-certificate.crt"), `${key}\n`);
  assert.equal(run(checkCertificate), "CERTIFICATE: no\n");
  for (const wrong of [certificate, key.slice(0, -1)]) {
    run(KEY_SAVE, `${wrong}\n`);
    assert.equal(run(KEY_CHECK), "KEY: no\n");
  }
});

test("a paste with lines before the key saves only the key and shows nothing (#283)", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "faylo-guide-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const shell = (command, input = "") => {
    const result = spawnSync("bash", ["-c", command], { env: { ...process.env, HOME: home }, input, encoding: "utf8" });
    return `${result.stdout}${result.stderr}`;
  };
  const key = `AGE-SECRET-KEY-PQ-1${"Q".repeat(58)}`;
  assert.equal(shell(KEY_SAVE, `# created: synthetic\n# public key: age1synthetic\n${key}\n`), "", "saving shows nothing");
  assert.equal(readFileSync(path.join(home, "faylo-key.txt"), "utf8"), `${key}\n`);
  assert.equal(shell(KEY_CHECK), "KEY: yes\n");
  // Everything pasted is read, also after the key. With `grep -m1` the shell would get the rest and show it.
  assert.equal(shell(KEY_SAVE, `${key}\n${key}\nstray\n`), "", "saving shows nothing");
  assert.equal(readFileSync(path.join(home, "faylo-key.txt"), "utf8"), `${key}\n${key}\n`);
  assert.equal(shell(KEY_CHECK), "KEY: yes\n");
});

test("no command in a guide can show the private key (#283)", () => {
  // The only things a guide may do with a key file. A new command must be added here on purpose.
  const allowed = [
    (code) => code === KEY_SAVE || code === KEY_CHECK,
    (code) => /^~\/faylo-key\.txt$/.test(code),
    (code) => /^shred -u ~\/faylo-key\.txt$/.test(code),
    (code) => /^node scripts\/backup\/restore\.mjs [^|;&]* --identity ~\/faylo-key\.txt --target <[^>]+>$/.test(code),
    (code) => /^~\/faylo-tools\/age -d -i ~\/faylo-key(-new)?\.txt \S*<[^>]+> \| tar -t$/.test(code),
    (code) => /^~\/faylo-tools\/age-keygen -[oy] ~\/faylo-key-new\.txt$/.test(code),
  ];
  let seen = 0;
  for (const name of readdirSync(new URL("../docs/", import.meta.url)).filter((file) => file.endsWith(".md"))) {
    for (const line of read(`docs/${name}`).split("\n").filter((text) => text.includes("faylo-key"))) {
      const block = /^ {4,}(\S.*)$/.exec(line);
      const codes = block && !/^ {4,}(\d+\.|-|[A-Z])/.test(line) ? [block[1]] : [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
      for (const code of codes.filter((text) => text.includes("faylo-key"))) {
        seen += 1;
        assert.ok(allowed.some((rule) => rule(code)), `docs/${name}: ${code}`);
      }
    }
  }
  assert.ok(seen >= 12);
  for (const name of readdirSync(new URL("../docs/", import.meta.url)).filter((file) => file.endsWith(".md"))) {
    assert.doesNotMatch(read(`docs/${name}`), /~\/faylo-[a-z]*[*?]/, name);
  }
});
