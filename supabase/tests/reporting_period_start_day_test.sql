BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #101: the owner's period start day (1-28) drives every reporting period. Fixed past dates keep the
-- assertions independent of the day the suite runs.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'period-start-owner@local.test', now(), now()),
  ('f1000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'period-start-other@local.test', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1000000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES
  ('f1000000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo'),
  ('f1000000-0000-4000-8000-000000000002', 'JPY', 'Asia/Tokyo');

SET LOCAL request.jwt.claim.sub = 'f1000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- Defaults: a new owner has day 1, so periods are exactly the calendar months.
SELECT extensions.is(
  (SELECT period_start_day::integer FROM public.user_preferences WHERE user_id = auth.uid()),
  1,
  'a new owner has period start day 1'
);

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic period start account', 'bank', 'JPY', '0', '2023-01-01');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic period start expense');

-- Fixture (expense, JPY): 1 Dec 1000, 23 Dec 200, 24 Dec 300, 25 Dec 400, 30 Dec 5000 (2023).
SELECT public.post_transaction('f1000000-0000-4000-8000-0000000000a1', 'expense', '2023-12-01'::date, '1000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic period start expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f1000000-0000-4000-8000-0000000000a2', 'expense', '2023-12-23'::date, '200', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic period start expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f1000000-0000-4000-8000-0000000000a3', 'expense', '2023-12-24'::date, '300', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic period start expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f1000000-0000-4000-8000-0000000000a4', 'expense', '2023-12-25'::date, '400', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic period start expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f1000000-0000-4000-8000-0000000000a5', 'expense', '2023-12-30'::date, '5000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic period start expense'), NULL, '[]'::jsonb);

SELECT extensions.is(
  (SELECT end_on FROM public.reporting_period('2023-12-01')),
  '2023-12-31'::date,
  'with day 1 the December period ends on 31 December'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2023-12-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '6900',
  'with day 1 the December report counts every December expense'
);

-- Start day 25 through the owner's own RLS-protected update.
UPDATE public.user_preferences SET period_start_day = 25 WHERE user_id = auth.uid();

SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period(auth.uid(), '2024-01-01')),
  '2023-12-25'::date,
  'with day 25 the period named January 2024 starts on 25 December 2023'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period(auth.uid(), '2024-01-01')),
  '2024-01-24'::date,
  'with day 25 the period named January 2024 ends on 24 January 2024'
);
SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period(auth.uid(), '2023-12-01')),
  '2023-11-25'::date,
  'with day 25 the period named December 2023 starts on 25 November'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period(auth.uid(), '2023-12-01')),
  '2023-12-24'::date,
  'with day 25 the period named December 2023 ends on 24 December'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period(auth.uid(), '2024-02-01')),
  '2024-02-24'::date,
  'with day 25 a February period in a leap year ends on 24 February'
);
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2023-12-23'), '2023-12-01'::date,
  'a date two days before the start day belongs to the earlier period');
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2023-12-24'), '2023-12-01'::date,
  'the last day of a period belongs to that period');
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2023-12-25'), '2024-01-01'::date,
  'the start day opens the next period');
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2024-01-24'), '2024-01-01'::date,
  'the last day of the January period belongs to January');

-- A transaction on 23 December counts in the December period, not January.
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2023-12-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '1500',
  'with day 25 the December period counts 1 Dec, 23 Dec and 24 Dec expenses'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '5400',
  'with day 25 the January period counts 25 Dec and 30 Dec expenses'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_daily_cash_flow('2023-12-01') WHERE occurred_on = '2023-12-23'),
  1,
  'the 23 December expense is a daily row of the December period'
);

