BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #190 (spec #183): default budgets. A default is versioned by the period it takes effect from. A custom value in
-- monthly_budgets or category_budgets wins for its month; a default version applies to every later month until the next
-- version. Rules are checked on values in effect. A default change is checked on the defaults alone, on the current period,
-- and on each later period with a custom row; a past period is never checked and never changes.
-- Fixtures are written as the superuser (ids, seeds); the owner acts through the client grants, as the app does.
-- k(0) is the current period (the owner's calendar month in Asia/Tokyo), k(n) is n months later, k(-n) n months earlier.

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at) VALUES
  ('e1900000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'defaults-owner@test.invalid', now(), now()),
  ('e1900000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'defaults-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1900000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
SET LOCAL request.jwt.claim.sub = 'e1900000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1900000-0000-4000-8000-000000000001","role":"authenticated"}';

-- Returns the refusal as jsonb: {"ok": true} when the statement succeeded, else {code, message, detail}.
CREATE FUNCTION pg_temp.refusal(p_sql text)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
  v_detail text;
  v_code text;
BEGIN
  EXECUTE p_sql;
  RETURN pg_catalog.jsonb_build_object('ok', true);
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL, v_code = RETURNED_SQLSTATE;
  RETURN pg_catalog.jsonb_build_object('code', v_code, 'message', v_message, 'detail', coalesce(nullif(v_detail, ''), '{}')::jsonb);
END;
$$;

-- Like refusal, for statements whose error detail is not JSON (check and foreign-key violations, permission errors).
CREATE FUNCTION pg_temp.attempt(p_sql text)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
  v_code text;
BEGIN
  EXECUTE p_sql;
  RETURN pg_catalog.jsonb_build_object('ok', true);
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_code = RETURNED_SQLSTATE;
  RETURN pg_catalog.jsonb_build_object('code', v_code, 'message', v_message);
END;
$$;

-- One assertion: the statement succeeds.
CREATE FUNCTION pg_temp.ok_call(p_sql text, p_label text)
RETURNS text
LANGUAGE sql
AS $$
  SELECT extensions.is(pg_temp.attempt(p_sql) ->> 'ok', 'true', p_label)
$$;

-- One assertion: the statement is refused with this SQLSTATE.
CREATE FUNCTION pg_temp.refused_with(p_sql text, p_code text, p_label text)
RETURNS text
LANGUAGE sql
AS $$
  SELECT extensions.is(pg_temp.attempt(p_sql) ->> 'code', p_code, p_label)
$$;

-- Two assertions: the refusal's message and its whole detail.
CREATE FUNCTION pg_temp.refuses(p_sql text, p_message text, p_detail jsonb, p_label text)
RETURNS SETOF text
LANGUAGE plpgsql
AS $$
DECLARE
  v_result jsonb := pg_temp.refusal(p_sql);
BEGIN
  RETURN NEXT extensions.is(v_result ->> 'message', p_message, p_label || ' (message)');
  RETURN NEXT extensions.is(v_result -> 'detail', p_detail, p_label || ' (detail)');
END;
$$;

-- The period key k(n): the first day of the month n months from the current one.
CREATE FUNCTION pg_temp.k(p_offset integer)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (date_trunc('month', now() AT TIME ZONE 'Asia/Tokyo') + make_interval(months => p_offset))::date
$$;

-- The owner's budget for one category (NULL = overall) as budgets_in_effect shows it, or NULL when there is no row.
CREATE FUNCTION pg_temp.effect(p_category uuid, p_period date)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_text text;
BEGIN
  SELECT coalesce(b.custom_jpy, '-') || '|' || coalesce(b.default_jpy, '-') || '|'
         || coalesce(b.budget_in_effect_jpy, '-') || '|' || coalesce(b.budget_source, '-')
  INTO v_text
  FROM public.budgets_in_effect(p_period) AS b
  WHERE b.category_id IS NOT DISTINCT FROM p_category;
  RETURN v_text;
END;
$$;

-- Removes every budget and default of the owner. Order: defaults first, so no removal can break a rule.
CREATE FUNCTION pg_temp.clear_budgets()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.category_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
  DELETE FROM public.monthly_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
  DELETE FROM public.category_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
  DELETE FROM public.monthly_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
END;
$$;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('e1900000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

-- Categories of the owner. Food F (parent) with Lunch F1 and Dinner F2; Travel T (parent) with Flights T1; Shopping S;
-- Retired R (active until group J); Old A (archived in the 15th of k(-2), noon Asia/Tokyo); Salary I (income).
-- One expense category X of the other user.
INSERT INTO public.categories (id, user_id, kind, name, archived_at) VALUES
  ('e1901000-0000-4000-8000-000000000001', 'e1900000-0000-4000-8000-000000000001', 'expense', 'Food', NULL),
  ('e1901000-0000-4000-8000-000000000004', 'e1900000-0000-4000-8000-000000000001', 'expense', 'Travel', NULL),
  ('e1901000-0000-4000-8000-000000000006', 'e1900000-0000-4000-8000-000000000001', 'expense', 'Shopping', NULL),
  ('e1901000-0000-4000-8000-000000000007', 'e1900000-0000-4000-8000-000000000001', 'expense', 'Retired', NULL),
  ('e1901000-0000-4000-8000-000000000008', 'e1900000-0000-4000-8000-000000000001', 'expense', 'Old A',
    ((pg_temp.k(-2) + 14) + time '12:00') AT TIME ZONE 'Asia/Tokyo'),
  ('e1901000-0000-4000-8000-000000000009', 'e1900000-0000-4000-8000-000000000001', 'income', 'Salary', NULL);
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1901000-0000-4000-8000-000000000002', 'e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000001', 'expense', 'Lunch'),
  ('e1901000-0000-4000-8000-000000000003', 'e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000001', 'expense', 'Dinner'),
  ('e1901000-0000-4000-8000-000000000005', 'e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000004', 'expense', 'Flights');
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1901000-0000-4000-8000-00000000000a', 'e1900000-0000-4000-8000-000000000002', 'expense', 'Other user category');

-- A. Shape and privileges (as postgres)
SELECT extensions.is(
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.monthly_budget_defaults'::regclass),
  true, '1 monthly_budget_defaults has RLS enabled and forced');
SELECT extensions.is(
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.category_budget_defaults'::regclass),
  true, '2 category_budget_defaults has RLS enabled and forced');
SELECT extensions.ok(
  has_table_privilege('authenticated', 'public.monthly_budget_defaults', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.monthly_budget_defaults', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.monthly_budget_defaults', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.monthly_budget_defaults', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.monthly_budget_defaults', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.monthly_budget_defaults', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.monthly_budget_defaults', 'UPDATE')
  AND NOT has_table_privilege('anon', 'public.monthly_budget_defaults', 'DELETE')
  AND has_table_privilege('authenticated', 'public.category_budget_defaults', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.category_budget_defaults', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.category_budget_defaults', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.category_budget_defaults', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.category_budget_defaults', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.category_budget_defaults', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.category_budget_defaults', 'UPDATE')
  AND NOT has_table_privilege('anon', 'public.category_budget_defaults', 'DELETE'),
  '3 both default tables: authenticated reads only, anon has nothing');
SELECT extensions.ok(
  has_function_privilege('authenticated', 'public.budgets_in_effect(date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.set_budget_override(uuid,date,numeric)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.remove_budget_override(uuid,date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.set_default_budget(uuid,numeric)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.set_budget_this_and_later(uuid,numeric)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.adopt_budgets_as_default(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.budgets_in_effect(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.set_budget_override(uuid,date,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.remove_budget_override(uuid,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.set_default_budget(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.set_budget_this_and_later(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.adopt_budgets_as_default(date)', 'EXECUTE'),
  '4 the six public functions are executable by authenticated and not by anon');
SELECT extensions.ok(
  NOT has_function_privilege('authenticated', 'private.lock_budget_defaults(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.write_budget_default(uuid,uuid,date,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.budget_rule_breach(uuid,date,boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.assert_budget_defaults(uuid,date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.assert_default_budget_change(uuid,date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.check_category_budget(uuid,uuid,date,boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'private.check_monthly_budget(uuid,date,boolean)', 'EXECUTE'),
  '5 the private rule helpers are not executable by authenticated');
SELECT pg_temp.refused_with($$INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy)
  VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(0), -1)$$, '23514', '6 an overall default of -1 is refused');
SELECT pg_temp.refused_with($$INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy)
  VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(0), 1000.5)$$, '23514', '7 an overall default of 1000.5 is refused');
