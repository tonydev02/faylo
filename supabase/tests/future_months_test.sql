BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.plan(35);

-- Issue #231: the next 12 periods can be read, and nothing about today changes. Synthetic identities and amounts only.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at) VALUES
  ('e2310000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'future-owner@test.invalid', now(), now()),
  ('e2310000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'future-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e2310000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone) VALUES
  ('e2310000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo'),
  ('e2310000-0000-4000-8000-000000000002', 'JPY', 'Asia/Tokyo');
SET LOCAL request.jwt.claim.sub = 'e2310000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e2310000-0000-4000-8000-000000000001","role":"authenticated"}';

INSERT INTO public.categories (user_id, kind, name) VALUES
  ('e2310000-0000-4000-8000-000000000001', 'expense', 'Food'),
  ('e2310000-0000-4000-8000-000000000001', 'income', 'Salary');
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of) VALUES
  ('e2312000-0000-4000-8000-000000000001', 'e2310000-0000-4000-8000-000000000001', 'Future bank A', 'bank', 'JPY', 100000, '2020-01-01'),
  ('e2312000-0000-4000-8000-000000000002', 'e2310000-0000-4000-8000-000000000001', 'Future bank B', 'bank', 'JPY', 0, '2020-01-01');
INSERT INTO public.payment_methods (id, user_id, name, method_kind, linked_account_id) VALUES
  ('e2312100-0000-4000-8000-000000000001', 'e2310000-0000-4000-8000-000000000001', 'Future cash', 'cash', 'e2312000-0000-4000-8000-000000000001'),
  ('e2312100-0000-4000-8000-000000000002', 'e2310000-0000-4000-8000-000000000001', 'Future card', 'credit_card', NULL);

CREATE TEMP TABLE future_results (label text PRIMARY KEY, value jsonb);
GRANT ALL ON pg_temp.future_results TO authenticated;

-- k(n): the period key n months from the current period. today(): the owner's local date.
CREATE FUNCTION pg_temp.k(p_offset integer) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (period_key + make_interval(months => p_offset))::date FROM public.reporting_period()
$$;
CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (now() AT TIME ZONE 'Asia/Tokyo')::date
$$;

-- An income or expense as the app saves it: yen has its identity conversion, a future foreign row is pending.
-- Yen moves bank A; dollars are unassigned.
CREATE FUNCTION pg_temp.post(p_kind text, p_on date, p_amount text, p_currency text DEFAULT 'JPY') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  v_yen boolean := p_currency = 'JPY';
BEGIN
  v_id := public.post_transaction(
    gen_random_uuid(), p_kind::public.transaction_kind, p_on, p_amount, p_currency,
    (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = CASE p_kind WHEN 'income' THEN 'Salary' ELSE 'Food' END),
    CASE WHEN v_yen THEN 'e2312100-0000-4000-8000-000000000001'::uuid END,
    CASE WHEN v_yen THEN jsonb_build_array(jsonb_build_object(
      'account_id', 'e2312000-0000-4000-8000-000000000001',
      'amount', CASE p_kind WHEN 'income' THEN p_amount ELSE '-' || p_amount END, 'currency_code', 'JPY')) ELSE '[]'::jsonb END,
    'manual', 'Synthetic future row');
  IF v_yen THEN
    PERFORM public.record_transaction_reporting_fx_snapshot(v_id, gen_random_uuid(), 'resolved', 1, 'identity', NULL, p_on, NULL, '{}'::jsonb, NULL, '[]'::jsonb, NULL, NULL);
  ELSE
    PERFORM public.record_transaction_reporting_fx_snapshot(v_id, gen_random_uuid(), 'pending_future', NULL, 'unresolved', NULL, NULL, NULL, '{}'::jsonb, 'Synthetic pending rate.', '[]'::jsonb, NULL, NULL);
  END IF;
  RETURN v_id;
END;
$$;