-- Last day of one period and first day of the next land in separate dashboard rows.
SELECT extensions.is(
  (SELECT total_amount FROM public.monthly_dashboard_totals('2024-01-01', 2)
   WHERE month_start = '2023-12-01' AND transaction_kind = 'expense' AND currency_code = 'JPY'),
  '1500',
  'the dashboard December row ends with the 24 December expense'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.monthly_dashboard_totals('2024-01-01', 2)
   WHERE month_start = '2024-01-01' AND transaction_kind = 'expense' AND currency_code = 'JPY'),
  '5400',
  'the dashboard January row starts with the 25 December expense'
);
SELECT extensions.is(
  (SELECT pg_catalog.array_agg(occurred_on ORDER BY occurred_on) FROM public.monthly_daily_cash_flow('2023-12-01')
   WHERE occurred_on BETWEEN '2023-12-23' AND '2023-12-25'),
  ARRAY['2023-12-23'::date, '2023-12-24'::date],
  'the December daily rows stop before 25 December'
);
SELECT extensions.is(
  (SELECT pg_catalog.array_agg(occurred_on ORDER BY occurred_on) FROM public.monthly_daily_cash_flow('2024-01-01')
   WHERE occurred_on BETWEEN '2023-12-23' AND '2023-12-25'),
  ARRAY['2023-12-25'::date],
  'the January daily rows start on 25 December'
);

-- Coverage is partial when an account opens partway through a period.
-- 28 December is inside the period named January 2024 (25 Dec - 24 Jan) but in the previous calendar month, so
-- January is partial only because of the period boundary; under calendar months it would be fully covered.
INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic late account', 'cash', 'JPY', '0', '2023-12-28');
SELECT extensions.is(
  (SELECT coverage_status FROM public.monthly_dashboard_totals('2024-01-01', 1)
   WHERE month_start = '2024-01-01' AND transaction_kind = 'expense' LIMIT 1),
  'partial_account_coverage',
  'an account opened on 28 December makes the period named January 2024 partial'
);

-- Naming cutoff: a start day of 15 puts 15 Jan in January, a start day of 16 keeps 15 Dec in December.
UPDATE public.user_preferences SET period_start_day = 15 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period(auth.uid(), '2027-01-01')),
  '2027-01-15'::date,
  'with day 15 the period named January 2027 starts on 15 January'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period(auth.uid(), '2027-01-01')),
  '2027-02-14'::date,
  'with day 15 the period named January 2027 ends on 14 February'
);
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2027-01-14'), '2026-12-01'::date,
  'with day 15, 14 January belongs to the period named December 2026');
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2027-01-15'), '2027-01-01'::date,
  'with day 15, 15 January opens the period named January 2027');

UPDATE public.user_preferences SET period_start_day = 16 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period(auth.uid(), '2027-01-01')),
  '2026-12-16'::date,
  'with day 16 the period named January 2027 starts on 16 December 2026'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period(auth.uid(), '2027-01-01')),
  '2027-01-15'::date,
  'with day 16 the period named January 2027 ends on 15 January'
);
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2026-12-15'), '2026-12-01'::date,
  'with day 16, 15 December belongs to the period named December 2026');
SELECT extensions.is(private.reporting_period_key_for_date(auth.uid(), '2026-12-16'), '2027-01-01'::date,
  'with day 16, 16 December opens the period named January 2027');

-- Back-to-back periods: no gaps and no overlaps, across year ends and for every tested start day.
UPDATE public.user_preferences SET period_start_day = 1 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2022-10-01'::date, '2025-03-01'::date, INTERVAL '1 month') AS keys(period_key)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), keys.period_key::date) AS current_period
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), (keys.period_key + INTERVAL '1 month')::date) AS next_period
   WHERE next_period.start_on <> current_period.end_on + 1),
  0,
  'with day 1 consecutive periods are contiguous'
);
UPDATE public.user_preferences SET period_start_day = 16 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2022-10-01'::date, '2025-03-01'::date, INTERVAL '1 month') AS keys(period_key)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), keys.period_key::date) AS current_period
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), (keys.period_key + INTERVAL '1 month')::date) AS next_period
   WHERE next_period.start_on <> current_period.end_on + 1),
  0,
  'with day 16 consecutive periods are contiguous'
);
UPDATE public.user_preferences SET period_start_day = 25 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2022-10-01'::date, '2025-03-01'::date, INTERVAL '1 month') AS keys(period_key)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), keys.period_key::date) AS current_period
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), (keys.period_key + INTERVAL '1 month')::date) AS next_period
   WHERE next_period.start_on <> current_period.end_on + 1),
  0,
  'with day 25 consecutive periods are contiguous across year ends'
);

