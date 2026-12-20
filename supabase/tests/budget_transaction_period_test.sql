BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #103: budgets and transaction month totals use the owner's reporting periods. Fixed past dates keep the
-- assertions independent of the day the suite runs.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f3000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'budget-period-owner@local.test', now(), now()),
  ('f3000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'budget-period-other@local.test', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f3000000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES
  ('f3000000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

SET LOCAL request.jwt.claim.sub = 'f3000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f3000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic budget period account', 'bank', 'JPY', '0', '2023-01-01');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic budget period expense');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'income', 'Synthetic budget period income');

-- Fixture (expense, JPY): 23 Dec 2023 200, 25 Dec 2023 400, 10 Jan 2024 300, 24 Jan 2024 100, 25 Jan 2024 900.
-- With start day 25 the period January 2024 is 25 Dec 2023 to 24 Jan 2024: 400 + 300 + 100 = 800.
-- With start day 1 it is calendar January: 300 + 100 + 900 = 1300.
SELECT public.post_transaction('f3000000-0000-4000-8000-0000000000a1', 'expense', '2023-12-23'::date, '200', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f3000000-0000-4000-8000-0000000000a2', 'expense', '2023-12-25'::date, '400', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f3000000-0000-4000-8000-0000000000a3', 'expense', '2024-01-10'::date, '300', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f3000000-0000-4000-8000-0000000000a4', 'expense', '2024-01-24'::date, '100', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period expense'), NULL, '[]'::jsonb);
SELECT public.post_transaction('f3000000-0000-4000-8000-0000000000a5', 'expense', '2024-01-25'::date, '900', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period expense'), NULL, '[]'::jsonb);

-- Income on 26 Dec 2023 falls in the period January 2024 with start day 25 (and in December 2023 with start day 1).
SELECT public.post_transaction('f3000000-0000-4000-8000-0000000000b1', 'income', '2023-12-26'::date, '5000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period income'), NULL, '[]'::jsonb);

-- A budget keyed to the January 2024 period (its period key is 2024-01-01).
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES (
  auth.uid(),
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic budget period expense'),
  '2024-01-01',
  1000
);

-- Calendar months (start day 1): the budget measures calendar January.
SELECT extensions.is(
  (SELECT native_total FROM public.monthly_category_spending('2024-01-01')
   WHERE category_name = 'Synthetic budget period expense' AND currency_code = 'JPY'),
  '1300',
  'with day 1 the January 2024 budget measures calendar January spending'
);

-- Start day 25 through the saved setting: the January 2024 budget follows the new range.
SELECT extensions.is(
  public.save_reporting_period_start_day(auth.uid(), 25)::integer,
  25,
  'the owner saves start day 25'
);
SELECT extensions.is(
  (SELECT start_on FROM public.reporting_period('2024-01-01')),
  '2023-12-25'::date,
  'with day 25 the January 2024 period starts on 25 December 2023'
);
SELECT extensions.is(
  (SELECT end_on FROM public.reporting_period('2024-01-01')),
  '2024-01-24'::date,
  'with day 25 the January 2024 period ends on 24 January 2024'
);
SELECT extensions.is(
  (SELECT native_total FROM public.monthly_category_spending('2024-01-01')
   WHERE category_name = 'Synthetic budget period expense' AND currency_code = 'JPY'),
  '800',
  'with day 25 the January 2024 budget measures 25 December to 24 January spending'
);
SELECT extensions.is(
  (SELECT budget_limit_jpy FROM public.monthly_category_spending('2024-01-01')
   WHERE category_name = 'Synthetic budget period expense' AND currency_code = 'JPY'),
  '1000',
  'the January 2024 budget limit is reported against the period'
);

