// The owner's helper for the hosted setup (#249). See docs/hosted-setup.md. It runs only in a terminal, by hand.
// node scripts/setup/setup.mjs backup-key | deploy-key | database | release | check
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BackupError, connectionFromEnv, readRecipient, runMain, runTool } from "../backup/lib.mjs";
import { assertPrivate } from "../backup/store.mjs";
import { checkExposedSchemas, checkSignUps } from "../release/hosted.mjs";
import { pause } from "../release/lib.mjs";
import { ask } from "./ask.mjs";
import { api, checkVercelProject, environmentProblem, gh, inspectSetup, loginAsBackupRole, makeKeyPair, neededSettings, saveSettings, setUpBackupRole, tokenWarnings } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const say = (text) => process.stdout.write(`${text}\n`);
const needed = neededSettings(["backup", "release"].map((name) => readFileSync(path.join(root, `.github/workflows/${name}.yml`), "utf8")));
const matches = (pattern, hint) => ({ valid: (answer) => pattern.test(answer), hint });
const askStorage = () => ask("Storage repository (owner/name)", matches(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, "It looks like owner/name."));

function requireEnvironments(...names) {
  for (const name of names) {
    const problem = environmentProblem(api, name);
    if (problem) throw new BackupError(`The GitHub environment ${name} ${problem}. Correct it first (step 2 of the guide).`);
  }
}

async function backupKey() {
  const file = path.join(root, "scripts/backup/recipient.txt");
  let present = true;
  try {
    readRecipient(file);
  } catch {
    present = false;
  }
  if (present) throw new BackupError("recipient.txt already holds a key. To change it, follow \"Change the key\" in docs/backup-and-restore.md.");
  const tools = path.join(homedir(), "faylo-tools");
  if (!existsSync(path.join(tools, "age-keygen"))) runTool(path.join(root, "scripts/backup/install-age.sh"), [tools], "The age tool could not be installed.");
  const { privateKey, publicKey } = makeKeyPair(path.join(tools, "age-keygen"));

  say("The next screen shows the PRIVATE key once. Nobody may see it. This program does not save it.");
  say("Have your password manager open. If you copy the key, it goes through the clipboard: Windows can keep a clipboard history.");
  await ask("Press Enter to show it", { valid: () => true });
  // The terminal's second screen: what is shown there is not kept in the scroll-back.
  process.stdout.write("\u001b[?1049h\u001b[H");
  try {
    say("Save this whole line in the password manager, and make the offline copy (paper or USB stick):\n");
    say(`${privateKey}\n`);
    await ask("Press Enter when both copies exist. The key then disappears", { hidden: true, valid: () => true });
  } finally {
    process.stdout.write("\u001b[2J\u001b[?1049l");
  }
  await ask("Copy the key back from the password manager and paste it here", {
    hidden: true, valid: (answer) => answer === privateKey, hint: "This is not the same key. Try again, or press Ctrl-C and start over. Nothing was written yet.",
  });
  await ask("Now take the offline copy. Type its last 12 characters", {
    hidden: true, valid: (answer) => answer.toUpperCase() === privateKey.slice(-12), hint: "This is not the end of the key. Correct the offline copy, or press Ctrl-C and start over.",
  });
  writeFileSync(file, `${readFileSync(file, "utf8").trimEnd()}\n${publicKey}\n`);
  say("The password manager holds the right key. Only the PUBLIC key was written, to scripts/backup/recipient.txt.");
  say(`It ends with ${publicKey.slice(-12)}`);
}