SELECT pg_temp.refused_with($$INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy)
  VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(0) + 14, 1000)$$, '23514', '8 a default that is not from the first day of a month is refused');
SELECT pg_temp.refused_with($$INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
  VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000009', pg_temp.k(0), 1000)$$, '23503', '9 a category default for the income category is refused');

-- B. Resolver (seeds as postgres; reads as the owner)
RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(-3), 5000),
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(-1), 7000);
INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(-3), 20000);
SET LOCAL ROLE authenticated;

SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-4)), '-|-|-|-', '10 the month before the first default has no budget');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-3)), '-|5000|5000|own', '11 the first default month shows the default');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-2)), '-|5000|5000|own', '12 a month between versions shows the earlier version');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-1)), '-|7000|7000|own', '13 the month of the later version shows it');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(5)), '-|7000|7000|own', '14 a later month shows the latest version');

RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(-2), 6000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-2)), '6000|5000|6000|own', '15 a custom value wins over the default of its month');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-1)), '-|7000|7000|own', '16 a custom month changes no other month');

RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(0), 0);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '0|7000|0|own', '17 zero is a custom value, not none');

RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(1), NULL);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(2)), '-|-|-|-', '18 a NULL version ends the default');

SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(-4)), '-|-|-|-', '19a the overall budget before its first default has no budget');
SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(0)), '-|20000|20000|own', '19b the overall default shows in its month');

RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000002', pg_temp.k(-1), 3000),
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000003', pg_temp.k(-1), 2000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000001', pg_temp.k(0)), '-|-|5000|subcategories', '20 a parent without a value shows its subcategories sum');

RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000001', pg_temp.k(0), 6000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000001', pg_temp.k(0)), '-|6000|6000|own', '21a a parent default from the current month is its own value');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000001', pg_temp.k(-1)), '-|-|5000|subcategories', '21b the month before has no parent default');

RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000003', pg_temp.k(0), 1000);
DELETE FROM public.category_budget_defaults
WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND category_id = 'e1901000-0000-4000-8000-000000000001'
  AND effective_from_period_key = pg_temp.k(0);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000001', pg_temp.k(0)), '-|-|4000|subcategories', '22 a custom subcategory and an inherited one make the parent sum');

SELECT extensions.is((SELECT is_custom FROM public.budgets_in_effect(pg_temp.k(0)) WHERE category_id = 'e1901000-0000-4000-8000-000000000006'), true, '23a a category with a custom value is custom');
SELECT extensions.is((SELECT is_custom FROM public.budgets_in_effect(pg_temp.k(0)) WHERE category_id = 'e1901000-0000-4000-8000-000000000002'), false, '23b a category with only a default is not custom');

SELECT pg_temp.refused_with(format($$SELECT * FROM public.budgets_in_effect(%L)$$, pg_temp.k(0) + 1), '22023', '24a a period key that is not the first day is refused');
SELECT pg_temp.refused_with($$SELECT * FROM public.budgets_in_effect(NULL::date)$$, '22023', '24b a missing period key is refused');

