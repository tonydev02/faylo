import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  backupStamp, checkPlausible, classifyDatabaseError, classifyGitError, compareEntries, connectionFromEnv, ENTRY_TABLES,
  expiredBackups, fileNameFor, filterRestoreList, parseEntries, readRecipient, REQUIRED_TABLES, seriousDifferences, stampDate, usesTls,
} from "../scripts/backup/lib.mjs";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2027-03-31T18:17:00Z");
const stampsBack = (days) => days.map((count) => backupStamp(new Date(now.getTime() - count * day)));

test("a backup is named by its UTC time and the name reads back (#247)", () => {
  assert.equal(backupStamp(now), "20270331T181700Z");
  assert.equal(stampDate("20270331T181700Z").toISOString(), "2027-03-31T18:17:00.000Z");
  assert.equal(stampDate("20270331T181700Z; rm"), null);
  assert.equal(stampDate("20271331T181700Z"), null);
  assert.equal(fileNameFor("20270331T181700Z"), "faylo-20270331T181700Z.tar.age");
});

test("backups older than 30 days expire (#247)", () => {
  const nightly = stampsBack(Array.from({ length: 40 }, (_, index) => index));
  const expired = expiredBackups(nightly, now);
  assert.equal(expired.length, 9);
  assert.ok(expired.every((stamp) => now - stampDate(stamp) > 30 * day));
});

test("the newest seven backups never expire, whatever their age (#247)", () => {
  const old = stampsBack([60, 61, 62, 63, 64, 65, 66, 67]);
  assert.deepEqual(expiredBackups([backupStamp(now), ...old], now), stampsBack([67, 66]));
  assert.deepEqual(expiredBackups(["not-a-backup"], now), []);
});

test("database errors become messages without connection details (#247)", () => {
  const host = "aws-9-example.pooler.supabase.invalid";
  const cases = [
    [`connection to server at "${host}", port 5432 failed: FATAL:  password authentication failed for user "x"`, /password was refused/],
    [`connection to server at "${host}" failed: FATAL:  Tenant or user not found`, /may be paused/],
    [`could not translate host name "${host}" to address`, /may be paused/],
    [`connection to server at "${host}" failed: timeout expired`, /may be paused/],
    ["pg_dump: error: aborting because of server version mismatch", /newer Postgres version/],
    [`connection to server at "${host}" failed: SSL error: certificate verify failed`, /certificate/],
    ["pg_dump: error: no matching schemas were found for pattern \"private\"\npsql:/work/session.sql:12: ERROR:  22012", /answered.*holds no Faylo data yet/],
    ["ERROR:  42501", /not allowed to read/],
    ["ERROR:  XX001", /unknown reason \(code XX001\)/],
    ["something else about secret-value", /unknown reason/],
  ];
  for (const [stderr, expected] of cases) {
    const message = classifyDatabaseError(stderr);
    assert.match(message, expected);
    assert.doesNotMatch(message, /aws-9|supabase\.invalid|secret-value/);
  }
  assert.match(classifyDatabaseError("ERROR:  42501", "RESTORE_DB"), /restore user is not allowed.*FAYLO_SHOW_DETAILS/);
});

test("storage errors become messages without details (#247)", () => {
  assert.match(classifyGitError("ERROR: The key you are authenticating with has been marked as read only."), /refused the key/);
  assert.match(classifyGitError("git@github.com: Permission denied (publickey)."), /refused the key/);
  assert.match(classifyGitError("ERROR: Repository not found."), /refused the key/);
  assert.match(classifyGitError("remote: error: GH001: Large files detected"), /full or the file is too large/);
  assert.match(classifyGitError("ssh: Could not resolve hostname github.com\nPlease make sure you have the correct access rights"), /could not be reached/);
});

test("connections need every setting and always check the server's certificate (#247)", () => {
  assert.throws(() => connectionFromEnv("BACKUP_DB", { BACKUP_DB_HOST: "db.example.invalid" }), /BACKUP_DB_USER, BACKUP_DB_PASSWORD, BACKUP_DB_CA_CERT/);
  assert.equal(usesTls("db.example.invalid"), true);
  assert.equal(usesTls("127.0.0.1"), true);
  assert.equal(usesTls("supabase_db_faylo-test"), false);
  assert.equal(usesTls("supabase_db_x.example.invalid"), true);
});

const entry = (name, count = 1, sha256 = "a".repeat(64), kind = "table") => ({ kind, name, count, sha256 });

test("a backup without its main tables or rows is refused (#247)", () => {
  const good = REQUIRED_TABLES.map((name) => entry(name));
  assert.doesNotThrow(() => checkPlausible(good, 250_000));
  assert.throws(() => checkPlausible(good.slice(1), 250_000), /tables are missing or empty/);
  assert.throws(() => checkPlausible([...good.slice(1), entry(REQUIRED_TABLES[0], 0)], 250_000), /tables are missing or empty/);
  assert.throws(() => checkPlausible(good, 199_999), /too small/);
});

