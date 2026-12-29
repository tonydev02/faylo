# Go live

For the owner. You load an empty Faylo with your sign-in, make a backup, put the app online, check that only you get in, enter your first real day, and prove that a backup can be restored. After that you use it.

You need: the finished [hosted setup](hosted-setup.md) (steps 0 to 12), the password manager, the **offline copy** of the private backup key, a second Google account, and about three hours. The times are estimates. You can stop after every step.

## Rules

- You do every step at a console and type every secret. The assistant never gets one.
- This repository is public, and so are its workflow logs. Never paste a password, key, token, project reference, email address or the name of the storage repository into an issue or a chat.
- Everything is free. If a page asks for a card, stop.
- **Enter nothing invented in Faylo.** An entry can be corrected or voided, but never deleted.
- Never delete the Supabase project, the Vercel project or a branch that starts with `backup/`.
- Merge nothing into `main` until step 4 is done.
- If the result is not the one under **Good**, stop there. Tell the assistant the step and the fixed message, nothing else.

Before you begin: `main` has nine green checks. Then, in a terminal:

    cd ~/faylo-setup && git pull

## 1. Look once more. 10 min

1. Vercel: the list shows one project for Faylo. Your account's Settings, Tokens: "Faylo release" shows this one project and an end date about 90 days after you made it.
2. Supabase, Settings, API Keys: the legacy `anon` and `service_role` keys are disabled.
3. Ask Supabase as a stranger, with your own values:

       export S=https://<project reference>.supabase.co K=<publishable key>
       curl -s -H "apikey: $K" $S/auth/v1/settings | node -p 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); JSON.stringify({ signUpOff: s.disable_signup, on: Object.keys(s.external).filter((k) => s.external[k]), passkeys: s.passkeys_enabled, saml: s.saml_enabled })'
       curl -s -w '\n%{http_code}\n' -H "apikey: $K" -H 'Content-Type: application/json' -d '{"email":"nobody@example.com","password":"invented-Passw0rd-270"}' $S/auth/v1/signup

**Good:** the first answer says `"signUpOff":true` and `"on":["google"]`; passkeys and saml are `false` or missing. The second ends with a number from 400 to 499. Supabase, Authentication, Users is empty.

**Not good:** correct the setting (setup guide, step 7) and ask again. If a user appeared, delete it, or step 2 refuses.

## 2. Load the empty Faylo. 30 min

This brings all tables and rules and your sign-in. No account, no entry.