-- C. Writing a default
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;

SELECT pg_temp.ok_call($$SELECT public.set_default_budget(NULL, 20000)$$, '25a setting the overall default is OK');
SELECT extensions.is((SELECT count(*)::integer FROM public.monthly_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001'), 1, '25b the owner has exactly one overall default row');
SELECT extensions.is((SELECT limit_jpy::text FROM public.monthly_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND effective_from_period_key = pg_temp.k(0)), '20000', '25c the overall default is effective from the current month');

SELECT pg_temp.ok_call($$SELECT public.set_default_budget(NULL, 25000)$$, '26a changing the overall default again is OK');
SELECT extensions.is((SELECT count(*)::integer FROM public.monthly_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001'), 1, '26b still one overall default row');
SELECT extensions.is((SELECT limit_jpy::text FROM public.monthly_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001'), '25000', '26c the overall default is 25000');

RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(-2), 4000);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 9000)$$, '27a changing a default is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-1)), '-|4000|4000|own', '27b the past month keeps its value');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '-|9000|9000|own', '27c the current month shows the new default');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(3)), '-|9000|9000|own', '27d a later month shows the new default');

SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', NULL)$$, '28a clearing a default is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '-|-|-|-', '28b the current month has no default after clearing');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-1)), '-|4000|4000|own', '28c the past month keeps its default');

SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000004', 100)$$, '29a setting a default for Travel is OK');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000004', NULL)$$, '29b clearing it again is OK');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budget_defaults WHERE category_id = 'e1901000-0000-4000-8000-000000000004'), 0, '29c clearing a first default leaves no row');

RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(1), 1234);
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 8000)$$, '30a a change replaces the later versions');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)), '-|8000|8000|own', '30b the next month shows the new default');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budget_defaults WHERE category_id = 'e1901000-0000-4000-8000-000000000006' AND effective_from_period_key > pg_temp.k(0)), 0, '30c no version after the current month is left');

SELECT pg_temp.refused_with($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', -1)$$, '22023', '31 a negative default is refused');
SELECT pg_temp.refused_with($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 1.5)$$, '22023', '32 a fractional default is refused');
SELECT pg_temp.refused_with($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000008', 100)$$, 'P0002', '33 an archived category is refused');
SELECT pg_temp.refused_with($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000009', 100)$$, 'P0002', '34 an income category is refused');
SELECT pg_temp.refused_with($$SELECT public.set_default_budget('e1901000-0000-4000-8000-00000000000a', 100)$$, 'P0002', '35 another user category is refused');

-- D. The rules on the defaults alone
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4000);

SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget(NULL, 3999)$$, 'monthly_budget_below_category_budgets',
  '{"minimum_jpy":4000,"scope":"default"}'::jsonb, '36');
SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(0)), '-|10000|10000|own', '36c the refused overall default leaves 10000 in place');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget(NULL, 4000)$$, '37a the overall default equal to the subcategory total is OK');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget(NULL, 10000)$$, '37b setting the overall default back is OK');

SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', 6001)$$, 'category_budgets_exceed_monthly_budget',
  '{"over_by_jpy":1,"monthly_budget_jpy":10000,"category_budgets_jpy":10001,"scope":"default"}'::jsonb, '38');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', 6000)$$, '39 a parent default equal to the limit is OK');
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 6001)$$, 'subcategory_budget_exceeds_parent_budget',
  '{"parent_budget_jpy":6000,"other_subcategory_budgets_jpy":0,"subcategory_budget_jpy":6001,"over_by_jpy":1,"scope":"default"}'::jsonb, '40');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 4000)$$, '41a a subcategory default within its parent is OK');
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000003', 2001)$$, 'subcategory_budget_exceeds_parent_budget',
  '{"parent_budget_jpy":6000,"other_subcategory_budgets_jpy":4000,"subcategory_budget_jpy":2001,"over_by_jpy":1,"scope":"default"}'::jsonb, '41b');
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', 3999)$$, 'parent_budget_below_subcategory_budgets',
  '{"minimum_jpy":4000,"subcategory_budgets_jpy":4000,"parent_budget_jpy":3999,"scope":"default"}'::jsonb, '42');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', NULL)$$, '43a clearing the parent default is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000001', pg_temp.k(0)), '-|-|4000|subcategories', '43b the parent shows its subcategories sum');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget(NULL, NULL)$$, '44 clearing the overall default is OK');

-- E. A customised month blocks a default change
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4000);
SELECT public.set_budget_override(NULL, pg_temp.k(2), 5000);
SELECT public.set_budget_override(NULL, pg_temp.k(4), 4500);
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(-1), 9000);
INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(-1), 100);
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;

SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 6000)$$, 'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(2)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 1000,
    'monthly_budget_jpy', 5000, 'category_budgets_jpy', 6000), '45');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '-|4000|4000|own', '46 the refused change leaves the default in place');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4500)$$, '47 a change is OK when only a past month is short');
SELECT pg_temp.ok_call(format($$SELECT public.set_budget_override(NULL, %L, 4600)$$, pg_temp.k(0)), '48a a custom overall value for the current month is OK');
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4700)$$, 'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(0)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 100,
    'monthly_budget_jpy', 4600, 'category_budgets_jpy', 4700), '48b');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(1), 9000);
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget(NULL, 8000)$$, 'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(1)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 1000,
    'monthly_budget_jpy', 8000, 'category_budgets_jpy', 9000), '49');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000005', 2000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 2000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000001', pg_temp.k(1), 3000);
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 3500)$$, 'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(1)::text, 'rule', 'parent_budget_below_subcategory_budgets',
    'category_id', 'e1901000-0000-4000-8000-000000000001', 'minimum_jpy', 3500, 'subcategory_budgets_jpy', 3500,
    'parent_budget_jpy', 3000), '50');