-- Validation: the database refuses days outside 1-28.
SELECT extensions.throws_ok(
  $$UPDATE public.user_preferences SET period_start_day = 0 WHERE user_id = auth.uid()$$,
  '23514', NULL,
  'the database refuses period start day 0'
);
SELECT extensions.throws_ok(
  $$UPDATE public.user_preferences SET period_start_day = 29 WHERE user_id = auth.uid()$$,
  '23514', NULL,
  'the database refuses period start day 29'
);
UPDATE public.user_preferences SET period_start_day = 28 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT period_start_day::integer FROM public.user_preferences WHERE user_id = auth.uid()),
  28,
  'the database accepts period start day 28'
);
UPDATE public.user_preferences SET period_start_day = 25 WHERE user_id = auth.uid();

-- The owner's periods are current: the recent-period list ends with the current period.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.reporting_periods(3)),
  3,
  'the period list returns the requested number of periods'
);
SELECT extensions.is(
  (SELECT period_key FROM public.reporting_periods(3) ORDER BY period_key DESC LIMIT 1),
  (SELECT period_key FROM public.reporting_period()),
  'the period list ends with the current period'
);
SELECT extensions.is(
  (SELECT min(period_key) FROM public.reporting_periods(3)),
  ((SELECT period_key FROM public.reporting_period()) - INTERVAL '2 months')::date,
  'the period list runs back over consecutive period keys'
);

-- Another owner's id never reads defaults silently: the private resolver refuses it.
SELECT extensions.throws_ok(
  $$SELECT * FROM private.resolve_reporting_period('f1000000-0000-4000-8000-000000000002', '2024-01-01')$$,
  '42501', NULL,
  'the private resolver refuses another owner id'
);
SELECT extensions.throws_ok(
  $$SELECT private.reporting_period_key_for_date('f1000000-0000-4000-8000-000000000002', '2024-01-01')$$,
  '42501', NULL,
  'the period-key companion refuses another owner id'
);

-- Exhaustive: the key helper and the resolver agree for every date, not just the sampled ones.
UPDATE public.user_preferences SET period_start_day = 1 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2023-01-01'::date, '2025-12-31'::date, INTERVAL '1 day') AS days(day)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), private.reporting_period_key_for_date(auth.uid(), days.day::date)) AS period
   WHERE days.day::date NOT BETWEEN period.start_on AND period.end_on),
  0,
  'with day 1 every date from 2023 to 2025 lies inside the period its key resolves to'
);
UPDATE public.user_preferences SET period_start_day = 15 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2023-01-01'::date, '2025-12-31'::date, INTERVAL '1 day') AS days(day)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), private.reporting_period_key_for_date(auth.uid(), days.day::date)) AS period
   WHERE days.day::date NOT BETWEEN period.start_on AND period.end_on),
  0,
  'with day 15 every date from 2023 to 2025 lies inside the period its key resolves to'
);
UPDATE public.user_preferences SET period_start_day = 16 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2023-01-01'::date, '2025-12-31'::date, INTERVAL '1 day') AS days(day)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), private.reporting_period_key_for_date(auth.uid(), days.day::date)) AS period
   WHERE days.day::date NOT BETWEEN period.start_on AND period.end_on),
  0,
  'with day 16 every date from 2023 to 2025 lies inside the period its key resolves to'
);
UPDATE public.user_preferences SET period_start_day = 25 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2023-01-01'::date, '2025-12-31'::date, INTERVAL '1 day') AS days(day)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), private.reporting_period_key_for_date(auth.uid(), days.day::date)) AS period
   WHERE days.day::date NOT BETWEEN period.start_on AND period.end_on),
  0,
  'with day 25 every date from 2023 to 2025 lies inside the period its key resolves to'
);
UPDATE public.user_preferences SET period_start_day = 28 WHERE user_id = auth.uid();
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2023-01-01'::date, '2025-12-31'::date, INTERVAL '1 day') AS days(day)
   CROSS JOIN LATERAL private.resolve_reporting_period(auth.uid(), private.reporting_period_key_for_date(auth.uid(), days.day::date)) AS period
   WHERE days.day::date NOT BETWEEN period.start_on AND period.end_on),
  0,
  'with day 28 every date from 2023 to 2025 lies inside the period its key resolves to'
);

