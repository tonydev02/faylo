# Faylo — Product Requirements v0.2

**Status:** Planning baseline (decisions accepted 2026-11-08), amended for R1.2 by #61 (settled 2026-12-18). Implement changes only through scoped, reviewed GitHub issues.

## 1. Product goal

A DAAK-inspired, minimalist and mobile-first personal finance web application for **one user**. It tracks financial activity and the user's financial position reliably, then adds natural-language Telegram entry and eventually a decision-support assistant. The app must remain fully functional without AI.

## 2. Confirmed decisions

| Area | Decision |
|---|---|
| User | Single person, not a public SaaS |
| Authentication | Google sign-in via Supabase Auth; access restricted to approved user |
| Client | Responsive Next.js web app; PWA-friendly for phone and desktop |
| Backend | Next.js server-side API/business services; Supabase PostgreSQL + RLS; no separate Go/FastAPI backend initially |
| Onboarding | Enter **current opening balances** for each balance-tracked account with an effective date; only record transactions from that date onward |
| Cards | Credit cards are **payment methods**, not liability accounts; no outstanding-card-balance tracking in v1 |
| Investment tracking | Manually enter **whole investment-account valuations** and optional invested-so-far amounts (#11; valuations built in #107 and counted in Estimated net worth in #108); account-level gain/loss only, with no per-security cost basis, trades, or tax reporting in v1 |
| Gold | Gold accounts (JPY only) are valued from grams held and an owner-entered price per gram; no live prices (#11; value, entries and net worth built in #110; cost and gain with average cost built in #111) |
| Currency | JPY reporting base; store original currency amounts; support VND, USD, and other supported currency codes; automatic dated reference FX rates with manual override |
| Transaction entry | Manual quick entry first, Telegram natural-language messages in MVP M3 |
| Core features | Income, expenses, categories, accounts, transfers, budgets, analytics, scheduled/recurring items, investment valuations, gold, estimated net worth |
| AI roadmap | Purchase affordability, effects on bills/savings, investment-affordability trade-offs, weekly/monthly financial reviews |
| Product style | DAAK-like functionality, simpler and more modern visual design |

## 3. MVP delivery milestones

### M1 — Transaction foundation

- Google OAuth and single-user allowlist; robust row-level authorization.
- Account setup: bank, cash, and investment accounts with an **opening amount, currency, and opening-date snapshot**. No historical backfill required.
- Create, edit, delete, search, and filter transactions; distinguish `expense`, `income`, `transfer`, `card_settlement`, and `balance_adjustment`.
- Custom income/expense categories, optionally nested.
- Payment methods, including **credit cards that are not balance-tracked accounts**.
- Transfer between own tracked accounts, including cross-currency transfers with actual sent/received amounts.
- Account balances derived from opening balances, movements, and reconciliation adjustments.
- Historical JPY reference reporting for posted income/expenses; preserve original native amount/currency, exact dated rate/source, and manual override audit. Account balances remain native currency in the ledger; the Estimated net worth view (R1.2, #61; called Tracked Assets there) adds a JPY value per account and group, and a total.
- Responsive, fast, low-friction manual entry and transaction history.

### M2 — Financial overview

- Per-month exact-category budgets in JPY. Initial budgets cover only directly assigned transactions; parent-category rollups require a later explicit design that prevents double-counting descendants.
- An optional **overall monthly budget** per reporting period, beside the category budgets (#145). Once set, it is at least the sum of that period's category budgets: the database refuses a lower monthly budget (the message gives the minimum) and a category budget that takes the sum above it (the message gives the excess and links to the monthly budget). Equal is allowed, and removing the monthly budget is allowed. With a monthly budget, Total spent counts all of the period's expenses (the Dashboard's expense total), and Remaining is the monthly budget minus all spending. Without one, the Monthly budget is the sum of the category budgets, Total spent counts only budgeted categories, and Remaining is shown with the spending outside budgets. Remaining also shows category health (#155): one line ("K of N categories over budget", or "All N categories within budget" when none is over and none is missing; "· K rate missing" when a rate is missing) and a legend of Healthy, Near limit and Over counts over the budgeted expense categories, using the usage bands. The Dashboard Budget progress card does not change.
- **Default budgets** (#183): an overall or per-category budget can have a default that applies to each later month until the owner changes it, set from the current month. A month's own value always wins over the default; a change never alters a past month; the same refusals apply on the defaults alone and on the months a change affects. Database built (#190); Categories and the Dashboard show the value in effect (#191); editing defaults on Categories is built (#192), and the Default budgets page follows in #193. A category default for a later month needs the category setup (#202), so before it the category form offers this month only.
- Monthly income/spending and historical comparisons classify periods as fully tracked, partial account coverage, or insufficient history. A complete zero-activity month is distinct from incomplete history; direct month comparisons require matching coverage and completed periods.
- The completed-month JPY income/spending trend from Issue #9 is **deferred** with the analytics page (R1.2, #61); it is not on the Dashboard. When it ships, it uses stored per-transaction reporting snapshots. Original-currency summaries remain authoritative; incomplete FX totals are not charted as complete values or treated as zero. Exact monthly values and coverage appear in a text alternative; the current month is labeled month-to-date and shown separately from completed-month bars.
- Scheduled one-time and recurring items for future bills and expected income (forecasts are **not** posted transactions). The forecast view is **deferred** (R1.2, #61).
- **Investment and gold valuations** (#11; investment valuations built in #107 and counted in Estimated net worth in #108; gold built in #110, gold cost and gain in #111): investment-account values are whole account totals the owner enters, not individual holdings; gold accounts are grams held valued at an owner-entered price per gram. Neither uses live prices. Values are entered on the Accounts page (Update value for investment accounts, Add entry for gold) and kept as a dated history list. A wrong entry can be edited or deleted directly; an edit recomputes the value, gain and line from that date. For gold, the starting holding is the earliest entry: a buy, sell or price update cannot be dated before it, the starting holding cannot be moved after another entry, and it cannot be deleted while other entries exist (decision B, #110). An account with no value yet is left out of the total and marked No value yet (rule in [Data model](data-model.md)).
- **Gain/loss** (#11; investment gain built in #109; gold gain built in #111): account-level only, as gain = current value − cost, shown in the account's currency with a percentage. A foreign account also shows a yen reference at the rate Estimated net worth uses. Only unrealized gain on what is held; no realized gain, per-security cost basis or tax reporting. Shown per investment and gold account (Accounts inspector and Dashboard Accounts card) and as an **Investments** group total in ¥; never on the Estimated net worth headline. The owner sets the cost with **Add invested so far** (the link under a value with no cost yet) or **Change invested so far** (account settings). Shown only when the cost is known. Otherwise the account says "Add invested so far to see gain"; an archived account says "Not yet known". A zero or negative cost shows no gain and says why. The Investments group gain covers only accounts that have a value and is hidden when one of them has no cost or no rate, or when the total cost is zero or less. Gain is never guessed. For gold, the cost is the total paid on the starting holding and the buys, less the average cost of each sale (a sale removes its grams times the average cost per gram at that point, rounded to whole yen); it is unknown while any starting holding or buy has no total paid, and then the account says "Add buy price to see gain", linking to that entry. Percentages use the shared formatter (see Percentages); cost and gain formulas are in [Data model](data-model.md).
- **Estimated net worth** (renamed from Tracked Assets by #106; R1.2, #61, replaced the Issue #9 "Current Tracked Assets" rule): the total covers active bank and cash accounts marked for inclusion (the **Include in net worth** setting) and valued, included, active investment accounts (#108; gold accounts joined in #110). Each account's Value in JPY, the Bank, Cash and Investments group values, the asset shares and the allocation bar use the same conversion, at the latest daily rate. Rates refresh at most once per currency per day from Frankfurter. A rate whose effective date is more than 7 calendar days before today (owner's timezone) is still used and marked "stale"; only a missing rate excludes an amount. If a rate is missing, the total and group values cover the convertible accounts and state the exclusion (for example "Excludes ₫X · rate missing"). The affected account shows its native amount with "—" for Value in JPY and share, and shares are computed over the converted total only. Unconverted amounts are never shown as zero. Investment and gold values are converted the same way. The total is labelled **Estimated net worth** and shows the caveat in a ⚠ notes box (§5, item 5). The box also lists stale values and accounts with no value yet (rules in [Data model](data-model.md)); the missing-rate exclusion stays visible text, not in the box. Other cross-currency aggregation still requires an explicitly approved conversion design.
- **Estimated net worth line** (7D/30D/90D; R1.2, #61, as the Tracked Assets line): past daily balances are reconstructed from account history, with every day converted at today's rate and labelled "at today's rates". An account is left out before its opening date (before its first value, for investment accounts, #108; gold accounts joined in #110), and the line shows an "Account added" marker where it joins. For investment and gold accounts, each past day uses the latest valuation on or before that day plus later entries, and for gold the grams held that day times the latest price on or before that day. The line steps on update days, on transfer days for investments and on buy and sell days for gold. The change figure leaves out the converted opening balance of an account that joins inside the window, so a same-day funding transfer from another tracked account nets to zero. An account left out of the total for an unavailable balance is left out of the line too. Selecting a reporting month does not change this total or its line.
- Account-level as-of timestamps remain on bank, cash and excluded rows. Investment rows show no as-of time: the ledger time is not the value's date, so a stale value must not look current (#104 mockup). Native balances stay in the Accounts card. Investment ledger balances (contributions) stay separate from valuations and are never shown as an account's value (#107, #108); an investment with no value yet shows "No value yet" and its contributions are never used in its place.
- **Dashboard cards** (R1.2, #61), in order: **Estimated net worth**: total with its ⚠ notes box, an eye toggle that hides every Dashboard amount (remembered per device), the line, and an allocation bar split by account (top 3 + Other), with valued investment and gold accounts included (#11). **Monthly summary**: net cash flow, income, expenses, income spent %, and a "N rate missing" marker. **Cash flow**: daily running income against expenses for the selected month, no currency picker. **Spending by category** (#201): a donut of the parent categories (the six largest + Other, in the parents' colours), a row for each with its amount and share, a "Largest category · %" footer, and a link to Categories for the rest; a parent includes its subcategories. The row shares are left out while a rate is missing. Before the category setup: donut, top 5 + Other. **Recent activity**: 5 rows with category icon, title, "date · category", amount, and "View all". **Budget progress** (#201): the six parent budgets with the highest share used (three before the category setup), "X of Y · N left" or "Over by N", a link to Categories for the rest, one footnote when a rate is missing. A parent without a budget of its own shows the sum of its subcategories' budgets. A row in either card opens Categories with that parent expanded. **Accounts**: Bank, Cash and Investments rows that expand to their accounts, with Holdings (native), Value in JPY and Asset share, and an Estimated net worth footer with Rate details. Investments (#11) hold investment and gold accounts, each with its value and gain, marked No value yet or Stale where they apply. The Dashboard footer reads "Card settlements reduce cash, not spending." Monthly summary, Cash flow, Spending by category and Budget progress use the stored per-transaction JPY snapshots, not today's rate. The Dashboard period picker controls only those four cards. Budgets (Categories) and Transactions have their own period pickers (#103): Transactions totals match the Dashboard Monthly summary for the same period. Estimated net worth, its line, Recent activity and Accounts always show the current state. A card with nothing to show keeps its place and shows one short line with an action.
- **Percentages** (R1.2, #61; owner decision 2026-12-18): every percentage on the Dashboard (budget % used, income spent, largest category share, spending shares, asset shares, the Estimated net worth line change and gain %) shows two decimals, truncated toward zero and never rounded. 98.5714% shows 98.57%; 99.996% shows 99.99%, never 100.00%. One shared formatter (`src/lib/percent.ts`) produces every value.
- Show balance/valuation as-of timestamps and identify stale valuations.

### M3 — Telegram expense entry

- Explicit Telegram account linking to the already-authenticated user; reject messages from all other Telegram identities.
- Natural-language message -> structured draft (amount, currency, category, merchant, date, payment method, account when relevant).
- Ask for missing/ambiguous information, present preview, then confirm/edit/cancel.
- **Never post financial transactions based only on the LLM output**; require explicit confirmation.
- Idempotent handling of webhook retries and duplicate user confirmations.
- All confirmed transactions use the same domain-service validations and data model as the web app.

## 4. Later phases (not MVP)

**Phase 2 — Planning:** savings goals, minimum cash buffer, available-to-spend model, projected end-of-month cash, future obligations and scenario comparisons.

**Phase 3 — AI decision support:** structured financial context prepared by deterministic services, then AI explanation of purchase/investment affordability, alternatives, trade-offs, and regular reports. AI must communicate uncertainty and never guarantee investment outcomes.

**Phase 4 — Automation/deeper analytics:** CSV imports, receipt OCR, bank integration where available, portfolio holdings and performance, more advanced reconciliations, durable AI/background jobs and observability.

## 5. Critical financial semantics

1. **Expense recognition**: expense reports and budgets count an expense once, at its transaction date, regardless of when the cash is eventually settled.
2. **Cash/debit purchase**: records an expense and decreases its linked bank/cash account.
3. **Credit-card purchase**: records an expense with payment method `credit_card` but does **not** decrease a bank/cash account and does **not** create a liability balance (intentional v1 simplification).
4. **Credit-card bill payment**: a `card_settlement` event reduces a bank/cash balance, but is excluded from income/expense and budget totals. This prevents double-counting expenses. It does not create a tracked card balance.
5. **Net worth caveat**: while credit-card bills remain unpaid, Estimated net worth is higher than true net worth. The total is labelled **Estimated net worth** (renamed from Tracked Assets by #106) and carries the caveat "Excludes unpaid card balances." in its ⚠ notes box: outstanding card obligations and any other untracked liabilities are excluded. Do **not** imply it is precise.
6. **Own-account transfers**: not income or expenses; both accounts' balances change. For FX transfers, retain actual currency amounts on each side, not a fictitious equal-value amount.
7. **Investment contribution/withdrawal**: movement between a cash account and a tracked investment account, not spending or salary income. Next manual valuation supersedes the prior investment valuation as the authoritative market-value snapshot. Valuation snapshots are built (#107): an investment counts in Estimated net worth at its latest value plus later movements (#108). Before its first value it has no value and its contributions are not shown as one.
8. **FX reporting**: store original amounts unchanged. Resolve foreign income/expense with the latest Frankfurter v2 observation on or before the economic date, no more than seven calendar days old; preserve its actual effective date. Use exact decimal arithmetic and round each transaction to whole JPY, ties away from zero, before summing. Manual overrides require a dated explanation and append-only history. Opening a transaction never saves a reporting conversion (#94): a missing or unresolved conversion is looked up read-only and offered as a suggested rate, saved only when the owner chooses **Use this rate** after seeing it, and a changed provider rate saves nothing and shows the new suggestion. Future-effective events stay pending in Asia/Tokyo; unavailable or transiently unresolved conversion never becomes zero or blocks native-currency storage. JPY totals use the same posted/economic-date cutoff as native reporting, and incomplete subtotals count every included non-resolved conversion. Ledger balances remain native-currency only. The Estimated net worth view in M2 is the exception: it converts active bank/cash balances, and valued investment and gold values (#11), at the latest daily rate, per account, per group and in total, with the stale and missing-rate rules stated there.
9. **Future bills**: schedules/forecasts should never affect real balances or spending until recorded as an actual transaction; prevent accidentally recording them twice.
10. **Reconciliation**: balance corrections must be recorded as explicit audited adjustments, not silently rewrite opening balances or past transactions.
11. **Reporting periods and business days**: a reporting period is the owner-local span that monthly reports and budgets cover, identified by its period key, the first calendar day of the month the period is named after (for example 2027-01-01 for January 2027; with a start day of 25 that period would begin on 2026-12-25 while its key stays 2027-01-01). The owner's **period start day** (1 to 28, default 1; #101) sets where each period starts: with day 1 a period is a calendar month, first to last day. Changing the day regroups every past period, and the Settings save shows that warning before saving. A business day is a day that is not a Saturday, Sunday, listed Japanese national holiday, or Dec 31 / Jan 2 / Jan 3; the owner's **period start shift** (#102) is `none` by default or `previous_business_day`. With the shift on, a start that falls on a non-business day moves back to the closest earlier business day; the period before ends the day before that. A shift never changes a period's name or key. The holiday table is public reference data loaded by migration from the Cabinet Office list, and Settings reports a year with no holiday rows while the shift is on. Transactions always keep their real dates.
12. **Partial FX totals (#131)**: while some foreign-currency rates in a reporting period are missing, the Transactions period totals show income and expense as "At least" the resolved part, or "Rate missing" when nothing is resolved, and Net as a dash. A missing rate is never shown as zero.

## 6. Non-functional requirements

- Sensitive financial records require Supabase row-level security for the allowed Google user; secrets and service-role keys remain server-side.
- Enforce validation and authentication in the service layer for both web and Telegram inputs.
- Exact amounts: integer minor units or exact decimal types, **never binary floating point for money**. Support currency-specific scale (for example JPY has no decimals).
- Use Asia/Tokyo as the default display timezone while preserving correct event instants and the user's local transaction date.
- Audit/edit history sufficient to understand balance changes; no silent AI writes.
- Provide data export and backup/recovery capability before relying on the app as a sole financial record.
- Automated tests: transfers, card purchases and settlement, reconciliation adjustments, budget totals, conversion overrides, investment valuations, webhook idempotency, and authorization.

## 7. Acceptance scenarios (must pass before MVP sign-off)

- An opening cash account of ¥100,000 plus a cash expense of ¥1,200 displays ¥98,800; spending for the month rises ¥1,200.
- A credit-card purchase of ¥10,000 increases expense reports by ¥10,000 but leaves tracked bank balances unchanged; its later ¥10,000 bank settlement decreases bank cash by ¥10,000 and **does not** increase expense reports again.
- A ¥30,000 transfer from Bank A to Bank B changes both balances but not income, expenses, or Estimated net worth.
- A ¥50,000 transfer from a bank to an investment account does not count as an expense; a later manual investment valuation reflects the broker's current total without double-counting the contribution. The valuation step is built (#107, #108).
- A USD transaction retains USD as the source amount while reporting its JPY equivalent at the saved dated rate (or saved manual override).
- A future-effective foreign-currency event remains pending and cannot change today's JPY subtotal or unresolved-conversion count.
- A missing eligible historical rate preserves the native event, shows no false ¥0, and labels any resolved JPY subtotal incomplete with the count of included unresolved conversions.
- Selecting a historical reporting month does not change Estimated net worth or its line; the month picker scopes only the monthly cards.
- The completed-month trend chart, deferred with the analytics page (#61), must use stored JPY snapshots, identifies incomplete FX and month-to-date data, excludes the open month from completed-month bars, and does not compare incompatible account coverage or incomplete reporting.
- A Telegram message cannot generate a posted transaction until the owner confirms it; replaying the same webhook/confirmation cannot duplicate the posting.
- Estimated net worth (R1.2, #61, as Tracked Assets): a currency whose rate is missing is excluded from the total with its exclusion stated, never shown as zero; a rate older than 7 days is still used and marked stale.

## 8. Deferred design choices (not blockers for this planning baseline)

- **R1.2 deferrals (#61):** quantity-held assets such as Bitcoin (gold is built in #110; investment valuations are built in #107); the forecast view; the analytics page and completed-month trend chart. Each needs its own scoped issue before it ships.
- Any FX provider beyond Frankfurter v2. The Estimated net worth rate cadence (at most once per currency per day) is decided in M2.
- Decide whether cards need optional spending labels/statement reminders in addition to basic payment-method designation.
- Decide how account balances are initialized for cash invested in assets that cannot be represented as a tradable account (physical gold is covered by the gold account type, #11; other assets remain open).
- Specify how CSV export, backups, retention and account recovery will be provided.
- Choose the final hosting/deployment setup and cost limits before implementation.

## 9. Explicit exclusions for version 1

No historical transaction reconstruction before an account's opening date (the Estimated net worth line starts at each opening date); no tracked credit-card liabilities, statement reconciliation or debt amortization; no individual securities; account-level gain/loss only; no per-security cost basis or tax reporting; no bank account scraping; no automated trading; no separate AI orchestration infrastructure; no other users or shared households.

## 10. Approved product identity

- **Product name:** Faylo; company-umbrella concept: Momentum (not incorporated or a legal claim).
- **Brand personality:** calm, intelligent, approachable; friendly personal-finance companion.
- **UI direction (updated 2026-11-08):** minimalist, mobile-first, **black-first with green accents**: near-black canvas `#0B0B0C`, charcoal surfaces `#171717`, off-white text `#F1F3F2`, forest accent `#174A39`, restrained mint highlights `#80C7A2`. See [Design System v0.2.1](design-system.md), which supersedes the earlier all-green canvas interpretation.
- **Design skill:** OMP must locate/read/use the installed Taste skill before creating or revising user-facing UI, and report if not available.
- **Finance semantics beat decoration:** accessible contrast, mobile ergonomics, legible numbers and obvious warnings take priority over visual effects.
