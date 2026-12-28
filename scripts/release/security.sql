-- What the catalogue must say after every release (#248): one JSON line per check, true or false. It only reads.
-- The same rules as supabase/tests/public_api_surface_test.sql; change both together.
WITH app_table AS (
  SELECT c.oid, n.nspname AS schema_name, c.relname::text AS name, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.reloptions
  FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('public', 'private') AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
), app_function AS (
  SELECT p.oid, n.nspname AS schema_name, p.proname::text AS name, p.prosrc, p.prosecdef, p.proconfig
  FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f'
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend AS d WHERE d.classid = 'pg_catalog.pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
), owner_rule AS (
  SELECT p.qual AS rule FROM pg_catalog.pg_policies AS p
  WHERE p.schemaname = 'public' AND p.tablename = 'accounts' AND p.policyname = 'accounts_owner_only'
), result(name, ok) AS (
  SELECT 'the tables and functions are there',
    (SELECT count(*) >= 18 FROM app_table WHERE schema_name = 'public' AND relkind IN ('r', 'p'))
    AND (SELECT count(*) >= 48 FROM app_function WHERE schema_name = 'public')
  UNION ALL SELECT 'exactly one owner is approved', (SELECT count(*) = 1 FROM private.owner_allowlist)
  UNION ALL SELECT 'every table forces row level security', NOT EXISTS (
    SELECT 1 FROM app_table WHERE schema_name = 'public' AND relkind IN ('r', 'p') AND name <> 'japanese_national_holidays' AND NOT (relrowsecurity AND relforcerowsecurity))
  UNION ALL SELECT 'the common rule asks for the own row and the approved owner', COALESCE((
    SELECT rule LIKE '%user_id = %auth.uid()%' AND rule LIKE '%private.is_faylo_owner()%' AND rule LIKE '% AND %' AND rule NOT LIKE '% OR %' FROM owner_rule), false)
  UNION ALL SELECT 'every policy uses the common rule', NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies AS p WHERE p.schemaname = 'public' AND p.tablename <> 'japanese_national_holidays'
      AND (COALESCE(p.qual, p.with_check) IS DISTINCT FROM (SELECT rule FROM owner_rule)
        OR (p.with_check IS NOT NULL AND p.with_check IS DISTINCT FROM (SELECT rule FROM owner_rule))))
  UNION ALL SELECT 'a signed-in user has no right that row level security does not cover', NOT EXISTS (
    SELECT 1 FROM app_table WHERE relkind IN ('r', 'p') AND has_table_privilege('authenticated', oid, 'TRUNCATE, REFERENCES, TRIGGER'))
  UNION ALL SELECT 'no view bypasses row level security', NOT EXISTS (
    SELECT 1 FROM app_table WHERE schema_name = 'public' AND relkind IN ('v', 'm')
      AND NOT COALESCE(reloptions && ARRAY['security_invoker=true', 'security_invoker=on'], false))
  UNION ALL SELECT 'a stranger has no right on any table or view', NOT EXISTS (
    SELECT 1 FROM app_table WHERE has_table_privilege('anon', oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      OR has_any_column_privilege('anon', oid, 'SELECT, INSERT, UPDATE, REFERENCES'))
  UNION ALL SELECT 'a stranger can run no function', NOT EXISTS (SELECT 1 FROM app_function WHERE has_function_privilege('anon', oid, 'EXECUTE'))
  UNION ALL SELECT 'a signed-in user has no right on private tables', NOT EXISTS (
    SELECT 1 FROM app_table WHERE schema_name = 'private' AND (has_table_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE, DELETE')
      OR has_any_column_privilege('authenticated', oid, 'SELECT, INSERT, UPDATE')))
  UNION ALL SELECT 'only two private functions run with raised rights', NOT EXISTS (
    SELECT 1 FROM app_function WHERE schema_name = 'private' AND prosecdef AND has_function_privilege('authenticated', oid, 'EXECUTE')
      AND name NOT IN ('amount_uses_currency_scale', 'is_faylo_owner'))
  UNION ALL SELECT 'every function with raised rights pins its search path', NOT EXISTS (
    SELECT 1 FROM app_function WHERE prosecdef AND NOT COALESCE(proconfig && ARRAY['search_path=""', 'search_path='], false))
  UNION ALL SELECT 'every function checks the owner', NOT EXISTS (
    SELECT 1 FROM app_function WHERE schema_name = 'public' AND has_function_privilege('authenticated', oid, 'EXECUTE')
      AND prosrc NOT LIKE '%private.is_faylo_owner()%' AND name NOT IN ('save_reporting_period_settings', 'save_reporting_period_start_day'))
)
SELECT json_build_object('name', name, 'ok', ok) FROM result;