-- The companion function maps a local date to its period key. With start day 25 a date from 25 to 31 December belongs to
-- the next month's period, and the current key from reporting_periods is the companion key for today (owner timezone).
SELECT extensions.is(
  private.reporting_period_key_for_date(auth.uid(), '2023-12-27'::date),
  '2024-01-01'::date,
  'with start day 25 a local date of 27 December is in the next month''s period'
);
SELECT extensions.is(
  (SELECT period_key FROM public.reporting_periods(1)),
  private.reporting_period_key_for_date(auth.uid(), (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date),
  'the current key from reporting_periods is the companion key for today in the owner timezone'
);

-- Changing the setting keeps the budget's key and amount.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.category_budgets WHERE user_id = auth.uid()),
  1,
  'changing the start day keeps exactly one budget row'
);
SELECT extensions.is(
  (SELECT month_start FROM public.category_budgets WHERE user_id = auth.uid()),
  '2024-01-01'::date,
  'changing the start day keeps the budget month key'
);
SELECT extensions.is(
  (SELECT limit_jpy FROM public.category_budgets WHERE user_id = auth.uid()),
  1000::numeric,
  'changing the start day keeps the budget amount'
);
SELECT extensions.is(
  public.save_reporting_period_start_day(auth.uid(), 1)::integer,
  1,
  'the owner saves start day 1 again'
);
SELECT extensions.is(
  (SELECT limit_jpy FROM public.category_budgets WHERE user_id = auth.uid() AND month_start = '2024-01-01'),
  1000::numeric,
  'saving start day 1 again keeps the budget amount under the same key'
);
SELECT extensions.is(
  (SELECT native_total FROM public.monthly_category_spending('2024-01-01')
   WHERE category_name = 'Synthetic budget period expense' AND currency_code = 'JPY'),
  '1300',
  'the budget follows its period back to calendar January when the start day returns to 1'
);
SELECT public.save_reporting_period_start_day(auth.uid(), 25);

-- Transaction month totals equal the Dashboard monthly totals for the same period.
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  (SELECT total_amount FROM public.monthly_dashboard_totals('2024-01-01', 1) WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  'transaction totals and the Dashboard monthly summary agree on the expense total'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '800',
  'the January 2024 transaction totals cover 25 December to 24 January'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'expense'),
  (SELECT resolved_total_jpy FROM public.monthly_dashboard_totals('2024-01-01', 1) WHERE transaction_kind = 'expense'),
  'transaction totals and the Dashboard monthly summary agree on the resolved JPY expense total'
);
SELECT extensions.is(
  (SELECT included_transaction_count FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'expense'),
  (SELECT included_transaction_count FROM public.monthly_dashboard_totals('2024-01-01', 1) WHERE transaction_kind = 'expense'),
  'transaction totals and the Dashboard monthly summary count the same expenses'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'income' AND currency_code = 'JPY'),
  (SELECT total_amount FROM public.monthly_dashboard_totals('2024-01-01', 1) WHERE transaction_kind = 'income' AND currency_code = 'JPY'),
  'transaction totals and the Dashboard monthly summary agree on the income total'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'income'),
  (SELECT resolved_total_jpy FROM public.monthly_dashboard_totals('2024-01-01', 1) WHERE transaction_kind = 'income'),
  'transaction totals and the Dashboard monthly summary agree on the resolved JPY income total'
);
SELECT extensions.is(
  (SELECT included_transaction_count FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'income'),
  (SELECT included_transaction_count FROM public.monthly_dashboard_totals('2024-01-01', 1) WHERE transaction_kind = 'income'),
  'transaction totals and the Dashboard monthly summary count the same income'
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2024-01-01') WHERE transaction_kind = 'income' AND currency_code = 'JPY'),
  '5000',
  'the January 2024 income total covers 25 December 2023 to 24 January 2024'
);

-- Another owner's setting never affects this owner.
SELECT public.save_reporting_period_start_day(auth.uid(), 1);
-- Another owner's preference is written as the database owner (the owner's own session cannot write it).
RESET ROLE;
INSERT INTO public.user_preferences (user_id, base_currency, timezone, period_start_day)
VALUES ('f3000000-0000-4000-8000-000000000002', 'JPY', 'Asia/Tokyo', 15);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT start_on FROM public.reporting_period('2024-01-01')),
  '2024-01-01'::date,
  'another owner with start day 15 does not change this owner January 2024 start'
);
SELECT extensions.is(
  (SELECT end_on FROM public.reporting_period('2024-01-01')),
  '2024-01-31'::date,
  'another owner with start day 15 does not change this owner January 2024 end'
);
SELECT extensions.is(
  (SELECT native_total FROM public.monthly_category_spending('2024-01-01')
   WHERE category_name = 'Synthetic budget period expense' AND currency_code = 'JPY'),
  '1300',
  'another owner start day does not change this owner budget measurement'
);

SELECT * FROM extensions.finish();
ROLLBACK;
