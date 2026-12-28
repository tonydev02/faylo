import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkMigrationText, compareTables, explainReleaseError, listMigrations, planMigrations, readDeclaration, releaseSql,
} from "../scripts/release/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const files = ["20270101000000", "20270102000000", "20270103000000"].map((version) => ({ version, name: "step", file: `${version}_step.sql` }));
const versions = files.map((file) => file.version);

test("only the migrations after the last applied one are pending, in order (#248)", () => {
  const plan = planMigrations({ files, applied: [versions[0]], previous: versions[0] });
  assert.deepEqual(plan.pending.map((file) => file.version), versions.slice(1));
  assert.equal(plan.last, versions[0]);
  assert.equal(plan.ahead, false);
  assert.deepEqual(planMigrations({ files, applied: versions, previous: versions[2] }).pending, []);
});

test("an unexpected migration history stops the release (#248)", () => {
  assert.throws(() => planMigrations({ files, applied: [], previous: "" }), /no migration history/);
  assert.throws(() => planMigrations({ files, applied: [...versions, "20270104000000"], previous: "" }), /does not have/);
  assert.throws(() => planMigrations({ files, applied: [versions[0], versions[2]], previous: "" }), /never applied: 20270102000000_step\.sql/);
  assert.throws(() => planMigrations({ files, applied: [versions[0]], previous: versions[1] }), /behind the last release/);
  assert.equal(planMigrations({ files, applied: versions.slice(0, 2), previous: versions[0] }).ahead, true);
});

test("a migration may not control the transaction or the client (#248)", () => {
  for (const text of ["BEGIN;\nSELECT 1;", "SELECT 1;\n  commit ;", "ROLLBACK TRANSACTION;", "START TRANSACTION READ ONLY;", "SELECT 1; COMMIT;", "/* x */ COMMIT;", "SELECT 1;\nEND;",
    "-- it's\nEND TRANSACTION;", "COMMIT AND CHAIN;", "PREPARE TRANSACTION 'x';"]) {
    assert.throws(() => checkMigrationText("x.sql", text), /x\.sql.*transaction/, text);
  }
  assert.throws(() => checkMigrationText("x.sql", "SELECT 1 \\gexec"), /x\.sql.*backslash/);
  assert.throws(() => checkMigrationText("x.sql", "SELECT 1;\n\\! ls"), /x\.sql.*backslash/);
  for (const text of ["SELECT '; COMMIT; ';", "SELECT E'\\'; COMMIT;';", "DO $x$ BEGIN PERFORM 1; END; $x$;", "SELECT '\\d';"]) assert.doesNotThrow(() => checkMigrationText("x.sql", text), text);
  assert.doesNotThrow(() => checkMigrationText("x.sql", "CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$\nBEGIN\n  PERFORM 1;\nEND;\n$$;"));
  for (const text of ["SELECT a$x$ FROM t; COMMIT; SELECT b$x$;", "SELECT 1 AS a$$; COMMIT; --$$", "SELECT $é$ ' $é$; COMMIT; SELECT ' ';", "-- c\rCOMMIT;"]) {
    assert.throws(() => checkMigrationText("x.sql", text), /x\.sql.*transaction/, text);
  }
  for (const text of ["/* a /* b */ c */ COMMIT;", "/* /* */ ' */ COMMIT; SELECT '';"]) assert.throws(() => checkMigrationText("x.sql", text), /x\.sql.*comment inside a comment/, text);
  for (const text of ["/* COMMIT; */ SELECT 1;", "DO $x$ /* a /* b */ */ BEGIN END; $x$;", "CREATE FUNCTION f() RETURNS void AS$$\r\nBEGIN\r\nEND;\r\n$$ LANGUAGE plpgsql;"]) assert.doesNotThrow(() => checkMigrationText("x.sql", text), text);
});

test("no function body of any migration is taken for a transaction (#248)", () => {
  // The files up to December 2026 hold their own BEGIN and COMMIT lines and are never pending again. Without those lines all must pass.
  const all = listMigrations(root);
  assert.ok(all.length >= 40);
  for (const { file } of all) checkMigrationText(file, readFileSync(path.join(root, "supabase/migrations", file), "utf8").replace(/^(BEGIN|COMMIT);\s*$/gm, ""));
});

test("the checker knows the repository's own files, and every migration after #233 passes it (#248)", () => {
  const all = listMigrations(root);
  const read = (file) => readFileSync(path.join(root, "supabase/migrations", file), "utf8");
  const first = all.find((migration) => migration.version === "20261108000000");
  assert.throws(() => checkMigrationText(first.file, read(first.file)), /transaction/);
  for (const migration of all.filter((item) => item.version >= "20261229000000")) {
    checkMigrationText(migration.file, read(migration.file));
    readDeclaration(root, migration);
  }
});

test("every declaration in the repository belongs to a migration (#248)", () => {
  const folder = path.join(root, "supabase/release");
  const known = listMigrations(root).map((migration) => `${migration.version}.json`);
  const found = existsSync(folder) ? readdirSync(folder) : [];
  assert.deepEqual(found.filter((name) => !known.includes(name)), []);
});

