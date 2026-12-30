# Go live

For the owner. You load an empty Faylo with your sign-in, make a backup, put the app online, check that only you get in, enter your first real day, and prove that a backup can be restored. After that you use it.

You need: the finished [hosted setup](hosted-setup.md) (steps 0 to 12), the password manager, the **offline copy** of the private backup key, a second Google account, and about three and a half hours. The times are estimates. You can stop after every step, but not between steps 7 and 8: finish the backup on the day you enter something.

## Rules

- You do every step at a console and type every secret. The assistant never gets one.
- This repository is public, and so are its workflow logs. Never paste a password, key, token, project reference, email address or the name of the storage repository into an issue or a chat.
- Everything is free. If a page asks for a card, stop.
- **Enter nothing invented in Faylo.** An entry can be corrected or voided, but never deleted.
- **There are two Supabase projects on this page.** FAYLO REAL holds your Faylo and is never deleted. "restore test" exists only during step 9, and it is the **only** project you ever delete here.
- Never delete the Vercel project, a branch that starts with `backup/`, or anything in `~/faylo-backups`.
- Merge nothing into `main` until step 4 is done.
- If the result is not the one under **Good**, stop there. Tell the assistant the step and the fixed message, nothing else.

Words on this page:

| Word | Means |
|---|---|
| terminal | the window where you type commands (Ubuntu or WSL) |
| project reference | the 20 letters that name a Supabase project |
| repository variable | a switch in the settings of GitHub |
| workflow, run | a task that GitHub does for you, and one time it was done |
| dry run | a practice that changes nothing |
| migration | a change to the structure of the database |
| restore | loading a backup into an empty database |
| fingerprint | a short code made from the data. Equal codes mean equal data |
| Session pooler | the address where programs reach the database |
| Studio | the page that shows the database of your PC version |

Until step 2 is done, the nightly backup fails with "The database answered, but it holds no Faylo data yet." That is right and harmless: the project is empty. If you do not reach step 3 today, delete the repository variable `BACKUP_ENABLED` (GitHub, Settings, Secrets and variables, Actions, Variables). Step 3 sets it again.

Before you begin: `main` has nine green checks. Then, in a terminal:

    cd ~/faylo-setup && git pull

## 1. Look once more. 10 min

1. Vercel: the list shows one project for Faylo. Your account's Settings, Tokens: "Faylo release" shows this one project and an end date about 90 days after you made it.
2. Supabase, the project of the setup guide: Settings, General, Project name: change it to `FAYLO REAL - never delete`. Only the name changes. Write down for yourself its project reference (the 20 letters in the address of the page). In Settings, API Keys, the old keys called `anon` and `service_role` are disabled.
3. Ask Supabase as a stranger, with your own values:

       export S=https://<project reference>.supabase.co K=<publishable key>
       curl -s -H "apikey: $K" $S/auth/v1/settings | node -p 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); JSON.stringify({ signUpOff: s.disable_signup, on: Object.keys(s.external).filter((k) => s.external[k]), passkeys: s.passkeys_enabled, saml: s.saml_enabled })'

**Good:** the answer says `"signUpOff":true` and `"on":["google"]`. `passkeys` and `saml` (two other ways to sign in) are `false` or missing. Supabase, Authentication, Users is empty.

**Not good:** another answer: correct the setting (setup guide, step 7) and ask again. A long error text instead of an answer: the address or the key was typed wrongly. If Users shows somebody **before** step 2: stop and report. Nobody should be there.

## 2. Load the empty Faylo. 30 min

This brings all tables and rules and your sign-in. No account, no entry.