1. Docker runs, and `free -m` shows 1000 or more under "available".
2. Your sign-in data: open the Studio of your PC version (http://127.0.0.1:54323), SQL Editor, and run this. It only reads:

       select u.id, u.email, i.provider_id from auth.users u join auth.identities i on i.user_id = u.id where i.provider = 'google';

   The id must be the same as `SUPABASE_OWNER_USER_ID` in Vercel. If not, stop.
3. Make the file. The command asks for the three values:

       cd ~/faylo-setup
       node tests/backup/rehearsal.mjs --empty-start

   **Good:** "Dump checked: ... still empty: 4 of 4 entry tables. Encrypted: ... KB.", then "Left out on purpose, for the first release: ..." and the file's name in `~/faylo-start`. If it says "all main tables hold rows", stop: that is the wrong file.
4. Save the private key from the **password manager** to a file that only you can read:

       (umask 077 && cat > ~/faylo-key.txt)

   Paste the line, press Enter, then Ctrl-D.
5. Enter the connection. Host and user are in Supabase, Connect, Session pooler. The third line waits for the database password, which is not shown:

       export AGE_BIN=~/faylo-tools/age RESTORE_DB_HOST=<host> RESTORE_DB_USER=postgres.<project reference>
       export RESTORE_DB_CA_CERT="$(cat ~/prod-ca-2021.crt)"
       read -rs RESTORE_DB_PASSWORD && export RESTORE_DB_PASSWORD

6. Load:

       node scripts/backup/restore.mjs --backup ~/faylo-start/<file>.tar.age --identity ~/faylo-key.txt --target <project reference>

7. `shred -u ~/faylo-key.txt`, then close the terminal.

**Good:** "All row counts and fingerprints are equal." Supabase, Authentication, Users shows one user: you.

| Not good | Do |
|---|---|
| holds no public key yet | `git pull` is missing |
| could not be decrypted | the password manager holds the wrong key. Stop: no backup would ever open |
| The database password was refused | open the terminal again and repeat from point 4. After two wrong passwords wait 30 minutes |
| not allowed to create something, unknown reason | nothing was changed. Stop and report the line |
| not empty, or differs from the backup | stop and report. Do not delete anything yet |

## 3. The first backup. 15 min

1. GitHub, Settings, Secrets and variables, Actions, Variables: repository variable `BACKUP_ENABLED` = `true`.
2. Actions, **Nightly backup**, Run workflow, branch `main`.
3. When it is done, open the run and read every step. Anybody can read it.
4. Copy it to the PC:

       cd ~/faylo-setup
       FAYLO_BACKUP_REMOTE=https://github.com/<storage repository>.git node scripts/backup/pull.mjs

**Good:** green, with "still empty: 4 of 4 entry tables" and "Backup stored. Kept: 1." The log shows no address, user, project reference or repository name (`***` is fine). The copy says "Copied 1".

**Not good:** the table in [backup and restore](backup-and-restore.md). If something private is visible: delete that run at once and report.

From now on every red backup is a real alarm.

## 4. The first release. 30 min

1. Repository variable `RELEASE_ENABLED` = `true`.
2. Actions, **Release**, branch `main`, with **Dry run** ticked. Good: "All nine required checks passed on this commit." and "Dry run: nothing was changed."
3. Start it again with **Dry run** unticked. Leave **Only after restoring a backup** empty. Do not stop it on the way.

**Good:**
- Backup: green, as in step 3.
- Pre-checks: "Sign-ups are off, Email and Phone are off, only the public schema is exposed, a stranger is refused."; "Pending: 1."; "Trial run passed and rolled back. The database is unchanged."
- Pre-checks (app): "There is a live version to go back to." This is the page "Not open yet".
- Migrations: "Migrations applied: 1."
- Deploy: "The new version is live and passed the smoke test."
- Result: "Released. Marked as release-<date>-1."

**Not good:** [release](release.md), "Read a failure". If the new version fails, the page "Not open yet" comes back; nothing is lost.

## 5. You get in. 10 min

1. Open the app's address, Continue with Google, sign in with your own account.
2. Sign out, press Back in the browser, then sign in again.

**Good:** you are inside, and Faylo is empty. After signing out you see the sign-in page, and Back shows nothing of Faylo.

| Not good | Do |
|---|---|
| redirect_uri_mismatch | setup guide, step 6. Google can need some hours |
| "Sign-in did not finish" | Supabase, Logs, Auth: read the line of that minute. Report its text without addresses. Do not open sign-ups |
| "This account is not approved" | another Google account, or the id in Vercel differs from step 2 |

## 6. Somebody else does not. 10 min

In a private window sign in with the second Google account.

**Good:** you are back on the sign-in page with "Sign-in did not finish" or "This account is not approved". Supabase, Authentication, Users still shows one user.

**Not good:** if the other account sees any page of Faylo: delete `RELEASE_ENABLED`, pause the project in Supabase, report. Enter nothing.

## 7. Your first real day. 30 min

In this order:

1. Categories, **Set up categories**, and the button with the same name. This makes the starting set. Do it before you make a category of your own.
2. Settings: your period start day, if it is not the first of the month.
3. Accounts: add each account with **Opening effective date 2026-12-25** and the balance it had at the **start** of that day, before anything you will enter for the 25th. An entry before the opening date is refused.
4. Settings, Payment methods: at least one, linked to an account.
5. Transactions: the real entries of 25 December. At least one expense paid from an account.
6. Reload. Compare one balance with what you expect.

**Good:** everything is saved and still there after the reload.

**Not good:** report the page and the message, no amounts.

Stop entering after this one day until step 9 has passed. If something goes wrong before that, you type one day again.

## 8. A backup with real entries. 10 min

Run **Nightly backup** again, then the copy command of step 3.

**Good:** green; the log now says "all main tables hold rows". The copy says "Copied 2" (this backup and the one of the release), or more if a night has passed.

**Not good:** "still empty: 1 of 4" means that no entry is linked to an account yet: go back to step 7, point 5. Anything else: stop.

## 9. The backup can be restored. 45 min

The most important test. It uses a second Supabase project for less than an hour.

1. Supabase, your **old** project (not Faylo): Settings, General, Project availability, **Pause Project**. The free plan allows two active projects. A paused project keeps its data and can be resumed for a year.
2. Make a new project, named "restore test", as in the setup guide, step 4, with its own password. Do **not** run the setup helper for it.
3. In the new project: Authentication, general: **Allow new users to sign up** off. Your real entries will lie there for a moment.
4. Do step 2, points 4 to 7, again, with three differences:
   - the private key comes from the **paper or USB stick**, not from the password manager;
   - host, user and `--target` are those of the **new** project, and the certificate is the new project's own download;
   - `--backup ~/faylo-backups/<newest file>.tar.age`

**Good:** "All row counts and fingerprints are equal."

5. Delete the project "restore test" at once. Read the name twice before you confirm.

| Not good | Do |
|---|---|
| could not be decrypted | the offline copy is wrong. Make it new from the password manager and repeat |
| --target is not the project | a value of the other project is still there. Nothing was changed |
| not empty | you pointed at Faylo itself, or tried twice. Nothing was changed. Check the reference |
| differs from the backup | stop and report the names in that line. They are safe to paste |

## 10. Go or no go. 5 min

| | |
|---|---|
| You got in, and the other account did not (5, 6) | |
| Both copies of the key opened a backup (2, 9) | |
| A backup with real entries was restored completely (9) | |
| One release went through and is marked (4) | |
| `BACKUP_ENABLED` and `RELEASE_ENABLED` are `true` | |
| "restore test" is deleted; `~/faylo-key.txt` does not exist | |

One no: enter nothing more and report. All yes: Faylo is yours. Enter the days since 26 December.

Then `rm -r ~/faylo-start`.

## Afterwards

| When | What |
|---|---|
| Next morning | the run of 03:17 is green. GitHub can start it hours late |
| First day | sign in on the iPhone, save one real entry, add it to the home screen |
| First week | the daily copy to the PC ([how](backup-and-restore.md)); Supabase, Advisors, Security: no entry of the level Error |
| First two weeks | an email from Supabase about pausing: open the project in the dashboard |
| Within two months | practise the emergency: move everything to a new project |
| Every 80 days | renew the Vercel token |
| Every three months | open a backup with the key |
