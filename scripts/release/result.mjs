// The last word of a release (#248): what was changed, who has to act, and the tag that marks a finished release.
// Settings: RESULT_* (GitHub's result of each job), DATABASE_CHANGED, APP_STATE, GITHUB_TOKEN with write access to contents.
import { pathToFileURL } from "node:url";
import { BackupError } from "../backup/lib.mjs";
import { runStage, say } from "./lib.mjs";
import { releaseTags } from "./note.mjs";

const RESTORE = "The database keeps the changes of this release. It is never restored automatically: that needs the owner. See docs/release.md, \"When the database has to go back\".";

export function conclude({ backup, preChecks, appCheck, database, app, changed, state, rerun = false }) {
  const passed = (result) => result === "success";
  if ([backup, preChecks, appCheck, database, app].every(passed)) return { ok: true, lines: ["Released."] };
  if (rerun) return { ok: false, lines: ["This is an old run started again. Nothing was done this time. Read the result of the first attempt, then start a new release."] };
  if (![backup, preChecks, appCheck].every(passed)) return { ok: false, lines: ["Nothing was changed: the release stopped before the database and the app."] };
  if (!passed(database)) {
    if (changed === "no") return { ok: false, lines: ["Nothing was changed: the release stopped at the database, which is as before."] };
    if (changed === "yes") return { ok: false, lines: ["The database was changed, but its check failed.", "The app was not touched.", RESTORE] };
    return { ok: false, lines: ["It is not known whether the database was changed. Do not enter anything in Faylo until this is clear.", "The app was not touched.",
      "If it was changed, it is never restored automatically: that needs the owner. See docs/release.md, \"Read a failure\"."] };
  }
  const lines = [{
    previous: "The new version failed. The previous version of the app is live.",
    none: "The new version failed and there is no earlier version to go back to.",
  }[state] ?? "The new version failed and it is not known which version is live. Open Faylo; if it is broken, go back by hand: Vercel, the project, Instant Rollback."];
  lines.push(changed === "no" ? "The database was not changed." : RESTORE);
  return { ok: false, lines };
}

export function nextTag(names, now) {
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now).replaceAll("-", "");
  const last = releaseTags(names).filter((name) => name.startsWith(`release-${day}-`)).at(-1);
  return `release-${day}-${last ? Number(last.split("-")[2]) + 1 : 1}`;
}

async function tagRelease({ api, repository, sha, token }) {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" };
  const failed = new BackupError(`The release is live, but it could not be marked. Make the tag by hand on commit ${sha.slice(0, 7)}: docs/release.md, "The release tag". Or use "Re-run failed jobs" on this run.`);
  try {
    const found = await fetch(`${api}/repos/${repository}/git/matching-refs/tags/release-`, { headers });
    if (!found.ok) throw failed;
    const tag = nextTag((await found.json()).map((item) => item.ref.replace("refs/tags/", "")), new Date());
    const made = await fetch(`${api}/repos/${repository}/git/refs`, { method: "POST", headers, body: JSON.stringify({ ref: `refs/tags/${tag}`, sha }) });
    if (made.status !== 201) throw failed;
    return tag;
  } catch {
    throw failed;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runStage("Result", async () => {
    const { env } = process;
    const { ok, lines } = conclude({
      backup: env.RESULT_BACKUP, preChecks: env.RESULT_PRE_CHECKS, appCheck: env.RESULT_APP_CHECK, database: env.RESULT_DATABASE, app: env.RESULT_APP,
      changed: env.DATABASE_CHANGED, state: env.APP_STATE, rerun: Number(env.GITHUB_RUN_ATTEMPT || 1) > 1,
    });
    if (!ok) throw new BackupError(lines.join(" "));
    const tag = await tagRelease({ api: env.GITHUB_API_URL, repository: env.GITHUB_REPOSITORY, sha: env.GITHUB_SHA, token: env.GITHUB_TOKEN });
    say(`${lines[0]} Marked as ${tag}.`);
  });
}
