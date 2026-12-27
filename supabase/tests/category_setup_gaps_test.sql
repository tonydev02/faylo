BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #202: the setup calls the screen can make that two_layer_setup_test.sql does not cover: an archived category with a
-- budget, a wrong kind, a name outside the starting set, and an owner with no categories.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES ('e2020000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'setup-gaps@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e2020000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

CREATE FUNCTION pg_temp.refusal(p_mapping jsonb)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
  v_detail text;
BEGIN
  PERFORM public.set_up_categories(p_mapping);
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_message || ' ' || coalesce(v_detail, '');
END;
$$;

INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e2021000-0000-4000-8000-0000000000a1', 'e2020000-0000-4000-8000-000000000001', 'expense', 'Old box');
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e2020000-0000-4000-8000-000000000001', 'e2021000-0000-4000-8000-0000000000a1', '2026-12-01', 800);
UPDATE public.categories SET archived_at = now() WHERE id = 'e2021000-0000-4000-8000-0000000000a1';

SET LOCAL request.jwt.claim.sub = 'e2020000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e2020000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

SELECT extensions.is(
  pg_temp.refusal('[{"category_id":"e2021000-0000-4000-8000-0000000000a1","action":"move","parent":"Shopping"}]'),
  'category_setup_refused {"reason":"archived_category_with_budget_must_merge"}',
  'an archived category with a budget cannot keep its own name'
);
SELECT extensions.is(
  pg_temp.refusal('[{"category_id":"e2021000-0000-4000-8000-0000000000a1","action":"merge","parent":"Employment","subcategory":"Salary"}]'),
  'category_setup_refused {"reason":"kind_mismatch"}',
  'an expense category cannot go under an income category'
);
SELECT extensions.is(
  pg_temp.refusal('[{"category_id":"e2021000-0000-4000-8000-0000000000a1","action":"merge","parent":"Shopping","subcategory":"Lunch"}]'),
  'category_setup_subcategory_unknown ',
  'a subcategory outside the starting set is refused'
);

-- The same owner with no categories: an empty mapping creates the starting set.
RESET ROLE;
DELETE FROM public.category_budgets WHERE user_id = 'e2020000-0000-4000-8000-000000000001';
DELETE FROM public.categories WHERE user_id = 'e2020000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.refusal('[]'), 'ok', 'an owner with no categories can set up');
SELECT extensions.is(
  (SELECT count(*) FILTER (WHERE parent_id IS NULL)::text || '/' || count(*) FILTER (WHERE parent_id IS NOT NULL)::text FROM public.categories),
  '15/69', 'the starting set is created'
);

SELECT * FROM extensions.finish();
ROLLBACK;