test("Faylo before its first entries can be backed up, a damaged one cannot (#270)", () => {
  const start = REQUIRED_TABLES.map((name) => entry(name, ENTRY_TABLES.includes(name) ? 0 : 1));
  assert.deepEqual(ENTRY_TABLES, ["public.accounts", "public.categories", "public.transactions", "public.account_entries"]);
  assert.deepEqual(checkPlausible(start, 250_000), ENTRY_TABLES);
  assert.deepEqual(checkPlausible(REQUIRED_TABLES.map((name) => entry(name)), 250_000), []);
  assert.throws(() => checkPlausible(start, 199_999), /too small/);
  // A table that is not there is never "still empty".
  for (const name of REQUIRED_TABLES) assert.throws(() => checkPlausible(start.filter((item) => item.name !== name), 250_000), /missing or empty/, name);
  // The sign-in, the approved owner and the migration history always hold rows.
  for (const name of REQUIRED_TABLES.filter((item) => !ENTRY_TABLES.includes(item))) {
    assert.throws(() => checkPlausible(start.map((item) => (item.name === name ? { ...item, count: 0 } : item)), 250_000), /missing or empty/, name);
  }
});

test("fingerprints are compared both ways (#247)", () => {
  const before = [entry("public.a"), entry("public.b"), entry("(all)", 3, "b".repeat(64), "grant")];
  assert.deepEqual(compareEntries(before, structuredClone(before)), []);
  assert.deepEqual(compareEntries(before, before.slice(1)), ["table public.a"]);
  assert.deepEqual(compareEntries(before.slice(1), before), ["table public.a"]);
  assert.deepEqual(compareEntries(before, [before[0], before[1], { ...before[2], sha256: "c".repeat(64) }]), ["grant (all)"]);
  assert.deepEqual(compareEntries(before, [{ ...before[0], count: 2 }, before[1], before[2]]), ["table public.a"]);
});

test("damaged fingerprint lines are refused (#247)", () => {
  assert.equal(parseEntries(`${JSON.stringify(entry("public.a"))}\n\n`).length, 1);
  assert.throws(() => parseEntries("{}"), /fingerprints/);
  assert.throws(() => parseEntries(""), /fingerprints/);
});

test("the restore leaves the platform's own objects alone (#247)", () => {
  const list = [
    "; Archive created", "",
    "6; 2615 2200 SCHEMA - public pg_database_owner",
    "7; 2615 16999 SCHEMA - private postgres",
    "4100; 0 0 COMMENT - SCHEMA public pg_database_owner",
    "4101; 0 0 ACL - SCHEMA public pg_database_owner",
    "4102; 0 0 ACL - SCHEMA private postgres",
    "300; 1259 17000 TABLE public accounts postgres",
    "2500; 826 16500 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES postgres",
    "2501; 826 16501 DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES supabase_admin",
  ].join("\n");
  const kept = filterRestoreList(list).split("\n").filter((line) => /^\d/.test(line)).map((line) => line.split(";")[0]);
  assert.deepEqual(kept, ["7", "4102", "300", "2500"]);
});

test("a newer Postgres version never excuses a change in rows or rights (#247)", () => {
  const rights = ["default grant (all)", "function (all)", "grant (all)", "policy (all)", "relation (all)", "schema access (all)", "table public.accounts", "trigger (all)"];
  const wording = ["column (all)", "constraint (all)", "index (all)", "type (all)", "view (all)"];
  assert.deepEqual(seriousDifferences([...rights, ...wording], true), rights);
  assert.deepEqual(seriousDifferences([...rights, ...wording], false), [...rights, ...wording]);
});

test("the public key comes from one file and must be one key of the new kind (#247)", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-recipient-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, "recipient.txt");
  const read = (text) => { writeFileSync(file, text); return readRecipient(file); };
  const key = `age1pq1${"q".repeat(1900)}`;
  assert.equal(read(`# The owner's public key\n${key}\n`), key);
  assert.throws(() => readRecipient(path.join(folder, "missing.txt")), /holds no public key/);
  for (const text of ["", "# not set yet\n"]) assert.throws(() => read(text), /holds no public key/);
  for (const text of [`${key}\n${key}\n`, "age1lvyvwawkr0mcnnnncaghunadrqkmuf9e6507x9y920xxpp866cnql7dp2z\n", "age1pq1short\n", `${key} extra\n`]) {
    assert.throws(() => read(text), /exactly one post-quantum/);
  }
});

test("stopping a script half-way still removes its work folder (#247)", async (t) => {
  const parent = mkdtempSync(path.join(tmpdir(), "faylo-stop-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const code = `import { mkdtempSync, rmSync } from "node:fs"; import { spawnSync } from "node:child_process";
    import { runMain } from ${JSON.stringify(new URL("../scripts/backup/lib.mjs", import.meta.url).href)};
    await runMain(async () => {
      const dir = mkdtempSync(${JSON.stringify(path.join(parent, "work-"))});
      try { process.stdout.write("ready"); spawnSync("sleep", ["2"]); } finally { rmSync(dir, { recursive: true, force: true }); }
    });`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(child, "close");
  await once(child.stdout, "data");
  child.kill("SIGTERM");
  await closed;
  assert.deepEqual(readdirSync(parent), []);
});
