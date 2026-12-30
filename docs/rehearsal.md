# Rehearsal

**Do not follow this page.** The owner decided on 2026-12-29 to go live on a shorter way: [go live](go-live.md). The project made in checkpoint 1 is now the real one. Nothing below may be done with it: checkpoint 8 would load invented entries that can never be deleted, 21, 22, 26 and 28 would break its settings, and 33 would have deleted it with its backups. This page stays only as a description of the single tests.

For the owner. You put Faylo online once with invented data, break it on purpose, restore it, and take it down again. Real data goes online only after this (#251).

Two throwaway Supabase projects are used, called **A** and **B** here. Both were meant to be deleted at the end. That is void: A is the real project now. The Vercel project, the GitHub settings, the backup key and the storage repository stay for the real start.

## Rules

- **No real data.** Everything you enter is invented. The one exception is your own sign-in (user id, email address, Google number): without it nobody could sign in.
- You do every step at a console and type every secret. The assistant never gets a secret and never opens a console.
- This repository is public, so its workflow logs are public too. Never paste a password, key, token, project reference or the name of the storage repository into an issue or a chat.
- Everything is free. If a page asks for a card, stop.
- Merge nothing into `main` during a session. After each merge GitHub needs about 16 minutes for its checks, and a release waits for them.
- If the result is not the one written under **Pass**, stop at that checkpoint and follow "When something fails".
- The steps of the [setup guide](hosted-setup.md) are done here in another order. During the rehearsal this page decides the order.
- No pull request with a new migration is merged until the rehearsal is over.
- This page is for one time, **before** real data goes online. Never use it afterwards: it uses the same GitHub settings, the same Vercel project and the same storage repository as the real Faylo.
- Copies of the rehearsal's backups go into a folder of their own, `~/faylo-rehearsal-backups`. Do not set up the daily copy (cron) from [backup and restore](backup-and-restore.md) before the real start.

## Sessions

Times are estimates. You can stop after every session; nothing costs money in between.

| Session | Checkpoints | Time | State afterwards |
|---|---|---|---|
| 0. Prepare | guide, steps 0 to 3 | 35 min, then 2 waits of 16 min | the public backup key is on `main`; nothing is online |
| 1. The risks | 1 to 4 | 80 min | project A is empty; an empty page is online; the backup is on for one night, on purpose |
| 2. Settings and data | 5 to 11 | 125 min | A holds invented data; the nightly backup is on |
| 3. First release | 12 to 20 | 130 min | Faylo is online with invented data |
| 4. Failures | 21 to 25 | 100 min | the same |
| 5. Emergency | 26 to 32 | 150 min | Faylo runs on B, which is paused; backup and release are off |
| 6. Decision | 33 | 40 min | both projects are gone |

Together about 11 hours, of which about 3 are waiting. Spread it over a week: sessions 1 and 2 need a night after them. Session 2 can also be split after checkpoint 7: then delete the variable `BACKUP_ENABLED` for that night.

If your PC is turned off or a session breaks off: close the terminal, delete `~/faylo-key.txt` if it exists (`shred -u ~/faylo-key.txt`), and begin the checkpoint again.

"Blocks" means: Faylo does not go live until this passes. "Can be accepted" means: it may stay open if you say yes.

## Session 0. Prepare

Guide, steps 0, 1, 2 and 3. Merge the pull request with the public backup key when its checks are green.

Also look at Supabase: the free plan allows **two active projects per person**, over all organizations. You need both places. Pause or move any other project first.

## Session 1. The risks

The things most likely to stop the whole plan come first.

### 1. The hosted database accepts the backup user. Blocks. 20 min

Proves: Supabase lets us make a user that can read everything and change nothing; the connection works with the checked certificate; the Postgres version is right; GitHub takes the settings.

Do: guide, step 4 (this is project A), then at once step 10.

Pass: "The read-only backup role was made.", "The backup role can sign in and is read-only.", "Eight settings were saved in GitHub."

| Fail | Do |
|---|---|
| The database refused to make the backup role | Stop and report. Never use the main user for the nightly backup |
| the pinned image must be updated first | Stop and report. The code needs a newer Postgres tool |
| Enforce SSL or the certificate is missing on the free plan | Stop and report |
| any other message | the table in step 10 |

### 2. The test alarm. Blocks. 15 min

Proves: GitHub reaches the database as the backup user; two connections can share one frozen view of the data, which the backup needs; the failure email arrives.

Do: GitHub, Settings, Secrets and variables, Actions, Variables, repository variable `BACKUP_ENABLED` = `true`. Then Actions, **Nightly backup**, Run workflow, branch `main`.

Pass: the run is red with exactly "The database answered, but it holds no Faylo data yet. Nothing was stored.", and GitHub's email comes.

Fail: "unknown reason" probably means that the shared view does not work through Supabase's front door. Stop and report. No email: check guide step 2, point 5, and the spam folder, and run it again.

**Leave `BACKUP_ENABLED` on tonight.** This differs from the guide.

### 3. The Vercel address. Blocks. 20 min

Proves: the address is yours, before anything of Faylo is online.

Do: guide, step 5, points 1 to 3, but do **not** use the empty page yet. Write down whether Domains shows `<name>.vercel.app` before anything is online. Then only `cd ~/vercel-setup && npx vercel logout` from point 4; keep the folder. Then point 5.

Pass: the address is listed, or you could add it. If neither: go on, checkpoint 4 puts the empty page online and answers it.

Fail: the name belongs to somebody else: stop and report. Never delete the Vercel project: it is the real one now.

### 4. The Vercel key for one project can do everything a release needs. Blocks. 25 min

Proves: upload, switch, look up and return work on the free plan with a key that opens only this project. The release uses the same commands.

1. Vercel, your account's Settings, Tokens: name "Faylo probe", scope: your team, then **this one project**, expiration **1 day**. Leave the window open.
2. In a new terminal, with your own values:

       mkdir -p ~/vercel-setup/page && cd ~/vercel-setup/page
       echo "Not open yet" > index.html
       export VERCEL_ORG_ID=<team id> VERCEL_PROJECT_ID=<project id> HOST=<name>.vercel.app VERCEL_TELEMETRY_DISABLED=1
       read -rs VERCEL_TOKEN && export VERCEL_TOKEN

   The last line waits: paste the token and press Enter. It is not shown.
3. Paste this block:

       V=../node_modules/.bin/vercel
       id() { node -p 'const v = JSON.parse(require("fs").readFileSync(0, "utf8")); v.id ?? v.deployment?.id'; }
       live() { sleep 10; "$V" inspect "$HOST" --json 2>/dev/null | id; }
       put() { "$V" deploy --prebuilt --prod --skip-domain --json --yes 2>/dev/null | id; }
       "$V" pull --yes --environment=production
       env -u VERCEL_TOKEN -u VERCEL_ORG_ID -u VERCEL_PROJECT_ID "$V" build --prod

4. Then these lines, one after the other. Each `live` prints which version is online:

       ONE=$(put); echo "$ONE"; live
       [ "$(live)" = "$ONE" ] || "$V" promote "$ONE" --yes --timeout 3m; live
       TWO=$(put); echo "$TWO"; "$V" promote "$TWO" --yes --timeout 3m; live
       "$V" rollback "$ONE" --yes --timeout 3m; live
       THREE=$(put); echo "$THREE"; "$V" promote "$THREE" --yes --timeout 3m; live

Pass: line 2 ends with the first number, line 3 with the second, line 4 with the **first** again, line 5 with the third. In a private browser window `https://<name>.vercel.app` shows "Not open yet" without asking for a Vercel sign-in, and Domains lists the address.

Also write down what the first `live` of line 1 printed. It only tells whether a first upload goes online by itself.

Fail: note which command failed and its message without numbers and names. Stop and report. Do not take a key for the whole account: that would be a new decision. If the private window asks for a Vercel sign-in: check "Standard Protection" in step 5.

Afterwards: `unset VERCEL_TOKEN`, close the terminal, delete the token "Faylo probe" in Vercel, `rm -r ~/vercel-setup`. The empty page stays online; the first release replaces it.

**End of session 1.** `BACKUP_ENABLED` is `true`, `RELEASE_ENABLED` does not exist.

## Session 2. Settings and data

Next day or later, but before the second night.

### 5. The email of a night run. Can be accepted. 2 min

Proves: GitHub also mails when the **scheduled** run fails, not only a run you started.

Do: nothing. The run at 03:17 failed, because A is still empty.

Pass: an email of that night, and the run has the same line as in checkpoint 2.

Fail: no run at all: GitHub can start late; look again at noon. A run but no email: Actions, Nightly backup, disable and enable the workflow once (GitHub mails the person who did that), and wait one more night. If it still does not come: the line in each new terminal (see [backup and restore](backup-and-restore.md)) is the only alarm. Accept that only with a clear yes.

### 6. The rest of the setup. Blocks. 60 min

Do: guide, steps 6, 7, 8, 9, 11 and 12, then step 13, point 1.

Pass:
- step 11: "Six settings were saved in GitHub." Write down any WARNING line; the guide says what it means;
- step 12: the last line begins "All" and says that the points are fine;
- the dry run is green with "Dry run: nothing was changed."

Fail: the guide's text at that step. If a menu has another name, write it down; the guide is corrected later.

### 7. What a stranger can ask Supabase. Blocks. 5 min

Proves: only Google, no sign-up, no other door.

    export S=https://<project reference>.supabase.co K=<publishable key>
    curl -s -H "apikey: $K" $S/auth/v1/settings | node -p 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); JSON.stringify({ signUpOff: s.disable_signup, on: Object.keys(s.external).filter((k) => s.external[k]), passkeys: s.passkeys_enabled, saml: s.saml_enabled })'
    curl -s -w '\n%{http_code}\n' -H "apikey: $K" -H 'Content-Type: application/json' -d '{"email":"nobody@example.com","password":"invented-Passw0rd-250"}' $S/auth/v1/signup
    curl -s -w '\n%{http_code}\n' -H "apikey: $K" "$S/rest/v1/accounts?select=*"

