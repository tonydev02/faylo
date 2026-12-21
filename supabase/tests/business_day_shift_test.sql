BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #102: the optional business-day shift. A start day that is a non-business day moves back to the closest
-- earlier business day. Fixed past dates keep the assertions independent of the day the suite runs.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f2000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'business-day-owner@local.test', now(), now()),
  ('f2000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'business-day-other@local.test', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f2000000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone, period_start_day, period_start_shift)
VALUES
  ('f2000000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo', 25, 'none'),
  ('f2000000-0000-4000-8000-000000000002', 'JPY', 'Asia/Tokyo', 25, 'previous_business_day');

-- Holiday reference data: loaded by migration, one row per listed national holiday.
-- The check does not pin a row count, so the yearly refresh (which adds rows) does not break it: every year from 1955
-- to 2027 has holiday rows, and the rows are never empty or duplicated by year.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series(1955, 2027) AS years(year)
   WHERE NOT EXISTS (
     SELECT 1 FROM public.japanese_national_holidays AS holiday
     WHERE EXTRACT(YEAR FROM holiday.holiday_on)::integer = years.year
   )),
  0,
  'every year from 1955 to 2027 has at least one holiday row'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.japanese_national_holidays
   WHERE holiday_on IN ('1955-01-01', '2024-02-23', '2027-01-01')),
  3,
  'sample holidays from the first year, a 2024 holiday and a 2027 holiday are present'
);
SELECT extensions.is(
  (SELECT holiday_name FROM public.japanese_national_holidays WHERE holiday_on = '2022-09-23'),
  '秋分の日',
  'the autumn equinox of 2022 is listed'
);
SELECT extensions.is(
  (SELECT holiday_name FROM public.japanese_national_holidays WHERE holiday_on = '2024-02-23'),
  '天皇誕生日',
  'the Emperor''s Birthday of 2024 is listed'
);
SELECT extensions.is(
  (SELECT holiday_name FROM public.japanese_national_holidays WHERE holiday_on = '2024-02-12'),
  '休日',
  'the 2024 substitute holiday in the Cabinet Office list is listed'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.japanese_national_holidays WHERE holiday_on = '2027-11-23'),
  1,
  'the last listed holiday, 23 November 2027, is present'
);

-- Business-day rule through the explicit-settings resolver (no owner needed).
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2025-02-01', 25, 'previous_business_day')),
  '2025-01-24'::date,
  'a Saturday 25th moves back to Friday 24 January 2025'
);
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2025-02-01', 25, 'none')),
  '2025-01-25'::date,
  'with the shift off a Saturday 25th stays on the 25th'
);
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2024-09-01', 25, 'previous_business_day')),
  '2024-08-23'::date,
  'a Sunday 25th moves back past Saturday to Friday 23 August 2024'
);
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2022-10-01', 25, 'previous_business_day')),
  '2022-09-22'::date,
  'Sep 2022: the 25th is a Sunday and the 23rd is the autumn equinox, so the start is Thursday 22 September'
);
SELECT extensions.is(
  (SELECT end_on FROM private.reporting_period_bounds('2022-09-01', 25, 'previous_business_day')),
  '2022-09-21'::date,
  'the period before Sep 2022 ends the day before the shifted start'
);
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2024-03-01', 25, 'previous_business_day')),
  '2024-02-22'::date,
  'Feb 2024: the 25th is a Sunday and the 23rd is the Emperor''s Birthday, so the start is Thursday 22 February'
);

-- New Year rule: 31 December, 2 January and 3 January are non-business days with or without a holiday row.
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2027-01-01', 2, 'previous_business_day')),
  '2026-12-30'::date,
  'start day 2 in January 2027: 2 January is a Saturday and 31 December is a fixed non-business day, so 30 December'
);
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2025-01-01', 3, 'previous_business_day')),
  '2024-12-30'::date,
  'start day 3 in January 2025 walks back over 3 Jan, 2 Jan, 1 Jan (holiday) and 31 Dec to 30 December'
);
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2025-01-01', 2, 'none')),
  '2025-01-02'::date,
  'with the shift off the New Year start day stays on 2 January'
);

