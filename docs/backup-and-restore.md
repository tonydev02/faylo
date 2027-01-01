# Backup and restore

Every night a GitHub workflow (`.github/workflows/backup.yml`) copies the hosted database, encrypts the copy and stores it in a private repository. Only the owner's private key can open it.

## What is in a backup

- Everything Faylo stores: the `public` and `private` schemas with their rules and grants, and the migration history.
- The owner's sign-in: the rows of `auth.users` and `auth.identities`. The user id and the Google sign-in keep working after a restore.
- A list of row counts and fingerprints, and the SQL that made them, used to check a restore. It is inside the encrypted file.
- While some main tables are still empty: `empty-tables.txt`, the names of those tables, next to the encrypted file and not encrypted. It holds no entry and no count.

Not in a backup: active sessions (sign in again), Supabase's own schemas, project settings (Google sign-in, allowed addresses, sign-up off, exposed schemas), API keys, and the backup role.

At most one day of entries can be lost. Backups are kept for 30 days; the newest seven are kept whatever their age. Each backup is one branch `backup/<UTC time>` in the storage repository. GitHub may keep a deleted branch's file for a while; it stays encrypted.

## When a backup fails

GitHub sends a failure email. The message in the log says what to do and never holds details, because the log is public.

| Message | What to do |
|---|---|
| The database did not answer | Open the Supabase dashboard. If the project is paused, resume it, then run the workflow by hand |
| The database password was refused | Run `node scripts/setup/setup.mjs database` ([hosted setup](hosted-setup.md), step 10). It sets and stores a new one |
| The database answered, but it holds no Faylo data yet | The project is new and empty. Load data first (restore below) |
| Newer Postgres version | Update the pinned image in `scripts/backup/lib.mjs` |
| Main tables are missing or empty, or the dump is too small | A table is missing, or your sign-in, the approved owner or the migration history is gone. "Accept a smaller backup" does not help here. Do not enter anything. Check that the project is the right one, then ask for help |
| The backup is less than half the size of the last one | Do not ignore it. Look at the data in Faylo first. After a planned large deletion, run the workflow by hand with "accept a smaller backup" |
| A main table that held rows in the last backup is empty now | The most serious line here: entries may be gone. Do not run the backup again, and do not enter anything: one new row would silence this alarm. Open Faylo and look. The earlier backups are untouched. Only if you emptied the table yourself, run the workflow by hand with "accept a smaller backup" |
| age download does not match its checksum | Do not change the checksum. Check the age project's release page |
| The storage repository refused the key | Make a new deploy key (below) |
| The storage repository is full or the file is too large | Look at the size of the storage repository in its settings |
| recipient.txt holds no public key yet / must hold exactly one post-quantum key | Correct the file through a pull request |

"Accept a smaller backup" is the box "Accept a backup smaller than half of the last one" in the Run workflow window. It allows a smaller backup and also an emptied main table, for that one run. The backup it stores is what the next one is compared with. Good backups from before are removed after 30 days, so use it only when you know why.

Before your first entries the log says "still empty: 4 of 4 entry tables". That is right for a new Faylo. The number only goes down.

No email also needs attention: GitHub switches scheduled workflows off after 60 days without activity in a public repository. The copy script below reports when no backup is newer than two days. To switch the workflow on again: Actions, Nightly backup, Enable workflow.

## Copy the backups to the PC

    FAYLO_BACKUP_FOLDER=~/faylo-online-backups FAYLO_BACKUP_REMOTE=<address of the storage repository> node scripts/backup/pull.mjs

The files go to the folder named in `FAYLO_BACKUP_FOLDER`. Without it the command stops and copies nothing. Nothing is decrypted. Running it again copies only new files.

**The command removes its own copies when they are older than 30 days, except the newest seven.** It keeps a list of what it copied in the hidden file `.copied-by-faylo` in the same folder. A file that is not on that list always stays, for example a backup you made by hand. Do not change the list. Without it nothing is lost; the old copies only stay for ever.

