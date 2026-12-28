BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #246: nobody but the owner reads, writes or runs anything in the exposed schema. The lists come from the catalogue,
-- so a new table, view or function is checked without being named here. Synthetic identities, inside a rolled-back transaction.
-- The one exception is public.japanese_national_holidays: a public government list that any signed-in user may read.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f2460000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'surface-owner@test.invalid', now(), now()),
  ('f2460000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'surface-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f2460000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES
  ('f2460000-0000-4000-8000-000000000001', 'Surface owner', 'bank', 'JPY', 1000, '2026-01-01'),
  ('f2460000-0000-4000-8000-000000000002', 'Surface other', 'bank', 'JPY', 1000, '2026-01-01');

CREATE TEMP VIEW surface_functions AS
SELECT p.oid, p.proname::text COLLATE "default" AS name, p.prosrc, p.prosecdef, p.proconfig, p.pronamespace,
  COALESCE((SELECT string_agg(format('NULL::%s', format_type(a.type, NULL)), ', ' ORDER BY a.place)
            FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS a(type, place)), '') AS null_arguments
FROM pg_catalog.pg_proc AS p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND p.prokind = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend AS d WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');

CREATE TEMP VIEW tables_without_forced_rls AS
SELECT c.relname::text COLLATE "default" AS name FROM pg_catalog.pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND c.relname <> 'japanese_national_holidays'
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity);

-- Every policy has one and the same rule: my own row, and I am the approved owner. The rule is read from accounts and checked below.
CREATE TEMP VIEW owner_rule AS
SELECT p.qual AS rule FROM pg_catalog.pg_policies AS p
WHERE p.schemaname = 'public' AND p.tablename = 'accounts' AND p.policyname = 'accounts_owner_only';

CREATE TEMP VIEW policies_without_owner_check AS
SELECT p.tablename::text COLLATE "default" AS name FROM pg_catalog.pg_policies AS p
WHERE p.schemaname = 'public' AND p.tablename <> 'japanese_national_holidays'
  AND (COALESCE(p.qual, p.with_check) IS DISTINCT FROM (SELECT rule FROM owner_rule)
    OR (p.with_check IS NOT NULL AND p.with_check IS DISTINCT FROM (SELECT rule FROM owner_rule)));

CREATE TEMP VIEW tables_with_rights_beyond_rls AS
SELECT c.relname::text COLLATE "default" AS name FROM pg_catalog.pg_class AS c
WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace) AND c.relkind IN ('r', 'p')
  AND has_table_privilege('authenticated', c.oid, 'TRUNCATE, REFERENCES, TRIGGER');

CREATE TEMP VIEW views_that_bypass_rls AS
SELECT c.relname::text COLLATE "default" AS name FROM pg_catalog.pg_class AS c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'm')
  AND NOT COALESCE(c.reloptions && ARRAY['security_invoker=true', 'security_invoker=on'], false);