-- Another owner's setting never affects this owner.
UPDATE public.user_preferences SET period_start_day = 1 WHERE user_id = auth.uid();
RESET ROLE;
UPDATE public.user_preferences SET period_start_day = 25 WHERE user_id = 'f1000000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2023-12-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '6900',
  'another owner with day 25 does not change this owner December report'
);
-- RLS hides the other owner's row, so this update changes nothing.
UPDATE public.user_preferences SET period_start_day = 3 WHERE user_id = 'f1000000-0000-4000-8000-000000000002';

RESET ROLE;
SELECT extensions.is(
  (SELECT period_start_day::integer FROM public.user_preferences WHERE user_id = 'f1000000-0000-4000-8000-000000000002'),
  25,
  'this owner cannot change another owner preferences'
);

-- Anonymous callers cannot read the period list or save a start day.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.reporting_periods(3)$$,
  '42501', NULL,
  'anon cannot read the reporting period list'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_start_day(auth.uid(), 5)$$,
  '42501', NULL,
  'anon cannot save a reporting period start day'
);
RESET ROLE;
SET LOCAL ROLE authenticated;

-- Settings save (#101 review): an owner-checked upsert that also works when the owner has no preference row yet.
-- Owner 0001 has no row here, as on a fresh database, and the save must create it with the table defaults.
RESET ROLE;
DELETE FROM public.user_preferences WHERE user_id = 'f1000000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  public.save_reporting_period_start_day(auth.uid(), 20)::integer,
  20,
  'saving for an owner with no preference row returns the saved day'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT period_start_day::integer FROM public.user_preferences WHERE user_id = 'f1000000-0000-4000-8000-000000000001'),
  20,
  'the created preference row stores the chosen start day'
);
SELECT extensions.is(
  (SELECT base_currency || ' ' || timezone FROM public.user_preferences WHERE user_id = 'f1000000-0000-4000-8000-000000000001'),
  'JPY Asia/Tokyo',
  'the created preference row keeps the table defaults for currency and time zone'
);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  public.save_reporting_period_start_day(auth.uid(), 12)::integer,
  12,
  'saving again updates the existing row'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.user_preferences WHERE user_id = 'f1000000-0000-4000-8000-000000000001'),
  1,
  'the save keeps exactly one preference row per owner'
);
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_start_day(auth.uid(), 0)$$,
  '22023', NULL,
  'the save refuses period start day 0'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_start_day(auth.uid(), 29)$$,
  '22023', NULL,
  'the save refuses period start day 29'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_start_day(auth.uid(), NULL)$$,
  '22023', NULL,
  'the save refuses a missing period start day'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_start_day('f1000000-0000-4000-8000-000000000002', 5)$$,
  '42501', NULL,
  'the save refuses another owner id'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT period_start_day::integer FROM public.user_preferences WHERE user_id = 'f1000000-0000-4000-8000-000000000002'),
  25,
  'a refused save leaves the other owner preference unchanged'
);

SELECT * FROM extensions.finish();
ROLLBACK;