-- Everything that describes the past and today, without the read times.
CREATE FUNCTION pg_temp.present_state() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'totals', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_dashboard_totals(pg_temp.k(0), 3) AS r),
    'rollup', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_category_rollup(pg_temp.k(0)) AS r),
    'rollup_past', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_category_rollup(pg_temp.k(-1)) AS r),
    'income', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_category_income(pg_temp.k(0)) AS r),
    'income_past', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_category_income(pg_temp.k(-1)) AS r),
    'spending', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_category_spending(pg_temp.k(0)) AS r),
    'cash_flow', (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_daily_cash_flow(pg_temp.k(0)) AS r),
    'native', (SELECT jsonb_agg(to_jsonb(r)) FROM public.transaction_totals(pg_temp.k(0)) AS r),
    'periods', (SELECT jsonb_agg(to_jsonb(r)) FROM public.reporting_periods(12) AS r),
    'period', (SELECT jsonb_agg(to_jsonb(r)) FROM public.reporting_period(pg_temp.k(-1)) AS r),
    'balances', (SELECT jsonb_agg(to_jsonb(r) - 'as_of' ORDER BY r.account_id) FROM public.account_balances_as_of() AS r),
    'net_worth_line', (SELECT jsonb_agg(to_jsonb(r) - 'as_of' ORDER BY to_jsonb(r)::text) FROM public.tracked_asset_daily_balances(pg_temp.today() - 30, pg_temp.today()) AS r)
  )
$$;

-- "count|yen|resolved|unresolved" of Food in a period, NULL without a row.
CREATE FUNCTION pg_temp.food(p_offset integer) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT concat_ws('|', included_transaction_count, coalesce(trim_scale(resolved_total_jpy::numeric)::text, '-'), resolved_transaction_count, unresolved_transaction_count)
  FROM public.monthly_category_rollup(pg_temp.k(p_offset)) WHERE category_name = 'Food'
$$;
CREATE FUNCTION pg_temp.food_yen(p_offset integer) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT coalesce(sum(resolved_total_jpy::numeric), 0) FROM public.monthly_category_rollup(pg_temp.k(p_offset)) WHERE category_name = 'Food'
$$;

SET LOCAL ROLE authenticated;
-- Past and current rows. A row on the current period's first day has always happened already.
SELECT pg_temp.post('expense', pg_temp.k(0), '500');
SELECT pg_temp.post('income', pg_temp.k(0), '4000');
SELECT pg_temp.post('expense', pg_temp.k(-1), '700');
SELECT pg_temp.post('expense', pg_temp.k(-2), '900');
INSERT INTO pg_temp.future_results VALUES ('present', pg_temp.present_state());

-- The future rows. Start day 1 here, so a period runs from k(n) to k(n + 1) - 1.
SELECT pg_temp.post('expense', pg_temp.k(1), '1500');
SELECT pg_temp.post('income', pg_temp.k(2) - 1, '9000');
SELECT pg_temp.post('expense', pg_temp.k(1) + 9, '12.50', 'USD');
SELECT pg_temp.post('expense', pg_temp.k(2), '750');
SELECT public.void_transaction(pg_temp.post('expense', pg_temp.k(1) + 2, '333'), 'Synthetic void');
-- A later day of the current period (none on its last day): it must not count yet either.
SELECT pg_temp.post('expense', pg_temp.k(1) - 1, '250') WHERE pg_temp.k(1) - 1 > pg_temp.today();
SELECT public.post_transaction(gen_random_uuid(), 'transfer', pg_temp.k(1) + 3, NULL, NULL, NULL, NULL, jsonb_build_array(
  jsonb_build_object('account_id', 'e2312000-0000-4000-8000-000000000001', 'amount', '-2000', 'currency_code', 'JPY'),
  jsonb_build_object('account_id', 'e2312000-0000-4000-8000-000000000002', 'amount', '2000', 'currency_code', 'JPY')), 'manual', NULL, NULL, NULL);
