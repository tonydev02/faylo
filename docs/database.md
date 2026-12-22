# Faylo database foundation

This schema implements the financial tables and RPCs for account balance projection and transaction entry/reporting. It is a PostgreSQL/Supabase database foundation, not a hosted deployment.

## Schema

| Table | Purpose and lifecycle |
|---|---|
| `user_preferences` | One row per approved Auth user; default base currency `JPY`, timezone `Asia/Tokyo`. |
| `accounts` | Bank, cash, and investment balance-tracked accounts. The opening amount and inclusive `opening_as_of` date are immutable. Currency and account kind are also immutable; archive instead of deleting a referenced account. Credit cards are not accounts. |
| `payment_methods` | Cash, debit, credit-card, bank-transfer, and other payment methods. A credit card cannot link to an account. Method type and linked account are immutable; archive instead of deleting a referenced method. |
| `categories` | Income or expense categories with an optional same-owner, same-kind parent. Kind and parent are immutable; archive instead of deleting a referenced category. |
| `category_budgets` | Owner-scoped monthly JPY limits for exact expense categories; same-owner/category-kind FK, whole-yen validation, unique owner/month/category key, RLS, and update timestamp. |
| `transactions` | Immutable economic events with a per-owner idempotency key; `occurred_at` is the economic effective instant and `occurred_on` its local booking/reporting date. |
| `account_entries` | Immutable, signed balance movements. The composite foreign keys bind each entry to the same owner's transaction and to the account's currency. `recorded_at` is persistence time, not event time; entries are written only by `post_transaction`. |
| `transaction_corrections` | Immutable owner-scoped audit linkage from a voided original transaction to its posted replacement, including the correction reason. |
| `fx_rate_cache` | Owner-scoped cache of exact Frankfurter v2 observations and provider provenance for requested currency pairs/dates. |
| `transaction_reporting_fx_snapshots` | Owner-scoped, append-only JPY reporting conversions and manual revision audit for transactions. |
| `fx_rate_refresh_claims` | Owner-scoped daily claim per foreign currency taken before a Frankfurter refresh, so the Estimated net worth rate is requested at most once per currency per owner-local day (R1.2, #68). Read-only to clients; written by `claim_daily_fx_rate_refresh`. |

Every user-owned row references `auth.users`. Composite `(user_id, id)` foreign keys prevent cross-owner account, category, payment-method, transaction, and entry references. Foreign keys restrict deletion of referenced financial records; no cascade can silently erase a posted event.

### Event semantics

- Account movements are dated inclusively: `occurred_on >= accounts.opening_as_of`. The opening date is interpreted in the configured user timezone.
- The RPC accepts `p_occurred_on` and optional `p_occurred_at`. The user's timezone (default `Asia/Tokyo`) determines the local date. If the timestamp is omitted, it is local midnight on `p_occurred_on`; if supplied, it must fall on that date in the configured timezone. Send explicit timestamps with a timezone offset. Date-only events on the same day share the midnight fallback and have no finer ordering; provide an exact time when ordering against a same-day valuation matters.
- Balance-as-of queries include only `posted` transactions with `occurred_on >= opening_as_of` and `occurred_at <= as_of`; the as-of value is an instant (normally the current time for the current balance). Future-effective posted events are excluded until their effective time. Never use `recorded_at` or transaction `created_at` as economic time.
- Investment valuation balances (#107, built): select the latest valuation with `valued_on` on or before the owner-local date of `as_of`, then add posted account entries with `transaction.occurred_on > valued_on AND transaction.occurred_on <= as_of-local-date AND transaction.occurred_at <= as_of`. Entries on the valuation date are already part of the absolute value. See the investment valuations section below.
- Income requires one positive entry when assigned. Expenses paid by cash/debit or another assigned method require one matching negative entry. An intentionally unassigned income/expense is represented by a null payment method and no entries; it still counts in income/expense reports and must be surfaced for reconciliation. A no-entry event cannot predate the earliest account opening date.
- A credit-card expense requires a credit-card payment method and has no account entry. It remains an expense, not a liability balance.
- A `card_settlement` requires an active credit-card payment method owned by the caller, one negative bank/cash entry, and no category. Its exact amount and currency must match the funded account entry. The account balance reflects it from its payment date; it is excluded from income and expense totals.
- A transfer has exactly two entries, one positive and one negative, on distinct accounts. Same-currency legs must net to zero; cross-currency legs retain the actual debit and credit amounts independently. Transfers are not income or expenses.
- A balance adjustment has exactly one entry, a signed amount, and a non-empty reason. It is excluded from income/expense reports.
- Investment accounts participate in transfers and account movements. Expenses and card settlements cannot debit an investment account. Manual valuation snapshots are outside this issue.

## Exact monetary representation

Amounts use PostgreSQL `numeric` in **major currency units**, not binary floating point and not a rounded `numeric(p,s)` column. For example, USD `12.34` is stored as `12.34`, while JPY `1234` and VND `1234` are whole units. The database rejects non-finite values and values not exactly representable at the currency's fractional scale; it does not round an over-precise input.

The immutable scale helper uses 0 fraction digits for JPY/VND and other standard zero-digit currencies, 2 for USD and standard two-digit currencies, 3 for standard three-digit currencies, and 4 for CLF/UYW. Other uppercase three-letter codes default to two digits. The schema checks code shape, not membership in a live ISO currency registry; add an explicit scale rule when enabling a code with a nonstandard exponent.

`post_transaction` accepts all amounts as decimal **strings** (`p_amount` text and entry JSON `amount` strings). JSON numeric values and exponent notation are rejected. Application code must pass strings through the Supabase client and must not parse, add, or multiply money using JavaScript `number`. FX rates are stored as exact PostgreSQL `numeric`; the application preserves provider decimal tokens and uses exact decimal arithmetic.

The table schema is not itself a precision-safe read contract. `public.account_balances_as_of(p_as_of)` returns opening amounts and computed balances as decimal text; all addition occurs in PostgreSQL. Never expose raw `numeric` as JSON numbers.

`public.transaction_totals(p_month_start)` preserves exact native-currency totals grouped by kind and currency and returns JPY reporting metadata: resolved JPY subtotal, resolved count, unresolved count, and included count. The JPY subtotal is partial when unresolved rows exist. Both native and JPY report counts use posted transactions with `occurred_at <= statement_timestamp()` and the same owner-local month. The output retains native currency rows and repeats the report-wide JPY metadata on each; callers aggregate that metadata once. An omitted month uses the current month in the owner's configured timezone.

### Dashboard and budget reporting

`public.monthly_dashboard_totals(p_month_start, p_month_count)` returns per-month native income/expense rows plus stored JPY snapshot totals and tracking metadata. The report uses the owner's local `occurred_on` month and the existing `occurred_at <= statement_timestamp()` economic cutoff; it includes only posted income/expense. It keeps valid transactions from before later account openings rather than suppressing all older months. Each month is marked `fully_tracked`, `partial_account_coverage`, or `insufficient_history`, including explicit empty rows; a zero-spending month is complete only when coverage is fully tracked. Historical changes are shown only for adjacent completed months with matching account-coverage signatures; month-to-date and differing-coverage periods are not compared.

`public.monthly_daily_cash_flow(p_month_start)` returns, per owner-local `occurred_on` day with activity, the posted income/expense count, the resolved JPY subtotal (absent when no conversion resolved), and resolved/unresolved counts. It uses the same inclusion rules as `monthly_dashboard_totals` and reports no day after the economic cutoff, so the current month stops at today; future months are rejected. The Dashboard Cash flow card builds running totals from these rows and never draws an unresolved day as zero.

`public.monthly_category_spending(p_month_start)` groups posted expenses by their exact assigned category and native currency and exposes the resolved/unresolved JPY snapshot counts and any `category_budgets.limit_jpy`. Budgets cover directly assigned transactions only; descendants are not silently included, and parent rows do not roll up children. These category rows are not re-summed for overall spending. If any included conversion is unresolved, the application omits a definitive progress percentage and remaining budget rather than treating it as zero.

- `public.list_transactions(...)` returns bounded, owner-scoped income, expense, card-settlement, own-account-transfer, and balance-adjustment history. Movement events include exact signed per-account decimal strings, account names, native currencies, recording times, source, and adjustment/void audit fields. Income/expense rows include their current JPY reporting snapshot and revision history. Transfers and adjustments have no category and are excluded from `transaction_totals`; cross-currency transfers retain actual sent and received amounts without an inferred exchange rate. Search covers merchant, note, category, payment method, account names, adjustment reason, and void reason. Date filters use the stored owner-local `occurred_on` date.

### Reporting period resolver (#100)

`private.resolve_reporting_period(p_user_id, p_period_key)` returns `start_on` and `end_on` (inclusive) for a period key, the first calendar day of the month the period is named after; `private.reporting_period_key_for_date(p_user_id, p_local_date)` returns the period key that contains a local date. Both are invoker-rights, `SET search_path = ''`, granted to `authenticated` only, and raise SQLSTATE 22023 on NULL arguments or (for the resolver) a non-first-day key. The owner argument selects the start day stored in `user_preferences.period_start_day` (#101, migration `20261220000100`). The resolver refuses any owner id other than `auth.uid()` (SQLSTATE 42501), so a foreign id cannot silently read the defaults.

`public.reporting_periods(p_count integer DEFAULT 12)` (#101) returns the owner's most recent periods as `(period_key, start_on, end_on)`, newest first and ending with the current period; `p_count` is 1 to 24. The Dashboard picker uses it.

`public.save_reporting_period_start_day(p_user_id, p_period_start_day)` (#101 review) is the Settings save: an invoker-rights upsert of `user_preferences.period_start_day` that creates the preference row (with the table defaults for currency and time zone) when the owner has none. It refuses an id other than `auth.uid()` (SQLSTATE 42501) and a day outside 1 to 28 (SQLSTATE 22023), returns the saved day, and is granted to `authenticated` only.

`public.reporting_period(p_period_key date DEFAULT NULL)` returns one row `(period_key, start_on, end_on)` for the owner. It uses the same owner check as the reports (SQLSTATE 42501). A NULL key resolves the current period in the owner's configured timezone (default `Asia/Tokyo`); a non-first-day key or a future period is refused with SQLSTATE 22023.

`transaction_totals`, `monthly_dashboard_totals`, `monthly_daily_cash_flow` and `monthly_category_spending` get their period bounds from the resolver and their current-period checks from the companion function. Their signatures, return shapes, inclusion rules (posted income/expense, owner-local `occurred_on`, `occurred_at <= statement_timestamp()`) and error messages are unchanged. `monthly_dashboard_totals` attributes each transaction to its period key through the companion function. Budgets still match `category_budgets.month_start` against the period key, which is unchanged. The business-day shift (#102) is applied by the same resolver: the bounds come from `private.reporting_period_bounds(period_key, start_day, shift)` and the key lookup from `private.reporting_period_key_for_settings(start_day, shift, local_date)`, so the reports and the companion function agree for every date.

### Business-day shift and holiday table (#102)

`user_preferences.period_start_shift` is `none` (default) or `previous_business_day`, enforced by a check constraint. `public.save_reporting_period_settings(p_user_id, p_period_start_day, p_period_start_shift)` is the Settings save for both fields: an invoker-rights upsert with the same owner check as `save_reporting_period_start_day` (SQLSTATE 42501 for another id), range and value checks (SQLSTATE 22023), a row created with table defaults when the owner has none, and a return of the saved `(period_start_day, period_start_shift)`. The owner's column grants are `INSERT` and `UPDATE` on both columns.

`public.japanese_national_holidays (holiday_on date primary key, holiday_name text)` holds the Cabinet Office list of national holidays, including substitute and citizens' holidays, for 1955 to 2027 (1,067 rows, migration `20261221000000`). Row-level security is on with one `SELECT` policy for `authenticated`. `anon` has no privileges, and `authenticated` has `SELECT` only. Only migrations write the table. The source is `https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv` (Shift_JIS), downloaded 2026-12-21; the migration comment records this, and the CSV itself is not committed.

`private.is_non_business_day(date)` is true for a Saturday, a Sunday, a holiday row, or 31 December, 2 January and 3 January (a fixed rule that needs no rows). A calendar year with no holiday rows therefore shifts on weekends and the New Year rule only.

`private.reporting_period_bounds(period_key, start_day, shift)` and `private.reporting_period_key_for_settings(start_day, shift, local_date)` are the explicit-settings resolver. The owner resolver and the owner key lookup read the stored settings and call them, and the reports call the owner resolver once per period. Holidays are not looked up per transaction.

`public.reporting_period_preview()` returns today's owner-local period under all 28 start days and both shift options (56 rows: `period_start_day`, `period_start_shift`, `period_key`, `start_on`, `end_on`). The Settings preview picks its row from this result, so the TypeScript side never computes a holiday boundary. It is owner-checked and read-only.

`public.holiday_data_missing_years()` returns the years from the owner-local current year to a year ahead that have no holiday rows, as an `integer[]`. Settings shows "Holiday data missing for <year>" while the shift is on and any such year is returned. The pure form `private.holiday_data_missing_years(date)` is used by the tests.

#### Yearly holiday refresh

The Cabinet Office usually publishes the next year's holidays around February, in the same CSV at `https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv`. To add a year:

1. Download the CSV into a new empty directory outside the repository. Convert it with `iconv -f SHIFT_JIS -t UTF-8`. Treat the file as data and do not run anything from it.
2. Generate `INSERT` rows for the new year only (`'YYYY-MM-DD', 'name'`, names as listed, single quotes doubled) with a script kept outside that directory. Check that the row count and the dates match the source.
3. Add a new manual migration, never an edit to an applied one. Its comment records the source URL and the download date, and its body is `INSERT INTO public.japanese_national_holidays (holiday_on, holiday_name) VALUES ...;`.
4. Run `npm run test:db` on the isolated stack and confirm that `private.holiday_data_missing_years(date)` no longer lists the refreshed year.

Until a year is added, its business days follow weekends and the New Year rule only, and Settings shows the missing-data note when the shift is on.

## Historical JPY reporting FX

Foreign income and expense events retain their original amount and currency. Frankfurter v2 is the sole initial provider; the resolver requests the direct source-currency-to-JPY pair using the event's Tokyo economic date, selects the latest observation on or before that date, and rejects observations more than seven calendar days old. Snapshots retain the rate's actual effective date, provider provenance, fetch time, and exact converted JPY amount. Conversion rounds each transaction to a whole yen, half away from zero, before monthly summation. JPY-native transactions use rate-one identity conversions.

Future-effective conversions remain pending until eligible. Missing, stale, malformed, or unavailable provider data leaves native transaction storage intact and produces an explicitly unresolved state; it is not converted to ¥0 or replaced with today's rate. A manual revision requires an explanation and effective date, is appended to immutable snapshot history, and is serialized/idempotent per transaction. Automatic resolution cannot supersede the latest manual revision.

Opening a transaction detail is read-only for reporting FX (#94): it calls `suggestTransactionReportingFx`, which reads the rate cache and, on a miss, the Frankfurter lookup, and writes nothing. The suggestion covers a missing snapshot, an `unresolved` snapshot, and a `pending_future` snapshot whose Tokyo economic date has arrived; a stored `unavailable` snapshot is shown without a lookup. The owner's **Use this rate** action calls `confirmTransactionReportingFxSuggestion`, which re-runs the same lookup and appends an automatic revision only when the rate and rate date still equal the shown values. The app never overwrites a resolved snapshot through this action; the database itself does not block an automatic revision over a resolved snapshot (it only protects the latest manual revision). Create and edit still resolve and save through the existing resolver. When `FAYLO_FX_PROVIDER_REFRESH=disabled` (browser runs and review captures), the live lookup fails without a request. Suggestions on open may reuse a live lookup made within the last 10 minutes, held in server memory only; nothing is written for it. Try again, Try lookup again, the confirm re-check, create and edit always look up fresh. There is no scheduled worker or hosted FX job.

The FX cache and snapshot history are owner-scoped under forced RLS. Authenticated users can read only their own records; writes and revision logic go through owner-checked RPCs. JPY reporting is presentation/reporting data only: account balances, transfers, and investment values remain in their native currencies in the ledger; the Dashboard total is the only JPY view of balances.


### Estimated net worth FX (R1.2, #68; called Tracked Assets before #106)

The Dashboard's Estimated net worth total uses one latest daily rate per foreign currency. It is separate from the transaction snapshot resolver. On each Dashboard load the app reads the newest cached rate per currency (`get_latest_reporting_fx_rates`). A cache entry fetched on the owner's local day is used as is. Otherwise `claim_daily_fx_rate_refresh` takes that day's claim for the currency. The claim is owner-scoped under RLS and must be within one day of the database date. Only a successful claim sends one Frankfurter request, with a single attempt and no retry, and `record_fx_rate_observations` stores its seven-day window. Each Dashboard render makes this one rate read, over the net-worth currencies and every investment currency, so Estimated net worth and an investment gain's yen reference (#109) share one rate. The Accounts pages read the cached rate without refreshing (`refresh: false`): they never claim or call the provider, and show the rate the Dashboard last stored.

The refresh shares a 1.5-second budget and runs alongside the other Dashboard queries. A failed, timed-out or unclaimed refresh falls back to the last cached rate, and the card shows that rate's date. A rate more than seven calendar days before today in the owner's timezone is still used and marked stale. Only a missing rate excludes an amount. This differs from the transaction snapshot rule, which rejects a quote more than seven days old.

Browser runs and review captures set `FAYLO_FX_PROVIDER_REFRESH=disabled`, so they read cached rates only and never call Frankfurter.
`FAYLO_FX_PROVIDER_REFRESH=disabled` is for tests only. If it is set in production, create and edit record unresolved conversions, because the live Frankfurter lookup is off.

## Account balance projection

`public.account_balances_as_of(p_as_of)` is an authenticated, invoker-rights read function. It checks the approved owner and queries with that session’s RLS. It returns active and archived accounts, `opening_balance` as exact decimal text, and computed `balance` as nullable exact decimal text; callers do not provide a user ID. Its default as-of instant is the database statement time.

On or after midnight at the start of `opening_as_of` in the user’s configured timezone, the balance is the immutable opening snapshot plus account entries whose parent transaction is currently `posted` (not voided), whose `occurred_on >= opening_as_of`, and whose economic `occurred_at <= p_as_of`. Before that instant, `balance` is `NULL`, not the opening snapshot. PostgreSQL performs the exact `numeric` sum. `recorded_at` is not used. Opening dates are date-only and inclusive; future-effective entries are excluded until their effective instant.

Account onboarding inserts one account row only. It does not create a transaction or an income/expense event. The server uses the authenticated session and the existing owner-scoped RLS grants; active accounts can change only `name` and `include_in_assets`, or transition to archived. The account kind, currency, opening amount, and opening date remain immutable. The current schema permits signed opening balances; this issue adds no nonnegative restriction. Archived accounts remain readable but are immutable after the one-way archive transition, including to direct owner updates.

The owner may delete an active or archived account only when `account_entries` has no rows for it and `payment_methods` has no matching `linked_account_id`. The server-side preflight counts every entry, including entries whose transaction is voided. The final owner-scoped `DELETE` matches the exact name the user confirmed, so a rename between confirmation and deletion leaves the account intact and requests fresh confirmation. The delete also relies on existing `ON DELETE RESTRICT` foreign keys as the final defense against dependencies added after the preflight; a foreign-key violation is returned as a blocked deletion, not retried or bypassed. Future account references must keep restrictive foreign keys and should be added to the preflight if they need a specific user-facing blocker. Deleting an unused archived account performs no update, so the archived-account update guard remains unchanged. No schema migration is required.

Investment accounts are not listed in the balance above as values. Their ledger balance is the opening snapshot plus eligible posted account entries; their value is the typed valuation described in the investment valuations section below (#107).

The dashboard's **Current Estimated net worth** aggregate uses the latest available account projections for active bank/cash accounts marked for inclusion, grouped by native currency and independent of the selected reporting month. Account-level as-of timestamps are retained for the current total. Past daily balances for the Tracked Assets line are reconstructed separately (R1.2, #70; see below) and never change this total. Investment account ledgers are separate from this total and are not market valuations. Account balances are never summed across currencies without an approved conversion design. Valued, included investment accounts are added at the latest daily rate (#108; see [Investment net worth line](#investment-net-worth-line-108-built)). Gold accounts are built (#110).

### Estimated net worth line (R1.2, #70; called Tracked Assets before #106)

`public.tracked_asset_daily_balances(p_start_date, p_end_date)` is an authenticated, invoker-rights function (`SET search_path = ''`, owner check as elsewhere, execute granted to `authenticated` only). It returns one row per included bank or cash account (active, `include_in_assets`, not investment) for each owner-local day from `max(p_start_date, opening_as_of)` through `p_end_date`. The window is at most 90 days, and it must not start after it ends or end after the owner's local today (`user_preferences.timezone`, default `Asia/Tokyo`); a request outside those bounds is refused. Columns: account ID, account kind, currency, `opening_as_of`, `opening_balance` (the immutable snapshot, exact text), `balance_date`, and `balance` (exact decimal text).

Each day's balance uses the `account_balances_as_of` rules: the opening snapshot plus posted entries with `occurred_on >= opening_as_of`, `occurred_on <= balance_date`, and economic `occurred_at` at or before the statement time. Voided transactions, archived accounts, investment accounts, and accounts not marked for inclusion are omitted, as in the current total. The last day equals the current projection, and a movement dated after today never appears. The function computes each balance as the opening snapshot, plus movements before the window, plus a running sum of daily movements inside it. It does not sum the entries again for every account and day.

The application (`src/lib/tracked-assets/balance-line.ts`) converts each day at the latest daily rate per currency, rounding each account to whole yen before summing, the same rule as the total. Only a valid, non-JPY foreign rate is used, and JPY is always the identity rate. Every point is labelled "at today's rates". One 90-day call serves the 7D, 30D and 90D views, and each window is sliced from the same daily totals. An account whose currency has no rate is left out of every day, so the exclusion matches the total, and the chart states the excluded currencies.

The line starts on the first day an included account has a balance in the window, and never plots a zero day before any account was opened. A window with no such day shows no line.

The change over a window is `end − start − (opening value of each account that joined in (start, end])`. An account's joining value is its converted opening snapshot, not its balance at the end of the opening day. A same-day funding transfer from an existing account therefore nets to zero: the existing account falls and the new account rises by the same amount, so neither is growth. Later movement in a joined account counts as growth. The percentage is over the starting total, is shown to two decimals, and is absent when the starting total is zero. An "Account added" marker is drawn on each opening date inside (start, end]. Accounts opened on the starting day are already in the starting total and get no marker. Two accounts opened on the same day share one marker.

Browser and review runs use the same RPC with the cached FX rates only (`FAYLO_FX_PROVIDER_REFRESH=disabled`).

## Investment valuations (#107, built)

- `investment_valuations`: owner-scoped under forced RLS, investment accounts only. Columns: `id`, `user_id`, `account_id`, `currency_code` (matches the account through a composite FK), `valued_on` (owner-local date), `value_amount` (exact `numeric`, in the account's currency scale, non-negative), optional `note`, timestamps. One valuation per account and local date (`investment_valuations_one_per_account_day`). A trigger rejects a valuation on a non-investment account and rejects changes to its identity. Clients have SELECT only; there is no direct insert, update or delete grant.
- `accounts.invested_so_far` (exact `numeric`) and `accounts.invested_so_far_on` (`date`): set together, investment accounts only, non-negative and in the account's currency scale. They are set through `record_investment_valuation` with the first value, and corrected later through `set_investment_invested_so_far` (#109).
- RPCs (`SECURITY DEFINER`, `SET search_path = ''`, owner check through `private.is_faylo_owner()`, executable by `authenticated` only):
  - `public.record_investment_valuation(p_account_id, p_valued_on, p_value, p_invested_so_far, p_invested_so_far_on, p_note)` returns the new valuation ID. It refuses archived accounts, non-investment accounts, dates after the owner's local today and dates before the account's opening date. `p_invested_so_far_on` defaults to `p_valued_on`.
  - `public.update_investment_valuation(p_valuation_id, p_valued_on, p_value, p_note)` returns the valuation ID. Same date and status rules. A NULL `p_note` keeps the stored note. When the date changes and `invested_so_far_on` equals the old date, `invested_so_far_on` moves to the new date in the same transaction; a different `invested_so_far_on` stays.
  - `public.delete_investment_valuation(p_valuation_id)` returns nothing. Refuses archived accounts. It leaves `invested_so_far` and `invested_so_far_on` unchanged, even when the deleted value had the same date.
  - `public.set_investment_invested_so_far(p_account_id, p_invested_so_far, p_invested_so_far_on)` (#109) sets or corrects the cost base of an active investment account. It is `SECURITY DEFINER` with the owner check (42501 `database owner authorization required`), refuses another owner's account (P0002), non-investment and archived accounts (22023), a missing amount or date, a date after the owner's local today, and a negative amount or one outside the currency's precision (22023). Executable by `authenticated` only.
  - `public.investment_account_costs(p_as_of)` (#109) is invoker-rights, with the owner check (42501). It returns one row per investment account, active and archived: `account_id`, `invested_so_far` (text), `cost` (text, NULL when invested so far is unknown) and `as_of`. The cost is `private.investment_cost_base(p_user_id, p_as_of)`, invoker-rights and executable by `authenticated` only: invested so far plus posted transfers dated after the invested-so-far date and at or before `p_as_of`. `investment_account_costs` is executable by `authenticated` only. Migration: `supabase/migrations/20261222010000_investment_invested_so_far_setting.sql`.
  - `public.investment_account_values(p_as_of)` is invoker-rights and returns one row per investment account, active and archived: `valued_on`, `value_amount`, `transfers_since` and `balance` (value plus later posted entries), plus the owner-local `local_today` used for the 30-day staleness rule. `value_amount`, `transfers_since` and `balance` are NULL before the first valuation; contributions and the opening snapshot never provide a value.
- Staleness is computed in the app from `local_today`: more than 30 days since the latest valuation is stale, exactly 30 days is current.
- The Estimated net worth total and line include valued, included, active investment accounts (#108, see the next section).

## Investment net worth line (#108, built)

- `private.investment_values_on(p_user_id, p_day, p_as_of)` is the one formula for an investment account's value on a day. It lives in the private schema, is invoker-rights and is executable by `authenticated` only. It returns the latest valuation on or before `p_day` plus posted entries dated after that valuation's date, no later than `p_day` and at or before `p_as_of`. Entries on the valuation's own date are already in the valuation. `investment_account_values` calls it with the owner-local date of `p_as_of`, so the current value, the card total and the line share one formula (migration `supabase/migrations/20261222000000_investment_net_worth.sql`).
- `public.investment_account_daily_balances(p_start_date, p_end_date)` is invoker-rights, with the same window rules as `tracked_asset_daily_balances` (at most 90 days, not after the owner's local today). It returns one row per included, active investment account per owner-local day from its first valuation: `account_id`, `currency_code`, `joined_on` and `joining_balance` (the first valuation, which joins the line), `balance_date` and `balance` (exact text). A day before the first valuation has no row. Contributions never provide a row.
- The app reads it beside the bank and cash RPC (`loadNetWorthDailyBalances`). The line is not shown if either read fails. If the investment values cannot be read, the total is not shown either, so no total silently leaves investments out.
- Pure rules: `src/lib/tracked-assets/conversion.ts` (totals, shares, allocation, the notes list), `net-worth-accounts.ts` (joins the account setup with the value read) and `balance-line.ts` (the line, with an investment's first valuation as its joining value and later movements counted as growth). Tests: `tests/net-worth-investments.test.mjs`, `supabase/tests/investment_net_worth_test.sql`.

## Gold accounts (#110)

Gold is built: a `gold` account type (JPY only), owner-scoped grams entries, the gold value in the shared investment read, and gold in the Estimated net worth total and line. Gain and cost are not built (#111).

- Migrations: `20261223000000_gold_account_kind.sql` adds the enum value on its own (PostgreSQL cannot use a new enum value in the transaction that adds it); `20261223000100_gold_entries.sql` adds the `accounts_gold_is_jpy` check, `gold_entries`, its guard, oversell and touch triggers, the input helper and the RPCs; `20261223000200_gold_net_worth.sql` extends the shared formula and the current and daily reads.
- `gold_entries`: owner-scoped under forced RLS, read-only for clients. `kind` is `starting`, `buy`, `sell` or `price`; `occurred_on` (not after the owner's local today); `grams` (exact decimal, greater than zero, at most three decimal places; starting, buy and sell); `price_per_gram` (whole yen above zero; price); `total_paid` (whole yen, zero or more; starting and buy, optional). One starting holding and one price update per account per local date. There is no purity column: the purity is part of the account name.
- RPCs (`authenticated` only, owner-checked): `record_gold_entry(account, kind, occurred_on, grams, price_per_gram, total_paid)`, `update_gold_entry(entry, occurred_on, grams, price_per_gram, total_paid)` (the kind stays as stored; a blank total paid clears it) and `delete_gold_entry(entry)`. Archived and non-gold accounts are refused.
- Oversell: the AFTER row trigger `private.assert_gold_holdings` re-reads the whole account after every insert, update or delete and refuses (SQLSTATE 22023) when the grams held at the end of any local date would be negative. Entries on one date are judged together. Editing or deleting an earlier entry is therefore checked from its date on. The app repeats the same check before it sends a change.
- Starting holding first (decision B, #110; migration `20261223000400_gold_starting_holding_first.sql`): every buy, sell and price update must be dated on or after the starting holding, and an account with other entries must keep one. `private.assert_gold_starting_first` (AFTER row trigger) enforces this after every insert, update and delete, so an edit or move that breaks it is refused (SQLSTATE 22023). `delete_gold_entry` refuses deleting the starting holding while other entries exist. An account with no other entries can delete its starting holding.
- Value: `private.investment_values_on` values each gold account as the grams held on the day (starting and buys, minus sells, dated on or before it) times the latest price per gram dated on or before it, rounded to whole yen with ties away from zero (PostgreSQL `round` on `numeric`, the same rule as the Estimated net worth conversion). No price yet means no row, so no value. Transfers never enter the gold value. Its `valued_on` is the price update's date, so staleness (more than 30 days, price updates only) uses the same rule as investments.
- Reads: `investment_account_values` lists gold accounts beside investments and returns `account_kind` (the return type changed, so the function was dropped and recreated with its grants). `investment_account_daily_balances` includes gold: a gold account joins the line on its first price date, with its value that day as the joining balance. `gold_account_summaries(day)` (#110 review items 4 to 6, migration `20261223000300_gold_account_summaries.sql`) returns one owner-scoped row per gold account: the grams held on the day and the entry count. The Accounts list and the Dashboard read it, so neither loads every entry to show grams or whether an account has entries. A failed or missing summary row, or a failed investment read, leaves the Accounts row at "— / Value unavailable", never "no price yet" or "no entries yet" (#110 review M1). The Accounts inspector's entries are read by RLS-limited table selects for the selected account only.
- pgTAP: `supabase/tests/gold_accounts_test.sql` covers forced RLS, the table and RPC grants, anonymous and non-owner refusal, JPY-only accounts, the refusals (kind, archived, future date, precision, totals, duplicate starting and price, oversell on create, edit and delete), the sample 50 g + 20 g − 10 g at ¥14,850 = ¥891,000, no value without a price, a transfer into gold leaving the value unchanged, and the daily line stepping on price, buy and sell days (a sell inside the window steps it) but not on a transfer. Also covered: a non-owner's update and delete get SQLSTATE 42501, an entry id of another owner's account is not found by the owner's update or delete (P0002), and the summary read is owner-only and reports grams and entries per account. Starting-holding-first assertions (decision B): a buy with no starting holding, a buy, a price update and an edited entry dated before the starting holding, moving the starting holding after an existing entry, deleting it while other entries exist, and deleting it when it is alone. It runs on CI and on the isolated stack.

## Atomic posting, idempotency, and voiding

Clients can read `transactions` and `account_entries`, but cannot insert, update, or delete them directly. The authenticated owner calls `public.post_transaction(...)`; the security-definer RPC validates the caller, event/category/payment-method compatibility, account ownership/currency/opening date, and entry count/sign, then inserts the event and all entries in one PostgreSQL statement/transaction. Any constraint or entry error rolls the entire call back.

The caller supplies a UUID `p_idempotency_key` and must reuse it for retries of the same logical operation. A repeated key with the same normalized event fields, exact `occurred_at`, and exact account legs returns the original transaction ID without adding rows. Reusing a key with different contents—including a different effective timestamp—raises a unique-violation error. A retry after voiding returns the original voided event; it never resurrects it.

Posted events and entries are append-only. `public.void_transaction(id, reason)` permits one `posted` → `voided` transition, records `voided_at`, `voided_by`, and a mandatory reason, and retains the original transaction and entries for audit. A second void fails. `public.correct_transaction(...)` corrects a manual income or expense by atomically voiding it and posting a replacement under a new caller-supplied idempotency key, then preserving the original/replacement link and reason in immutable audit history. A failed replacement rolls the void back. Reusing the key with the same original, reason, and exact replacement payload returns the existing replacement; mismatched retries fail before another void. Standalone voids remain available when no replacement is wanted.

## Database authorization

All user-owned tables have RLS enabled and forced, with policies requiring both `auth.uid() = user_id` and membership in `private.owner_allowlist`. The allowlist has a singleton key, an Auth-user foreign key, no grants to `anon` or `authenticated`, and lives in the `private` schema. The local API schema list exposes `public`, `storage`, and `graphql_public`, not `private`.

This is stricter than `auth.uid() = user_id`: a different authenticated Google user cannot read records or create a Faylo row with their own UUID. Table grants are also explicit; anonymous users have no table access. Posting, voiding, and correction RPCs are executable only by `authenticated` and re-check the allowlisted session inside each function. These security-definer RPCs pin an empty `search_path` and schema-qualify referenced objects. Transaction list and totals RPCs use invoker rights and the same owner check with RLS-backed reads.

The database owner UUID and the server-side `SUPABASE_OWNER_USER_ID` must be the same value. Provisioning is deny-first:

1. Apply the reviewed migrations to the intended Faylo project while the allowlist is empty. All financial access remains denied.
2. Complete the Issue #2 Google sign-in bootstrap once. In Supabase Dashboard → Authentication → Users, copy the approved user's Supabase **User UID**. Do not use email or client metadata.
3. Configure that UUID as the server-only `SUPABASE_OWNER_USER_ID` using the existing authentication setup, then use the trusted Supabase SQL Editor as the project database administrator to provision the database allowlist:

   ```sql
   INSERT INTO private.owner_allowlist (singleton, owner_user_id)
   SELECT true, id
   FROM auth.users
   WHERE id = '<approved-owner-uuid>'::uuid
   RETURNING owner_user_id;
   ```

   Confirm exactly one row is returned and that its UUID matches the server configuration. This placeholder is not an actual Faylo owner ID. The authenticated browser role cannot select or modify the allowlist. Owner changes are a privileged operational decision because the allowlisted identity can access the existing records.
4. Confirm anonymous access and a second authenticated test account remain denied. Disable additional sign-ups as described in `docs/authentication.md` when appropriate.

Account pages and Server Actions use the user's authenticated server-side Supabase session; the browser never accesses Supabase directly. Database RLS remains active for these requests. Never put a `service_role`/secret key in browser or normal server request paths; it is unnecessary here and bypass-capable roles are outside this RLS boundary.

## Migrations and tests

Install the Supabase CLI and Docker using the official Supabase local-development instructions. From the repository root:

```bash
npx --yes supabase@2.122.1 start
npx --yes supabase@2.122.1 db reset --local  # destructive to the local Supabase database only
npm run test:db                              # pgTAP integration tests
npm run test:db:upgrade                 # local-only upgrade test with synthetic pre-Issue #8 transactions
npx playwright install chromium             # once per local browser environment
npm run test:browser                         # browser suite with synthetic local data
SAVE_BROWSER_SCREENSHOTS=1 npm run test:browser -- --grep "Issue 8" # Issue 8 resolved/pending/incomplete desktop and mobile screenshots
npx --yes supabase@2.122.1 stop --no-backup
```

`supabase db reset --local` rebuilds the database from versioned migrations and is the clean-database migration check. Never add `--linked` to a local reset command. `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build` cover application checks. GitHub Actions also runs local Supabase/PostgreSQL integration and the browser suite on pull requests.

`npm run test:db:upgrade` deliberately rebuilds only the local database to the last pre-Issue #8 migration, inserts synthetic historical/current/future transactions, applies the FX migration, and runs pgTAP assertions against the pre-existing rows. It then restores a clean current local schema; it never targets a linked or hosted project.

The browser setup accepts loopback Supabase URLs only. Each invocation creates a unique synthetic Auth user, updates the local owner allowlist, and writes its session to ignored test artifacts; it does not reset or delete local database state. The service-role key is confined to that local test fixture, while app routes and financial changes use the user's authenticated session. Existing transaction browser flows exercise the UI; the Issue 8 FX regression seeds synthetic rows through authenticated local RPCs, applies manual revisions in the UI, and captures desktop/mobile reporting states. Do not run it against hosted Faylo.

### Test target guard and isolated test stack

Before any write, `npm run test:db`, `npm run test:db:upgrade`, and `npm run test:browser` ask the Supabase target whether it is disposable: the API must be loopback and every Auth user must have an `@local.test` email. The default local project `faylo` holds the owner's real account, so these commands refuse it and print the detected project and the expected target. Nothing is written when the guard refuses. `npm run test:target` runs the same check read-only and exits non-zero when the target is refused. Fresh CI stacks pass, so the CI commands are unchanged. The browser setup also saves `private.owner_allowlist` before the run and restores it afterwards, including when the run fails. The snapshot lives in the ignored `.faylo-test-state/` folder keyed by project id; if a run is killed, the next run on the same project restores it first. A refused target writes nothing.

To run the destructive tests safely, use the isolated stack. It is a separate project (`faylo-test`) with its own containers and ports 56320–56329, so the default local stack and its data are untouched:

```bash
npm run test:stack:start                      # copies supabase/ to .supabase-isolated/ (ignored) and starts faylo-test
npm run test:stack:reset                      # rebuilds the isolated database from migrations
FAYLO_SUPABASE_WORKDIR=.supabase-isolated npm run test:db
FAYLO_SUPABASE_WORKDIR=.supabase-isolated npm run test:browser
npm run test:stack:stop                       # stops faylo-test only and removes its volumes
```

The browser runner and the review capture set `FAYLO_FX_PROVIDER_REFRESH=disabled`, so the Dashboard's Estimated net worth total uses cached rates only and never calls Frankfurter during tests; the review scenario's seeded rates supply the captured rates.

The isolated commands refuse any workdir whose `supabase/config.toml` is not `faylo-test`. Do not add `FAYLO_SUPABASE_WORKDIR` to CI, and do not use `--linked` with any of these commands.

### Review captures (`npm run review:capture`)

This command builds a synthetic review scenario that mirrors the Dashboard mockup, then captures the Dashboard next to the mockup at 1440×900 and 390×844 for side-by-side review. It is for review only and is not part of CI.

```bash
npm run test:stack:start                       # once: start the isolated faylo-test stack
FAYLO_MOCKUP_PATH=/path/to/Faylo-Polished.html npm run review:capture
```

- It runs the target guard against the isolated workdir first and refuses unless the project is `faylo-test` with only `@local.test` Auth users. It then resets only that database from migrations (`test:stack:reset`), re-runs the guard, and seeds through the app's own tables and RPCs as a synthetic owner (`review-scenario@local.test`).
- The scenario covers two completed months plus month-to-date activity, relative to today in Asia/Tokyo. Accounts: a JPY bank account (Everyday, Savings), JPY, USD and VND cash accounts (Wallet, Travel wallet, Hanoi cash), an investment ledger with a contribution transfer, and one excluded cash account (Old wallet, JPY) that is shown outside tracked assets. It has five expense categories with three budgets near or below their limits, one card settlement, and one USD transaction with no eligible rate.
- Rate cache: the owner's FX rate cache is seeded with deterministic synthetic latest rates dated today (USD to JPY 150.25, VND to JPY 0.0059). They are written through `record_transaction_reporting_fx_snapshot` on two seed transactions that are then voided, so they never count in reporting. Later captures therefore never call the live provider. Stale and missing cache cases are not covered here.
- Known intentional deviation from the mockup: Housing is ¥138,000, not the ¥132,000 shown in the mockup's donut, because the mockup's own budget row says ¥138,000 spent against a ¥140,000 limit. Expenses therefore show ¥569,460 and income spent about 134%, against the mockup's ¥563,460 and 132.6%.
- It starts `next dev` on port 3115 against the isolated stack and stops that process group afterwards. It refuses to start if 3115 already answers.
- `FAYLO_MOCKUP_PATH` points at the local-only mockup, which is read in place and never copied into the repository. If the variable is unset or the file is missing, the command warns and captures the app only.
- Output goes to the gitignored `artifacts/review-captures/`: `app-dashboard-<size>-viewport.png`, `app-dashboard-<size>-full.png`, `app-dashboard-<size>-figures.txt`, and the matching `mockup-<size>-*.png`, plus `next-dev.log`.
- The isolated stack is left running between runs so the next run is quick. Stop it with `npm run test:stack:stop`.

Issue #9 browser regressions cover authenticated budgets, month coverage, transaction-summary invariants, current Estimated net worth remaining current during historical navigation, the separate investment ledger label, and 390px mobile layout. Cash flow browser regressions (#66) use synthetic stored-snapshot fixtures. They assert the month income and expense totals, the daily running-total table, the unresolved-day and incomplete-total labels, the keyboard-inspectable chart group, and the 390px fit, with desktop and mobile screenshots. No live financial data is used.

The test suite verifies provider-response parsing, transaction posting, and FX snapshot storage separately; it does not exercise the complete `post_transaction` → automatic resolver → Frankfurter HTTP lookup → snapshot persistence path. Deterministic end-to-end coverage would require provider transport injection or external HTTP interception in the Next.js server test process, so this issue records the gap rather than adding test-only networking infrastructure.

The pgTAP suite uses only synthetic Auth identities and financial values inside a rolled-back transaction. It covers RLS for owner, non-owner, and anonymous roles; cross-owner FKs; exact JPY/VND/USD values and text-returning balances; before/on/after opening-date boundaries in the configured timezone; posted, voided, corrected, and future-effective account entries; account creation, rename, asset inclusion, archive, deletion of unused active and archived accounts, and rejection of deletion with linked methods or posted/voided entries; owner-only deletion and foreign-key protection when a dependency appears after preflight; retry conflicts, payment-method/account mismatch, archived accounts and methods, category/payment semantics; cash/debit, credit-card, and unassigned posting; cross-month card purchases and settlements, exact-once account debits, card-settlement history, required active owner-owned credit-card methods, rejection of missing/archived/non-credit-card/foreign-owner methods and currency mismatches, voided settlement balance restoration without spending changes; same- and cross-currency transfers, atomic rollback on a failed transfer leg, investment-account movements, signed reasoned adjustments, transfer/adjustment history and audit search, voided balance reversal, correction rollback/audit/idempotency; native-currency monthly totals, filtered transaction history, standalone voiding, and authorization. Tracked Assets line pgTAP assertions (R1.2, #70) cover the daily reconstruction against the current projection on its last day, opening-date boundaries and the opening snapshot, voided entries through the posted status filter, a movement dated today (included) and one dated two days ahead (excluded), archived, excluded-from-assets and investment accounts, exact decimal text, window validation including refusal past the owner's today, anonymous and non-owner refusal, and owner isolation. Tracked Assets FX pgTAP assertions (R1.2, #68) cover the once-per-day claim, RLS and owner isolation on `fx_rate_refresh_claims`, exact seven-day window validation, positive rates, JPY and malformed-code rejection, latest-rate selection and anonymous or non-owner refusal. Investment gain pgTAP assertions (#109, `supabase/tests/investment_gain_test.sql`) cover the invested-so-far setter's owner, archived, kind, date and precision refusals, the cost read's posted-transfer rule (transfers in and out, the invested date, voided entries, the as-of instant, balance adjustments), the null cost, the as-of echo, and the owner and other-user refusals. Issue 8 FX pgTAP assertions cover exact JPY rounding, owner isolation, actual effective dates, stale/future rejection, cache/snapshot idempotency, manual revision audit and precedence, unchanged native amounts, and future-event exclusion from today's JPY subtotal and unresolved count.

## Safe hosted deployment process

No migration in Issue 8 has been applied to the hosted Faylo project. Do not run a remote migration without explicit owner approval. When approved:

1. Confirm the target project reference and environment, check the current migration history/schema, and create and verify a recoverable database backup (including a tested restore or point-in-time recovery plan). Do not rely on a local reset as a hosted backup.
2. Review the exact migration diff and any project-specific objects/privileges with the owner. Issue #3 creates the financial schema and private owner allowlist; Issue #4 adds the owner-checked invoker-rights account balance projection, opening-date effectiveness, and an archived-account immutability guard; Issue #5 adds correction audit linkage and RPCs for correction, transaction history, and native-currency monthly totals; Issue #6 extends transaction history to include card settlements without changing expense totals; Issue #7 adds transfer and balance-adjustment movements plus audit-aware history, without changing `post_transaction` or report semantics; Issue #8 adds owner-scoped historical FX cache/snapshots, audit RPCs, and JPY reporting metadata without changing native transaction amounts or account balances. These migrations do not seed real owner data or alter existing financial rows.
3. Authenticate the Supabase CLI with an approved operator credential, link only the Faylo project (`supabase link --project-ref <project-ref>`), and review `supabase migration list --linked`. Do not copy credentials into the repository or client environment.
4. With approval, apply the pending migrations using `supabase db push --linked` during a controlled change window. Stop on any unexpected migration-history or schema difference; do not use repair/reset commands to force deployment.
5. Provision the allowlist as above, verify owner and non-owner RLS through the API, inspect the resulting schema/migration history, and record the deployment and backup reference. If any step fails, stop and use the verified restore plan; do not improvise a destructive rollback against financial data.

The hosted project was not linked, queried, or changed for Issues #3–#8. The account-balance, transaction-experience, card-settlement-history, own-account-movement-history, and historical FX reporting migrations are not deployed.

The Issue #9 dashboard/budget migration has not been applied to hosted Faylo. The #100 reporting-period resolver migration (`20261220000000`), the #101 start-day migration (`20261220000100`) and the #102 business-day shift migration (`20261221000000`, which also loads the holiday table) have not been applied to hosted Faylo either.

## Known limitations and future integration points

- Historical transaction JPY reference reporting and the Issue #9 dashboard/budget schema are implemented locally. Account balances and cross-currency transfers are not converted to JPY in the account ledger. Investment valuations are converted to JPY only in the Estimated net worth view, at the latest daily rate (#108). Scheduled items, tracked liabilities, and Telegram integration remain deferred; investment valuations are built (#107) and counted in the Estimated net worth total and line (#108), and gold entries are built (#110). Transfers retain actual native legs but do not record an executed FX rate.
- Category hierarchy changes and account opening baselines are immutable through ordinary client grants. Use a new category/account or explicit adjustment rather than rewriting financial history.
- Unassigned income/expenses have no balance movement and appear in history marked for reconciliation. Credit-card expenses are distinguished from unassigned expenses and have no tracked card liability or bank movement.
- The currency scale mapping is a static ISO-style exponent map with a two-digit default, not a currency registry. Unknown codes with zero/three/four digits need an explicit mapping before use.
- The schema provides exact-text account balances, native-currency transaction totals, and historical transaction JPY reporting, but no JPY conversion for account/investment balances or historical `updated_by` log for preference/configuration edits. Posted financial events and their voids/correction links are auditable; broader data export/backup workflows remain future work.
- Faylo permits owner-initiated deletion of active or archived accounts only when no account entries (posted or voided) and no linked payment methods exist. Current account references use `ON DELETE RESTRICT`; future account references must retain restrictive foreign keys. Auth user deletion remains restricted while Faylo rows exist, and broader data-retention workflows remain administrator-managed.

## Official references

- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) — RLS defaults, policy behavior, private helper functions.
- [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys) — publishable keys versus secret/service-role bypass-capable keys.
- [Supabase local CLI config](https://supabase.com/docs/guides/local-development/cli/config) — local project configuration and exposed API schemas.
- [Supabase database testing and pgTAP](https://supabase.com/docs/guides/local-development/testing/overview) and [RLS testing](https://supabase.com/docs/guides/database/postgres/testing-row-level-security) — local migration/test workflow and role/JWT test setup.
- [Frankfurter API v2](https://www.frankfurter.dev/) — historical exchange-rate endpoint and provider metadata.
- [PostgreSQL Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) — table privileges and RLS interaction.
- [PostgreSQL `CREATE FUNCTION`](https://www.postgresql.org/docs/current/sql-createfunction.html) — `SECURITY DEFINER` and safe `search_path` handling.
- [PostgreSQL Numeric Types](https://www.postgresql.org/docs/current/datatype-numeric.html) — exact decimal versus inexact floating-point values.
- [PostgreSQL Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html) — check, unique, and foreign-key behavior.
- [PostgreSQL Transactions](https://www.postgresql.org/docs/current/tutorial-transactions.html) — all-or-nothing transaction semantics.
