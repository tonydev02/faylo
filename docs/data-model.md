# Faylo — Initial Data Model v0.2

**Status:** Conceptual PostgreSQL schema for design review, with current database semantics noted where implemented. This model includes opening balances, payment-method-only credit cards, manual investment valuations, and reference FX overrides. R1.2 (#61) is implemented: the rules below describe its shipped behaviour, and `docs/database.md` describes the implemented database state. The #11 additions are built: investment valuations with invested-so-far (#107 to #109), gold accounts and gold entries (#110), gold cost and gain with average cost (#111), and the Estimated net worth total.

## 1. Modeling approach

- **Transactions** represent economic events; **account entries** represent balance movement in actual tracked bank/cash/investment accounts.
- Most cash/debit expenses have one account entry. **Credit-card expenses deliberately have no account entry** because a card is only a payment method in v1.
- Credit-card payments have a negative bank/cash account entry but are **not** categorized as expense, to avoid duplicate spending.
- Transfers have two balance movements (often different currencies); investment funding is a transfer.
- Opening balances and investment valuations are dated snapshots; adjustments record subsequent corrections, and an opening snapshot changes only through an audited correction (#285).
- Money is stored in currency-specific minor units or exact decimal format, not JS floating point. Use a precise decimal rate for FX and keep conversion provenance.

## 2. Entities and suggested fields

### Identity and configuration

**`user_preferences`**
- `user_id` PK/FK to Supabase Auth user
- `base_currency` default `JPY`
- `timezone` default `Asia/Tokyo`
- `period_start_day` smallint 1 to 28, default 1 (reporting period start, #101)
- `period_start_shift` text `none` or `previous_business_day`, default `none` (business-day shift, #102)
- `created_at`, `updated_at`

### Balance-tracked accounts (not credit cards)

**`accounts`**
- `id` UUID PK, `user_id` FK
- `name`
- `type`: `bank` | `cash` | `investment` | `gold` (`gold` built, #110; JPY only)
- `currency_code` (e.g. JPY/VND/USD)
- `opening_balance_minor` (or exact decimal in native units)
- `opening_as_of` date (the baseline from which transactions are tracked; no time-of-day). Corrected only through `public.correct_account_opening` (#285), which keeps the old and new values in `account_opening_corrections`; no direct write changes it.
- `include_in_assets` boolean default true (the **Include in net worth** setting)
- `icon` and `tint` nullable (#233): the owner's tile, from the same key lists as categories (`accounts_icon_known`, `accounts_tint_known`). NULL means automatic, from the type, the currency and the archived state (`src/lib/accounts/tile.ts`); each falls back on its own. A save that did not touch them does not write them.
- Investment accounts only (built, #107): nullable `invested_so_far` (exact decimal) and `invested_so_far_on`; optional, set with the first valuation, or later with **Add invested so far** (the gain link under a value) or **Change invested so far** (account settings), both opening the invested-so-far form in the account drawer (#109). Blank means no gain is shown.
- `status`: `active` | `archived`
- `created_at`, `updated_at`

**`account_opening_corrections`** (#285)
- `id` UUID PK, `user_id` FK, `account_id` FK to `accounts` (same owner and currency)
- `currency_code`, `old_opening_balance` and `new_opening_balance` (exact decimal), `old_opening_as_of` and `new_opening_as_of` (dates)
- `reason` optional (at most 500 characters), `corrected_at`, and `written_in` (the database transaction that wrote the row)
- Append-only: updates and deletes are refused. A signed-in owner can read their own rows and nothing else; no client can write them. A referenced account cannot be deleted.

**`account_entries`** (formerly conceptual `ledger_entries`)
- `id` UUID PK, `user_id` FK
- `transaction_id` FK
- `account_id` FK to `accounts`
- `amount_minor` signed: positive in, negative out
- `currency_code` matching the account
- `recorded_at` server timestamp for persistence; use the parent transaction's `occurred_at` for economic ordering

**Balance boundary, all account types:** Before midnight at the start of `opening_as_of` in the user's configured timezone, the balance is unavailable; on and after that local instant, the opening snapshot becomes effective.

**Balance formula, bank/cash:** At an as-of instant on or after the opening boundary, `opening_balance + SUM(account_entries)` for posted transactions with `occurred_on >= opening_as_of` and `occurred_at <= as_of`.

**Balance formula, investment (built, #107; used for the line and total by #108):** Latest valuation on or before the local date of `as_of` (`valued_on`) + posted account entries dated on later local dates than `valued_on` and no later than `as_of`. Entries on the valuation date are already reflected in the absolute value. Before the first valuation the account has no value; contributions and `opening_balance` never provide one. Staleness, gain and the other rules are in [Investment valuations and gold](#investment-valuations-and-gold) below.

### Payment methods (no tracked credit-card balances)

**`payment_methods`**
- `id` UUID PK, `user_id` FK
- `name` (e.g. cash, debit card, credit card name)
- `type`: `cash` | `debit_card` | `credit_card` | `bank_transfer` | `other`
- `linked_account_id` nullable FK to `accounts` (used for immediately funded methods)
- `archived_at` nullable

For `credit_card`, `linked_account_id` is not treated as an automatic debit source; purchases don't reduce a bank account. Card payment amounts are reflected only when a separate `card_settlement` is recorded.

### Categories and financial events

**`categories`**
- `id` UUID PK, `user_id` FK
- `kind`: `income` | `expense`
- `name`, `parent_id` nullable self-FK
- `icon` nullable (#129, 172 keys: 162 from #198 and ten from #233): one key of the icon set (`src/lib/categories/icons.ts`, enforced by `categories_icon_known`). NULL means none is saved; the app then picks the icon from the current name, and the same name always gives the same icon. A neutral icon is used when no name rule matches.
- `tint` nullable (#198, picker #199): one of ten colour keys (`src/lib/categories/tints.ts`, enforced by `categories_tint_known`). NULL means the colour of the icon (the icon's fixed colour, neutral for the keys without one); a stored colour wins. A save that did not touch the colour does not write the column.
- `archived_at` nullable

**Two-layer categories (#198).** A category is either top level (`parent_id` NULL) or a subcategory of one top-level category of the same kind; there are no deeper levels.
- Hierarchy trigger `categories_enforce_hierarchy` (on insert and on `parent_id` change), SQLSTATE 23514, message `category_hierarchy_refused`, detail `{"reason": ...}`: `parent_is_a_subcategory` (the target is not top level), `subcategory_has_children` (a category with subcategories cannot itself get a parent), `parent_has_transactions` (a category with posted or voided transactions cannot become a parent), `parent_archived` (an archived parent takes no new subcategory). The parent row is locked `FOR UPDATE` by this trigger.
- Name uniqueness among active rows: top-level names per owner and kind, subcategory names per parent, compared ignoring capitals and surrounding spaces (decision 27 of #194). The stored name keeps the capitals typed. A clash is SQLSTATE 23505 from the unique index. The migration stops, without renaming anything, if existing data already clashes; the check query is in the pull request.
- `public.archive_category(p_category_id)` (invoker, owner-checked) archives a top-level category and its active subcategories in one call and returns how many subcategories it archived. A parent archive also cascades through `categories_archive_subcategories`.
- `public.create_parent_category(p_name, p_kind, p_icon, p_tint)` (invoker, owner-checked, migration `20261226000000`) inserts a top-level category and its `Other <Name>` subcategory in one transaction (decision 1 of #194) and returns both ids (`parent_id`, `other_subcategory_id`). The Other subcategory has the parent's kind and icon and a NULL tint, as set-up creates it. A name clash is SQLSTATE 23505 and nothing is created; icon and tint are checked by the table. The app calls it for a top-level create once setup is complete or the owner has a subcategory; before that, the plain insert stays.
- `public.move_subcategory(p_category_id, p_new_parent_id)` (definer, owner-checked) moves an active subcategory under another active top-level category of the same kind. Refusals SQLSTATE 23514 `category_move_refused` with detail `{"reason": ...}`: `not_a_subcategory`, `target_archived`, `kind_mismatch`, `target_is_subcategory`, `same_parent`, `parent_has_transactions`. A name clash under the new parent is 23505 `category_name_taken`. A move is checked against the current period before it is kept (decision 26): if the target parent's own budget would be below its subcategories' total (archived ones included), it is refused with `parent_budget_below_subcategory_budgets` (detail `minimum_jpy`, `subcategory_budgets_jpy`, `parent_budget_jpy`); if the top-level total in effect would exceed the monthly budget, with `category_budgets_exceed_monthly_budget` (detail `over_by_jpy`, `monthly_budget_jpy`, `category_budgets_jpy`). The move takes the period's lock first. A past period is not checked (decision 18). A move under an archived parent is refused with `target_archived`. After the current period, the defaults alone are checked at the next period (#190); no other later period is checked.
- Restoring an archived category (an `archived_at` back to NULL through the client grant) re-runs the same budget rules for the current period, under the period's lock, and is refused with the same messages if it breaks one (`categories_enforce_restored_budget_rules`). Restoring a category does not restore its subcategories. It is skipped during the setup, which checks its own totals. It also checks the defaults alone at the next period and, when the category's default comes back, every later period with a custom row (refusal default_budget_blocked_by_period) (#190). A category restored in a later period than the one it was archived in has no default from the month after the archive until the owner sets one; restored in the archive period, it keeps its default (#190, item 8 of the default-budget rules below).
- Transactions (#198, #227): once the owner has run the setup (a `category_setups` row exists), a transaction may not be filed under a top-level category. The refusal is SQLSTATE 23514, message `transaction_category_refused`, with detail `{"reason": "category_has_subcategories"}` when the category has active subcategories and `{"reason": "category_needs_subcategory"}` when it has none (trigger `transactions_enforce_category_rules`). Owners who have not run the setup are unaffected. Rows from before the rule are not changed or checked; they can be voided, and `correct_transaction` may keep the original's category when it has no active subcategories. The trigger recognises that one case by the transaction-local setting `faylo.correction_kept_category`, which only `correct_transaction` sets.
- Locking (#198 round 2): a subcategory insert, a move and the archive cascade lock the parent row `FOR UPDATE`; a transaction filed under a category locks it `FOR KEY SHARE`. The two conflict, so the checks cannot race each other.
- `public.set_up_categories(p_mapping jsonb)` (definer, owner-checked) is the one-time setup that maps the owner's existing categories to the starting set (#194 decision 20). It archives every existing category, creates the starting parents and subcategories with their mockup icons and tints, and then moves or merges each existing category. Every existing category, active or archived, must appear exactly once: otherwise 22023 `category_setup_mapping_incomplete` with detail `{"existing": N, "mapped": N}`. A second run is 23505 `categories_already_set_up`; a second call that runs at the same time waits on the owner's advisory lock and is then refused the same way. A setup run while any category default exists is refused with 23514 `category_setup_refused`, detail `{"reason": "default_budgets_exist"}` (#190), because a merged category's default would count twice. Its record is `public.category_setups` (one row per owner, `set_up_at`, `summary`; owner-only read). A merge re-points the transactions and budget rows of the merged category to the starting subcategory; a budget row for a period the target already budgets is folded into the target's row (the sum), and each fold is listed in the summary. Transactions are append-only, so the category of a posted transaction may change only inside this function for its owner: `private.guard_transaction_mutation` allows the bypass only when the transaction-local setting names the caller, the caller is the row's owner, and every column except `category_id` and `updated_at` is unchanged (voids and status changes are compared too). The owner runs it from /categories/setup (#202), which proposes a destination for each category (src/lib/categories/setup-mapping.ts). The starting set in src/lib/categories/starting-set.ts must match the function; a unit test compares them.

**`transactions`**
- `id` UUID PK, `user_id` FK
- `type`: `income` | `expense` | `transfer` | `card_settlement` | `balance_adjustment`
- `occurred_at` exact economic effective instant and `occurred_on` local booking/reporting date in the user's configured timezone. Date-only input maps to local midnight, not a supplied time of day; `created_at` is the actual transaction recording timestamp. When both `occurred_at` and `occurred_on` are supplied, the date must match the instant in that timezone.
- `amount_minor`, `currency_code` for original expense/income amount (nullable for multi-leg transfer)
- `category_id` nullable FK, only for income/expense
- `payment_method_id` nullable FK
- `merchant` nullable, `note` nullable
- `source`: `manual` | `telegram` | `import`
- `status`: `posted` | `voided`
- Historical reporting FX is stored in append-only transaction snapshots; it is not a mutable field on the immutable transaction.
- `created_at`, `updated_at`

**Validation semantics:**
- Income/expense from a funded method has one account entry (unless deliberately recorded as unassigned and surfaced for reconciliation).
- Credit-card expense requires `payment_method.type = credit_card` and normally has **no account entry**.
- `card_settlement` has one negative bank/cash entry, no category, and requires an active, owner-owned credit-card payment method.
- Transfer requires two account entries, one negative and one positive, matching each account's native currency; both legs retain exact actual amounts.
- `balance_adjustment` has one entry and a mandatory reason, excluded from spending/income reports.
- Never rely on global balance equality between the two foreign-currency transfer entries: amounts are in different units.

**`transaction_corrections`**
- `user_id` FK, `original_transaction_id` FK, `replacement_transaction_id` FK
- `reason`, `created_at`
- Each correction links one original to one distinct replacement, with at most one correction per original and one original per replacement.

Corrections preserve the original as a voided audit record and post a new replacement atomically. The immutable linkage and reason remain available for transaction history; corrections never rewrite the original event or entries.

### Historical transaction FX reporting

**`fx_rate_cache`**
- `id`, `user_id`, `base_currency`, `quote_currency` (initially `JPY`), exact positive `rate`, `provider_code` (`frankfurter` only), `effective_on`, covered request window, `fetched_at`, provider attribution metadata, `created_at`
- Unique owner/provider/currency-pair/effective-date key; owner-scoped RLS. Authenticated clients can read only their own cache; writes go through the owner-checked resolver RPC.

**`transaction_reporting_fx_snapshots`**
- `id`, `user_id`, `transaction_id`, per-transaction `revision`, `status`, exact `rate_to_jpy`, per-transaction rounded `converted_amount_jpy`
- `source_kind`, `provider_code`, provider attribution metadata, `requested_on`, actual `rate_effective_on`, `fetched_at`, manual `override_note`, unresolved `resolution_reason`
- Required idempotency key and request fingerprint, `created_at`
- Owner-scoped RLS, composite owner/transaction FK, unique revision and idempotency constraints, append-only trigger. The latest revision is the reporting value; history remains inspectable.

Only posted income/expense transactions receive reporting FX. Original transaction amount/currency and account entries never change. JPY-native events use an exact rate-one identity snapshot. For foreign currency, Frankfurter v2 is the sole initial provider; select the latest direct base-currency-to-JPY observation on or before the transaction's `occurred_on`, and reject a quote more than seven calendar days older. Preserve the quote's actual effective date. For transaction reporting, do not substitute a current rate or chain through another currency; the Estimated net worth total uses its own daily-rate rule (see Account balances below).

Future-effective foreign-currency events remain `pending_future` and do not trigger a lookup before their economic date begins in `Asia/Tokyo`. An eligible event with no observation in the seven-day window is `unavailable`; transient provider/storage errors remain retryable as `unresolved`. Neither state is zero. Manual overrides require a positive exact decimal, an effective date no earlier than seven days before the economic date and no later than that date, and a non-empty explanation. Each save appends an audited revision; a later automatic resolver cannot replace a latest manual revision. Transaction-row locks, unique revisions, idempotency keys, and request fingerprints serialize concurrent changes and make retries safe.

Opening a transaction's detail never writes reporting FX: no snapshot, revision or rate-cache row. For an eligible event with no snapshot, an unresolved snapshot, or a `pending_future` snapshot whose economic date has arrived (Asia/Tokyo), opening shows a read-only suggested rate (the latest eligible observation under the same seven-day rule, served from the rate cache when present). The owner's **Use this rate** saves that exact rate and rate date as an automatic revision after the server re-runs the lookup and gets the same values; otherwise nothing is saved and the new suggestion is shown. A failed lookup shows a retry action that saves nothing. A stored `unavailable` snapshot is shown as it is, and the owner asks for another lookup explicitly. Create and edit still resolve and save the conversion as before. No scheduler or hosted background job is required.

The conversion multiplies exact PostgreSQL `numeric` values and rounds each transaction to whole JPY, ties away from zero, before monthly aggregation. `transaction_totals` preserves the native currency/amount/count rows and adds the resolved JPY subtotal, resolved count, non-resolved count, and included count. It includes only posted income/expense with the stored economic date in the report month and `occurred_at <= statement_timestamp()`. Unresolved, unavailable, and pending-future rows are counted as incomplete only if they pass that same inclusion cutoff. A JPY subtotal is absent when no included transaction has a resolved snapshot; incomplete subtotals must show the non-resolved count.

`monthly_category_income(month_start)` (#130) returns each income category's posted income for one reporting period, per currency, with the same stored-snapshot rules as `monthly_category_spending`: resolved JPY summed, unresolved counted apart, native totals kept. It includes archived categories with income in the period and reads no budget. Transfers, card settlements and balance adjustments are excluded.

`monthly_dashboard_totals(month_start, month_count)` returns posted income/expense per owner-local `occurred_on` month, with the existing `occurred_at <= statement_timestamp()` economic cutoff. It preserves transactions before later account-opening dates and labels each period `fully_tracked`, `partial_account_coverage`, or `insufficient_history`; empty periods are explicit rows. `monthly_daily_cash_flow(month_start)` (R1.2, #66) feeds the Dashboard Cash flow card. It returns the same posted, owner-local, `occurred_at <= statement_timestamp()` inclusion per day: resolved JPY running totals are built client-side, a day with an unresolved conversion is marked and breaks the line rather than counting as zero, and the current month stops at today. The completed-month trend chart, deferred with the analytics page (#61), uses only these stored JPY snapshot aggregates: incomplete FX totals and insufficient-history periods are not plotted, unresolved amounts are never zero, and a zero-activity bar appears only with fully tracked coverage. Partial coverage is labeled; a dashed break marks an adjacent period that is not comparable. Only adjacent completed periods with matching account-coverage signatures and complete JPY values are comparable. The current month is labeled month-to-date in the text alternative and excluded from completed-month bars; exact values, FX state, and coverage remain available there.

Account balances remain in native currency in the ledger. **Estimated net worth** (called Tracked Assets in R1.2, #61) is the one JPY view of balances: each active bank/cash account marked for inclusion, and each valued, included, active investment account (#108; gold accounts built in #110) gets a JPY value, as do the Bank, Cash and Investments group values and the total. These are computed from the latest available as-of projection and the latest stored daily rate per currency (`fx_rate_cache`). Asset shares and the allocation bar are computed over the converted total only. A rate whose `effective_on` is more than seven calendar days before today in the owner's configured timezone is **still used and marked stale**; only a missing rate causes exclusion. This differs from the transaction snapshot rule, which rejects a quote more than seven days older. A currency with no rate at all is excluded, the exclusion is stated, and its account shows the native amount with "—" for JPY value and share; it is never zero. The total does not depend on the selected reporting month. The Estimated net worth line reconstructs each past day from account entries and opening dates, converting every day at today's rate and labelling it "at today's rates"; an account is excluded before its opening date (for investment and gold accounts, before its first value; planned, #11). For those accounts each past day uses, for an investment account, its latest valuation on or before that day plus later entries, and, for a gold account, grams held that day × its latest price on or before that day. The line steps on update days, on transfer days for investments and on buy and sell days for gold. An account whose current balance cannot be loaded is left out of the line as well as the total, so the last day agrees with the card. The line's change figure leaves out the converted opening balance of an account that joins inside the window, so a same-day funding transfer from another tracked account nets to zero. An investment or gold account that joins inside the window is treated the same way: its first value is excluded from the change figure, and only changes after that first value count (#11). Investment ledger balances are contributions, not valuations, and are never used as an account's value. The total is labelled **Estimated net worth** and carries the ⚠ caveat set out in [Requirements](requirements.md) section 5.

### Reporting periods (#100, #101, #102)

A reporting period is identified by its **period key**: the first calendar day of the month the period is named after. A period may start on an earlier day than its key: `user_preferences.period_start_day` (smallint 1 to 28, default 1, check constraint, owner-only) sets the start. With day 1 every period is a calendar month. With day D up to 15 the named month starts on day D of that month; from 16 it starts on day D of the month before. Each period ends the day before the next starts, so periods are contiguous. With `period_start_shift = 'previous_business_day'` (#102) a nominal start on a non-business day moves back to the closest earlier business day: a Saturday, a Sunday, a row of the public `japanese_national_holidays` reference table, or the fixed 31 December, 2 January and 3 January. The end of each period is the day before the next period's actual start, so periods stay contiguous and the name (period key) never changes. `private.resolve_reporting_period(owner, period_key)` returns the inclusive `start_on` and `end_on` of a period, and `private.reporting_period_key_for_date(owner, local_date)` maps an owner-local date to its period key. Both are private invoker-rights helpers granted to `authenticated` only; both reject NULL arguments, and the resolver rejects a key that is not the first calendar day (SQLSTATE 22023). `public.reporting_period(p_period_key)` returns the owner's resolved bounds read-only: a NULL key means the current period in the owner's timezone, and a period more than 12 months ahead is refused (#231). The monthly reports take their boundaries from this resolver and do not compute their own month range. Their signatures and return shapes are unchanged, so `reporting_period` is the way to read a period's bounds, including for periods with no rows. No schema change was made: `category_budgets.month_start` already stores the period key. The pay-cycle start day is implemented (#101, `user_preferences.period_start_day`) and so is the business-day shift (#102, `user_preferences.period_start_shift`). `public.japanese_national_holidays` (`holiday_on` primary key, `holiday_name`) is public reference data: readable by `authenticated`, not writable by any client role, and loaded only by migrations.
**Future periods (#231).** The next 12 periods can be read. `private.future_reporting_from(owner, period_key, current_key)` returns NULL for a past or current period, and the day after the current period for one of the next 12. `private.monthly_reporting_transactions` takes that value as `p_future_from` and keeps rows with `occurred_at <= as_of OR occurred_on >= p_future_from`; with NULL it is the old rule, so past and current results do not change. `monthly_dashboard_totals`, `monthly_category_rollup` and `monthly_category_income` pass it. `monthly_daily_cash_flow` and `monthly_category_spending` still refuse every future period, and `transaction_totals` returns no future rows.

### Budgets, future transactions and investments

**`category_budgets`**
- `user_id`, `category_id`, `category_kind` constrained to `expense`, and first-of-month `month_start`
- `limit_jpy numeric`, non-negative whole JPY, plus `created_at` and `updated_at`
- Same-owner/category-kind composite FK; unique `(user_id, month_start, category_id)`; owner-only RLS

Budgets are set per category and per period. A category's own value for a period is its custom row, else its default for the period (#190, #191). A top-level category's budget in effect (#198) is its own value, else the sum of its subcategories' own values for that period. The budget rule is one rule at both levels (decision 29 of #194): a budget row keeps counting for the months it was set in, whether its category is active or archived. An archived subcategory's row counts in its parent's sum and in the monthly rule for those months; archiving a category never changes a sum, is never refused by a budget rule, and deletes no budget row; restoring it re-checks the current period, the defaults alone and, when its default comes back, later periods with a custom row (#190). `monthly_category_spending` keeps the exact-category grain. The helpers `private.subcategory_budget_total`, `private.top_level_budget_in_effect_total`, `private.current_budget_period` and `private.assert_category_budget_rules` are not executable by `authenticated`; the triggers and RPCs that call them run as definer and filter every query by the owner. `public.monthly_category_rollup(month_start)` (invoker, owner-checked, read-only) returns one row per category with posted expense or a budget in effect in the period: a top-level row carries its own spend plus its subcategories' spend (each transaction counted once), its own value, its budget in effect, and `budget_source` (`own` or `subcategories`). `budget_is_custom` says whether the month has its own row, and `default_budget_jpy` is the default for the month, also beside a custom value (#191). Native totals are kept per currency; JPY totals are the resolved subtotal with unresolved counts apart, as in `monthly_category_spending`. The dashboard's overall expense total is independently aggregated once per posted expense. `monthly_category_spending` uses stored per-transaction JPY snapshots; if any included conversion is unresolved, it shows the resolved subtotal as incomplete and omits a definitive budget percentage/remaining amount. Budgets follow reporting periods (#103): `category_budgets.month_start` is the period key, so a budget keeps its key and amount when the owner changes the start day and measures the period's current range. A budget may be set for the current period or an earlier one; the current key comes from `public.reporting_periods`, not the calendar month. Rules are evaluated on values in effect, defaults included (#190; see the default-budget bullets below). Removing a custom row is checked when a default takes its place. `monthly_category_rollup` and `monthly_category_spending` read these values in effect (#191), so Categories and the Dashboard show the same budget for the same period, and a past period keeps the default version it had.

**`monthly_budgets`** (#145)
- `user_id` and `period_key`, the first calendar day of the reporting period (the same key `category_budgets.month_start` uses; checked with `private.is_period_key`), plus `limit_jpy numeric`, non-negative whole JPY, and `created_at` and `updated_at`
- Unique `(user_id, period_key)`; owner-only RLS, forced; `authenticated` has select, insert, update and delete, `anon` has none
- Rule: a monthly budget is at least the sum of that period's `category_budgets`, and the sum never exceeds the monthly budget. Equal is allowed. Removing the row is allowed and leaves the period without an overall budget. Both directions are enforced by triggers, so no client path can break it. The floor counts the top-level budgets in effect (#198): the monthly budget must be at least the sum over the period's top-level categories of their own row, or their subcategories' sum when they have no own row (an archived subcategory's own row counts). The monthly trigger is `enforce_monthly_budget_floor`; the category trigger is `category_budgets_enforce_rules`, which also enforces the subcategory rule below. Both run after the write, under the period lock. From #190 the rules are checked on values in effect: a custom row, else its default. Removal is checked too: a removed custom value is checked when a default takes its place, and is always allowed when none does.
- Refusals are SQLSTATE 23514. Message `monthly_budget_below_category_budgets` has detail `{"minimum_jpy": N}`; message `category_budgets_exceed_monthly_budget` has detail `{"over_by_jpy": N, "monthly_budget_jpy": N, "category_budgets_jpy": N}`. The app reads the detail and shows the amounts. `category_budgets_jpy` is the top-level total in effect.
- Subcategory rule (#198): when a parent has its own row for the period, the subcategories' rows, archived ones included, must sum to no more than it. Writing the parent row below that sum is refused with `parent_budget_below_subcategory_budgets` and detail `{"minimum_jpy": N, "subcategory_budgets_jpy": N, "parent_budget_jpy": N}`. Writing a subcategory row (active or archived) that takes the sum over the parent's row is refused with `subcategory_budget_exceeds_parent_budget` and detail `{"parent_budget_jpy": N, "other_subcategory_budgets_jpy": N, "subcategory_budget_jpy": N, "over_by_jpy": N}`. Archived subcategory rows count in both checks, as stated under the budget section. All refusals are SQLSTATE 23514.

**`monthly_budget_defaults`** and **`category_budget_defaults`** (#190)
- Versioned defaults: `user_id`, `effective_from_period_key` (the first calendar day of the month, checked with `private.is_period_key`), and `limit_jpy numeric`, where NULL means no default from this period on and any other value is non-negative whole JPY; `created_at`, `updated_at`. `category_budget_defaults` also has `category_id` and `category_kind` (constrained to `expense`) with the same-owner/kind composite FK to `categories`.
- Unique `(user_id, effective_from_period_key)` for the overall default, and `(user_id, category_id, effective_from_period_key)` per category; owner-only RLS, forced; `authenticated` has SELECT only and `anon` has nothing. Only the functions below write the tables.
- Value in effect for period P: the custom row for P (`monthly_budgets` or `category_budgets`) if there is one, else the default version with the greatest `effective_from_period_key` at or before P (a NULL amount there means none), else none. 0 is a value, not none. A category's default stops after the period the category was archived in; its custom rows keep counting for their months (decision 29 of #194). The overall value in effect uses the same rule.
- Rules, on values in effect: a parent's own value is at least its subcategories' sum (rule A); the overall value is at least the top-level total in effect (rule B). Equal is allowed. Rule A applies only when the parent has an own value in effect.
- Changing a default writes the version effective from the current period and replaces later versions. Earlier versions stay, so past months do not change. Versions dated after the current period (possible only after the owner moved the period start day back) are replaced.
- When rules are checked:
  - A custom value saved, for any period including a past one: that period only.
  - A custom value removed ("Reset to default"): that period only, and only when a default takes its place. With no default, removal is always allowed.
  - A default changed: (a) the defaults alone for active categories at the next period; (b) the current period; (c) every later period with at least one custom row, ascending. The first failure is raised. Past periods are never checked.
  - A subcategory moved: the current period, then the defaults alone at the next period.
  - A category restored: the same, then, when its default comes back, every later period with at least one custom row.
  - A category archived: nothing. Archiving can only lower a sum.
- Restoring: a category restored in the period it was archived in keeps its default. One restored in a later period has no default from the month after the archive until the owner sets one, so months that showed no budget keep showing none (#183 decision 12; restoring defaults is out of scope).
- Accepted limit (#190 review): the period a category's default stops in is worked out from the current start-day settings; nothing is stored at archive time. Changing the period start day can regroup that period, so an archived subcategory's default can count again in a later month. Saves for that month are then refused by the default rules (`default_budget_blocked_by_period`, or the parent rule) until the period ends or the owner raises the parent's budget, and a past month's budget can change the same way. Storing the archive period would need a migration and a backfill, so this is accepted and documented.
- "Reset to default" deletes the custom row; nothing else is stored. "Use a month's budgets as the default" makes the defaults equal the values in effect for that month, from the current period; a value that the month did not have is cleared.
- Refusals: the four existing messages keep their details, plus `"scope": "default"` when the defaults alone break a rule. `default_budget_blocked_by_period` (23514) names the first period that breaks, the current one or a later one with a custom row: detail `{"period_key": "YYYY-MM-DD", "rule": ..., ...}` with that rule's keys and, for the parent rule, `"category_id"`. `category_setup_refused` (23514) with `{"reason": "default_budgets_exist"}` is the setup guard. Other errors: 42501 owner authorization required; 22023 bad amount or period key; P0002 category not found (missing, not the owner's, income or archived) and "the period has no budgets to use as the default".
- Concurrency: each write takes a transaction-scoped advisory lock on `(user_id, period_key)` before it reads the other table. Concurrent writes for one period run one after the other, and the second one sees the first one's committed rows. Other periods and owners are not blocked. The rule is checked in both orders (a monthly write and a category write racing for one period), and the pgTAP suite covers each refusal and the equal case.

**`scheduled_items`**
- `id` UUID PK, `user_id` FK
- `kind`: `income` | `expense` | `card_settlement` | `transfer`
- `name`, `amount_minor`, `currency_code`
- `category_id` nullable FK, `account_id` nullable FK, `payment_method_id` nullable FK
- `next_due_date`, `recurrence_rule` nullable (null means one-off)
- `status`: `active` | `paused` | `completed`
- `last_recorded_transaction_id` nullable FK

Scheduling must not post a real transaction automatically; mark a due item as recorded only through an explicit posting action (manually or in a later approved workflow).

**`investment_valuations`** (built, #107; see [Database](database.md))
- `id` UUID PK, `user_id` FK, `account_id` FK (account type must be investment)
- `value_amount` (exact decimal), `currency_code` matching account
- `valued_on` (local date), `note`, `created_at`, `updated_at`; one valuation per account and local date

An investment valuation is an **absolute total**; it is not income, expense, or a cash transfer. Avoid representing portfolio market changes as salary/expense.

### Investment valuations and gold

Investment valuations are built (#107) and counted in the Estimated net worth total and line (#108). Investment gain and loss are built (#109). Gold value, entries, staleness and oversell are built (#110); gold cost and gain with average cost are built (#111). Values are owner-entered only; there are no live prices.

**Investment accounts** (built, #107, #108, #109). Each investment account keeps a valuation history (`investment_valuations`, above). Optional invested-so-far (`invested_so_far`, `invested_so_far_on`) sets the cost base.

- Cost = invested so far + posted transfers in − posted transfers out dated after the invested-so-far date and at or before the as-of instant of the read. Transfers dated on that date are already in the invested-so-far amount and are not counted again. Voided transactions and non-transfer entries never count. With no invested-so-far amount, cost is unknown and no gain is shown. The cost is computed in SQL (`investment_account_costs`, next to the value formula) at the same as-of instant as the value it sits beside.
- Gain = current value − cost, in the account's currency. The percentage is the native gain over the native cost, truncated (the shared percentage rule). A zero or negative cost shows no gain and no percentage, and the account drawer says why.
- A foreign-currency account shows its native gain and percentage, then a yen reference: the native gain times the account's current rate, rounded to whole yen, the same rate and rounding Estimated net worth uses for its value (#108). The rate is today's, so FX moves on the cost are not separated out. With no rate, only the native gain shows.
- The Investments group gain sums each valued account's rounded yen gain and rounded yen cost; its percentage is the summed gain over the summed cost. It is hidden when a valued account has no cost or no rate, or when the summed cost is zero or less. An account with no value is left out.
- Example (#109 sample): cost ¥1,080,000 and value ¥1,212,400 give gain +¥132,400 (+12.25%); a value of ¥1,037,400 gives −¥42,600 (−3.94%). Foreign example: $1,200 value on a $1,000 cost at 151.42 gives +$200.00 · +20.00% · ≈ +¥30,284.

**Gold accounts** (built, #110). Account type `gold`, JPY only, one purity per account (in the account name), grams only. `gold_entries` rows have one of four kinds:

- `starting`: date, grams, optional total paid (JPY).
- `buy`: date, grams, optional total paid (JPY).
- `sell`: date, grams. Refused when it would sell more grams than are held at that point.
- `price`: date, price per gram (JPY).

Gold entries are not account entries. A buy or sell moves no money; a buy's bank transfer is recorded separately as a transfer, and there is no "Paid from" shortcut in this scope. Transfers into or out of a gold account move money in the ledger but never change its value.

- Grams held = starting + buys − sells, up to the date.
- Value = grams held × latest price per gram on or before the as-of date. With no price yet there is no value; `opening_balance` never provides a value for either kind of account.
- Cost (#111, built): the total paid on the starting holding and the buys, less, for each sale, the cost removed at that point. Entries are processed in date order. On one date the order is the starting holding, then buys, then sales; sales on one date keep the order they were recorded in. Price updates never change the cost.
- Cost removed by a sale = round(cost before the sale × grams sold ÷ grams held before the sale), to whole yen, with halves rounded away from zero. Grams are held in whole milligrams and the arithmetic is exact integer math (SQL `numeric` with `div`, TypeScript `bigint`), never floating point. The remaining cost after each sale is therefore a whole-yen integer. The average per gram (cost ÷ grams held) is rounded the same way for display only and is never used in the math.
- As-of cut: entries dated on or before the owner's local day of the as-of instant count (the same local day as the gold value, from the owner's timezone, default Asia/Tokyo). An entry dated after that day is ignored.
- Unknown cost: a starting holding or buy on or before the as-of day with no total paid makes the cost unknown. The earliest such entry is named: the account drawer's gain shows "Add buy price to see gain", linking to that entry's edit form, that entry is marked "No price" in the Entries list, and the Sell form says "Cost unknown until the Oct 20 buy has a price" (or "the starting holding"). The Investments group gain is hidden while any valued gold account's cost is unknown.
- The Sell form's read-only line, "Cost −¥120,000 at ¥12,000 per g avg", applies the same rule to the grams entered, using only the entries on or before the sale's date; nothing is shown for empty or invalid grams or for more grams than are held that day.
- The cost is computed in SQL (`gold_account_costs`, from `private.gold_cost_base`, migration `20261223000500_gold_cost.sql`) and in the pure TypeScript rule `src/lib/gold/cost.ts`. Both implement this rule; the shared sample in `tests/gold-cost.test.mjs` and the pgTAP sample in `supabase/tests/gold_cost_test.sql` hold them together.
- Example (#111 sample): 50 g for ¥550,000 and 20 g for ¥290,000 is 70 g costing ¥840,000, an average of ¥12,000 per g. Selling 10 g removes ¥120,000, leaving ¥720,000. At ¥14,850 per g the 60 g held are worth ¥891,000: gain +¥171,000 · +23.75%.

**Gain (both kinds).** Gain = value − cost; % = gain ÷ cost, formatted by the shared truncating formatter. Gain is shown only when cost is known and positive. A gold account with no price has no value, so it shows no gain.

**No value yet, staleness and edits.**

- An account with no value yet (no valuation for an investment account, no price for gold) is left out of the total, the line and the shares, and is listed in the ⚠ box. Its contributions or grams never stand in for a value.
- A value is stale when the latest valuation (investment) or latest price update (gold; buys and sells do not count) is more than 30 days old in the owner's timezone. A stale account stays in the total, is marked stale and is listed in the ⚠ box.
- Editing or deleting a valuation or gold entry recomputes value, gain and the line from that date.
- Starting holding first (decision B, #110): the starting holding is the earliest entry of a gold account. A buy, sell or price update dated before it is refused, and so is moving the starting holding to a date after another entry. Entries on the starting holding's own date are allowed. Deleting the starting holding while other entries exist is refused; a starting holding with no other entries can be deleted. An account cannot hold entries without a starting holding. The database enforces this after every insert, update and delete (migration `20261223000400_gold_starting_holding_first.sql`), and the app repeats the check before it sends a change.
- Opening date and transfers (decision C, #110): a gold account's opening date stays the day it was created; it is not set by the starting holding. A transfer into or out of a gold account cannot be dated before that day, because posting refuses any entry dated before an account's opening date. A buy or sell does not need a transfer: gold entries never post money, so a transfer exists only when the owner records one.

### Telegram (M3)

**`telegram_connections`**
- `id` UUID PK, `user_id` unique FK
- `telegram_user_id` unique, `chat_id`, `connected_at`, `revoked_at`

**`telegram_updates`**
- `update_id` unique (Telegram idempotency key), `telegram_user_id`, `received_at`, `processing_state`

**`transaction_drafts`**
- `id` UUID PK, `user_id` FK
- `telegram_update_id` nullable FK
- `proposed_payload` structured JSON (untrusted until validated)
- `status`: `pending` | `confirmed` | `cancelled` | `expired`
- `posted_transaction_id` nullable unique FK
- `created_at`, `confirmed_at`

Posting from a draft must be atomic and idempotent; a repeated confirmation cannot create a second transaction.

## 3. Required relationships and ownership

- Every user-owned record belongs to the authorized Supabase `user_id`, protected with RLS and server-side checks.
- `transactions` -> zero or more `account_entries`.
- `transactions` -> optional `categories`, optional `payment_methods`.
- A correction links one voided original transaction to one posted replacement and retains its reason as immutable audit history.
- `account_entries` -> exactly one `accounts` record.
- `accounts` of type investment -> zero or more absolute `investment_valuations`; of type gold -> zero or more `gold_entries` (built, #110).
- `category_budgets` -> one category per period, in JPY; `monthly_budgets` -> one overall budget per period, in JPY.
- `transaction_drafts` -> at most one posted transaction.
- Record/account ownership must be validated across FKs (no cross-user linking).

## 4. Worked examples

### Example A: expense paid from bank
- Opening bank balance: ¥100,000.
- Record ¥1,200 lunch expense; account entry −¥1,200.
- Balance ¥98,800; spending +¥1,200.

### Example B: credit-card purchase followed by settlement
- Buy ¥10,000 groceries by credit card: `expense` ¥10,000, payment method `credit_card`, **zero account entries**.
- Month's expense total rises ¥10,000; bank balance unchanged.
- Later pay card bill ¥10,000: `card_settlement`, bank entry −¥10,000, no expense category.
- Month's expense total **does not** rise again. No tracked outstanding card payable; Estimated net worth total can temporarily overstate true net worth before settlement.

### Example C: bank-to-investment contribution and valuation (valuation step built, #107, #108)
- Transfer ¥50,000 from bank to investment account: bank entry −¥50,000; investment entry +¥50,000; not spending.
- Broker reports total investment value ¥630,000 at a later timestamp: save `investment_valuations.total_value = ¥630,000`.
- Display from that snapshot until a later entry/valuation changes it; **do not add the earlier ¥50,000 again**.

### Example D: foreign-currency expense
- Record a VND expense using its original exact amount.
- Resolve a JPY reference conversion using the actual historical Frankfurter effective date, or append a dated manual override with an explanation.
- Keep the original VND amount primary; round the JPY equivalent per transaction before reporting. Native account balances remain VND.

## 5. Important limitations / UI disclosures

1. **No real credit-card liability ledger**: no precise outstanding card debt, true net worth, due statements, or liability-aware future cashflow from card purchases. A future `card_balances`/`liabilities` feature would be a deliberate scope expansion.
2. **Historical limits**: before an account's opening date, account-based history is incomplete and the account is left out of the Estimated net worth line. The line reconstructs past daily balances at today's rates, so it is not a historical valuation at the rates of the time. Monthly reports use separate coverage labels.
3. **Investment valuations are manually updated**: stale snapshots can misrepresent current market value. Show `valued_on` and stale-data warnings. Valuations are owner-entered (#107); gold prices are owner-entered (#110). Their staleness rules are in the Investment valuations and gold section.
4. **FX rates are reference data**: reported JPY-equivalent value may differ from actual bank execution and settlement fees. Keep manual override support and original monetary values. Estimated net worth uses the latest daily rate, so its JPY value moves with the rate rather than a fixed historical rate.
5. **Net-worth language**: the total is labelled **Estimated net worth** (renamed from Tracked Assets by #106), with its explicit exclusions until liabilities are modeled: unpaid card balances are excluded, and stale values and accounts with no value yet are listed in the ⚠ box.

## 6. Core invariants to test

- Credit expense + later settlement -> exactly one expense recognition.
- Income/expense category compatibility and correct reporting inclusion.
- Transferring between tracked accounts changes each balance, not income/expense totals.
- Settlement and reconciliation adjustments do not consume budgets.
- Investment snapshot supersedes earlier contributions; subsequent contributions affect balance exactly once.
- Original money values are exact; FX overrides persist in historical reports.
- No unauthorized user/Telegram identity can read or write data.
- Idempotent Telegram webhook and confirmation handling.
- FX cache and snapshot reads remain owner-isolated; callers cannot write or mutate snapshot history directly.
- JPY-native transactions use rate-one identity conversions. Foreign future-effective transactions remain pending until their Tokyo economic date.
- Provider observations older than seven calendar days or later than the transaction date are rejected; no current-rate substitution is permitted for transaction reporting.
- Exact per-transaction JPY rounding occurs before monthly summation. Native currency groups are unchanged; only included non-resolved snapshots contribute to the incomplete count.
- Manual override explanation, effective date, rate, revision, request idempotency, and prior audit history are preserved; concurrent automatic resolution cannot overwrite a manual revision.
- Estimated net worth (R1.2, #61, as Tracked Assets): a currency with no rate at all is excluded with the exclusion stated, never zero; a rate more than seven calendar days old is still used and marked stale (unlike transaction snapshots, which reject it); an account is left out before its opening date.
- Built (#110): selling more gold than is held is refused; a transfer into or out of a gold account never changes its value; an account with no valuation or price is left out of the total and line.
- An investment valuation supersedes the earlier one from its date (#107, #108); transfers after the invested-so-far date change cost once (#109).
- Default budgets (#190): a default change never alters a past period; value in effect = custom, else default, else none.

## 7. Future-compatible changes, without implementing them now

The event/account-entry model is compatible with later adding a **liability account type** for credit cards, more rigorous reconciliation and portfolio-level transaction accounting. These are intentionally **not included** in v1. The initial schema should not invent card balances or silently treat a credit-card purchase as a bank withdrawal.