SELECT public.post_transaction(gen_random_uuid(), 'card_settlement', pg_temp.k(1) + 4, '300', 'JPY', NULL, 'e2312100-0000-4000-8000-000000000002', jsonb_build_array(
  jsonb_build_object('account_id', 'e2312000-0000-4000-8000-000000000001', 'amount', '-300', 'currency_code', 'JPY')), 'manual', NULL, NULL, NULL);
SELECT public.post_transaction(gen_random_uuid(), 'balance_adjustment', pg_temp.k(1) + 5, '25', 'JPY', NULL, NULL, jsonb_build_array(
  jsonb_build_object('account_id', 'e2312000-0000-4000-8000-000000000001', 'amount', '25', 'currency_code', 'JPY')), 'manual', NULL, NULL, 'Synthetic adjustment');
-- MIGRATION COMPARISON POINT (see the run commands of #231; everything above runs on the old functions too)

-- 1. The money rule: nothing about the past or today moved.
SELECT extensions.is(pg_temp.present_state(), (SELECT value FROM pg_temp.future_results WHERE label = 'present'),
  '1 future rows change no past or current total, budget read, balance or net worth point');

-- 2 to 9. A future period reads its own rows.
SELECT extensions.is(pg_temp.food(1), '2|1500|1|1', '2 next month counts its yen and leaves the pending dollars out of the yen total');
SELECT extensions.is(
  (SELECT concat_ws('|', included_transaction_count, trim_scale(resolved_total_jpy::numeric), unresolved_transaction_count) FROM public.monthly_category_income(pg_temp.k(1)) WHERE category_name = 'Salary'),
  '1|9000|0', '3 income on the last day of next month counts in it');
SELECT extensions.is(
  (SELECT string_agg(concat_ws(':', currency_code, trim_scale(total_amount::numeric), trim_scale(resolved_total_jpy::numeric), unresolved_transaction_count), ',' ORDER BY currency_code)
   FROM public.monthly_dashboard_totals(pg_temp.k(1), 1) WHERE transaction_kind = 'expense'),
  'JPY:1500:1500:1,USD:12.5:1500:1', '4 the month totals keep native amounts and mark the month incomplete; void, transfer, settlement and adjustment stay out');
SELECT extensions.is(
  (SELECT string_agg(concat_ws(':', currency_code, trim_scale(total_amount::numeric), trim_scale(resolved_total_jpy::numeric), unresolved_transaction_count), ',')
   FROM public.monthly_dashboard_totals(pg_temp.k(1), 1) WHERE transaction_kind = 'income'),
  'JPY:9000:9000:0', '5 the month totals count future income');
SELECT extensions.is((SELECT bool_or(comparable_to_previous) FROM public.monthly_dashboard_totals(pg_temp.k(1), 1)), false, '6 a future month is not compared');
SELECT extensions.is(pg_temp.food(2), '1|750|1|0', '7 the first day of the month after next belongs to that month');
SELECT extensions.is((SELECT count(*)::integer FROM public.monthly_category_rollup(pg_temp.k(3))), 0, '8 a future month with nothing entered is empty');
SELECT extensions.is(
  (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_dashboard_totals(pg_temp.k(1), 2) AS r WHERE r.month_start = pg_temp.k(0)),
  (SELECT jsonb_agg(to_jsonb(r) - 'as_of') FROM public.monthly_dashboard_totals(pg_temp.k(0), 1) AS r),
  '9 read together with next month, the current month still leaves its later days out');

-- 10 to 21. The 12-period limit, the Dashboard-only read, and the lists of periods.
SELECT extensions.is((SELECT concat_ws('|', period_key, start_on, end_on) FROM public.reporting_period(pg_temp.k(1))), concat_ws('|', pg_temp.k(1), pg_temp.k(1), pg_temp.k(2) - 1), '10 next month has its bounds');
SELECT extensions.is((SELECT period_key FROM public.reporting_period(pg_temp.k(12))), pg_temp.k(12), '11 the twelfth period ahead opens');
SELECT extensions.throws_ok($$SELECT * FROM public.reporting_period(pg_temp.k(13))$$, '22023', 'future months are not available in historical reporting', '12 the thirteenth is refused');
SELECT extensions.throws_ok($$SELECT * FROM public.monthly_dashboard_totals(pg_temp.k(13), 1)$$, '22023', 'future months are not available in historical reporting', '13 totals refuse the thirteenth');
SELECT extensions.throws_ok($$SELECT * FROM public.monthly_category_rollup(pg_temp.k(13))$$, '22023', 'future months are not available in historical reporting', '14 the roll-up refuses the thirteenth');
SELECT extensions.throws_ok($$SELECT * FROM public.monthly_category_income(pg_temp.k(13))$$, '22023', 'future months are not available in historical reporting', '15 income refuses the thirteenth');
SELECT extensions.throws_ok($$SELECT * FROM public.monthly_daily_cash_flow(pg_temp.k(1))$$, '22023', NULL, '16 the Dashboard cash flow still refuses next month');
SELECT extensions.throws_ok($$SELECT * FROM public.monthly_category_spending(pg_temp.k(1))$$, '22023', NULL, '17 category spending still refuses next month');
SELECT extensions.is((SELECT count(*)::integer FROM public.transaction_totals(pg_temp.k(1))), 0, '18 transaction_totals still returns no future rows');
SELECT extensions.is((SELECT concat_ws('|', count(*), min(period_key), max(period_key)) FROM public.upcoming_reporting_periods()), concat_ws('|', 12, pg_temp.k(1), pg_temp.k(12)), '19 the upcoming list is the next 12 periods');
SELECT extensions.is(
  (SELECT count(*)::integer FROM (SELECT start_on, lag(end_on) OVER (ORDER BY period_key) AS previous_end FROM public.upcoming_reporting_periods()) AS p WHERE p.previous_end IS NOT NULL AND p.start_on <> p.previous_end + 1),
  0, '20 the upcoming periods follow each other without a gap');
SELECT extensions.is((SELECT max(period_key) FROM public.reporting_periods(12)), pg_temp.k(0), '21 reporting_periods still ends at the current period');

-- 22 to 24. The shared helper.
SELECT extensions.is(
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.transaction_id) FROM private.monthly_reporting_transactions(pg_temp.k(-3), pg_temp.k(4), now()) AS r),
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.transaction_id) FROM private.monthly_reporting_transactions(pg_temp.k(-3), pg_temp.k(4), now(), NULL) AS r),
  '22 without a future start the helper reads as before');