CREATE TEMP VIEW relations_open_to_anon AS
SELECT c.relname::text COLLATE "default" AS name FROM pg_catalog.pg_class AS c
WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace) AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND (has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    OR has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'));

CREATE TEMP VIEW functions_open_to_anon AS
SELECT name FROM surface_functions WHERE has_function_privilege('anon', oid, 'EXECUTE');

CREATE TEMP VIEW rpcs_without_owner_check AS
SELECT name FROM surface_functions
WHERE pronamespace = 'public'::regnamespace AND has_function_privilege('authenticated', oid, 'EXECUTE')
  AND prosrc NOT LIKE '%private.is_faylo_owner()%';

CREATE TEMP VIEW definer_functions_without_search_path AS
SELECT name FROM surface_functions
WHERE prosecdef AND NOT COALESCE(proconfig && ARRAY['search_path=""', 'search_path='], false);

SELECT extensions.ok((SELECT count(*) >= 18 FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')), 'the catalogue lists the tables');
SELECT extensions.ok((SELECT count(*) >= 48 FROM surface_functions WHERE pronamespace = 'public'::regnamespace), 'the catalogue lists the functions');
SELECT extensions.is_empty('SELECT name FROM tables_without_forced_rls', 'every table but the holiday list forces row level security');
SELECT extensions.ok((SELECT rule LIKE '%user_id = %auth.uid()%' AND rule LIKE '%private.is_faylo_owner()%' AND rule LIKE '% AND %' AND rule NOT LIKE '% OR %' FROM owner_rule),
  'the common rule asks for the caller''s own row and for the approved owner');
SELECT extensions.is_empty('SELECT name FROM tables_with_rights_beyond_rls', 'a signed-in user cannot truncate, reference or add triggers to any table');
SELECT extensions.is_empty('SELECT name FROM policies_without_owner_check', 'every policy but the holiday list''s requires the approved owner');
SELECT extensions.is_empty('SELECT name FROM views_that_bypass_rls', 'no view bypasses row level security');
SELECT extensions.is_empty('SELECT name FROM relations_open_to_anon', 'anon has no privilege on any table or view');
SELECT extensions.is_empty('SELECT name FROM functions_open_to_anon', 'anon can run no function');
SELECT extensions.is_empty($$SELECT c.relname FROM pg_catalog.pg_class AS c
  WHERE c.relnamespace = 'private'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND (has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE'))$$, 'a signed-in user has no right on any private table');
SELECT extensions.results_eq($$SELECT name FROM surface_functions
  WHERE pronamespace = 'private'::regnamespace AND prosecdef AND has_function_privilege('authenticated', oid, 'EXECUTE') ORDER BY name$$,
  ARRAY['amount_uses_currency_scale', 'is_faylo_owner'], 'a signed-in user can run only these two private definer functions');
SELECT extensions.is_empty('SELECT name FROM definer_functions_without_search_path', 'every security definer function pins an empty search path');
-- These two compare the caller with p_user_id and write as the caller, so the table's policy refuses (tested below).
SELECT extensions.results_eq('SELECT name FROM rpcs_without_owner_check ORDER BY name',
  ARRAY['save_reporting_period_settings', 'save_reporting_period_start_day'], 'every other function checks the owner itself');

-- What really happens when a signed-in user who is not the owner tries everything.
CREATE TEMP TABLE attempts (action text, name text, outcome text);
GRANT SELECT, INSERT ON attempts TO authenticated;
GRANT SELECT ON surface_functions TO authenticated;

SET LOCAL request.jwt.claim.sub = 'f2460000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f2460000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  target record;
  touched bigint;
BEGIN
  FOR target IN SELECT relname FROM pg_catalog.pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p', 'v', 'm') LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I', target.relname) INTO touched;
      INSERT INTO attempts VALUES ('read', target.relname, CASE WHEN touched = 0 THEN 'nothing' ELSE 'rows' END);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO attempts VALUES ('read', target.relname, SQLSTATE);
    END;
    BEGIN
      EXECUTE format('DELETE FROM public.%I', target.relname);
      GET DIAGNOSTICS touched = ROW_COUNT;
      INSERT INTO attempts VALUES ('delete', target.relname, CASE WHEN touched = 0 THEN 'nothing' ELSE 'rows' END);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO attempts VALUES ('delete', target.relname, SQLSTATE);
    END;
    BEGIN
      EXECUTE (SELECT format('UPDATE public.%I SET %I = %I', target.relname, a.attname, a.attname) FROM pg_catalog.pg_attribute AS a
               WHERE a.attrelid = format('public.%I', target.relname)::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum LIMIT 1);
      GET DIAGNOSTICS touched = ROW_COUNT;
      INSERT INTO attempts VALUES ('update', target.relname, CASE WHEN touched = 0 THEN 'nothing' ELSE 'rows' END);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO attempts VALUES ('update', target.relname, SQLSTATE);
    END;
  END LOOP;
  FOR target IN SELECT name, null_arguments FROM surface_functions WHERE pronamespace = 'public'::regnamespace AND has_function_privilege('authenticated', oid, 'EXECUTE') LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I(%s)', target.name, target.null_arguments) INTO touched;
      INSERT INTO attempts VALUES ('run', target.name, 'ran');
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO attempts VALUES ('run', target.name, SQLSTATE);
    END;
  END LOOP;
END;
$$;
SELECT extensions.throws_ok(
  $$INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
    VALUES (auth.uid(), 'Surface intruder', 'bank', 'JPY', 0, '2026-01-01')$$, '42501', NULL, 'a non-owner cannot create a row of their own');
SELECT extensions.throws_ok(
  $$SELECT public.post_transaction(gen_random_uuid(), 'expense', '2026-01-02')$$, '42501', NULL, 'post_transaction refuses a non-owner once its arguments are given');
SELECT extensions.throws_ok(
  $$SELECT * FROM public.save_reporting_period_start_day(auth.uid(), 1)$$, '42501', NULL, 'the start day of a non-owner is refused');
SELECT extensions.throws_ok(
  $$SELECT * FROM public.save_reporting_period_settings(auth.uid(), 1, 'none')$$, '42501', NULL, 'the period settings of a non-owner are refused');
RESET ROLE;

SELECT extensions.results_eq($$SELECT name FROM attempts WHERE action = 'read' AND outcome NOT IN ('nothing', '42501') ORDER BY name$$,
  ARRAY['japanese_national_holidays'], 'a non-owner reads the public holiday list and nothing else');
SELECT extensions.is_empty($$SELECT name, outcome FROM attempts WHERE action = 'delete' AND outcome NOT IN ('nothing', '42501')$$, 'a non-owner deletes nothing');
SELECT extensions.is_empty($$SELECT name, outcome FROM attempts WHERE action = 'update' AND outcome NOT IN ('nothing', '42501')$$, 'a non-owner updates nothing');
SELECT extensions.results_eq($$SELECT name || ' ' || outcome FROM attempts WHERE action = 'run' AND outcome <> '42501' ORDER BY name$$,
  ARRAY['post_transaction 22023', 'save_reporting_period_settings 22023', 'save_reporting_period_start_day 22023'],
  'every function refuses a non-owner; these three ask for their arguments first and are tried again above');
SELECT extensions.is((SELECT count(*)::integer FROM public.accounts WHERE name LIKE 'Surface %'), 2, 'both seeded accounts are still there');

-- The checks can fail: an open table, view and function are named by every list.
CREATE TABLE public.surface_probe (id integer);
CREATE POLICY surface_probe_open ON public.surface_probe FOR SELECT TO authenticated USING (private.is_faylo_owner() OR true);
CREATE VIEW public.surface_probe_view AS SELECT 1 AS id;
CREATE FUNCTION public.surface_probe_rpc() RETURNS integer LANGUAGE sql SECURITY DEFINER AS 'SELECT 1';
GRANT SELECT ON public.surface_probe, public.surface_probe_view TO anon;
GRANT EXECUTE ON FUNCTION public.surface_probe_rpc() TO anon, authenticated;
GRANT TRUNCATE ON public.surface_probe TO authenticated;
SELECT extensions.results_eq('SELECT name FROM tables_without_forced_rls', ARRAY['surface_probe'], 'an unprotected table is found');
SELECT extensions.results_eq('SELECT name FROM policies_without_owner_check', ARRAY['surface_probe'], 'an open policy is found');
SELECT extensions.results_eq('SELECT name FROM views_that_bypass_rls', ARRAY['surface_probe_view'], 'an open view is found');
SELECT extensions.results_eq('SELECT name FROM relations_open_to_anon ORDER BY name', ARRAY['surface_probe', 'surface_probe_view'], 'relations open to anon are found');
SELECT extensions.results_eq('SELECT name FROM functions_open_to_anon', ARRAY['surface_probe_rpc'], 'a function open to anon is found');
SELECT extensions.results_eq('SELECT name FROM definer_functions_without_search_path', ARRAY['surface_probe_rpc'], 'a definer function without a search path is found');
SELECT extensions.ok(EXISTS (SELECT 1 FROM rpcs_without_owner_check WHERE name = 'surface_probe_rpc'), 'a function without the owner check is found');
SELECT extensions.results_eq('SELECT name FROM tables_with_rights_beyond_rls', ARRAY['surface_probe'], 'a right that row level security does not cover is found');

SELECT * FROM extensions.finish();
ROLLBACK;