async function deployKey() {
  requireEnvironments("backup");
  const storage = await askStorage();
  await assertPrivate(storage);
  if (!api(`repos/${storage}/branches/main`)) throw new BackupError("The storage repository does not exist or has no main branch. Create it with a README (step 1 of the guide).");
  const older = api(`repos/${storage}/keys`).length;
  // A folder in memory, not on the disk.
  if (!existsSync("/dev/shm")) throw new BackupError("This step needs Linux or WSL: the key is kept in memory only.");
  const folder = mkdtempSync("/dev/shm/faylo-setup-");
  try {
    const file = path.join(folder, "key");
    runTool("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "faylo-backup", "-f", file], "The deploy key could not be made.");
    gh(["api", "--method", "POST", `repos/${storage}/keys`, "-f", "title=Faylo nightly backup", "-f", `key=${readFileSync(`${file}.pub`, "utf8").trim()}`, "-F", "read_only=false"]);
    saveSettings(needed, "backup", { secrets: { BACKUP_STORAGE_REPOSITORY: storage, BACKUP_STORAGE_DEPLOY_KEY: readFileSync(file, "utf8") } });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  say("The deploy key is in the storage repository, its private half in the environment backup. No copy is left on this PC.");
  if (older > 0) say(`The storage repository has ${older} older deploy key(s). Delete them: Settings, Deploy keys. Keep only the newest.`);
}

function readCertificate(answer) {
  try {
    const text = readFileSync(answer.replace(/^~(?=\/)/, homedir()), "utf8").trim();
    return /^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(text) && !text.includes("PRIVATE KEY") ? text : null;
  } catch {
    return null;
  }
}

async function database() {
  requireEnvironments("backup", "production");
  const host = await ask("Session pooler host", matches(/^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/, "Only the host, for example aws-0-region.pooler.supabase.com. Copy it from Connect, Session pooler."));
  const reference = await ask("Project reference", matches(/^[a-z0-9]{20}$/, "The 20 letters after \"postgres.\" in the user name."));
  const certificate = readCertificate(await ask("Path of the downloaded certificate file", { valid: (answer) => readCertificate(answer) !== null, hint: "This file is missing or is not a certificate. In WSL, Downloads is /mnt/c/Users/<you>/Downloads." }));
  const connect = (user, password) => connectionFromEnv("SETUP_DB", { SETUP_DB_HOST: host, SETUP_DB_USER: `${user}.${reference}`, SETUP_DB_PASSWORD: password, SETUP_DB_CA_CERT: certificate });
  const ownerPassword = await ask("Database password", { hidden: true });

  const { created, password } = setUpBackupRole(connect("postgres", ownerPassword));
  say(created ? "The read-only backup role was made." : "The backup role existed. It has a new password.");
  for (let attempt = 1; ; attempt += 1) {
    try {
      loginAsBackupRole(connect("faylo_backup", password));
      break;
    } catch (error) {
      // The pooler can need a moment to learn a new role or password.
      if (attempt === 6) throw error;
      await pause();
    }
  }
  say("The backup role can sign in and is read-only.");
  saveSettings(needed, "backup", {
    secrets: { BACKUP_DB_HOST: host, BACKUP_DB_USER: `faylo_backup.${reference}`, BACKUP_DB_PASSWORD: password }, variables: { BACKUP_DB_CA_CERT: certificate },
  });
  saveSettings(needed, "production", {
    secrets: { RELEASE_DB_HOST: host, RELEASE_DB_USER: `postgres.${reference}`, RELEASE_DB_PASSWORD: ownerPassword }, variables: { RELEASE_DB_CA_CERT: certificate },
  });
  say("Eight settings were saved in GitHub. No password was written on this PC.");
}

async function release() {
  requireEnvironments("production");
  const secrets = {};
  for (const [name, question, options] of [
    ["RELEASE_SUPABASE_URL", "Supabase project address", matches(/^https:\/\/[a-z0-9]{20}\.supabase\.co$/, "https://<project reference>.supabase.co, nothing after it.")],
    ["RELEASE_SUPABASE_PUBLISHABLE_KEY", "Supabase publishable key", matches(/^sb_publishable_\S+$/, "It starts with sb_publishable_. Never use a secret key here.")],
    ["RELEASE_APP_URL", "App address", matches(/^https:\/\/[a-z0-9.-]+$/, "https://<name>.vercel.app, no slash at the end.")],
    ["VERCEL_ORG_ID", "Vercel team id", matches(/^team_\w+$/, "It starts with team_.")],
    ["VERCEL_PROJECT_ID", "Vercel project id", matches(/^prj_\w+$/, "It starts with prj_.")],
    ["VERCEL_TOKEN", "Vercel token", { hidden: true, ...matches(/^vcp_\S+$/, "It starts with vcp_.") }],
  ]) secrets[name] = await ask(question, options);

  const target = { url: secrets.RELEASE_SUPABASE_URL, key: secrets.RELEASE_SUPABASE_PUBLISHABLE_KEY };
  await checkSignUps(target);
  await checkExposedSchemas(target);
  say("Supabase: sign-ups are off, Google is on, Email and Phone are off, only the public schema is exposed.");
  await checkVercelProject({ project: secrets.VERCEL_PROJECT_ID, team: secrets.VERCEL_ORG_ID, token: secrets.VERCEL_TOKEN });
  say("Vercel: the token opens the project, and no Git repository is connected.");
  for (const text of await tokenWarnings(secrets.VERCEL_TOKEN)) say(`WARNING: ${text}`);
  saveSettings(needed, "production", { secrets });
  say("Six settings were saved in GitHub.");
}

async function check() {
  const lines = inspectSetup({ api, needed, storage: await askStorage() });
  for (const { ok, text } of lines) say(`${ok ? "ok     " : "MISSING"} ${text}`);
  const missing = lines.filter((line) => !line.ok).length;
  if (missing > 0) throw new BackupError(`${missing} of ${lines.length} points are missing.`);
  say(`All ${lines.length} points are fine. Not checked here: Supabase's Site URL and redirect address, the four Vercel settings, and Google. Look at them once more (steps 6 to 8).`);
}

await runMain(async () => {
  const command = { "backup-key": backupKey, "deploy-key": deployKey, database, release, check }[process.argv[2]];
  if (!command || process.argv.length !== 3) throw new BackupError("Usage: node scripts/setup/setup.mjs backup-key|deploy-key|database|release|check");
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new BackupError("Run this in your own terminal, not through another program: it asks for secrets.");
  await command();
});
