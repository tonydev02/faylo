# Hosted setup

For the owner. You do this once, by hand. It creates the accounts, projects, keys and settings that Faylo needs to run online. It loads no data and does not put Faylo online: that is the [rehearsal](rehearsal.md).

Time: about two hours, plus two waits of about 16 minutes for GitHub's checks, during which you can go on. You can stop after any step and go on later.

## Rules

- Work in your own terminal and browser. Never paste a password, key or token into a chat, an issue or a file of this project. If an agent offers to run a step for you, say no.
- Close screen sharing. Never run these steps inside a recorded terminal.
- If a secret was shown to somebody, replace it at once: the table "Every setting" says how.
- Websites change. Each step says what to find and what to set. If you cannot find something, stop and ask; do not guess.
- Everything here is free. Enter no card. Say no to: Vercel "Pro" or "Pro trial" and buying a domain; Supabase "Pro", a larger compute size, the "IPv4 add-on" and custom domains; Google Cloud's free trial and any billing account. If a page will not go on without a card, stop and ask.

What goes where:

| Place | Holds |
|---|---|
| Password manager | the private backup key, the database password, the sign-ins to GitHub, Supabase, Vercel and Google with their recovery codes |
| Paper or USB stick, in another place | a second copy of the private backup key |
| GitHub environments `backup` and `production` | everything the workflows need |
| Vercel | four settings of the app |
| Supabase | the Google client secret |
| This PC | no password or key of Faylo. But the GitHub sign-in of the tool gh is here, and it can change the code and the settings: lock the PC, and let no agent merge or start a workflow without your word |

Already done, nothing to do: `main` accepts only pull requests with nine green checks; tags `release-*` cannot be moved or deleted; secret scanning, push protection and private vulnerability reporting are on; the workflow token can only read.

## The steps

| Step | Time |
|---|---|
| 0. Prepare the PC and the accounts | 10 min |
| 1. Storage repository | 5 min |
| 2. Two GitHub environments and the failure emails | 10 min |
| 3. Backup key | 10 min, then the checks run while you go on |
| 4. Supabase project | 10 min |
| 5. Vercel project | 15 min |
| 6. Google sign-in | 10 min |
| 7. Supabase settings | 10 min |
| 8. Settings of the app in Vercel | 5 min |
| 9. Deploy key | 5 min |
| 10. Database user | 5 min |
| 11. Vercel token and release settings | 10 min |
| 12. The check | 5 min |
| 13. First runs | 15 min |

### 0. Prepare the PC and the accounts

1. Turn on two-step sign-in for GitHub, Google, Supabase and Vercel (create the last two now if needed, both on the free plan). Each of these accounts can reach your data.
2. Make a fresh copy of the code, so that nothing unfinished is in it:

       gh repo clone tonydev02/faylo ~/faylo-setup && cd ~/faylo-setup

3. **Check:** `node --version` shows 24 or higher, `docker version` shows a server, `gh auth status` shows your account and, under Token scopes, `repo`.
4. Run `gh auth setup-git`. Step 13 needs it to read the private repository.

If it fails: start Docker; run `gh auth login`.

### 1. Storage repository

Holds the encrypted backups and nothing else.

1. GitHub, New repository: owner is you, a neutral name, **Private**, **Add a README**. Create it.
2. In that repository: Settings, Actions, General, Actions permissions: disable Actions. Save.
3. **Check:** the page shows "Private" and one file, `README.md`, on the branch `main`.

If the branch has another name: rename it to `main`. Do not write the name of this repository in the public one.

Pages: [new repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository), [switch Actions off](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository).

### 2. Two GitHub environments and the failure emails

They must exist before any workflow is switched on (a GitHub environment is a locked drawer for secrets that only `main` can open): a job that names a missing environment creates it without rules.

1. In `tonydev02/faylo`: Settings, Environments, New environment, name `backup`.
2. Deployment branches and tags: **Selected branches and tags**, add a rule for the branch `main`. No other rule.
3. Leave **Required reviewers** and **Wait timer** off. The nightly backup cannot wait for you, and starting a release is already your approval.
4. Do the same with the name `production`.
5. Your account's Settings, Notifications, System, Actions: **Email**, and **only failed workflows**.
6. **Check:** each environment lists exactly one branch, `main`. Step 12 checks this again.