-- F. A custom value against inherited values
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', 6000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 4000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 3000);

SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000002', %L, 6001)$$, pg_temp.k(1)),
  'subcategory_budget_exceeds_parent_budget',
  '{"parent_budget_jpy":6000,"other_subcategory_budgets_jpy":0,"subcategory_budget_jpy":6001,"over_by_jpy":1}'::jsonb, '51');
SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000001', %L, 3999)$$, pg_temp.k(1)),
  'parent_budget_below_subcategory_budgets',
  '{"minimum_jpy":4000,"subcategory_budgets_jpy":4000,"parent_budget_jpy":3999}'::jsonb, '52');
SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', %L, 4001)$$, pg_temp.k(1)),
  'category_budgets_exceed_monthly_budget',
  '{"over_by_jpy":1,"monthly_budget_jpy":10000,"category_budgets_jpy":10001}'::jsonb, '53');
SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_override(NULL, %L, 8999)$$, pg_temp.k(1)),
  'monthly_budget_below_category_budgets', '{"minimum_jpy":9000}'::jsonb, '54');
SELECT pg_temp.ok_call(format($$SELECT public.set_budget_override(NULL, %L, 9000)$$, pg_temp.k(1)), '55 an overall custom value equal to the total is OK');
SELECT * FROM pg_temp.refuses(format($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', %L, 4000)$$, pg_temp.k(1)),
  'category_budgets_exceed_monthly_budget',
  '{"over_by_jpy":1000,"monthly_budget_jpy":9000,"category_budgets_jpy":10000}'::jsonb, '56');
SELECT pg_temp.refused_with(format($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000008', %L, 100)$$, pg_temp.k(0)), 'P0002', '57a an archived category is refused');
SELECT pg_temp.refused_with(format($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', %L, 100)$$, pg_temp.k(0) + 1), '22023', '57b a period key that is not the first day is refused');
SELECT pg_temp.refused_with(format($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', %L, NULL)$$, pg_temp.k(0)), '22023', '57c a missing amount is refused');

-- G. Reset to default
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 8000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0), 1000);
SELECT public.set_budget_override(NULL, pg_temp.k(0), 5000);

SELECT * FROM pg_temp.refuses(format($$SELECT public.remove_budget_override('e1901000-0000-4000-8000-000000000006', %L)$$, pg_temp.k(0)),
  'category_budgets_exceed_monthly_budget',
  '{"over_by_jpy":3000,"monthly_budget_jpy":5000,"category_budgets_jpy":8000}'::jsonb, '58a');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001'
  AND category_id = 'e1901000-0000-4000-8000-000000000006' AND month_start = pg_temp.k(0)), 1, '58b the refused removal keeps the custom row');
SELECT extensions.is(public.remove_budget_override(NULL, pg_temp.k(0)), true, '59a removing the custom overall value returns true');
SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(0)), '-|10000|10000|own', '59b the overall default shows again');
SELECT extensions.is(public.remove_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), true, '60a removing the custom subcategory value returns true');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '-|8000|8000|own', '60b the default shows again');
SELECT extensions.is(public.remove_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), false, '61 removing again returns false');

SELECT public.set_budget_override(NULL, pg_temp.k(1), 20000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(1), 15000);
SELECT * FROM pg_temp.refuses(format($$SELECT public.remove_budget_override(NULL, %L)$$, pg_temp.k(1)),
  'monthly_budget_below_category_budgets', '{"minimum_jpy":15000}'::jsonb, '62');
SELECT * FROM pg_temp.refuses(format($$DELETE FROM public.monthly_budgets WHERE user_id = %L AND period_key = %L$$,
  'e1900000-0000-4000-8000-000000000001', pg_temp.k(1)),
  'monthly_budget_below_category_budgets', '{"minimum_jpy":15000}'::jsonb, '63');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', 6000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 5000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000002', pg_temp.k(0), 2000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000001', pg_temp.k(0), 3000);
SELECT * FROM pg_temp.refuses(format($$SELECT public.remove_budget_override(%L, %L)$$,
  'e1901000-0000-4000-8000-000000000002', pg_temp.k(0)),
  'subcategory_budget_exceeds_parent_budget',
  '{"parent_budget_jpy":3000,"other_subcategory_budgets_jpy":0,"subcategory_budget_jpy":5000,"over_by_jpy":2000}'::jsonb, '64');

SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000001', pg_temp.k(1), 9000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000002', pg_temp.k(1), 8000);
SELECT * FROM pg_temp.refuses(format($$SELECT public.remove_budget_override(%L, %L)$$,
  'e1901000-0000-4000-8000-000000000001', pg_temp.k(1)),
  'parent_budget_below_subcategory_budgets',
  '{"minimum_jpy":8000,"subcategory_budgets_jpy":8000,"parent_budget_jpy":6000}'::jsonb, '65');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL session_replication_role = replica;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000001', pg_temp.k(-1), 500),
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000002', pg_temp.k(-1), 1000);
INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(-1), 600);
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok_call(format($$DELETE FROM public.category_budgets WHERE user_id = %L AND category_id = %L AND month_start = %L$$,
  'e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000001', pg_temp.k(-1)), '66 a client removal of a past parent row is allowed as before');

-- H. This month and later
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 2000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0), 3000);

SELECT pg_temp.ok_call(format($$SELECT public.set_budget_this_and_later(%L, 4000)$$, 'e1901000-0000-4000-8000-000000000006'), '67a this month and later is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '-|4000|4000|own', '67b the current month shows the new default');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)), '-|4000|4000|own', '67c the next month shows the new default');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001'
  AND category_id = 'e1901000-0000-4000-8000-000000000006' AND month_start = pg_temp.k(0)), 0, '67d the current custom value is removed');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 9000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0), 1000);