-- A year with no holiday rows shifts on weekends only. The rows are deleted inside a savepoint and restored after it.
SAVEPOINT before_holiday_delete;
DELETE FROM public.japanese_national_holidays WHERE holiday_on BETWEEN '2022-01-01' AND '2022-12-31';
SELECT extensions.is(
  (SELECT start_on FROM private.reporting_period_bounds('2022-10-01', 25, 'previous_business_day')),
  '2022-09-23'::date,
  'without 2022 holiday rows, Sep 2022 shifts over the weekend only and lands on Friday 23 September'
);
SELECT extensions.is(
  private.holiday_data_missing_years('2022-06-01'::date),
  '{2022}'::integer[],
  'the missing-data check reports the year with no holiday rows'
);
SELECT extensions.is(
  private.holiday_data_missing_years('2026-06-01'::date),
  '{}'::integer[],
  'the missing-data check reports nothing when the year and the year ahead are covered'
);
SELECT extensions.is(
  private.holiday_data_missing_years('2040-06-01'::date),
  '{2040,2041}'::integer[],
  'the missing-data check reports every uncovered year from now until a year ahead'
);
ROLLBACK TO SAVEPOINT before_holiday_delete;

-- Periods, shifted boundaries and the name rule.
-- Owner-level resolution: the owner's stored settings drive the resolver, the key lookup and the reports.
SET LOCAL request.jwt.claim.sub = 'f2000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f2000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- Shift off (the owner's stored setting): start day 25 behaves exactly as the #101 start-day rule.
SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period(auth.uid(), '2025-02-01')),
  '2025-01-25'::date,
  'shift off: the period named February 2025 starts on 25 January'
);

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic business day account', 'bank', 'JPY', '0', '2023-01-01');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic business day expense');
SELECT public.post_transaction('f2000000-0000-4000-8000-0000000000a1', 'expense', '2025-01-24'::date, '1000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic business day expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f2000000-0000-4000-8000-0000000000a2', 'expense', '2025-01-23'::date, '200', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic business day expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f2000000-0000-4000-8000-0000000000a3', 'expense', '2025-02-10'::date, '3000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic business day expense'), NULL, '[]'::jsonb);

SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2025-02-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '3000',
  'shift off: the 24 January expense falls in the January period'
);

-- Shift on for the owner: the early paycheck boundary moves the 24 January expense into the February period.
UPDATE public.user_preferences SET period_start_shift = 'previous_business_day' WHERE user_id = auth.uid();

SELECT extensions.is(
  (SELECT start_on FROM public.reporting_period('2025-02-01')),
  '2025-01-24'::date,
  'shift on: reporting_period returns the shifted start for February 2025'
);
SELECT extensions.is(
  (SELECT period_key FROM public.reporting_period('2025-02-01')),
  '2025-02-01'::date,
  'shift on: the shifted period keeps its name key'
);
SELECT extensions.is(
  (SELECT end_on FROM public.reporting_period('2025-01-01')),
  '2025-01-23'::date,
  'shift on: the January 2025 period ends the day before the shifted start'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2025-02-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '4000',
  'shift on: the February period counts the 24 January and 10 February expenses'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2025-01-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '200',
  'shift on: the January period counts only the 23 January expense'
);
SELECT extensions.is(
  private.reporting_period_key_for_date(auth.uid(), '2025-01-24'),
  '2025-02-01'::date,
  'shift on: 24 January belongs to the February period'
);
SELECT extensions.is(
  private.reporting_period_key_for_date(auth.uid(), '2025-01-23'),
  '2025-01-01'::date,
  'shift on: 23 January belongs to the January period'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_dashboard_totals('2025-02-01', 2)
   WHERE month_start IN ('2025-01-01', '2025-02-01') AND transaction_kind = 'expense' AND included_transaction_count > 0),
  2,
  'shift on: the dashboard keeps one row per named period and the shifted expense is in February'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.monthly_dashboard_totals('2025-02-01', 2)
   WHERE month_start = '2025-02-01' AND transaction_kind = 'expense' AND currency_code = 'JPY'),
  '4000',
  'shift on: the dashboard February row agrees with the transaction totals'
);