The folder used to be called `~/faylo-rehearsal-backups`. If you have one, rename it: `mv -T ~/faylo-rehearsal-backups ~/faylo-online-backups`. Delete nothing. If the command says "Directory not empty", nothing was changed: leave both folders as they are.

To copy every day at 12:30 while WSL is running, first run `git pull` in the folder of the code: an older version of the command could remove other backups. Then add this line with `crontab -e`; the full path of `node` comes from `which node`:

    30 12 * * * cd <folder of the code> && FAYLO_BACKUP_FOLDER=~/faylo-online-backups FAYLO_BACKUP_REMOTE=<address> <path of node> scripts/backup/pull.mjs >> ~/faylo-copy.log 2>&1

Cron writes the warning to the log file, where nobody sees it. Add `tail -n 1 ~/faylo-copy.log` to `~/.zshrc`, so each new terminal shows the last result.

## Restore

A restore needs an **empty** database, a backup file, and the private key. It never changes a database that holds data. It also refuses the app's own local database on a PC, even an empty one.

You need this repository, Docker running, Node.js, a backup file, and the private key. If the PC is lost: clone this public repository, sign in to GitHub, and run the copy script above; it fetches every stored backup. Use a file you copied before the trouble began. Encryption does not prove who made a file.

1. Create a new Supabase project in the same region. Do not apply migrations: the backup holds them. Leave automatic RLS off. The backup brings its own rules.
2. Install age: `scripts/backup/install-age.sh ~/faylo-tools`.
3. **The key file, `~/faylo-key.txt`.** It takes your private key from the password manager, and nothing else. It lies outside the code folder, and only you can read it. Run this first. It waits and shows nothing:

       (umask 077; rm -f ~/faylo-key.txt; trap 'stty echo 2>/dev/null' EXIT; stty -echo 2>/dev/null; grep -Ex 'AGE-SECRET-KEY-PQ-1[0-9A-Z]{58}' > ~/faylo-key.txt)

   Only now copy the key, paste it here and press Enter. The screen stays empty, on purpose. Then press Ctrl-D. If the command line does not come back, press Ctrl-D once more. Once the command line is back, do not paste again. Then empty the clipboard history (Windows key + V, Clear all).

   **Check:** this answers yes or no and never shows the key:

       grep -Eqx 'AGE-SECRET-KEY-PQ-1[0-9A-Z]{58}' ~/faylo-key.txt && echo "KEY: yes" || echo "KEY: no"

   You should see `KEY: yes`: the file holds one line that starts with `AGE-SECRET-KEY-PQ-1` and has the right length. `KEY: no`: something else was pasted, or a part is missing. Nothing is harmed. Do this point again; it replaces the file. Go on only after `KEY: yes`. If you ever see the key itself on the screen, stop and tell the assistant only "the key was shown", never the key.
4. **The certificate file, `~/restore-certificate.crt`.** It takes the certificate of the new project, which is not a secret. Download it from Database Settings, SSL Configuration, and copy the file; there is nothing to paste:

       cp "/mnt/c/Users/<your Windows name>/Downloads/<certificate file>" ~/restore-certificate.crt

   Only if your browser runs on another computer: open the downloaded file there in a text editor and copy all of it. Run `cat > ~/restore-certificate.crt` here, paste, press Enter, then Ctrl-D.

   **Check:**

       grep -q '^-----BEGIN CERTIFICATE-----' ~/restore-certificate.crt && echo "CERTIFICATE: yes" || echo "CERTIFICATE: no"

   You should see `CERTIFICATE: yes`: the first line of the file is `-----BEGIN CERTIFICATE-----`. `CERTIFICATE: no`: the file holds something else. If that can be your key, first run `shred -u ~/restore-certificate.crt` and `clear`. Then do this point again. Nothing in Supabase was touched.
5. Enter the new project's connection. Use the **session pooler** address (port 5432) from the Connect panel and the user `postgres.<project reference>`. The password is typed once here and never saved:

       export AGE_BIN=~/faylo-tools/age RESTORE_DB_HOST=<host> RESTORE_DB_USER=<user>
       export RESTORE_DB_CA_CERT="$(cat ~/restore-certificate.crt)"
       read -rs RESTORE_DB_PASSWORD && export RESTORE_DB_PASSWORD

