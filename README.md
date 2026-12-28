# Faylo

Faylo is a mobile-first personal finance workspace. Product behavior is defined by [Requirements v0.2](docs/requirements.md) and [Data model v0.2](docs/data-model.md).

## Local setup

Requirements: Node.js 24 and npm 11 or later. The repository includes an `.nvmrc` for Node 24.

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The app connects to Supabase for approved-owner authentication, accounts, and transaction history. Configure local credentials in `.env.local` and follow the [authentication guide](docs/authentication.md); apply migrations and run database checks as described in [database documentation](docs/database.md). To update a database that holds your own data, follow [Updating the owner's local database](docs/database.md#updating-the-owners-local-database). Do not point local commands at the hosted Faylo project.

## Reviewing on other devices (Tailscale)

To open the dev server through a tailnet hostname, such as `your-machine.your-tailnet.ts.net`, on a phone or another laptop, set `FAYLO_ALLOWED_DEV_ORIGINS` in `.env.local` to that hostname, then restart `npm run dev`. Use the hostname only: no `https://`, port, or path. Separate several hostnames with commas; `*` and `**` wildcards work as described in the [Next.js allowedDevOrigins reference](https://nextjs.org/docs/app/api-reference/config/next-config-js/allowedDevOrigins). Without it, Next blocks the dev assets and hot-reload socket for that hostname, so the page renders but its controls do not respond. Leave the variable unset on localhost.

This setting affects `next dev` only. Day-to-day review runs `next dev` with hot reload. Production builds (`npm run build && npm start`) are reserved for release validation and milestone acceptance testing.

## Checks

```bash
npm test
npm run lint
npm run typecheck
npm run build
FAYLO_SUPABASE_WORKDIR=.supabase-isolated npm run test:db
FAYLO_SUPABASE_WORKDIR=.supabase-isolated npm run test:browser
FAYLO_SUPABASE_WORKDIR=.supabase-isolated npm run test:browser:production
```

GitHub Actions runs the application, database, and browser suite checks for pull requests and pushes to `main`. The browser suite runs in six parallel shards. `tests/browser/shards.mjs` assigns every spec file to exactly one shard automatically, balanced by the seconds per file in `tests/browser/shard-durations.json` (a new spec needs no edit; a spec missing from that table gets the median duration), and the `PostgreSQL and RLS integration` check fails if that assignment breaks. That check passes only when the database job and all six browser shards pass. Refresh the durations table from a green CI run when suite timings change a lot. The database job also runs a short browser smoke test against a production build (#253).

`npm run test:db`, `npm run test:db:upgrade`, and `npm run test:browser` run only on the isolated test stack and stop before contacting any other, so they never touch the default local `faylo` project. To run them against an isolated, disposable stack, see [database documentation](docs/database.md#test-target-guard-and-isolated-test-stack).

## Configuration

Copy `.env.example` to `.env.local`, then follow the [Google OAuth and Supabase setup guide](docs/authentication.md). The template contains placeholders only; never commit `.env.local`, credentials, service-role keys, or real financial data.

The Supabase URL and publishable key are public project identifiers. `APP_URL` and `SUPABASE_OWNER_USER_ID` are read only by server code. No service-role key is required.

## Contribution workflow

Work only within the assigned GitHub issue. Create a dedicated feature branch, submit a scoped pull request that references the issue, and do not merge without owner approval. Treat the product requirements and data model as authoritative; ask the product owner before changing financial semantics or making deferred product decisions.

The approved visual identity is black-first: near-black canvas and chrome, neutral charcoal surfaces, off-white text, and restrained Forest/Accent highlights. See the [design system](docs/design-system.md); it is authoritative for visual direction.