Pass: line 1 says `"signUpOff":true` and `"on":["google"]`; passkeys and saml are `false` or missing. Line 2 ends with a number from 400 to 499. Line 3 shows no data and a number from 400 to 499; as long as A is empty it may be 404. Supabase, Authentication, Users is empty.

Fail: correct the setting (guide, step 7) and ask again. If a user appeared: stop and report. Delete no user: in the real project that user is you.

### 8. Load the invented data. Blocks. 30 min

Proves: a backup can be loaded into a **new hosted** project with all its protections. Real data will go in the same way.

1. Docker runs, and `free -m` shows 1000 or more under "available". No Supabase of your PC needs to be started or stopped for this.
2. Your sign-in data: open the Studio of your PC version (http://127.0.0.1:54323), SQL Editor, and run this. It only reads your sign-in row, and it is the only time the rehearsal looks at your real Faylo:

       select u.id, u.email, i.provider_id from auth.users u join auth.identities i on i.user_id = u.id where i.provider = 'google';

3. Make the invented backup. The command asks for the three values:

       cd ~/faylo-setup && git pull
       node tests/backup/rehearsal.mjs --invented

   It starts a small database of its own, which nothing else can reach, and removes it at the end. The first time it downloads the database program, which can take a few minutes. Your real Faylo is not touched. It prints "Dump checked", the name of one migration that was left out on purpose, and the file in `~/faylo-rehearsal`. It is locked with your public key.
4. Load it into A: [backup and restore](backup-and-restore.md), "Restore", steps 3 to 5, with `--backup ~/faylo-rehearsal/<file>.tar.age` and the reference of A. Take the private key from the **password manager**.
5. Delete the key file (`shred -u ~/faylo-key.txt`) and close the terminal.

Pass: "All row counts and fingerprints are equal." In Supabase, Authentication, Users, there is one user: you.

| Fail | Do |
|---|---|
| the command could not start its own database | is Docker running? Otherwise report the line |
| holds no public key yet | the pull request of session 0 is not merged, or `git pull` is missing |
| could not be decrypted | the password manager holds the wrong key. Stop: no backup would ever open |
| not empty, or already has functions | stop and report. Never delete A: it is the real project now. For a throwaway project only: the guide's list "The same steps for another Supabase project", all points except 2; leave automatic row level security off. Then checkpoint 7, then this one with the same file. Before checkpoint 9 set `BACKUP_ENABLED` to `true` again |
| differs from the backup: ... | Stop and report the names in that line. They are safe to paste |
| not allowed to create something, unknown reason | Stop and report the line |

### 9. The first green backup. Blocks. 10 min

Do: Actions, **Nightly backup**, Run workflow, branch `main`.

Pass: green. "Dump checked: ... all main tables hold rows. Encrypted: N KB." with N of about 400 or more, then "Backup stored. Kept: 1. Expired and removed: 0." The storage repository has one new branch that starts with `backup/`. Write down its name **for yourself**: checkpoint 27 needs this file. The run takes far less than 15 minutes.

Fail: "too small": stop, do not lower the limit. "refused the key": guide, step 9, again.

### 10. The copy on the PC, and what the public log shows. Blocks. 10 min

Do: copy the backup to the PC, into the rehearsal's own folder:

    cd ~/faylo-setup
    FAYLO_BACKUP_FOLDER=~/faylo-rehearsal-backups FAYLO_BACKUP_REMOTE=https://github.com/<storage repository>.git node scripts/backup/pull.mjs

Then open the run of checkpoint 9 while signed in to GitHub, open every step and read it. Anybody with a GitHub account can read this log. You and the assistant both read it.

Pass: "Copied 1, removed 0 expired." and no warning. The log shows no address, user, project reference or repository name; stars (`***`) are fine.

Fail: if something is visible: delete that run on GitHub at once, replace the value if it was a secret (guide, "Every setting"), report.

### 11. Nothing runs from another branch. Blocks. 5 min

Do: on GitHub make a branch `rehearsal-branch` from `main`. Run **Nightly backup** and **Release** (dry run) with that branch chosen.

Pass: the backup job is skipped (grey). The release is red with "A release starts from main only." Delete the branch.

That only main can open the secrets is checked in step 12 of the guide.

Fail: stop and report.

**End of session 2.** `BACKUP_ENABLED` stays `true`.

## Session 3. The first release

### 12. A green night run. Blocks. 3 min

Pass: the run of 03:17 is green, with "Kept: 2" or more. Run the copy command of checkpoint 10 again: "Copied 1" (more if several nights have passed).

Fail: stop; a nightly backup that works only by hand is not a backup.

### 13. A full release with a migration. Blocks. 30 min

Proves: the whole path on the real services. A is one migration behind, on purpose.

Do: repository variable `RELEASE_ENABLED` = `true`. Actions, **Release**, branch `main`, first with **Dry run** ticked. Read it. Then again with **Dry run** unticked. Leave **Only after restoring a backup** empty.

Pass, in this order:
1. Release note: "First release: ..." and "All nine required checks passed on this commit."
2. Backup: green, as in checkpoint 9.
3. Pre-checks (database and settings): "Sign-ups are off, Email and Phone are off, only the public schema is exposed, a stranger is refused." Then "Pending: 1.", the migration's name (`20261231000000_opening_balance_corrections.sql`), no line "May change", "Changed as declared: 0. New: 1." and "Trial run passed and rolled back. The database is unchanged."
4. Pre-checks (app): "There is a live version to go back to." (the empty page) and "The settings are complete and the app builds."
5. Migrations and post-checks: "Migrations applied: 1."
6. Deploy and smoke test: "The new version is live and passed the smoke test."
7. Result: "Released. Marked as release-<date>-1."

Write down how long the run took.

| Fail | Do |
|---|---|
| any line of [release](release.md), "Read a failure" | that table |
| "Pending: 0" | the data of checkpoint 8 was made with another version of the code. Report |
| "The database is behind the last release" | a rehearsal release was marked earlier. Start again with **Only after restoring a backup** ticked |
| the page is cached, or a header is missing (smoke test) | Stop and report |
| live, but could not be marked | the release counts as passed; "Re-run failed jobs"; report |

### 14. Google sign-in on the computer. Blocks. 20 min

Do, in Chrome with the console open (F12):
1. Open the address, Continue with Google, sign in.
2. Sign out, sign in again. Google now answers without questions.
3. Sign out. Block scripts for this one site (the icon left of the address, Site settings, JavaScript: Block), reload, sign in again. Then allow scripts again.
4. In a private window open `/transactions` of the app, sign in: you must land on Transactions.

Pass: four times inside Faylo with the invented accounts; the console never says "Content Security Policy".

| Fail | Do |
|---|---|
| redirect_uri_mismatch | guide, step 6. Google can need some hours |
| "Sign-in did not finish" | Supabase, Logs, Auth: read the line of that minute. Report its text without addresses |
| the console names a blocked address | report that address; the page's protection must allow it |

### 15. Somebody else is refused. Blocks. 10 min

Do: in a private window sign in with another Google account.

Pass: you are back on the sign-in page with "Sign-in did not finish" (or "This account is not approved"). Supabase, Authentication, Users still shows one user.

Fail: if the other account sees a page of Faylo: delete `RELEASE_ENABLED`, pause project A, report. This stops go-live.

### 16. The app works, also the new part. Blocks. 15 min

Do: open Dashboard, Transactions, Accounts, Categories and Settings, and one side panel on each. Choose an icon for an account and save: this column came with the release a moment ago. Enter an invented expense in US dollars dated today.

Pass: everything loads and saves; the icon stays after a reload; the expense shows a yen value from today's or the last working day's rate.

Fail: "could not be saved" only for the icon: wait two minutes and try again; if it then works, write it down (the data service was slow to notice the change). No exchange rate: try again in an hour, then report.

### 17. iPhone, Safari. Blocks. 25 min

Do: sign in; open the same five pages and one side panel; save one invented entry. Share, Add to Home Screen, open it from there. Then Settings, Apps, Safari, Advanced, JavaScript off: open the sign-in page and press Continue with Google. Switch JavaScript on again.

Pass: the same as on the computer; icon and name on the home screen are Faylo's. Without scripts it is enough that **Google's page appears**; Google itself needs scripts.

Fail: sign-in or a page does not work: report with a screenshot of invented data. Only the icon is wrong: write it down, it does not block.

### 18. Headers and cookies. Blocks. 10 min

    A=https://<name>.vercel.app
    for p in /login /login /nothing-250 /x.png; do echo "== $p"; curl -s -D - -o /dev/null $A$p | grep -iE '^(HTTP|content-security-policy|strict-transport|x-frame|x-powered|cache-control)'; done

Pass:
- every answer has a `content-security-policy`; the part `nonce-` differs between the two visits to `/login`; `form-action` names project A;
- `/login` has `strict-transport-security` with at least 31536000 and `cache-control` with `no-store`; `x-powered-by` never appears;
- Chrome, F12, Application, Cookies: the cookies that start with `sb-` are Secure, HttpOnly and SameSite Lax;
- Vercel, Deployments: the long address of a single version, in a private window, asks for a Vercel sign-in.

Fail: report the header's name.

### 19. A long session, and signing out. Can be accepted. 5 min

Do: more than an hour after signing in, open another page. Then sign out, once with scripts and once without, and press Back.

Pass: still signed in after the hour. After signing out you are at the sign-in page, and Back shows no amounts.

Fail: signing in again each hour can be accepted with your yes. A sign-out that does not work **blocks**.

### 20. Supabase's own advice. Blocks. 10 min

Do: Supabase, project A, Advisors, Security. Also check that Storage has no bucket and that no table is switched on under Realtime.

Pass: no entry of the level Error. Paste the titles of the others into the record; they name only public code. The assistant says for each whether it is expected.

Fail: an Error nobody can explain stops go-live.

## Session 4. Failures on purpose

### 21. A release that must be refused. Blocks. 20 min

Do: in Vercel change `APP_URL` to `https://wrong.example`. In Supabase switch the provider **Email** on. Start a release (**Dry run** unticked).

Pass: three red jobs. "Pre-checks (database and settings)" says "Other ways to sign in than Google are on, for example Email." "Pre-checks (app)" says "These Vercel settings are missing or wrong: APP_URL." "Result" says "Nothing was changed: the release stopped before the database and the app." The two jobs after the pre-checks are grey. Faylo still opens.

**Afterwards:** `APP_URL` back to the right address (type Config, Production), Email off. Reload both pages and read them again.

Fail: if the release went on: stop and report.

### 22. A new version fails and the old one comes back. Blocks. 30 min

Proves: the automatic return, on the real Vercel. The new version is the same code; a temporary rule makes the smoke test see an error.

1. Vercel, the project, Deployments: write down for yourself which version is "Current".
2. Vercel, the project, **Firewall**, the three dots at the top right, **Configure**, **Add New...**, **Rule**. Name "Rehearsal". If **Request Path**, **Equals**, `/api/auth/session`. Then **Deny**. **Save Rule**, **Review Changes**, **Publish**. In a private window `/api/auth/session` now shows a 403 page.
3. Start a release (**Dry run** unticked).

Pass: all jobs are green up to "Deploy and smoke test". That one is red with "The previous version of the app is live." and "The smoke test failed: the session address does not refuse a stranger." Result: "The new version failed. The previous version of the app is live. The database was not changed." In Vercel the version of point 1 is current again. There is no new mark.

**Afterwards:** delete the rule the same way, then **Review Changes** and **Publish**. `/api/auth/session` in a private window shows the short refusal of Faylo again (401).

| Fail | Do |
|---|---|
| It is not known which version is live | [release](release.md), "Go back to the previous app by hand"; report |
| the smoke test passed | the rule was not published. Write it down and repeat |
| Vercel offers no firewall rule on the free plan | write it down. Then the automatic return is proven only by the test in CI and by checkpoint 4. Accept that only with a clear yes |

### 23. An old run cannot be started again. Blocks. 10 min

Do: open the run of checkpoint 22, "Re-run failed jobs". Then the run of checkpoint 13, "Re-run all jobs".

Pass: both are red with "This is an old run started again." Vercel shows no new version.

Fail: stop and report.

### 24. A release after a return. Blocks. 20 min

Proves: after going back, the next version goes live again by itself. This is also a release without a migration.

Do: start a release (**Dry run** unticked).

Pass: the note says "Since release-..." and "No new migration since the last release."; "Pending: 0."; the Result ends with a new mark. In Vercel the newest version is current. Sign in once.

Fail: "could not be made live" or "did not become live": stop and report.

### 25. A run stopped by hand. Can be accepted. 20 min

Do: start a release. When "Deploy and smoke test" has run for about two minutes, press Cancel workflow.

Pass: you know what is live: Vercel shows it, and Faylo opens. Saving an entry works at once, so nothing is left locked. Write down what the Result says; "it is not known which version is live" is right here.

Fail: if Faylo does not open, go back by hand ([release](release.md)). The rule stays: never stop a release after the database step began.

**End of session 4.** Backup and release are on, Faylo runs on A.

## Session 5. Emergency

Imagine that project A is lost.

### 26. A wrong password shows nothing. Blocks. 10 min

Do: `gh secret set BACKUP_DB_PASSWORD --env backup --repo tonydev02/faylo` and type an invented word at the hidden prompt. Run **Nightly backup**.

Pass: red with "The database password was refused." The log shows no address, user or project reference (read it while signed in, as in checkpoint 10).

Checkpoint 28 replaces the wrong value. If you stop before it, delete `BACKUP_ENABLED`.

Fail: if something is visible: as in checkpoint 10.

### 27. Restore into a second new project. Blocks. 30 min

Proves: a backup that GitHub made from a hosted project comes back complete in another one, and the **offline copy** of your key opens it.

Do: delete the variables `BACKUP_ENABLED` and `RELEASE_ENABLED`. Guide, step 4: project **B**, with its own password. Then [backup and restore](backup-and-restore.md), "Restore", steps 3 to 5:
- `--backup ~/faylo-rehearsal-backups/<file>.tar.age`: the oldest file there. It has the time in the branch name you wrote down in checkpoint 9;
- the private key from the **paper or USB stick**, not from the password manager;
- the reference of B.

Pass: "All row counts and fingerprints are equal."

Fail: as in checkpoint 8. "could not be decrypted" here means that the offline copy is wrong: make it new from the password manager and repeat.

### 28. Move everything to B. Blocks. 50 min

Proves: the list "The same steps for another Supabase project" is complete. Look at the clock at the beginning and at the end; this is also how long an emergency takes.

1. Guide, that list, for the case "After an emergency restore": without points 2 and 3.
   At Google change only the client "Faylo hosted". Never touch the client of your PC version, and do not change Audience or Data Access: both clients share them.
2. `RELEASE_ENABLED` = `true`. Start a release (**Dry run** unticked) and leave **Only after restoring a backup** empty, on purpose.

Pass: the helper says the same good lines as in checkpoints 1 and 6, and all dates in both environments are of today. The release is red with "The database is behind the last release." and "Nothing was changed: the release stopped before the database and the app."

Fail: "Pending: 1" and a running release mean that the older database was not noticed. Report; the result is still usable.

### 29. The release after a restore. Blocks. 20 min

Do: start a release with **Dry run** unticked and **Only after restoring a backup** ticked.

Pass: "Pending: 1.", "Migrations applied: 1.", "The new version is live and passed the smoke test.", a new mark.

Fail: [release](release.md), "Read a failure".

### 30. Sign in after the restore. Blocks. 10 min

Do: sign in at the same address.

Pass: you are in. Supabase, project B, Authentication, Users shows one user, and its id is the one in Vercel's `SUPABASE_OWNER_USER_ID`. The invented accounts of checkpoint 8 are there. What you entered in session 3 is **not** there: it is younger than the backup. That is what "at most one day can be lost" means.

Fail: "Sign-in did not finish": the redirect address at Google still names A, or needs time. A second user: stop and report.

### 31. Backup of B, and old backups are removed. Blocks. 15 min

Do: in the storage repository make a branch `backup/20260101T000000Z` from `main` (a pretended old backup; the newest seven real ones always stay, and there are more than seven by now). `BACKUP_ENABLED` = `true`, run **Nightly backup**, then run the copy command of checkpoint 10.

Pass: green, "Expired and removed: 1." The pretended branch is gone.

Fail: not green blocks. Green, but the branch stays: count the branches that start with `backup/`. With fewer than seven real ones it is right to stay; delete only the pretended branch, never another one. Otherwise report; this part alone can be accepted for 30 days.

### 32. A paused project. Can be accepted. 15 min

Do: Supabase, project B, Settings, General, Project availability, **Pause Project**. When it is paused, run **Nightly backup** and open Faylo.

Pass: the backup is red with "The database did not answer." and the email comes. Faylo shows a sign-in page or an error and no amounts. Write down what you see: Faylo writes nothing into Vercel's log in this case, which is known.

Fail: another message: report its text. Supabase offers no such button: leave it out and write that down.

You need not resume B. Delete `BACKUP_ENABLED` and `RELEASE_ENABLED`.

## Session 6. Decision and clearing up

### 33. Decide, then take it down. Blocks. 40 min

First fill in the table "Go or no go" below. Delete nothing before that: a repeated checkpoint needs the projects. A paused project keeps its data.

Then, in this order:
1. GitHub: `BACKUP_ENABLED` and `RELEASE_ENABLED` do not exist.
2. Vercel: the rule "Rehearsal" is gone; keep the token "Faylo release".
3. Void since 2026-12-29. Project A is the real one: never delete it.
4. Void since 2026-12-29. The branches that start with `backup/` are the real backups: never delete them.
5. Void since 2026-12-29. `~/faylo-rehearsal-backups`, now called `~/faylo-online-backups`, holds copies of the real backups: never delete it under either name.
   Leave the folder `~/faylo-backups` alone: it can hold backups of your real Faylo.
   `~/faylo-key.txt` does not exist. `docker ps -a --filter name=faylo_rehearsal_` and `docker network ls --filter name=faylo_rehearsal_` list nothing. If a network is left: `docker network rm <its name>`.
6. Void since 2026-12-29. Keep the database password of the real project and the private backup key.

These stay: the storage repository and its deploy key, both GitHub environments, the backup key, the Vercel project and its address, the Google client, and the marks `release-...`. The marks cannot be deleted, and need not be: the next release lists what came after them.

Do not delete the Vercel project: the next release looks for the version that is live there.

Pass: Supabase shows no project of the rehearsal. The address still opens a sign-in page, but nobody can sign in, because its project is gone. That is right until the real start.

## When something fails

1. Stop at that checkpoint. Do not try other settings.
2. Tell the assistant the checkpoint's number, the **fixed message**, or the link of the run. Nothing else: no address, no screenshot of a console, no output made with `FAYLO_SHOW_DETAILS=1`.
3. The assistant finds the cause, corrects the code on a branch and opens a pull request. You merge it.
4. Wait until `main` has nine green checks. Run `git pull` in `~/faylo-setup`.
5. Repeat the failed checkpoint and these:

| Corrected | Repeat |
|---|---|
| a setting at a console only | the failed checkpoint |
| `scripts/setup` or the guide | that step, and checkpoint 6 (the check) |
| `scripts/backup` | 9, 10, 27, 30 (for 27 first delete B and make it again) |
| `scripts/release` or `release.yml` | 24, 22, and 21 or 29 if they use the changed part |
| the app (`src`) | 24, 14, 15, 16, 17, 18 |
| a migration or the invented data | stop and report. Never delete the real project. For a throwaway project only: the guide's list "The same steps for another Supabase project" without point 2, then from 7 on. Set `BACKUP_ENABLED` (and, after checkpoint 12, `RELEASE_ENABLED`) to `true` again. If a release was already marked, tick **Only after restoring a backup** in the next one |

The assistant may: read public logs and run pages, read the code, run tests on its own test database, prepare pull requests. It may not: open a console, start a workflow, merge, ask for or handle a secret, run the setup helper, or connect to a hosted project.

If a secret was shown anywhere: stop, replace it at once (guide, "Every setting"), then go on.

## The record

Write one comment per session under issue #250. Issues are public. Do not write project references, the name of the storage repository, your email address or a key. The app's address is public by nature, but it need not stand here.

    Session 3, 2027-01-08
    | Checkpoint | Result | Run | Note |
    |---|---|---|---|
    | 12 | pass | link | |
    | 13 | pass | link | 14 minutes |
    | 17 | pass, icon wrong | | accepted by me: yes |

## Go or no go

| Condition | |
|---|---|
| Checkpoints 1 to 4, 6 to 18, 20 to 24, 26 to 31 passed | all of them |
| Checkpoints 5, 19, 25, 32 passed, or accepted with your written yes | |
| Everything corrected during the rehearsal was repeated as in the table above | |
| No finding of the security review is open | [security notes](security.md) |
| The private key opened a backup from the password manager (8) **and** from the offline copy (27) | |
| `main` has nine green checks | |

One no: no real data goes online.

## Not tested here

- Whether the nightly backup keeps the free project from pausing. In the first two weeks with real data, watch for Supabase's warning email.
- A release that changes stored values, and a failure after the database was changed. Both run with invented data in the checks of every pull request.
- Marking a release while `main` has moved on; repeating only the marking.
- An error page of the server.
- Vercel's exact words for an expired key; how long GitHub keeps deleted files; what happens to secrets when an environment is deleted.
- The backup of your real Faylo itself: its full sign-in tables, its real size, and the way it leaves the PC. The plan of the real start (#251) tests this first, with a restore into an empty project.
- The first real release cannot return to a useful app: the version before it points to a deleted project.