6. Restore, naming the same project reference in `--target`:

       node scripts/backup/restore.mjs --backup ~/faylo-online-backups/<file>.tar.age --identity ~/faylo-key.txt --target <project reference>

   Good endings:

   - "All row counts and fingerprints are equal."
   - Only if the new project runs a newer Postgres version: the script first refuses and names `--allow-newer-postgres`. Run it again with that option added. "Rows and rights are equal", followed by a list to check by hand, is then a good ending. Keep the list and have it checked before you rely on the project.

   "The backup could not be decrypted": nothing was changed. If the check in step 3 did not say `KEY: yes`, the key file held something else: do step 3 again, then this step. If it said yes, it is the wrong key or a damaged file: try the offline copy of the key, then another backup file.

   Any other ending: do not use the new project. After "differs", or when a new try says "not empty", delete the new project you made in step 1, never the one that holds your Faylo, and start again with step 1. During [go live](go-live.md), step 2, delete nothing and report. If it stops with an unknown reason, run it again with `FAYLO_SHOW_DETAILS=1` in front. That output can show your data: do not paste it anywhere.
7. Set up the new project with the list "The same steps for another Supabase project" in the [setup guide](hosted-setup.md). Read its paragraph "After an emergency restore" first: the project exists and holds your data, so make no other project and load nothing again. Come back here after the last point of that list. The helper commands `database` and `release` named there make the backup user and replace all GitHub settings; do not do that by hand as well. Change the two `NEXT_PUBLIC_SUPABASE_` settings in Vercel yourself. The owner id stays the same. Then set the repository variable `RELEASE_ENABLED` to `true` and start a release with **Only after restoring a backup** ticked: only a release gives the app the new address. Then set `BACKUP_ENABLED` to `true` and run the backup workflow by hand.
8. Sign in to Faylo and compare the balances with what you know.
9. Delete the key file (`shred -u ~/faylo-key.txt`) and close the terminal.

Check the key every three months and after every change of the key. Save the key as in step 3, run `~/faylo-tools/age -d -i ~/faylo-key.txt ~/faylo-online-backups/<newest file> | tar -t`, which must list four files, and delete the key file as in step 9. Do a full restore into a throwaway project before going live and once a year. GitHub cannot notice a wrong key; only this check can.

## The private key

- It is one line that starts with `AGE-SECRET-KEY-PQ-1`. Keep it in the password manager and on paper or a USB stick in another place. Never in GitHub, a chat or an email.
- **If it is lost, every backup made for it is unreadable, forever.** Nobody can recover it. While the live database still works, nothing else is lost: make a new key at once and run a backup.
- If someone else has it, they can read every backup they can reach. Make a new key and check that a new backup opens with it. Then delete the old branches in the storage repository and the old files in `~/faylo-online-backups`. Leave `~/faylo-backups` alone. Copies that someone already took stay readable.

### Change the key

1. `~/faylo-tools/age-keygen -o ~/faylo-key-new.txt`. Store the private line in both places.
2. Replace the line in `scripts/backup/recipient.txt` through a pull request, with the public key (`~/faylo-tools/age-keygen -y ~/faylo-key-new.txt`).
3. Run the workflow by hand, copy the backup to the PC, and check that the new key opens it: `~/faylo-tools/age -d -i ~/faylo-key-new.txt <file> | tar -t` lists four files.
4. Delete the key files. Keep the old key in the password manager and on paper as long as any backup made for it exists, also on the PC. Backups you made by hand, and copies that are not on the list of the copy command, never go away by themselves.

### Change the deploy key

The deploy key has no end date. If it was removed or may be known to others: make a new pair (`ssh-keygen -t ed25519 -N "" -f ~/faylo-deploy`), add the public file to the storage repository with write access, replace the secret `BACKUP_STORAGE_DEPLOY_KEY`, run the workflow by hand, remove the old key from the repository, and delete both files.