Pages: [environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments), [notifications](https://docs.github.com/en/subscriptions-and-notifications/how-tos/managing-github-actions-notifications).

### 3. Backup key

You need: the password manager open, and paper or a USB stick.

The public key locks a backup and is not a secret. The private key opens it. **Without the private key every backup is unreadable, forever.**

1. Run

       node scripts/setup/setup.mjs backup-key

   It shows the private key once, waits until you have stored it in both places, asks you to paste it back from the password manager, and asks for the last 12 characters of the offline copy. It writes only the public key, to `scripts/backup/recipient.txt`.

   For the offline copy a text file on a USB stick or a printed page is best. If you write by hand, compare it letter by letter. The part after "PQ-1" never holds the letters B, I or O or the digit 1.
2. Clear the clipboard history (Windows key + V, Clear all) if you copied the key.
3. Bring the public key into the code:

       git switch -c backup-public-key
       git diff --stat
       git commit -am "chore: the owner's public backup key"
       git push -u origin backup-public-key
       gh pr create --fill
       git switch main

   `git diff --stat` must name one file, `recipient.txt`.
4. Go on with step 4. The nine checks take about 16 minutes. Before step 9, come back: when they are green, open the pull request and compare the end of the long line with the twelve letters the helper printed. Merge, then run `git pull`. GitHub now checks `main` once more, another 16 minutes; step 13 needs that.
5. **Check:** the helper said "The password manager holds the right key", and after the merge the file on GitHub has one line that starts with `age1pq1`.

If you closed the window too early: nothing was written. Run the command again; the first key is worthless, delete it from the password manager.

After the pull request is open, do not run this command again: it would make a second key.

### 4. Supabase project

1. Password manager: make a new password of 40 letters and digits, name it "Faylo database". It is the master key of your data: whoever has it can read, change and delete everything.
2. Supabase, New project, on the **free** plan (the plan belongs to the organization: make a new free one if yours is paid, because there every project costs money). Region: **Northeast Asia (Tokyo)**, not "Asia-Pacific". The region cannot be changed later. Enter the password from above.
3. If the form offers them: Data API **on**, "Automatically expose new tables" **off**, automatic row level security **off**. The backup brings Faylo's own rules, and a restore refuses a project where the automatic helper is installed.
4. Do not create tables, run SQL or sign in to Faylo. The first load of data needs an empty project.
5. Database Settings, SSL Configuration: **download the certificate**, and switch **Enforce SSL on incoming connections** on. Leave Network Restrictions open: GitHub's machines have no fixed address.
6. **Check:** the project page shows the region Tokyo, and the certificate file is in your Downloads folder. It is not a secret.

The free plan allows two active projects. It pauses a project after about seven days with little activity and sends a warning email about a week before. The nightly backup reads the database once a night, but Supabase does not promise that this is enough: when the warning comes, open the project in the dashboard. If it is paused, the backup fails with "did not answer" and you get an email; choose **Resume project** and run the backup by hand. Data is kept while a project is paused, for up to one year.

Pages: [regions](https://supabase.com/docs/guides/platform/regions), [certificate](https://supabase.com/docs/guides/platform/ssl-enforcement), [pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

### 5. Vercel project

The project must have no connection to GitHub, so that only the release workflow can put something online. Vercel's website makes a project only from a repository or a template, so this one step uses its command line tool.

1. Choose a name: small letters, digits and `-`. It becomes the public address, so leave out your own name.
2. Install the tool from the project's own list of versions, sign in and make the project:

       mkdir -p ~/vercel-setup/page
       cp ~/faylo-setup/scripts/release/vercel-cli/package*.json ~/vercel-setup/
       cd ~/vercel-setup && npm ci --ignore-scripts
       npx vercel login
       npx vercel project create <name>

   Leave this window open.
3. On Vercel's website, open the project, Settings, Domains. It must list `<name>.vercel.app`. If the list is empty, add exactly that name. Do not buy a domain. If Vercel refuses or does not offer it, put an empty page online; that gives the project its address:

       cd ~/vercel-setup/page && echo "Not open yet" > index.html
       npx vercel link --project <name> --yes
       npx vercel deploy --prod --yes

   Reload Domains. If the address there is not `<name>.vercel.app`, the name belongs to somebody else: delete the project and begin again with another name.
4. Sign out. Without this, a sign-in to your whole Vercel account stays on the PC:

       cd ~/vercel-setup && npx vercel logout
       cd ~/faylo-setup && rm -r ~/vercel-setup

5. In the project:
   - Settings, Git: **no repository is connected**. If one is: Disconnect.
   - Settings, Deployment Protection: Vercel Authentication on, **Standard Protection**. It closes the addresses of single versions and leaves the app's address open.
   - Settings, General: note the **Project ID** (`prj_...`).
   - The team's Settings, General: note the **Team ID** (`team_...`).
6. **Check:** you have three notes: the address `https://<name>.vercel.app` without a slash at the end, the project id, the team id. None is a password, but do not publish them.

The free plan is for personal, non-commercial use. If its monthly limits are used up, the app stops until they are free again; it costs nothing.

Pages: [vercel project](https://vercel.com/docs/cli/project), [project id](https://vercel.com/docs/project-configuration/general-settings), [team id](https://vercel.com/docs/accounts#find-your-team-id), [free plan](https://vercel.com/docs/plans/hobby).

### 6. Google sign-in

You need: the project reference of Supabase (the 20 letters in its address) and the app address.

1. Google Cloud Console, Google Auth Platform. Use the project you already have for Faylo, or make a new one.
2. Data Access: only `openid`, `email` and `profile`. With more than these, Google treats the app differently.
3. Audience: External. "Testing" is fine. Google's list of test users does **not** keep strangers out of an app that asks only for these three; step 7 does. Leave it on Testing: publishing is not needed, and the 7-day limit of test apps does not apply to these three.
4. Clients, Create client, type **Web application**, name "Faylo hosted". Leave the client of your PC version as it is.
   - Authorized JavaScript origins: `https://<name>.vercel.app`
   - Authorized redirect URIs: only `https://<project reference>.supabase.co/auth/v1/callback`
5. Google shows the **client secret only once**. Keep the window open and go straight to step 7, point 1.
6. **Check:** the client has one redirect address, and it ends in `/auth/v1/callback`.

A change here can take from five minutes to a few hours to work. "redirect_uri_mismatch" later means that this address differs from Supabase's.

Pages: [Supabase: Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [Google: clients](https://support.google.com/cloud/answer/15549257), [Google: audience](https://support.google.com/cloud/answer/15549945).

### 7. Supabase settings

| Where | Setting | Value |
|---|---|---|
| Authentication, providers, Google | Enabled, client ID, client secret | on; both from step 6. The secret goes nowhere else |
| Authentication, providers | Email, Phone and every other provider | off |
| Authentication, general | Allow new users to sign up | **off** |
| | Allow anonymous sign-ins | off |
| | Allow manual linking | off |
| Authentication, URL Configuration | Site URL | `https://<name>.vercel.app` |
| | Redirect URLs | exactly one: `https://<name>.vercel.app/auth/callback`. No `*`, no `localhost` |
| Authentication, Sessions | Access token lifetime | 3600 seconds |
| | Refresh token reuse detection | on |
| Data API, settings | Enable Data API | on |
| | Exposed schemas | exactly `public`. Remove `graphql_public` if it is there |
| | Automatically expose new tables | off |
| Settings, API Keys | Publishable key (`sb_publishable_...`, a public name for the project, not a password) | note it; create one if there is none. It is public |
| | Legacy `anon` and `service_role` keys | disable them, only after the line above is done. Faylo does not use them |

"Confirm email" does not matter: the email provider is off. Do not copy a secret key (`sb_secret_...`) anywhere; Faylo has no use for one. Leave the rate limits as they are.

**Check:** reload each page and read it once more. Step 11 asks the project itself about sign-ups, Google, Email, Phone and the schemas. A few providers (X, Web3 wallets) do not appear in its answer: check by eye that they are off. The Site URL and the redirect address can only be checked by eye: read them twice.

Pages: [general](https://supabase.com/docs/guides/auth/general-configuration), [addresses](https://supabase.com/docs/guides/auth/redirect-urls), [sessions](https://supabase.com/docs/guides/auth/sessions), [schemas](https://supabase.com/docs/guides/api/using-custom-schemas), [keys](https://supabase.com/docs/guides/getting-started/api-keys).

### 8. Settings of the app in Vercel

The project, Environment Variables. For each of the four: type **Config**, environment **Production** only. The build runs on GitHub and cannot read a value of the type Secret.

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project reference>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the publishable key |
| `APP_URL` | `https://<name>.vercel.app`, no slash at the end |
| `SUPABASE_OWNER_USER_ID` | the same id as on your PC: the line with this name in your present `.env.local` |

The owner id stays the same, because your user moves together with the data. The database holds the same id in its own list, and both must agree.

**Check:** the list shows exactly these four names, each with "Config" and "Production". Nothing for Preview or Development, no name that starts with `FAYLO_`, no `NODE_ENV`.

If a type is wrong: delete the entry and make it again; Secret cannot be turned into Config. Page: [Config and Secret](https://vercel.com/docs/environment-variables/sensitive-environment-variables).

### 9. Deploy key

Lets the nightly job write into the storage repository, and nothing else.

    node scripts/setup/setup.mjs deploy-key

It asks for the storage repository, makes the key in memory, gives the public half to that repository with write access, and stores the private half and the repository's name in the environment `backup`. You never see the private half, and you need no copy: a lost key is simply replaced by running this again.

**Check:** the last line says "No copy is left on this PC". The storage repository's Settings, Deploy keys shows one key with "Read/write". GitHub sends an email about the new key. That is expected.

### 10. Database user

You need: the certificate file, the database password, and from the project's **Connect** panel, **Session pooler** (the pooler is Supabase's front door for programs): the host and the project reference (the part after `postgres.` in the user name). Take the session pooler, port 5432: GitHub cannot reach the direct address. The host must contain "ap-northeast-1" (Tokyo). Supabase may offer an "IPv4 add-on" there: it costs money and is not needed.

    node scripts/setup/setup.mjs database

You type the password once; it is not shown and not saved on the PC. The helper makes the user `faylo_backup`, which can read everything and change nothing, gives it a random password that nobody sees, tries it, and stores eight settings in the two environments.

**Check:** "The backup role can sign in and is read-only", then "Eight settings were saved in GitHub".

| Message | What to do |
|---|---|
| The database password was refused, and no line "The read-only backup role was made" above it | Copy the password from the password manager and run the command again, once. If it is lost: Database Settings, reset it, save the new one |
| The database password was refused, after the line "The read-only backup role was made" or "It has a new password" | Your password was right. Wait five minutes and run the command again |
| The database did not answer, or an unknown reason | After two wrong passwords Supabase can block your address for 30 minutes: wait, or Database Settings, Network Bans, unban. Otherwise: is the project paused or still starting? Is the host from the session pooler? |
| certificate could not be checked | Download the certificate again, from this project |
| The database refused to make the backup role / the pinned image must be updated first | Stop and report it. Do not work around it |

### 11. Vercel token and release settings

1. Vercel, your account's Settings, Tokens: name "Faylo release", scope: your team, then **this one project**, not "All Projects". Expiration: **90 days**. Create, and leave the window open: the token is shown once.
2. Run

       node scripts/setup/setup.mjs release

   and enter the Supabase address, the publishable key, the app address, the team id, the project id and the token. The token is not shown.
3. Close the token's window. Do not save the token: a new one is made in a minute.
4. Put "Renew the Vercel token of Faylo" in your calendar, in 80 days and repeating.
5. **Check:** three good lines: Supabase's settings are right, the token opens the project and no Git repository is connected, "Six settings were saved in GitHub".

A line that starts with WARNING does not stop the command. If it says "could not be read": look at the token in Vercel's list; if it shows this one project and 90 days, all is well. For any other warning: delete the token in Vercel, make it again as in point 1 and run the command again. If the same warning comes back, stop and ask.

If a line fails, nothing was saved. Correct what it names and run the command again.

Page: [tokens](https://vercel.com/docs/accounts/access-tokens).

### 12. The check

The pull request of step 3 must be merged.

    node scripts/setup/setup.mjs check

It prints one line for each point: `ok` or `MISSING`, with names only, never a value. **Check:** the last line says that all points are fine. Otherwise go back to the step that made the missing part.

### 13. First runs

1. **Release, dry run.** GitHub, Actions, Release, Run workflow, branch `main`, leave **Dry run** ticked. It needs no secret and changes nothing. **Check:** green, with "All nine required checks passed on this commit" and "Dry run: nothing was changed". If it says "The required checks are not finished on this commit", wait for the checks of your merge and start it again.
2. **Switch the backup on.** Settings, Secrets and variables, Actions, Variables, **Repository** variables (not an environment): `BACKUP_ENABLED` with the value `true`.
3. **One test alarm.** The failure email is the only alarm Faylo has, so you set it off once on purpose. Actions, Nightly backup, Run workflow, branch `main`. The project is empty, so the run turns red with exactly this line: "The database answered, but it holds no Faylo data yet. Nothing was stored." **Check:** that line, and the email. Any other line is a real fault: look it up in [backup and restore](backup-and-restore.md). From now on every red run is real.
   This proves the address, the user, the password and the certificate. The deploy key and the storage repository are tried in the rehearsal.
4. Read the log as a stranger would: it must show no address, no project reference and no repository name.
5. **Copy to the PC.**

       FAYLO_BACKUP_REMOTE=https://github.com/<storage repository>.git node scripts/backup/pull.mjs

   **Check:** "Copied 0, removed 0 expired. Newest backup: none." The warning after it, "no backup from the last two days", is right: there is none yet.
6. **Switch the backup off** until the rehearsal: delete the variable `BACKUP_ENABLED`. Otherwise you get a failure email every night.

Stop here. Leave `RELEASE_ENABLED` unset.

**Next: the [rehearsal](rehearsal.md) (#250).** It uses the steps above in another order; if you have not begun, start there. It loads synthetic data. After that the same backup run turns green, and the copy command fetches a file, into a folder of the rehearsal's own. Then come the restore test, the first real release, and signing in. Only after the rehearsal does real data move (#251).

## The same steps for another Supabase project

The project of this guide is used for the rehearsal and deleted afterwards. The real one is made the same way, and so is a new one after an emergency.

These stay as they are: the storage repository, both GitHub environments, the backup key, the deploy key, the Vercel project with its address, and the Google client.

**After an emergency restore** the new project exists and already holds your data: leave out points 2 and 3 and do not load data again. You still need the certificate and "Enforce SSL" from step 4, point 5.

1. Delete the repository variables `BACKUP_ENABLED` and `RELEASE_ENABLED`, so that nothing runs with half of the new settings.
2. **Only once: after the rehearsal and before any real data is online. Never after an emergency, and never once Faylo holds real data, because then these are your real backups:** in the storage repository delete every branch that starts with `backup/`. The branch `main` stays. On the PC: `rm -r ~/faylo-rehearsal ~/faylo-rehearsal-backups`.
3. Step 4: the new project, with a new database password. The free plan allows two active projects: delete the rehearsal's projects first.
4. Step 6: in the same Google client, replace the redirect address by the one with the new project reference. If the client secret is not at hand: Google, Add secret; delete the old one after the first sign-in.
5. Step 7, all of it. A new project starts with Supabase's own settings.
6. Step 8: the two values that start with `NEXT_PUBLIC_SUPABASE_`. The next release builds them in.
7. In `~/faylo-setup` run `git pull` (or make the copy again, step 0). Then steps 10, 11 and 12. They overwrite every old value. Step 11 needs a new Vercel token; delete the old one.
8. **Check:** in GitHub, Settings, Environments, all four `..._DB_...` secrets and variables of `backup`, and all ten entries of `production`, show today's date.

What comes next:

- **After the rehearsal:** load the real data (#251). Only then set `BACKUP_ENABLED` to `true` and run the backup by hand: this time it must be green. Set `RELEASE_ENABLED` to `true` before the first release.
- **After an emergency restore:** the data is in. Go back to "Restore" in [backup and restore](backup-and-restore.md), step 6: first the release, then the backup.

About 50 minutes.

## Every setting

| Name | Where | What it is | If somebody else has it | Replace |
|---|---|---|---|---|
| `BACKUP_DB_HOST` | GitHub `backup`, secret | address of the database | nothing by itself | step 10 |
| `BACKUP_DB_USER` | `backup`, secret | the read-only user | nothing by itself | step 10 |
| `BACKUP_DB_PASSWORD` | `backup`, secret | its password | can **read** all your data, cannot change it | step 10, at once |
| `BACKUP_DB_CA_CERT` | `backup`, variable | certificate of Supabase | nothing, it is public | step 10 |
| `BACKUP_STORAGE_REPOSITORY` | `backup`, secret | name of the storage repository | nothing by itself | step 9 |
| `BACKUP_STORAGE_DEPLOY_KEY` | `backup`, secret | write access to the storage repository | can delete backups; cannot read them. The copies on the PC survive | step 9, then delete the old key there |
| `RELEASE_DB_HOST` | GitHub `production`, secret | address of the database | nothing by itself | step 10 |
| `RELEASE_DB_USER` | `production`, secret | the main user | nothing by itself | step 10 |
| `RELEASE_DB_PASSWORD` | `production`, secret | the database password | can **read, change and delete everything** | Supabase, reset the password at once, then step 10 |
| `RELEASE_DB_CA_CERT` | `production`, variable | certificate of Supabase | nothing, it is public | step 10 |
| `RELEASE_SUPABASE_URL` | `production`, secret | address of the project | nothing, the app shows it | step 11 |
| `RELEASE_SUPABASE_PUBLISHABLE_KEY` | `production`, secret | public key of the data API | nothing, the database refuses strangers | Supabase, API Keys; then steps 8 and 11 |
| `RELEASE_APP_URL` | `production`, secret | address of the app | nothing | step 11 |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | `production`, secrets | ids of the team and the project | nothing by themselves | step 11 |
| `VERCEL_TOKEN` | `production`, secret, 90 days | may put versions online in this one project | can replace the app by a false one, which could read and change your data when you next open Faylo | do not open Faylo; delete it in Vercel at once, then step 11, then a release |
| `BACKUP_ENABLED` | repository variable | `true` switches the nightly backup on | | |
| `RELEASE_ENABLED` | repository variable | `true` allows a real release. Set in the rehearsal | | |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `APP_URL`, `SUPABASE_OWNER_USER_ID` | Vercel, Production, Config | step 8 | nothing by themselves | step 8, then a release |
| private backup key | password manager and offline copy | opens every backup | can read every backup they can reach | [Change the key](backup-and-restore.md#change-the-key) |
| Google client secret | Supabase only | proves Supabase to Google | could pretend to be Faylo's sign-in | Google, Add secret; Supabase; then disable the old one |

The addresses and ids are stored as secrets because GitHub hides secrets in the public log and prints variables. All of them belong to an environment. None may be a repository secret: any branch could read it.

To renew only the Vercel token: make it as in step 11, then `gh secret set VERCEL_TOKEN --env production --repo tonydev02/faylo` and paste it at the hidden prompt. Delete the old token in Vercel.

## Before you close the password manager

- [ ] Private backup key, one line that starts with `AGE-SECRET-KEY-PQ-1`
- [ ] A note where the offline copy is
- [ ] Database password, with the name of its project
- [ ] Recovery codes of GitHub, Google, Supabase and Vercel
- [ ] A note: "Deploy key and Vercel token are only in GitHub. Replace them, do not search for them"
- [ ] A note with the name of the storage repository
- [ ] Calendar: Vercel token every 80 days; private key check every three months ([how](backup-and-restore.md))

## Undo everything

In this order. Points 2 to 9 cannot be taken back.

1. If the project holds real data: run the backup by hand, copy it to the PC (step 13, point 5) and open it with the private key ([how](backup-and-restore.md)). Go on only when it lists four files.
2. GitHub, repository variables: delete `RELEASE_ENABLED` and `BACKUP_ENABLED`.
3. Vercel: delete the token, then the project.
4. Storage repository: delete the deploy key.
5. GitHub: delete the environments `production` and `backup`. Their secrets go with them.
6. Supabase: Settings, General, Delete project.
7. Google: delete the client "Faylo hosted".
8. Delete the storage repository, only if you want no backup any more.
9. Take the public key out of `recipient.txt` by a pull request. Keep the private key as long as any backup file exists, also on the PC in `~/faylo-backups`.
10. Delete `~/faylo-setup` and `~/faylo-tools`.

Your Faylo on the PC is not touched by any of this.