SELECT extensions.is(to_regprocedure('private.monthly_reporting_transactions(date, date, timestamptz)') IS NULL, true, '23 there is one version of the helper');
SELECT extensions.is(
  (SELECT count(*)::integer FROM (VALUES
    ('private.monthly_reporting_transactions(date, date, timestamptz, date)'), ('private.future_reporting_from(uuid, date, date)'), ('public.upcoming_reporting_periods()'),
    ('public.reporting_period(date)'), ('public.monthly_dashboard_totals(date, integer)'), ('public.monthly_category_rollup(date)'), ('public.monthly_category_income(date)')) AS f(signature)
   JOIN pg_catalog.pg_proc AS p ON p.oid = f.signature::regprocedure
   WHERE has_function_privilege('authenticated', p.oid, 'EXECUTE') AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT p.prosecdef AND p.proconfig = ARRAY['search_path=""']),
  7, '24 all seven run as the caller, with an empty search path, for signed-in users only');

-- 25 to 27. A budget for one future month, and the list.
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
SELECT auth.uid(), id, pg_temp.k(1), 5000 FROM public.categories WHERE user_id = auth.uid() AND name = 'Food';
SELECT extensions.is((SELECT concat_ws('|', trim_scale(budget_in_effect_jpy::numeric), budget_is_custom::text) FROM public.monthly_category_rollup(pg_temp.k(1)) WHERE category_name = 'Food'), '5000|true', '25 a future month shows its own budget');
SELECT extensions.is((SELECT budget_in_effect_jpy FROM public.monthly_category_rollup(pg_temp.k(0)) WHERE category_name = 'Food'), NULL, '26 that budget does not reach the current month');
SELECT extensions.is((SELECT count(*)::integer FROM public.list_transactions(p_occurred_from => pg_temp.k(1), p_occurred_through => pg_temp.k(2) - 1, p_limit => 50)), 7, '27 the month''s list shows all seven entries, voided and transfers included');