SELECT public.set_budget_override(NULL, pg_temp.k(0), 5000);
SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_this_and_later('e1901000-0000-4000-8000-000000000006', 6000)$$),
  'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(0)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 1000,
    'monthly_budget_jpy', 5000, 'category_budgets_jpy', 6000), '68a');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '1000|9000|1000|own', '68b the refused change keeps the custom value');
SELECT pg_temp.ok_call($$SELECT public.set_budget_this_and_later('e1901000-0000-4000-8000-000000000006', 4000)$$, '69 the old default of 9000 is not checked in between');
SELECT * FROM pg_temp.refuses($$SELECT public.set_budget_this_and_later(NULL, 3999)$$, 'monthly_budget_below_category_budgets',
  '{"minimum_jpy":4000,"scope":"default"}'::jsonb, '70');
SELECT extensions.is((SELECT limit_jpy::text FROM public.monthly_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND period_key = pg_temp.k(0)), '5000', '70c the custom overall value of the month is still 5000');
SELECT pg_temp.ok_call($$SELECT public.set_budget_this_and_later(NULL, 7000)$$, '71a overall this month and later is OK');
SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(0)), '-|7000|7000|own', '71b the overall default is 7000 and no custom value is left');
SELECT pg_temp.refused_with($$SELECT public.set_budget_this_and_later('e1901000-0000-4000-8000-000000000006', NULL)$$, '22023', '72 a missing amount is refused');

-- I. Use a month as the default
RESET ROLE;
SELECT pg_temp.clear_budgets();
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000004', pg_temp.k(-1), 1500);
SET LOCAL ROLE authenticated;
SELECT public.set_budget_override(NULL, pg_temp.k(0), 10000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000001', pg_temp.k(0), 6000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000002', pg_temp.k(0), 4000);
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0), 2000);

SELECT extensions.is(public.adopt_budgets_as_default(pg_temp.k(0)), 5, '73 adopting the current month returns 5 values');
SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(1)), '-|10000|10000|own', '74a the overall default is the month''s overall budget');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000001', pg_temp.k(1)), '-|6000|6000|own', '74b the parent default is the month''s own value');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000002', pg_temp.k(1)), '-|4000|4000|own', '74c the subcategory default is the month''s value');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)), '-|2000|2000|own', '74d the Shopping default is the month''s value');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000004', pg_temp.k(1)), '-|1500|1500|own', '74e the Travel default is the inherited value of the month');

SELECT extensions.is((SELECT count(*)::integer FROM public.monthly_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND period_key = pg_temp.k(0))
  + (SELECT count(*)::integer FROM public.category_budgets WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND month_start = pg_temp.k(0)), 4,
  '75a the four custom rows of the month are still there');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(-1)), '-|-|-|-', '75b the past month is unchanged');

SELECT pg_temp.ok_call($$SELECT public.set_budget_override(NULL, pg_temp.k(1), 9500)$$, '76a an overall custom value equal to the defaults is OK');
SELECT pg_temp.ok_call($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000002', pg_temp.k(1), 4000)$$, '76b a subcategory custom value is OK');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 1000)$$, '76c a default change is OK');
SELECT extensions.is(public.adopt_budgets_as_default(pg_temp.k(0)), 5, '76d adopting the current month again returns 5');

SELECT pg_temp.ok_call($$SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000006', pg_temp.k(0), 2100)$$, '77a a custom Shopping value for the month is OK');
SELECT * FROM pg_temp.refuses(format($$SELECT public.adopt_budgets_as_default(%L)$$, pg_temp.k(0)),
  'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(1)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 100,
    'monthly_budget_jpy', 9500, 'category_budgets_jpy', 9600), '77b');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)), '-|2000|2000|own', '77c the refused adoption leaves the next month unchanged');

SELECT extensions.is(public.adopt_budgets_as_default(pg_temp.k(-1)), 1, '78a adopting a month with only Travel returns 1');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)), '-|-|-|-', '78b Shopping has no default after a month without its budget');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000004', pg_temp.k(1)), '-|1500|1500|own', '78c Travel keeps its value');
SELECT extensions.is(pg_temp.effect(NULL, pg_temp.k(2)), '-|-|-|-', '78d the overall default is cleared');

SELECT pg_temp.refused_with(format($$SELECT public.adopt_budgets_as_default(%L)$$, pg_temp.k(-6)), 'P0002', '79 adopting a month with no budgets is refused');

RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000008', pg_temp.k(-3), 500),
  ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(-3), 700);
SET LOCAL ROLE authenticated;
SELECT extensions.is(public.adopt_budgets_as_default(pg_temp.k(-3)), 1, '80a an archived category is left out of the adoption');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budget_defaults WHERE category_id = 'e1901000-0000-4000-8000-000000000008'), 0, '80b the archived category has no default row');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000002', pg_temp.k(0), 300);
SELECT extensions.is(public.adopt_budgets_as_default(pg_temp.k(0)), 1, '81a only the subcategory value is adopted');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budget_defaults WHERE category_id = 'e1901000-0000-4000-8000-000000000001'), 0, '81b the parent gets no default from its subcategory sum');

-- J. Archived categories
RESET ROLE;
SELECT pg_temp.clear_budgets();
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000007', pg_temp.k(-4), 3000);
UPDATE public.categories SET archived_at = ((pg_temp.k(-2) + 14) + time '12:00') AT TIME ZONE 'Asia/Tokyo'
WHERE id = 'e1901000-0000-4000-8000-000000000007';
SET LOCAL ROLE authenticated;

SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(-3)), '-|3000|3000|own', '82a the default applies in the month before the archive month');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(-2)), '-|3000|3000|own', '82b the default applies in the archive month');
SELECT extensions.ok(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(-1)) IS NULL, '82c the default stops after the archive month');
SELECT extensions.ok(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(0)) IS NULL, '82d the archived category has no row later');

RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000007', pg_temp.k(-1), 500);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(-1)), '500|-|500|own', '83 a custom value of an archived category keeps counting in its month');

SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_override(NULL, %L, 499)$$, pg_temp.k(-1)),
  'monthly_budget_below_category_budgets', '{"minimum_jpy":500}'::jsonb, '84');
SELECT pg_temp.ok_call(format($$SELECT public.set_budget_override(NULL, %L, 500)$$, pg_temp.k(-1)), '84c the overall value equal to the archived custom value is OK');

SELECT pg_temp.ok_call($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000007'$$, '85a restoring a category in a later month is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(0)), '-|-|-|-', '85b a restored category has no default in the current month');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000007', pg_temp.k(-2)), '-|3000|3000|own', '85c the months before the archive keep their default');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budget_defaults WHERE category_id = 'e1901000-0000-4000-8000-000000000007'
  AND effective_from_period_key = pg_temp.k(-1) AND limit_jpy IS NULL), 1, '85d a version from the month after the archive ends the default');

RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4000);
SELECT pg_temp.ok_call(format($$SELECT public.archive_category(%L)$$, 'e1901000-0000-4000-8000-000000000006'), '86a archiving Shopping is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '-|4000|4000|own', '86b the archive month keeps the default');
SELECT extensions.ok(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)) IS NULL, '86c the next month has no row for Shopping');

SELECT * FROM pg_temp.refuses(format($$SELECT public.set_budget_override(NULL, %L, 3999)$$, pg_temp.k(0)),
  'monthly_budget_below_category_budgets', '{"minimum_jpy":4000}'::jsonb, '87');
SELECT * FROM pg_temp.refuses($$SELECT public.set_default_budget(NULL, 1000)$$, 'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(0)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 3000,
    'monthly_budget_jpy', 1000, 'category_budgets_jpy', 4000), '88');
SELECT pg_temp.ok_call(format($$SELECT public.set_budget_override(NULL, %L, 4000)$$, pg_temp.k(0)), '89a an overall custom value equal to the archive month total is OK');
SELECT pg_temp.ok_call($$SELECT public.set_default_budget(NULL, 1000)$$, '89b the default change is OK once later months no longer count Shopping');

SELECT * FROM pg_temp.refuses($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000006'$$,
  'category_budgets_exceed_monthly_budget',
  '{"over_by_jpy":3000,"monthly_budget_jpy":1000,"category_budgets_jpy":4000,"scope":"default"}'::jsonb, '90a');
SELECT extensions.ok((SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1901000-0000-4000-8000-000000000006'), '90b the refused restore leaves Shopping archived');

SELECT public.set_default_budget(NULL, 5000);
SELECT pg_temp.ok_call($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000006'$$, '91a restoring in the archive month is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.k(1)), '-|4000|4000|own', '91b a same-month restore keeps the default');

SELECT public.remove_budget_override(NULL, pg_temp.k(0));
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 1000);
SELECT pg_temp.ok_call(format($$SELECT public.archive_category(%L)$$, 'e1901000-0000-4000-8000-000000000001'), '92a archiving Food with its subcategories is OK');
SELECT extensions.ok(pg_temp.effect('e1901000-0000-4000-8000-000000000002', pg_temp.k(1)) IS NULL, '92b the archived subcategory has no row next month');

RESET ROLE;
SET LOCAL session_replication_role = replica;
UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000001';
UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000002';
UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000003';
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;

-- K. Moving a subcategory
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000001', 3000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000002', 1000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000004', 500);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000005', 500);

SELECT * FROM pg_temp.refuses(format($$SELECT public.move_subcategory(%L, %L)$$,
  'e1901000-0000-4000-8000-000000000002', 'e1901000-0000-4000-8000-000000000004'),
  'parent_budget_below_subcategory_budgets',
  '{"minimum_jpy":1500,"subcategory_budgets_jpy":1500,"parent_budget_jpy":500}'::jsonb, '93');

SELECT public.set_budget_override('e1901000-0000-4000-8000-000000000004', pg_temp.k(0), 5000);
SELECT * FROM pg_temp.refuses(format($$SELECT public.move_subcategory(%L, %L)$$,
  'e1901000-0000-4000-8000-000000000002', 'e1901000-0000-4000-8000-000000000004'),
  'parent_budget_below_subcategory_budgets',
  '{"minimum_jpy":1500,"subcategory_budgets_jpy":1500,"parent_budget_jpy":500,"scope":"default"}'::jsonb, '94a');
SELECT extensions.is((SELECT parent_id = 'e1901000-0000-4000-8000-000000000001' FROM public.categories WHERE id = 'e1901000-0000-4000-8000-000000000002'), true, '94b the refused move leaves Lunch under Food');

SELECT pg_temp.ok_call(format($$SELECT public.move_subcategory(%L, %L)$$,
  'e1901000-0000-4000-8000-000000000005', 'e1901000-0000-4000-8000-000000000001'), '95 moving Flights back under Food is OK');

-- K2. Restoring in the archive month brings the default back into later months too
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4000);
SELECT public.archive_category('e1901000-0000-4000-8000-000000000006');
SELECT pg_temp.ok_call($$SELECT public.set_budget_override(NULL, pg_temp.k(1), 1000)$$, '105 next month may go below the default of an archived category');
SELECT * FROM pg_temp.refuses($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000006'$$,
  'default_budget_blocked_by_period',
  jsonb_build_object('period_key', pg_temp.k(1)::text, 'rule', 'category_budgets_exceed_monthly_budget', 'over_by_jpy', 3000,
    'monthly_budget_jpy', 1000, 'category_budgets_jpy', 4000), '106');