test("a declaration is small and strict (#248)", (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-declaration-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, "supabase/release"), { recursive: true });
  const read = (value) => {
    writeFileSync(path.join(folder, `supabase/release/${versions[0]}.json`), typeof value === "string" ? value : JSON.stringify(value));
    return readDeclaration(folder, files[0]);
  };
  assert.deepEqual(readDeclaration(folder, files[1]), { tables: {}, checks: [] });
  const good = { tables: { "public.accounts": "content", "public.categories": "rows" }, checks: [{ name: "no icon is empty", sql: "SELECT count(*) = 0 FROM public.accounts WHERE icon = ''" }] };
  assert.deepEqual(read(good), good);
  const wrong = [
    "not json", { other: 1 }, { tables: { "public.accounts": "anything" } }, { tables: { accounts: "rows" } },
    { tables: { "supabase_migrations.schema_migrations": "rows" } }, { checks: [{ name: "two statements", sql: "SELECT true; DROP TABLE x" }] },
    { checks: [{ name: "a client command", sql: "SELECT true \\gexec" }] }, { checks: [{ name: "a client variable", sql: "SELECT :'HOST' = ''" }] },
    { checks: [{ name: "bad\nname", sql: "SELECT true" }] }, { checks: [{ name: "no statement" }] },
  ];
  for (const value of wrong) assert.throws(() => read(value), /20270101000000\.json/, JSON.stringify(value));
  assert.doesNotThrow(() => read({ checks: [{ name: "a cast is fine", sql: "SELECT '1'::integer = 1" }] }));
});

const entry = (name, count, letter, kind = "table") => ({ kind, name, count, sha256: letter.repeat(64) });

test("a table may change only as declared (#248)", () => {
  const before = [entry("public.a", 2, "a"), entry("public.b", 3, "b"), entry("supabase_migrations.schema_migrations", 1, "c"), entry("(all)", 9, "d", "function")];
  const after = (...changes) => [...changes, entry("supabase_migrations.schema_migrations", 2, "e"), entry("(all)", 10, "f", "function")];
  assert.deepEqual(compareTables(before, after(before[0], before[1]), {}), { unexpected: [], same: 2, changed: 0, added: 0 });
  const content = after(entry("public.a", 2, "x"), before[1]);
  assert.deepEqual(compareTables(before, content, {}).unexpected, ["public.a"]);
  assert.deepEqual(compareTables(before, content, { "public.a": "content" }), { unexpected: [], same: 1, changed: 1, added: 0 });
  const rows = after(entry("public.a", 1, "x"), before[1]);
  assert.deepEqual(compareTables(before, rows, { "public.a": "content" }).unexpected, ["public.a"]);
  assert.deepEqual(compareTables(before, rows, { "public.a": "rows" }).unexpected, []);
  const dropped = after(before[1]);
  assert.deepEqual(compareTables(before, dropped, { "public.a": "content" }).unexpected, ["public.a"]);
  assert.deepEqual(compareTables(before, dropped, { "public.a": "rows" }).unexpected, []);
  assert.equal(compareTables(before, after(before[0], before[1], entry("public.new", 0, "n")), {}).added, 1);
});

test("the trial and the real run are the same script but for its last word (#248)", () => {
  const input = { pending: files.slice(1), checks: [{ name: "it's true", sql: "SELECT true" }] };
  const trial = releaseSql({ ...input, end: "ROLLBACK" });
  const real = releaseSql({ ...input, end: "COMMIT" });
  assert.equal(trial.replace("\nROLLBACK;\n", "\nCOMMIT;\n"), real);
  assert.equal(trial.match(/^SET CONSTRAINTS ALL IMMEDIATE;$/gm).length, input.pending.length);
  assert.ok(trial.lastIndexOf("SET CONSTRAINTS ALL IMMEDIATE;") < trial.indexOf("SET TRANSACTION READ ONLY;"));
  assert.match(real, /SET LOCAL idle_in_transaction_session_timeout = '1min';/);
  assert.ok(real.includes("RESET ROLE;\nRESET ALL;"));
  assert.equal(real.match(/^(BEGIN|COMMIT|ROLLBACK)\b.*;$/gm).join(" "), "BEGIN ISOLATION LEVEL REPEATABLE READ; COMMIT;");
  assert.ok(real.indexOf("SET TRANSACTION READ ONLY;") > real.lastIndexOf("INSERT INTO supabase_migrations.schema_migrations"));
  assert.ok(real.indexOf("it''s true") > real.indexOf("SET TRANSACTION READ ONLY;"));
  assert.throws(() => releaseSql({ ...input, end: "COMMIT AND CHAIN" }));
});

test("database errors name the migration and the code, never the data (#248)", () => {
  const explain = explainReleaseError(files);
  assert.equal(explain("psql:/work/m1.sql:7: ERROR:  23505"), "The migration 20270102000000_step.sql was refused (code 23505).");
  assert.match(explain("psql:/work/m2.sql:1: ERROR:  55P04"), /release that one first/);
  assert.match(explain("psql:/work/release.sql:9: ERROR:  55P03"), /was busy/);
  assert.match(explain("psql:/work/release.sql:40: ERROR:  25006"), /tried to write/);
  assert.match(explain('connection to server at "aws-9.example.invalid" failed: timeout expired'), /did not answer/);
  const loud = explain("psql:/work/m0.sql:3: ERROR:  23505: duplicate key\nDETAIL:  Key (name)=(Synthetic rent) already exists.");
  assert.doesNotMatch(loud, /Synthetic|Key|duplicate/);
});
