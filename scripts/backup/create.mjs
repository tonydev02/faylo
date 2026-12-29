// Dumps the database and encrypts the dump to the owner's public key (#247). Prints sizes and counts only.
// Settings: BACKUP_DB_HOST, BACKUP_DB_USER, BACKUP_DB_PASSWORD, BACKUP_DB_CA_CERT, BACKUP_OUTPUT_DIR;
// optional BACKUP_DB_PORT (5432), BACKUP_DB_NAME (postgres), AGE_BIN (age), BACKUP_DOCKER_NETWORK,
// BACKUP_RECIPIENT_FILE (scripts/backup/recipient.txt).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARCHIVE_FILES, BackupError, backupStamp, checkPlausible, CLIENT_MAJOR, connectionFromEnv, EMPTY_TABLES_FILE, ENTRY_TABLES, fileNameFor, hasAgeHeader,
  parseEntries, readRecipient, runClient, runMain, runTool, sha256File,
} from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function dump(workDir, connection) {
  for (const name of ["session.sql", "fingerprint.sql"]) copyFileSync(path.join(here, name), path.join(workDir, name));
  const serverFile = path.join(workDir, "server.txt");
  const major = () => (existsSync(serverFile) ? Number(readFileSync(serverFile, "utf8").trim()) : 0);
  try {
    runClient(workDir, ["psql", "-X", "-q", "-A", "-t", "-w", "-f", "/work/session.sql"], connection);
  } catch (error) {
    if (major() > CLIENT_MAJOR) throw new BackupError(`The database runs Postgres ${major()}; the backup tools are version ${CLIENT_MAJOR}. Update the pinned image.`);
    throw error;
  }
  return major();
}

await runMain(async () => {
  const env = process.env;
  const recipient = readRecipient(env.BACKUP_RECIPIENT_FILE || path.join(here, "recipient.txt"));
  if (!env.BACKUP_OUTPUT_DIR) throw new BackupError("Missing settings: BACKUP_OUTPUT_DIR.");
  const connection = connectionFromEnv("BACKUP_DB", env);
  const outputDir = path.resolve(env.BACKUP_OUTPUT_DIR);
  mkdirSync(outputDir, { recursive: true });
  if (readdirSync(outputDir).length > 0) throw new BackupError("The output folder is not empty.");
  const createdAt = new Date();
  const workDir = mkdtempSync(path.join(tmpdir(), "faylo-backup-"));
  try {
    const serverMajor = dump(workDir, connection);
    const entries = parseEntries(readFileSync(path.join(workDir, "entries.jsonl"), "utf8"));
    const emptyTables = checkPlausible(entries, statSync(path.join(workDir, "app.dump")).size);
    const files = Object.fromEntries(["app.dump", "auth.dump", "fingerprint.sql"].map((name) => [name, sha256File(path.join(workDir, name))]));
    writeFileSync(path.join(workDir, "manifest.json"), JSON.stringify({ format: 1, createdAt: createdAt.toISOString(), serverMajor, files, entries }));

    const archive = path.join(workDir, "backup.tar");
    runTool("tar", ["--create", "--file", archive, "--directory", workDir, ...ARCHIVE_FILES], "The dump could not be packed.");
    const output = path.join(outputDir, fileNameFor(backupStamp(createdAt)));
    runTool(env.AGE_BIN || "age", ["--encrypt", "--recipient", recipient, "--output", output, archive], "The dump could not be encrypted.");
    if (!hasAgeHeader(output) || statSync(output).size <= statSync(archive).size) {
      rmSync(output, { force: true });
      throw new BackupError("The encrypted file is not complete.");
    }
    const tables = entries.filter((entry) => entry.kind === "table").length;
    // Names of tables only. store.mjs compares the list with the one of the last backup.
    if (emptyTables.length > 0) writeFileSync(path.join(outputDir, EMPTY_TABLES_FILE), `${emptyTables.join("\n")}\n`);
    const rows = emptyTables.length === 0 ? "all main tables hold rows" : `still empty: ${emptyTables.length} of ${ENTRY_TABLES.length} entry tables`;
    process.stdout.write(`Dump checked: ${tables} tables, ${rows}. Encrypted: ${Math.ceil(statSync(output).size / 1024)} KB.\n`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
