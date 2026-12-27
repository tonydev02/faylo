BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #145: the monthly budget and its rule (monthly >= the period's category budgets). Synthetic identities and
-- names only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e1450000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'monthly-owner@test.invalid', now(), now()),
  ('e1450000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'monthly-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1450000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.categories (id, user_id, kind, name)
VALUES
  ('e1451000-0000-4000-8000-000000000001', 'e1450000-0000-4000-8000-000000000001', 'expense', 'Dining out'),
  ('e1451000-0000-4000-8000-000000000002', 'e1450000-0000-4000-8000-000000000001', 'expense', 'Shopping'),
  ('e1451000-0000-4000-8000-000000000003', 'e1450000-0000-4000-8000-000000000001', 'expense', 'Gifts');

-- December 2026 category budgets: 6,000 + 5,000 = 11,000.
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES
  ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000001', '2026-12-01', 6000),
  ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000002', '2026-12-01', 5000);

-- Returns the SQLSTATE, message and detail of a refused statement, or 'ok'. Runs as the caller's role.
CREATE FUNCTION pg_temp.attempt(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
  v_detail text;
  v_code text;
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL, v_code = RETURNED_SQLSTATE;
  RETURN v_code || '|' || v_message || '|' || coalesce(v_detail, '');
END;
$$;

-- Shape, privileges and RLS (as the table owner, before the role switch).
SELECT extensions.ok(
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_class
    WHERE oid = 'public.monthly_budgets'::regclass AND relrowsecurity AND relforcerowsecurity
  ),
  'monthly_budgets has row level security enabled and forced'
);
SELECT extensions.ok(
  NOT pg_catalog.has_table_privilege('anon', 'public.monthly_budgets', 'SELECT')
  AND NOT pg_catalog.has_table_privilege('anon', 'public.monthly_budgets', 'INSERT')
  AND pg_catalog.has_table_privilege('authenticated', 'public.monthly_budgets', 'SELECT')
  AND pg_catalog.has_table_privilege('authenticated', 'public.monthly_budgets', 'INSERT')
  AND pg_catalog.has_table_privilege('authenticated', 'public.monthly_budgets', 'UPDATE')
  AND pg_catalog.has_table_privilege('authenticated', 'public.monthly_budgets', 'DELETE'),
  'authenticated has table access to monthly_budgets; anon has none'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'e1450000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1450000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- The period key is the first calendar day of a month, as category_budgets.month_start is.
SELECT extensions.throws_ok(
  $$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-12-15', 20000)$$,
  '23514', NULL,
  'a period key that is not the first day of a month is refused'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-12-01', -1)$$,
  '23514', NULL,
  'a negative monthly budget is refused'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-12-01', 1000.5)$$,
  '23514', NULL,
  'a monthly budget with yen fractions is refused'
);

-- Floor, monthly side: 10,000 is below the 11,000 of category budgets for December.
SELECT extensions.is(
  pg_temp.attempt($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-12-01', 10000)$$),
  '23514|monthly_budget_below_category_budgets|{"minimum_jpy": 11000}',
  'a monthly budget below the category budgets is refused with the minimum in the detail'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-12-01', 11000)$$,
  'a monthly budget equal to the category budgets is allowed'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-12-01', 12000)$$,
  '23505', NULL,
  'a second monthly budget for the same owner and period is refused'
);
SELECT extensions.is(
  pg_temp.attempt($$UPDATE public.monthly_budgets SET limit_jpy = 10999 WHERE period_key = '2026-12-01'$$),
  '23514|monthly_budget_below_category_budgets|{"minimum_jpy": 11000}',
  'lowering the monthly budget below the category budgets is refused'
);
SELECT extensions.lives_ok(
  $$UPDATE public.monthly_budgets SET limit_jpy = 20000 WHERE period_key = '2026-12-01'$$,
  'raising the monthly budget is allowed'
);

-- Ceiling, category side: Gifts 9,000 makes the sum 20,000, equal to the monthly budget, so it is allowed.
SELECT extensions.lives_ok(
  $$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000003', '2026-12-01', 9000)$$,
  'a category budget that makes the sum equal to the monthly budget is allowed'
);
SELECT extensions.is(
  pg_temp.attempt($$UPDATE public.category_budgets SET limit_jpy = 10000
    WHERE category_id = 'e1451000-0000-4000-8000-000000000003' AND month_start = '2026-12-01'$$),
  '23514|category_budgets_exceed_monthly_budget|{"over_by_jpy": 1000, "monthly_budget_jpy": 20000, "category_budgets_jpy": 21000}',
  'raising a category budget above the monthly budget is refused with the excess in the detail'
);

-- The upsert the app uses (ON CONFLICT on owner, month and category) replaces the same row, so it is not counted twice.
SELECT extensions.lives_ok(
  $$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000002', '2026-12-01', 5000)
    ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy$$,
  'an upsert that keeps a category budget at its value is allowed when the sum equals the monthly budget'
);
SELECT extensions.is(
  pg_temp.attempt($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000002', '2026-12-01', 5001)
    ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy$$),
  '23514|category_budgets_exceed_monthly_budget|{"over_by_jpy": 1, "monthly_budget_jpy": 20000, "category_budgets_jpy": 20001}',
  'an upsert that pushes the sum above the monthly budget is refused'
);
SELECT extensions.lives_ok(
  $$UPDATE public.category_budgets SET limit_jpy = 3000
    WHERE category_id = 'e1451000-0000-4000-8000-000000000001' AND month_start = '2026-12-01'$$,
  'lowering a category budget is allowed'
);

-- Periods are independent: a November budget does not count against December, and a period with no monthly budget
-- has no ceiling.
SELECT extensions.lives_ok(
  $$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000003', '2026-11-01', 50000)$$,
  'a category budget for a period with no monthly budget is allowed'
);
SELECT extensions.is(
  pg_temp.attempt($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-11-01', 40000)$$),
  '23514|monthly_budget_below_category_budgets|{"minimum_jpy": 50000}',
  'a monthly budget for that earlier period is checked against that period only'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-11-01', 50000)$$,
  'an earlier period can have a monthly budget equal to its category budgets'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', 'e1451000-0000-4000-8000-000000000001', '2026-10-01', 1000)$$,
  'a category budget in a period without a monthly budget is allowed'
);

-- Removing the monthly budget is allowed, and the period then has no ceiling.
SELECT extensions.lives_ok(
  $$DELETE FROM public.monthly_budgets WHERE period_key = '2026-12-01'$$,
  'removing the monthly budget is allowed'
);
SELECT extensions.lives_ok(
  $$UPDATE public.category_budgets SET limit_jpy = 30000
    WHERE category_id = 'e1451000-0000-4000-8000-000000000003' AND month_start = '2026-12-01'$$,
  'after removal a category budget above the old monthly figure is allowed'
);

-- Another owner: the owner's monthly budget is invisible and cannot be written, and nobody can write for another user.
SET LOCAL request.jwt.claim.sub = 'e1450000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e1450000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.is(
  (SELECT count(*)::text FROM public.monthly_budgets),
  '0',
  'another user cannot read the owner''s monthly budgets'
);
SELECT extensions.is(
  pg_temp.attempt($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000001', '2026-09-01', 1000)$$),
  '42501|new row violates row-level security policy for table "monthly_budgets"|',
  'another user cannot insert a monthly budget for the owner'
);
SELECT extensions.is(
  pg_temp.attempt($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
    VALUES ('e1450000-0000-4000-8000-000000000002', '2026-09-01', 1000)$$),
  '42501|new row violates row-level security policy for table "monthly_budgets"|',
  'another user cannot insert a monthly budget for themselves either (not the owner)'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT count(*)::text FROM public.monthly_budgets WHERE user_id = 'e1450000-0000-4000-8000-000000000001'),
  '1',
  'only the owner''s November monthly budget remains; another user''s attempts changed nothing'
);

SELECT * FROM extensions.finish();
ROLLBACK;