-- Contiguity across the shifted boundary and the New Year rule: no gaps or overlaps between periods.
SELECT extensions.is(
  (SELECT end_on + 1 FROM public.reporting_period('2025-01-01')),
  (SELECT start_on FROM public.reporting_period('2025-02-01')),
  'shift on: consecutive periods are back-to-back across the shifted boundary'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM (
     SELECT p.end_on, LEAD(p.start_on) OVER (ORDER BY p.period_key) AS next_start_on
     FROM public.reporting_periods(6) AS p
   ) AS neighbours
   WHERE neighbours.next_start_on IS NOT NULL AND neighbours.end_on + 1 <> neighbours.next_start_on),
  0,
  'shift on: the recent periods list has no gap or overlap between neighbouring periods'
);

-- The exhaustive check: for every date in two years and every start day, the key found for the date is the period
-- whose shifted bounds contain it, and the periods are contiguous.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series('2024-01-01'::date, '2025-12-31'::date, INTERVAL '1 day') AS day(d)
   CROSS JOIN generate_series(1, 28) AS sd(start_day)
   CROSS JOIN LATERAL (SELECT private.reporting_period_key_for_settings(sd.start_day, 'previous_business_day', day.d::date) AS key) AS k
   CROSS JOIN LATERAL (SELECT bounds.start_on, bounds.end_on FROM private.reporting_period_bounds(k.key, sd.start_day, 'previous_business_day') AS bounds) AS b
   WHERE NOT (b.start_on <= day.d::date AND day.d::date <= b.end_on)),
  0,
  'every date in 2024 and 2025 belongs to the period whose shifted bounds contain it, for every start day'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series(1, 28) AS sd(start_day)
   CROSS JOIN generate_series('2024-01-01'::date, '2025-11-01'::date, INTERVAL '1 month') AS month_step(m)
   CROSS JOIN LATERAL (SELECT bounds.end_on FROM private.reporting_period_bounds(month_step.m::date, sd.start_day, 'previous_business_day') AS bounds) AS current_bounds
   CROSS JOIN LATERAL (SELECT bounds.start_on FROM private.reporting_period_bounds((month_step.m + INTERVAL '1 month')::date, sd.start_day, 'previous_business_day') AS bounds) AS next_bounds
   WHERE current_bounds.end_on + 1 <> next_bounds.start_on),
  0,
  'every named period ends the day before the next named period starts, for every start day'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM generate_series(1, 28) AS sd(start_day)
   CROSS JOIN generate_series('2024-01-01'::date, '2025-12-31'::date, INTERVAL '1 month') AS month_step(m)
   CROSS JOIN LATERAL (SELECT bounds.start_on FROM private.reporting_period_bounds(month_step.m::date, sd.start_day, 'previous_business_day') AS bounds) AS shifted
   CROSS JOIN LATERAL (SELECT bounds.start_on FROM private.reporting_period_bounds(month_step.m::date, sd.start_day, 'none') AS bounds) AS nominal
   WHERE shifted.start_on > nominal.start_on OR nominal.start_on - shifted.start_on > 10),
  0,
  'the shift only moves a start back, and by at most ten days'
);

-- Name rule: the shift never changes a period name. Every period key is still the first day of a month.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.reporting_periods(12) WHERE period_key <> date_trunc('month', period_key)::date),
  0,
  'every listed period is named after a calendar month'
);

-- Settings preview: the candidate list resolves today's period for each candidate setting from the same rules.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.reporting_period_preview()),
  56,
  'the settings preview lists 28 start days for each of the two shift options'
);
SELECT extensions.is(
  (SELECT period_key FROM public.reporting_period_preview()
   WHERE period_start_day = 25 AND period_start_shift = 'previous_business_day'),
  private.reporting_period_key_for_settings(25, 'previous_business_day', (now() AT TIME ZONE 'Asia/Tokyo')::date),
  'the settings preview agrees with the resolver for a candidate setting'
);
SELECT extensions.is(
  (SELECT start_on FROM public.reporting_period_preview()
   WHERE period_start_day = 25 AND period_start_shift = 'previous_business_day'),
  (SELECT start_on FROM private.reporting_period_bounds(
     private.reporting_period_key_for_settings(25, 'previous_business_day', (now() AT TIME ZONE 'Asia/Tokyo')::date),
     25, 'previous_business_day')),
  'the settings preview start agrees with the shifted bounds'
);

