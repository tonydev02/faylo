# Security notes

Faylo has one owner and holds private financial data. This page lists what protects it, and the risks the owner has accepted. Reviewed on 2026-12-28 (#246).

## What protects the data

- **Only the owner gets in.** Every private page, action and address asks Supabase who the user is and compares the id with the approved one. A missing or wrong setting means no access. See [authentication](authentication.md).
- **The database checks again.** Row level security and an owner check in each function refuse everybody else, even with the public key. A test reads the database catalogue, so a new table without protection fails CI.
- **Only the `public` schema is reachable** through the data API.
- **Security headers.** The Content Security Policy allows Faylo's own scripts only, no framing by other sites, and no connection from the browser to another address. Search engines are told not to list the site.
- **Limits on entries**, checked on the server: merchant 200 characters, notes 4,000, names 120, reasons 500, amounts 18 digits before the decimal point.
- **Messages say little.** In production the login page never names a missing setting; the server log does. A database message is shown only when it is one of Faylo's own sentences.
- **CI** runs actions pinned to a commit, with a read-only token and no secrets. `main` takes changes only through a pull request with all checks passed. Secret scanning and push protection are on.
- Backups are encrypted to a key that only the owner holds, made by a role that can only read, and stored in a private repository. See [backup and restore](backup-and-restore.md). Switched on during the hosted setup (#249).
- **Releases** start only by the owner's hand, from `main`. Every release checks the protections above on the real database, that sign-ups are off, and that a stranger is refused. Its secrets reach only the step that needs them. See [release](release.md).
- **The built app is tested in a browser** on every pull request: no page may break the Content Security Policy (#253).

## Accepted risks

| Risk | Why it is accepted | Decided |
|---|---|---|
| Heavy unwanted traffic can make the site slow or use up a free plan. It cannot read data. | Paid protection is not worth its cost for one user. | Owner, 2026-12-28 |
| The source code is public. | It holds no secrets and no real data. | Owner, 2026-12-28 |
| Inline styles are allowed by the policy; inline scripts are not. | The interface sets sizes and colours with style attributes. | #246 |
| Any signed-in user can read the list of Japanese national holidays. | It is public government data. | #246 |
| After sign-out, an access token that was copied before stays valid until it expires. | The token is in a cookie that scripts cannot read. For a lost device, end the sessions in the Supabase dashboard. | #246 |
| The length limits are checked by the app, not by the database. | Only the owner can write, and every write goes through the app. | #246 |
| A script that Faylo's own code creates while running is allowed by the policy. | Next.js loads its parts this way. Faylo never builds a script from entered text. | #246 |

## Still to do before real data goes online

- Hosted settings: follow [hosted setup](hosted-setup.md), then the [rehearsal](rehearsal.md) (#250).

## Reporting a problem

Use GitHub's private vulnerability reporting for this repository if it is offered. Do not put private data in an issue.