SELECT extensions.ok((SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1901000-0000-4000-8000-000000000006'), '107 the refused restore leaves Shopping archived');
SELECT pg_temp.ok_call($$SELECT public.set_budget_override(NULL, pg_temp.k(1), 4000)$$, '108a next month is raised to the default');
SELECT pg_temp.ok_call($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000006'$$, '108b the restore is then OK');

-- A restored category without a default does not look at later months (as before this migration).
RESET ROLE;
SELECT pg_temp.clear_budgets();
SET LOCAL ROLE authenticated;
SELECT public.archive_category('e1901000-0000-4000-8000-000000000006');
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', pg_temp.k(1), 100);
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(1), 500);
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.ok_call($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000006'$$, '109 without a default a later month that is already short does not block a restore');

-- K3. The current period follows the owner's period start day, not the calendar month. Start day 16 (from the 16th on) or 15
-- (before the 15th) puts today in another period than the calendar month; on the 15th itself they are the same.
RESET ROLE;
SELECT pg_temp.clear_budgets();
UPDATE public.user_preferences
SET period_start_day = CASE WHEN extract(day FROM now() AT TIME ZONE 'Asia/Tokyo') >= 16 THEN 16 ELSE 15 END
WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
CREATE FUNCTION pg_temp.payday_key(p_offset integer)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT pg_temp.k(p_offset + CASE
    WHEN extract(day FROM now() AT TIME ZONE 'Asia/Tokyo') >= 16 THEN 1
    WHEN extract(day FROM now() AT TIME ZONE 'Asia/Tokyo') < 15 THEN -1
    ELSE 0 END)
$$;
SET LOCAL ROLE authenticated;
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4000);
SELECT extensions.is((SELECT effective_from_period_key FROM public.category_budget_defaults WHERE category_id = 'e1901000-0000-4000-8000-000000000006'),
  pg_temp.payday_key(0), '110 a default takes effect from the payday-based current period');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.payday_key(-1)), '-|-|-|-', '111 the period before it has no default');
SELECT public.archive_category('e1901000-0000-4000-8000-000000000006');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.payday_key(0)), '-|4000|4000|own', '112 the payday-based archive period keeps the default');
SELECT extensions.ok(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.payday_key(1)) IS NULL, '113 the period after it has none');
SELECT pg_temp.ok_call($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1901000-0000-4000-8000-000000000006'$$, '114 a restore in the same payday-based period is OK');
SELECT extensions.is(pg_temp.effect('e1901000-0000-4000-8000-000000000006', pg_temp.payday_key(1)), '-|4000|4000|own', '115 and keeps the default');
RESET ROLE;
SELECT pg_temp.clear_budgets();
UPDATE public.user_preferences SET period_start_day = 1 WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;

-- K4. Another user's category id through the remaining write functions
SELECT pg_temp.refused_with($$SELECT public.set_budget_override('e1901000-0000-4000-8000-00000000000a', pg_temp.k(0), 100)$$, 'P0002', '116 a custom value for another user category is refused');
SELECT pg_temp.refused_with($$SELECT public.set_budget_this_and_later('e1901000-0000-4000-8000-00000000000a', 100)$$, 'P0002', '117 this month and later for another user category is refused');

-- L. Setup guard
RESET ROLE;
SELECT pg_temp.clear_budgets();
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
VALUES ('e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000001', pg_temp.k(0), 100);
SELECT * FROM pg_temp.refuses($$INSERT INTO public.category_setups (user_id, summary) VALUES ('e1900000-0000-4000-8000-000000000001', '{}')$$,
  'category_setup_refused', '{"reason":"default_budgets_exist"}'::jsonb, '96');
SELECT pg_temp.clear_budgets();
SELECT pg_temp.ok_call($$INSERT INTO public.category_setups (user_id, summary) VALUES ('e1900000-0000-4000-8000-000000000001', '{}')$$, '97 once the defaults are cleared the setup insert is OK');

-- M. No figure other than a budget changes (from #191 the two category reads show the defaults; default_budgets_reads_test.sql)
RESET ROLE;
SELECT pg_temp.clear_budgets();
-- The spending below is filed under a top-level category, which is possible only before the setup (#227).
DELETE FROM public.category_setups WHERE user_id = 'e1900000-0000-4000-8000-000000000001';
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of) VALUES
  ('e1902000-0000-4000-8000-000000000001', 'e1900000-0000-4000-8000-000000000001', 'Defaults JPY bank', 'bank', 'JPY', 0, '2020-01-01');
INSERT INTO public.payment_methods (id, user_id, name, method_kind, linked_account_id) VALUES
  ('e1902100-0000-4000-8000-000000000001', 'e1900000-0000-4000-8000-000000000001', 'Defaults JPY cash', 'cash', 'e1902000-0000-4000-8000-000000000001');
CREATE TEMP TABLE kept_figures (name text PRIMARY KEY, figures jsonb) ON COMMIT DROP;
GRANT ALL ON kept_figures TO authenticated;
SET LOCAL ROLE authenticated;
SELECT public.post_transaction('e1903000-0000-4000-8000-000000000001', 'expense', pg_temp.k(0), '500', 'JPY',
  'e1901000-0000-4000-8000-000000000006', 'e1902100-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1902000-0000-4000-8000-000000000001', 'amount', '-500', 'currency_code', 'JPY')),
  'manual', 'Defaults shop');
