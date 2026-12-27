BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

CREATE TEMP TABLE reporting_period_test_context AS
SELECT base.today,
       base.current_month,
       (base.current_month + INTERVAL '1 month')::date AS next_month,
       (base.current_month + INTERVAL '1 month' - INTERVAL '1 day')::date AS current_month_last_day,
       (base.current_month - INTERVAL '1 month')::date AS previous_month,
       (base.current_month - INTERVAL '2 months')::date AS first_account_opening
FROM (
  SELECT (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today,
         pg_catalog.date_trunc('month', pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS current_month
) AS base;
GRANT SELECT ON TABLE pg_temp.reporting_period_test_context TO authenticated;

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'reporting-period-owner@local.test', now(), now()),
  ('e1000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'reporting-period-other@local.test', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1000000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('e1000000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

-- The private resolver accepts only the signed-in owner (#101), so the owner claim is set before the pure checks.
SET LOCAL request.jwt.claim.sub = 'e1000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';

-- Pure resolver: calendar-month bounds, year end, leap and non-leap February.
SELECT extensions.is(
  (SELECT start_on FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', '2027-01-01')),
  '2027-01-01'::date,
  'the resolver starts a January period on its first day'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', '2027-01-01')),
  '2027-01-31'::date,
  'the resolver ends a January period on its last day'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', '2026-12-01')),
  '2026-12-31'::date,
  'the December period ends on 31 December, not in the following year'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', '2024-02-01')),
  '2024-02-29'::date,
  'a February period in a leap year ends on 29 February'
);
SELECT extensions.is(
  (SELECT end_on FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', '2023-02-01')),
  '2023-02-28'::date,
  'a February period in a non-leap year ends on 28 February'
);

-- Companion: local date to period key.
SELECT extensions.is(
  private.reporting_period_key_for_date('e1000000-0000-4000-8000-000000000001', '2024-02-29'),
  '2024-02-01'::date,
  'the leap day belongs to the February period key'
);
SELECT extensions.is(
  private.reporting_period_key_for_date('e1000000-0000-4000-8000-000000000001', '2024-02-01'),
  '2024-02-01'::date,
  'the first day of a month maps to its own period key'
);
SELECT extensions.is(
  private.reporting_period_key_for_date('e1000000-0000-4000-8000-000000000001', '2026-12-31'),
  '2026-12-01'::date,
  'the last day of December maps to the December period key'
);
SELECT extensions.is(
  private.reporting_period_key_for_date('e1000000-0000-4000-8000-000000000001', '2027-01-01'),
  '2027-01-01'::date,
  'the first day of January maps to the January period key'
);

-- Resolver input validation.
SELECT extensions.throws_ok(
  $$SELECT * FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', '2026-12-15')$$,
  '22023', NULL,
  'the resolver rejects a period key that is not the first calendar day'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM private.resolve_reporting_period(NULL, '2026-12-01')$$,
  '22023', NULL,
  'the resolver rejects a NULL owner'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM private.resolve_reporting_period('e1000000-0000-4000-8000-000000000001', NULL)$$,
  '22023', NULL,
  'the resolver rejects a NULL period key'
);
SELECT extensions.throws_ok(
  $$SELECT private.reporting_period_key_for_date(NULL, '2026-12-01')$$,
  '22023', NULL,
  'the companion rejects a NULL owner'
);
SELECT extensions.throws_ok(
  $$SELECT private.reporting_period_key_for_date('e1000000-0000-4000-8000-000000000001', NULL)$$,
  '22023', NULL,
  'the companion rejects a NULL local date'
);

-- Grants: the private helpers are callable by authenticated users only.
SELECT extensions.ok(
  has_function_privilege('authenticated', 'private.resolve_reporting_period(uuid, date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'private.reporting_period_key_for_date(uuid, date)', 'EXECUTE'),
  'authenticated users may execute the private resolver and companion'
);
SELECT extensions.ok(
  NOT has_function_privilege('anon', 'private.resolve_reporting_period(uuid, date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'private.reporting_period_key_for_date(uuid, date)', 'EXECUTE'),
  'the anonymous role may not execute the private resolver or companion'
);

-- Public RPC as the owner.
SET LOCAL request.jwt.claim.sub = 'e1000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic reporting period account', 'bank', 'JPY', '0', (SELECT first_account_opening FROM pg_temp.reporting_period_test_context));
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic reporting period expense');

SELECT extensions.is(
  (SELECT period_key FROM public.reporting_period()),
  (SELECT current_month FROM pg_temp.reporting_period_test_context),
  'with no key the owner gets the current period key in Asia/Tokyo'
);
SELECT extensions.is(
  (SELECT start_on FROM public.reporting_period()),
  (SELECT current_month FROM pg_temp.reporting_period_test_context),
  'with no key the current period starts on its first day'
);
SELECT extensions.is(
  (SELECT end_on FROM public.reporting_period()),
  (SELECT current_month_last_day FROM pg_temp.reporting_period_test_context),
  'with no key the current period ends on its last day'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.reporting_period()),
  1,
  'the reporting period RPC returns exactly one row'
);
SELECT extensions.is(
  (SELECT period_key FROM public.reporting_period('2024-02-01')),
  '2024-02-01'::date,
  'a given key is returned as the period key'
);
SELECT extensions.is(
  (SELECT end_on FROM public.reporting_period('2024-02-01')),
  '2024-02-29'::date,
  'a given leap-year February ends on 29 February'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.reporting_period((SELECT previous_month + 3 FROM pg_temp.reporting_period_test_context))$$,
  '22023', 'month start must be the first calendar day',
  'the reporting period RPC requires the first calendar day'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.reporting_period((SELECT (next_month + INTERVAL '12 months')::date FROM pg_temp.reporting_period_test_context))$$,
  '22023', 'future months are not available in historical reporting',
  'the reporting period RPC rejects a month more than 12 ahead'
);
SELECT extensions.is(
  (SELECT period_key FROM public.reporting_period((SELECT next_month FROM pg_temp.reporting_period_test_context))),
  (SELECT next_month FROM pg_temp.reporting_period_test_context),
  'the reporting period RPC opens the next month'
);

-- Shape-only period key check: the first day of any month is a key, nothing else is.
SELECT extensions.ok(private.is_period_key('2027-01-01'), 'the first day of a month is a period key');
SELECT extensions.ok(NOT private.is_period_key('2027-01-02'), 'a day that is not the first of a month is not a period key');
SELECT extensions.ok(NOT private.is_period_key(NULL), 'a NULL is not a period key');

-- Every monthly report refuses a key that is not the first calendar day, with the existing message.
SELECT extensions.throws_ok(
  $$SELECT * FROM public.transaction_totals('2026-12-15')$$,
  '22023', 'month start must be the first calendar day',
  'transaction totals refuse a key that is not the first calendar day'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_dashboard_totals('2026-12-15', 3)$$,
  '22023', 'month start must be the first calendar day',
  'dashboard totals refuse a key that is not the first calendar day'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_category_spending('2026-12-15')$$,
  '22023', 'month start must be the first calendar day',
  'category spending refuses a key that is not the first calendar day'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_daily_cash_flow('2026-12-15')$$,
  '22023', 'month start must be the first calendar day',
  'daily cash flow refuses a key that is not the first calendar day'
);

-- Leap-day report check: 2024-02-29 is counted in February and not in March.
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic leap-day expense');
INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic leap-day account', 'bank', 'JPY', '0', '2024-01-01');
SELECT public.post_transaction(
  'e1000000-0000-4000-8000-000000000010', 'expense',
  '2024-02-29'::date, '1234', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic leap-day expense'),
  NULL, '[]'::jsonb
);
SELECT extensions.is(
  (SELECT total_amount FROM public.transaction_totals('2024-02-01') WHERE transaction_kind = 'expense' AND currency_code = 'JPY'),
  '1234',
  'a posted expense dated 29 February is counted in the February report'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.transaction_totals('2024-03-01') WHERE transaction_kind = 'expense'),
  0,
  'a posted expense dated 29 February is not counted in the March report'
);

-- Anonymous and non-owner callers are refused.
RESET ROLE;
SET LOCAL request.jwt.claim.sub = 'e1000000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e1000000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.reporting_period()$$,
  '42501', 'database owner authorization required',
  'a non-owner cannot call the reporting period RPC'
);

RESET ROLE;
RESET request.jwt.claim.sub;
RESET request.jwt.claims;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.reporting_period()$$,
  '42501', NULL,
  'an anonymous caller cannot call the reporting period RPC'
);

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