-- 28 to 32. A payday period: start day 25, so the bounds are not calendar months.
SELECT public.save_reporting_period_start_day(auth.uid(), 25);
INSERT INTO pg_temp.future_results VALUES ('present25', pg_temp.present_state());
INSERT INTO pg_temp.future_results VALUES ('k1', to_jsonb(pg_temp.food_yen(1))), ('k2', to_jsonb(pg_temp.food_yen(2)));
SELECT pg_temp.post('expense', start_on, '11') FROM public.reporting_period(pg_temp.k(1));
SELECT pg_temp.post('expense', end_on, '22') FROM public.reporting_period(pg_temp.k(1));
SELECT pg_temp.post('expense', start_on, '44') FROM public.reporting_period(pg_temp.k(2));
-- The last day of the current payday period: a later day of the period on screen, so it must not count yet.
SELECT pg_temp.post('expense', end_on, '88') FROM public.reporting_period(pg_temp.k(0)) WHERE end_on > pg_temp.today();
SELECT extensions.is(pg_temp.present_state(), (SELECT value FROM pg_temp.future_results WHERE label = 'present25'),
  '28a with a payday period, later days of the current period and future periods change no past or current figure');
-- On that very day the row does count today, so it is added only after the comparison.
SELECT pg_temp.post('expense', end_on, '88') FROM public.reporting_period(pg_temp.k(0)) WHERE end_on = pg_temp.today();
SELECT extensions.is(pg_temp.food_yen(1) - (SELECT value::numeric FROM pg_temp.future_results WHERE label = 'k1'), 33::numeric, '28 the first and last day of a payday period count in it, the day before does not');
SELECT extensions.is(pg_temp.food_yen(2) - (SELECT value::numeric FROM pg_temp.future_results WHERE label = 'k2'), 44::numeric, '29 the next payday starts the next period');
SELECT extensions.is(
  pg_temp.food_yen(n),
  (SELECT coalesce(sum(t.amount), 0) FROM public.transactions AS t, public.reporting_period(pg_temp.k(n)) AS p
   WHERE t.user_id = auth.uid() AND t.status = 'posted' AND t.transaction_kind = 'expense' AND t.currency_code = 'JPY' AND t.occurred_on BETWEEN p.start_on AND p.end_on),
  (29 + n) || ' payday period ' || n || ' ahead equals its own rows')
FROM generate_series(1, 3) AS n;

-- 33 and 34. Another owner sees nothing, and someone who is not the owner is refused.
RESET ROLE;
UPDATE private.owner_allowlist SET owner_user_id = 'e2310000-0000-4000-8000-000000000002' WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok($$SELECT * FROM public.upcoming_reporting_periods()$$, '42501', 'database owner authorization required', '33 a non-owner cannot read the upcoming periods');
RESET ROLE;
SET LOCAL request.jwt.claim.sub = 'e2310000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e2310000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*)::integer FROM public.monthly_dashboard_totals(pg_temp.k(1), 1) WHERE included_transaction_count > 0) + (SELECT count(*)::integer FROM public.monthly_category_rollup(pg_temp.k(1))), 0, '34 another owner''s future rows are not visible');
RESET ROLE;

SELECT * FROM extensions.finish();
ROLLBACK;