1. Docker runs, and `free -m` shows 1000 or more under "available".
2. Your sign-in data. Your PC version of Faylo must be running. Open its Studio (http://127.0.0.1:54323), SQL Editor, and run this. It only reads:

       select u.id, u.email, i.provider_id from auth.users u join auth.identities i on i.user_id = u.id where i.provider = 'google';

   The id must be the same as `SUPABASE_OWNER_USER_ID` in Vercel. If not, stop.
3. Make the file. The command asks for the three values:

       cd ~/faylo-setup
       node tests/backup/rehearsal.mjs --empty-start

   **Good:** "Dump checked: ... still empty: 4 of 4 entry tables. Encrypted: ... KB.", then "Left out on purpose, for the first release: ..." and the file's name in `~/faylo-start`. If it says "all main tables hold rows", stop: that is the wrong file.
4. Save the private key from the **password manager** to a file that only you can read:

       (umask 077 && cat > ~/faylo-key.txt)

   Paste the line, press Enter, then Ctrl-D. The key is visible now: nobody else may see the screen, and nothing may record it. Then type `clear`, and empty the clipboard history (Windows key + V, Clear all).
5. Enter the connection. Host and user are in Supabase, FAYLO REAL, Connect, Session pooler. The third line waits for the database password, which is not shown:

       export AGE_BIN=~/faylo-tools/age RESTORE_DB_HOST=<host> RESTORE_DB_USER=postgres.<project reference>
       export RESTORE_DB_CA_CERT="$(cat ~/prod-ca-2021.crt)"
       read -rs RESTORE_DB_PASSWORD && export RESTORE_DB_PASSWORD

6. Load:

       node scripts/backup/restore.mjs --backup ~/faylo-start/<file>.tar.age --identity ~/faylo-key.txt --target <project reference>

7. `shred -u ~/faylo-key.txt`, then close the terminal.

**Good:** "All row counts and fingerprints are equal." Supabase, Authentication, Users shows one user: you.

If anything else happens: if you have already saved the key, first do point 7, so that the key does not stay on the PC. Then look at Supabase, Authentication, Users, and at this table.

| Not good | Do |
|---|---|
| holds no public key yet | `git pull` is missing |
| The folder faylo-start in your home folder is not empty | a file from an earlier try is there. If it was made today and you typed the right values, use it. Otherwise report |
| The generator could not start its own database, or the Postgres tools container could not run | start Docker and repeat the command |
| could not be decrypted | the password manager holds the wrong key. Stop: no backup would ever open |
| The database password was refused | repeat from point 4, once. After two wrong passwords wait 30 minutes |
| certificate could not be checked | download the certificate again from FAYLO REAL (setup guide, step 4, point 5), copy it with `cp "/mnt/c/Users/<your Windows name>/Downloads/<certificate file>" ~/prod-ca-2021.crt`, and repeat from point 4 |
| already has functions, older Postgres version, newer Postgres version | nothing was changed. Stop and report the line. Add no option by yourself |
| not allowed to create something | nothing was changed. Stop and report the line. Do not open sign-ups |
| did not answer, or unknown reason | if Users is empty, nothing was loaded: repeat once from point 4. If Users shows you, the data is in but was not compared: stop and report |
| not empty, or differs from the backup | stop and report. Do not delete anything and do not go on to step 3 |

If a message tells you to run again with `FAYLO_SHOW_DETAILS=1`: do not. That output can show your address.

## 3. The first backup. 15 min

1. GitHub, Settings, Secrets and variables, Actions, Variables: repository variable `BACKUP_ENABLED` = `true`. If it is there already, leave it.
2. Actions, **Nightly backup**, Run workflow, branch `main`.
3. When it is done, open the run and read every step. Anybody can read it.
4. Copy it to the PC:

       cd ~/faylo-setup
       FAYLO_BACKUP_FOLDER=~/faylo-online-backups FAYLO_BACKUP_REMOTE=https://github.com/<storage repository>.git node scripts/backup/pull.mjs

   The first part names the folder for these copies. Without it the command stops and copies nothing.

   Only if you already have a folder `~/faylo-rehearsal-backups` from an earlier try: it is the same folder under its old name. Rename it before you copy, with `mv -T ~/faylo-rehearsal-backups ~/faylo-online-backups`. Delete nothing. If the command says "Directory not empty", nothing was changed: leave both folders as they are.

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

| Not good | Do |
|---|---|
| The data API did not refuse a stranger | right after a load Supabase may not know the new tables yet. Nothing was changed. Wait two minutes and start a new release. The same line again: delete `RELEASE_ENABLED`, stop and report |
| The required checks are not finished | wait for the nine green checks, then start again |
| "Pending: 2." or more | somebody merged a change. Let the run end, then report the number |
| The new version failed | the page "Not open yet" comes back. The database keeps its one new part; that is fine. The next try says "Pending: 0." |
| Not known whether the database was changed | enter nothing, start nothing, report |
| anything else | [release](release.md), "Read a failure" |

To try again always use **Run workflow**, never "Re-run": GitHub would start the old run, and Faylo refuses that.

## 5. You get in. 10 min

1. Open the app's address, Continue with Google, sign in with your own account.
2. Sign out, press Back in the browser, then sign in again.
3. Supabase, FAYLO REAL, SQL Editor, run this. It only counts:

       select count(*) as users, (select count(*) from auth.identities) as identities from auth.users;

**Good:** you are inside, and Faylo is empty. After signing out you see the sign-in page, and Back shows nothing of Faylo. The count shows **1 and 1**.

| Not good | Do |
|---|---|
| redirect_uri_mismatch | setup guide, step 6. Google can need some hours |
| "Sign-in did not finish" | Supabase, Logs, Auth: read the line of that minute. Report its text without addresses. "converting NULL to string" means that a field of the loaded user must be corrected; "Signups not allowed" means that Google's number and address did not match. Do not open sign-ups and do not add a user by hand |
| "This account is not approved" | you chose another Google account, or the id in Vercel differs from step 2. Correct it in Vercel, then start a new release (step 4, point 3) |
| users 1, identities 2 | Google gave another number, and Supabase joined it to you by your address. You are in and nothing must be repaired. Write it down and go on |
| users 2 | stop. Enter nothing, delete no user, report |
| any other count | stop and report |

## 6. Somebody else does not. 10 min

In a private window sign in with the second Google account.

**Good:** you are back on the sign-in page with "Sign-in did not finish" or "This account is not approved". Supabase, Authentication, Users still shows one user.

**Not good:** the other account sees any page of Faylo: delete `RELEASE_ENABLED` and `BACKUP_ENABLED`, pause FAYLO REAL in Supabase (a pause keeps the data), report. Enter nothing. The other account is refused, but Users shows two: sign-ups are open. Switch them off (setup guide, step 7), enter nothing and report.

## 7. Your first real day. 30 min

In this order:

1. Categories, **Set up categories**, and the button with the same name. This makes the starting set. Do it before you make a category of your own.
2. Settings: your period start day, if it is not the first of the month.
3. Accounts: add each account with **Opening effective date 2026-12-25** and the balance it had at the **start** of that day, before anything you will enter for the 25th. An entry before the opening date is refused. Read the type and currency twice before you save: they cannot be changed later. A wrong amount or date can be corrected in Account settings. Leave gold for later: it has no opening date.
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

The most important test. You load the backup into a second, empty Supabase project and then delete that second project. FAYLO REAL is not touched.

1. Free a place: the free plan allows two active projects. Supabase, your **old** project (not FAYLO REAL): Settings, General, Project availability, **Pause Project**. It keeps its data and can be resumed for a year. If you paused FAYLO REAL by mistake: Resume project; nothing is lost.
2. Password manager: make a **new** entry "restore test database" with a new password of 40 letters and digits. Do not change the entry "Faylo database".
3. Supabase, New project, name `restore test`, that new password, and the other settings of the setup guide, step 4, points 2, 3 and 5. Do **not** run the setup helper for it: it would connect GitHub to the wrong project.
4. In "restore test": Authentication, general: **Allow new users to sign up** off. Your real entries will lie there for a moment.
5. Write down the project reference of "restore test". It must differ from the one of FAYLO REAL.
6. Open a **new** terminal. Save the private key, this time from the **paper or USB stick**, not from the password manager. Type or paste the line, press Enter, then Ctrl-D. Nobody else may see the screen:

       cd ~/faylo-setup
       (umask 077 && cat > ~/faylo-key.txt)

7. Copy the certificate that you downloaded from "restore test", then enter the connection. Host and user are in "restore test", Connect, Session pooler. The last line waits for the password "restore test database":

       cp "/mnt/c/Users/<your Windows name>/Downloads/<certificate file>" ~/restore-test.crt
       export AGE_BIN=~/faylo-tools/age RESTORE_DB_HOST=<host> RESTORE_DB_USER=postgres.<reference of restore test>
       export RESTORE_DB_CA_CERT="$(cat ~/restore-test.crt)"
       read -rs RESTORE_DB_PASSWORD && export RESTORE_DB_PASSWORD

8. Find the newest backup, which is the last line, and load it:

       ls ~/faylo-online-backups
       node scripts/backup/restore.mjs --backup ~/faylo-online-backups/<newest file> --identity ~/faylo-key.txt --target <reference of restore test>

9. `shred -u ~/faylo-key.txt`, then close the terminal. Do this also when the load failed.

**Good:** "All row counts and fingerprints are equal."

10. **Delete "restore test", and nothing else.** Go slowly:
    - open the project "restore test". The reference in the address of the page is the one from point 5, **not** the one of FAYLO REAL;
    - Settings, General, Delete project. Go on only if the window names "restore test".

    Tired, or not sure? Choose **Pause Project** instead and delete it tomorrow. A pause can be taken back, a deletion cannot.
11. Supabase still lists FAYLO REAL, and Faylo still opens and shows your entries. In the password manager delete only the entry "restore test database". If you want your old project back: Resume project.

| Not good | Do |
|---|---|
| could not be decrypted | the offline copy is wrong. Make it new from the password manager and repeat from point 6 |
| --target is not the project | the reference in the user name and after `--target` differ. Nothing was changed |
| not empty | you pointed at FAYLO REAL, or this is a second try. Nothing was changed. Compare the reference with point 5. If it is really "restore test": delete it as in point 10 and begin again with point 3 |
| differs from the backup | keep "restore test", paused. Report the names in that line. They are safe to paste |
| any other line | stop and report it. FAYLO REAL is not touched by this step |

## 10. Go or no go. 5 min

| | |
|---|---|
| You got in, and the other account did not (5, 6) | |
| Supabase counted one user (5) | |
| Both copies of the key opened a backup (2, 9) | |
| A backup with real entries was restored completely (9) | |
| One release went through and is marked (4) | |
| `BACKUP_ENABLED` and `RELEASE_ENABLED` are `true` | |
| "restore test" is deleted; `~/faylo-key.txt` does not exist | |

One no: enter nothing more and report. All yes: Faylo is yours. Enter the days since 26 December. When you stop for the day, do step 8 once more.

Then `rm -r ~/faylo-start`.

## Afterwards

| When | What |
|---|---|
| Next morning | the run of 03:17 is green. GitHub can start it hours late |
| First day | sign in on the iPhone, save one real entry, add it to the home screen |
| First week | the daily copy to the PC ([how](backup-and-restore.md)), always with `FAYLO_BACKUP_FOLDER=~/faylo-online-backups`; Supabase, Advisors, Security: no entry of the level Error |
| First two weeks | an email from Supabase about pausing: open the project in the dashboard |
| Within two months | practise the emergency: move everything to a new project |
| Every 80 days | renew the Vercel token |
| Every three months | open a backup with the key |
