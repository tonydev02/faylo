# Release

Merging to `main` puts nothing online. A release happens only when the owner starts the workflow `.github/workflows/release.yml`. Starting it is the approval.

## Release

1. GitHub, Actions, **Release**, Run workflow, branch `main`. Leave **Dry run** ticked. The run's page shows the pull requests and migrations since the last release and whether all checks passed. Nothing is changed.
2. Read the list. Close Faylo on every device: during the database step entries wait for a few seconds.
3. Run workflow again with **Dry run** unticked.
4. The box **Only after restoring a backup** stays empty, except as described below.
5. Wait for the green **Result**. The last line names the tag of this release.

What happens, in this order; the first failure stops everything:

| Step | What it does |
|---|---|
| Release note | shows what is new; stops if a required check is not green |
| Backup | the same encrypted backup as every night |
| Pre-checks | reads the hosted settings; runs all new migrations and all checks on the real database and rolls them back; builds the app without putting it online |
| Migrations and post-checks | the same script again, this time kept; then the checks |
| Deploy and smoke test | uploads the new version, makes it live, looks at it from outside; on failure the previous version comes back |
| Result | says what was changed; marks a finished release with a tag |

The nightly backup and a release never run at the same time; the second one waits.

## Read a failure

The run's page has one line under **Result** and one under the step that failed. The page is public, so it holds no data and no address.

| Message | What to do |
|---|---|
| Nothing was changed | Correct the cause and release again. No hurry |
| Backup failed | See [backup and restore](backup-and-restore.md). No release without a backup |
| The database was busy | Close Faylo everywhere and start again |
| The migration ... was refused (code ...) | The database is as before. The migration needs a correction in a new pull request; the code is in the PostgreSQL manual, appendix A |
| Tables changed without a declaration | The migration changes more than it says. Look at it before adding a declaration |
| These checks failed | A protection of the data is missing. Do not release until it is understood |
| Sign-ups are open; other ways to sign in are on; more than the public schema; a stranger is not refused | Correct the setting in Supabase at once: this concerns the live project, not only the release |
| Vercel refused the token | Make a new token (below) |
| These Vercel settings are missing or wrong | Vercel, the project, Environment Variables: Production, type Config |
| The app could not be built | The same commit built in the checks, so look at the Vercel settings first |
| The new version failed. The previous version of the app is live | Faylo works. Read the smoke test's line |
| It is not known which version is live, or could not be put back | Go back by hand, below |
| The database keeps the changes of this release | See "When the database has to go back" |
| Not known whether the database was changed | Enter nothing in Faylo. Start a dry run, then a release: its pre-checks read the real state |
| This is an old run started again | Nothing was done. Start a new release with Run workflow |
| The database is behind the last release | After a restore: tick the box "Only after restoring a backup". Otherwise ask for help |
| The migration ... starts or ends a transaction itself, has a comment inside a comment, or uses a backslash command | Nothing was changed. Correct the migration file in a new pull request |
| The database is newer than the last marked release | For information. An earlier release did not finish or was not marked |

GitHub can show a run as cancelled when it was stopped by hand. Do not stop a run after the step "Migrations and post-checks" has started.

## Go back to the previous app by hand

Vercel, the project, Production Deployment, **Instant Rollback**, Confirm. The free plan offers only the version directly before the current one. The database does not change. The next release makes its version live again by itself.

An older version than that: make a pull request that takes the change back, merge it, and release.

## When the database has to go back

Almost never. The trial run finds a bad migration before anything is changed, and the previous app works with the changed database (rule below). The first choice is always a new migration that corrects the problem.

Restore only when entries are wrong or lost because of the release. A restore replaces **everything** with the state of the backup: entries made after it are lost. It goes into a new, empty project, never over the old one.

1. Enter nothing more in Faylo.
2. Note the time of the failed release. Its backup is the newest one before the step "Migrations and post-checks".
3. Decide: the owner says "restore the backup of <time>". Nobody else starts a restore.
4. If a migration of that release was the problem, first merge the correction. Otherwise the next release runs it again.
5. Follow "Restore" in [backup and restore](backup-and-restore.md) to its end. Its step 6 moves all addresses, keys and passwords to the new project and starts a release with **Only after restoring a backup** ticked. That release brings the database up to the present code and builds the app with the new addresses.

## Rules for a migration

- No `BEGIN`, `COMMIT` or `ROLLBACK`: a release runs everything in one transaction.
- The app before the release must still work with the new database, because the app can go back and the database does not. Add first; remove in a later release.
- A new enum value is released alone, before the migration that uses it.
- Nothing that cannot run in a transaction (`CREATE INDEX CONCURRENTLY`, `VACUUM`).
- Never change a released migration file. Write a new one.
- If a migration changes stored rows or adds or removes a column, declare it in `supabase/release/<version>.json`:

      {
        "tables": { "public.accounts": "content", "public.categories": "rows" },
        "checks": [{ "name": "every account has a known icon", "sql": "SELECT count(*) = 0 FROM public.accounts WHERE icon = ''" }]
      }

  `content`: values may change, the number of rows may not. `rows`: the number may change too, or the table goes. New tables need no entry. Every other table must be identical before and after. Each check is one `SELECT` that returns true; it can only read. Names are public.
- Do not write `BEGIN ATOMIC` functions; the check takes their `END` for the end of a transaction.
- A reviewer reads the declaration together with the migration: `"rows"` allows losing every row of that table.

## The release tag

A finished release is marked `release-<Tokyo date>-<number>`. The next release note starts there. If the result says that the tag could not be made: GitHub, Releases, Draft a new release, Choose a tag, type the name, target the commit of the run, publish. Easier: open the run and choose "Re-run failed jobs"; only the marking runs again.

## Change a secret

All in the GitHub environment `production`. A dry run does not use the secrets. The next release tries them before it changes anything.

- `VERCEL_TOKEN` has an end date. Vercel, Account Settings, Tokens: scope the one project, a new end date, delete the old token. Who has this token can replace the app and read its settings. If someone else may have it: do not open Faylo, because a false app could read the data; delete the token in Vercel at once, make a new one, and start a release.
- `RELEASE_DB_PASSWORD` is the password of the database's main user: it can read, change and delete everything. If someone else may have it: Supabase, Database Settings, reset the password at once, then enter the new one here.