-- Save RPC: refuses invalid shift values and foreign ids; updates the owner's own row.
SELECT extensions.is(
  (SELECT period_start_shift FROM public.save_reporting_period_settings(auth.uid(), 25, 'none')),
  'none',
  'the save RPC switches the shift off and returns the saved value'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_settings(auth.uid(), 25, 'next_business_day')$$,
  '22023', NULL,
  'the save RPC refuses an unknown shift value'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_settings(auth.uid(), 25, NULL)$$,
  '22023', NULL,
  'the save RPC refuses a missing shift value'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_settings(auth.uid(), 29, 'none')$$,
  '22023', NULL,
  'the save RPC refuses a start day outside 1 to 28'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_settings('f2000000-0000-4000-8000-000000000002', 25, 'none')$$,
  '42501', NULL,
  'the save RPC refuses another owner id'
);

-- Anonymous visitors cannot read the holiday table or call the new functions.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT pg_catalog.count(*) FROM public.japanese_national_holidays$$,
  '42501', NULL,
  'anon cannot read the holiday table'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.reporting_period_preview()$$,
  '42501', NULL,
  'anon cannot call the settings preview'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.holiday_data_missing_years()$$,
  '42501', NULL,
  'anon cannot call the missing-data check'
);
SELECT extensions.throws_ok(
  $$SELECT public.save_reporting_period_settings('f2000000-0000-4000-8000-000000000001', 25, 'none')$$,
  '42501', NULL,
  'anon cannot call the settings save'
);
SELECT extensions.throws_ok(
  $$SELECT private.is_non_business_day('2025-01-24')$$,
  '42501', NULL,
  'anon cannot call the business-day rule'
);
RESET ROLE;

-- Authenticated users read holidays but cannot write them.
SET LOCAL ROLE authenticated;
SELECT extensions.ok(
  (SELECT pg_catalog.count(*) > 0 FROM public.japanese_national_holidays),
  'an authenticated owner can read the holiday table'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.japanese_national_holidays (holiday_on, holiday_name) VALUES ('2030-01-01', 'Synthetic')$$,
  '42501', NULL,
  'an authenticated user cannot insert a holiday'
);
SELECT extensions.throws_ok(
  $$UPDATE public.japanese_national_holidays SET holiday_name = 'Synthetic' WHERE holiday_on = '2022-09-23'$$,
  '42501', NULL,
  'an authenticated user cannot update a holiday'
);
SELECT extensions.throws_ok(
  $$DELETE FROM public.japanese_national_holidays WHERE holiday_on = '2022-09-23'$$,
  '42501', NULL,
  'an authenticated user cannot delete a holiday'
);
RESET ROLE;

-- The other owner's shift setting never affects this owner: the owner stays on the default (shift off).
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period(auth.uid(), '2025-02-01')),
  '2025-01-25'::date,
  'the other owner''s shift does not move this owner''s periods'
);
RESET ROLE;

-- Save RPC, no-row insert: an owner without a preference row gets one with the table defaults for the other columns.
RESET ROLE;
DELETE FROM public.user_preferences WHERE user_id = 'f2000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claim.sub = 'f2000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f2000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT period_start_shift FROM public.save_reporting_period_settings(auth.uid(), 16, 'previous_business_day')),
  'previous_business_day',
  'the save RPC inserts a row with the shift when the owner has none'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT period_start_day::integer FROM public.user_preferences WHERE user_id = 'f2000000-0000-4000-8000-000000000001'),
  16,
  'the no-row insert stores the start day'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.user_preferences WHERE user_id = 'f2000000-0000-4000-8000-000000000001'),
  1,
  'the no-row insert creates exactly one preference row'
);

SELECT * FROM extensions.finish();
ROLLBACK;