INSERT INTO kept_figures SELECT 'rollup', pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - ARRAY['as_of', 'own_budget_jpy', 'budget_in_effect_jpy', 'budget_source', 'budget_is_custom', 'default_budget_jpy', 'budget_limit_jpy']) FROM public.monthly_category_rollup(pg_temp.k(0)) AS r;
INSERT INTO kept_figures SELECT 'spending', pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - ARRAY['as_of', 'own_budget_jpy', 'budget_in_effect_jpy', 'budget_source', 'budget_is_custom', 'default_budget_jpy', 'budget_limit_jpy']) FROM public.monthly_category_spending(pg_temp.k(0)) AS r;
INSERT INTO kept_figures SELECT 'totals', pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'as_of') FROM public.monthly_dashboard_totals(pg_temp.k(0), 1) AS r;

SELECT public.set_default_budget(NULL, 10000);
SELECT public.set_default_budget('e1901000-0000-4000-8000-000000000006', 4000);
SELECT extensions.is(
  (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - ARRAY['as_of', 'own_budget_jpy', 'budget_in_effect_jpy', 'budget_source', 'budget_is_custom', 'default_budget_jpy', 'budget_limit_jpy']) FROM public.monthly_category_rollup(pg_temp.k(0)) AS r),
  (SELECT figures FROM kept_figures WHERE name = 'rollup'), '98a the category roll-up changes nothing but its budgets');
SELECT extensions.is(
  (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - ARRAY['as_of', 'own_budget_jpy', 'budget_in_effect_jpy', 'budget_source', 'budget_is_custom', 'default_budget_jpy', 'budget_limit_jpy']) FROM public.monthly_category_spending(pg_temp.k(0)) AS r),
  (SELECT figures FROM kept_figures WHERE name = 'spending'), '98b the category spending changes nothing but its budgets');
SELECT extensions.is(
  (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r) - 'as_of') FROM public.monthly_dashboard_totals(pg_temp.k(0), 1) AS r),
  (SELECT figures FROM kept_figures WHERE name = 'totals'), '98c the dashboard totals are unchanged by the defaults');

-- N. Another user
SET LOCAL request.jwt.claim.sub = 'e1900000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e1900000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*)::integer FROM public.monthly_budget_defaults), 0, '99a the other user reads no overall default rows');
SELECT extensions.is((SELECT count(*)::integer FROM public.category_budget_defaults), 0, '99b the other user reads no category default rows');
SELECT pg_temp.refused_with(format($$SELECT * FROM public.budgets_in_effect(%L)$$, pg_temp.k(0)), '42501', '100 the other user cannot read budgets in effect');
SELECT pg_temp.refused_with(format($$SELECT public.set_budget_override(NULL, %L, 100)$$, pg_temp.k(0)), '42501', '101a the other user cannot set an overall budget');
SELECT pg_temp.refused_with(format($$SELECT public.remove_budget_override(NULL, %L)$$, pg_temp.k(0)), '42501', '101b the other user cannot remove an overall budget');
SELECT pg_temp.refused_with($$SELECT public.set_default_budget(NULL, 100)$$, '42501', '101c the other user cannot set a default');
SELECT pg_temp.refused_with($$SELECT public.set_budget_this_and_later(NULL, 100)$$, '42501', '101d the other user cannot set a default from this month');
SELECT pg_temp.refused_with(format($$SELECT public.adopt_budgets_as_default(%L)$$, pg_temp.k(0)), '42501', '101e the other user cannot adopt a month');
SELECT extensions.is((SELECT count(*)::integer FROM private.category_budgets_in_effect('e1900000-0000-4000-8000-000000000001', pg_temp.k(0))), 0, '102 the other user sees no rows of the owner in the resolver');

SET LOCAL request.jwt.claim.sub = 'e1900000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1900000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT pg_temp.refused_with(format($$INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
  VALUES (%L, %L, %L, 1)$$, 'e1900000-0000-4000-8000-000000000001', 'e1901000-0000-4000-8000-000000000006', pg_temp.k(0)), '42501', '103a a direct insert into category_budget_defaults is refused');
SELECT pg_temp.refused_with(format($$UPDATE public.category_budget_defaults SET limit_jpy = 1 WHERE user_id = %L$$, 'e1900000-0000-4000-8000-000000000001'), '42501', '103b a direct update of category_budget_defaults is refused');
SELECT pg_temp.refused_with(format($$DELETE FROM public.category_budget_defaults WHERE user_id = %L$$, 'e1900000-0000-4000-8000-000000000001'), '42501', '103c a direct delete from category_budget_defaults is refused');
SELECT pg_temp.refused_with(format($$INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy)
  VALUES (%L, %L, 1)$$, 'e1900000-0000-4000-8000-000000000001', pg_temp.k(0)), '42501', '103d a direct insert into monthly_budget_defaults is refused');
SELECT pg_temp.refused_with(format($$UPDATE public.monthly_budget_defaults SET limit_jpy = 1 WHERE user_id = %L$$, 'e1900000-0000-4000-8000-000000000001'), '42501', '103e a direct update of monthly_budget_defaults is refused');
SELECT pg_temp.refused_with(format($$DELETE FROM public.monthly_budget_defaults WHERE user_id = %L$$, 'e1900000-0000-4000-8000-000000000001'), '42501', '103f a direct delete from monthly_budget_defaults is refused');

SELECT extensions.is((SELECT limit_jpy::text FROM public.monthly_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND effective_from_period_key = pg_temp.k(0)), '10000', '104a the overall default is unchanged after the other user''s attempts');
SELECT extensions.is((SELECT limit_jpy::text FROM public.category_budget_defaults WHERE user_id = 'e1900000-0000-4000-8000-000000000001' AND category_id = 'e1901000-0000-4000-8000-000000000006' AND effective_from_period_key = pg_temp.k(0)), '4000', '104b the Shopping default is unchanged after the other user''s attempts');

SELECT * FROM extensions.finish();
ROLLBACK;
