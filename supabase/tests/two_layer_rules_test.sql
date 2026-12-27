BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #198, PR #203 fix round. The rules that the first round left open or did not check:
--   native totals per currency in the roll-up (each entry once); a move is refused when it breaks a budget rule in the
--   current period (decision 26), and past periods are not checked (decision 18); restoring an archived subcategory is
--   checked the same way; a transaction is refused under a category with active subcategories once the owner has run
--   the setup, and never for an owner who has not; the names ignore capitals and surrounding spaces (decision 27);
--   the guard's bypass is limited to the category and the owner; the private helpers are not callable by clients.
-- The current period is the owner's calendar month in Asia/Tokyo (the default period start day), computed here.
-- Fixtures are written as the superuser (ids); the owner acts through the client grants, as the app does.

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e1995000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'rules-owner@test.invalid', now(), now()),
  ('e1995000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'rules-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1995000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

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

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('e1995000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of) VALUES
  ('e1997000-0000-4000-8000-000000000001', 'e1995000-0000-4000-8000-000000000001', 'Rules JPY bank', 'bank', 'JPY', 0, '2020-01-01'),
  ('e1997000-0000-4000-8000-000000000002', 'e1995000-0000-4000-8000-000000000001', 'Rules USD bank', 'bank', 'USD', 0, '2020-01-01');
INSERT INTO public.payment_methods (id, user_id, name, method_kind, linked_account_id) VALUES
  ('e1997100-0000-4000-8000-000000000001', 'e1995000-0000-4000-8000-000000000001', 'Rules JPY cash', 'cash', 'e1997000-0000-4000-8000-000000000001'),
  ('e1997100-0000-4000-8000-000000000002', 'e1995000-0000-4000-8000-000000000001', 'Rules USD cash', 'cash', 'e1997000-0000-4000-8000-000000000002');

-- The current period (the owner's calendar month) and its first day, for fixtures and the owner's calls.
CREATE TEMP TABLE fixture_period (k date NOT NULL) ON COMMIT DROP;
INSERT INTO fixture_period (k) VALUES (date_trunc('month', now() AT TIME ZONE 'Asia/Tokyo')::date);
GRANT SELECT ON fixture_period TO authenticated;

-- Categories. Flat: Rules flat. Parent with two subcategories: Rules parent. Budget groups: A, B. Move group: M. Archived parent: X.
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1996000-0000-4000-8000-0000000000f1', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules flat'),
  ('e1996000-0000-4000-8000-0000000000e1', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules parent'),
  ('e1996000-0000-4000-8000-0000000000a1', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules budget A'),
  ('e1996000-0000-4000-8000-0000000000b1', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules budget B'),
  ('e1996000-0000-4000-8000-0000000000d1', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules move A'),
  ('e1996000-0000-4000-8000-0000000000d4', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules move B'),
  ('e1996000-0000-4000-8000-0000000000d5', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules move C'),
  ('e1996000-0000-4000-8000-0000000000e2', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Rules archived parent');
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1996000-0000-4000-8000-0000000000c1', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000e1', 'expense', 'Rules sub one'),
  ('e1996000-0000-4000-8000-0000000000c2', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000e1', 'expense', 'Rules sub two'),
  ('e1996000-0000-4000-8000-0000000000a2', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a1', 'expense', 'Rules A one'),
  ('e1996000-0000-4000-8000-0000000000a3', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a1', 'expense', 'Rules A two'),
  ('e1996000-0000-4000-8000-0000000000a4', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a1', 'expense', 'Rules A three'),
  ('e1996000-0000-4000-8000-0000000000b2', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000b1', 'expense', 'Rules B one'),
  ('e1996000-0000-4000-8000-0000000000b3', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000b1', 'expense', 'Rules B two'),
  ('e1996000-0000-4000-8000-0000000000d2', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d1', 'expense', 'Rules move sub'),
  ('e1996000-0000-4000-8000-0000000000d3', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d1', 'expense', 'Rules move past');

-- Posted spend in the current period (all on the first day, so it is never in the future). Native totals are the target.
SET LOCAL request.jwt.claim.sub = 'e1995000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1995000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT public.post_transaction('e1998000-0000-4000-8000-000000000001', 'expense', (SELECT k FROM fixture_period), '500', 'JPY',
  'e1996000-0000-4000-8000-0000000000f1', 'e1997100-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-500', 'currency_code', 'JPY')), 'manual', 'Flat one');
SELECT public.post_transaction('e1998000-0000-4000-8000-000000000002', 'expense', (SELECT k FROM fixture_period), '300', 'JPY',
  'e1996000-0000-4000-8000-0000000000f1', 'e1997100-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-300', 'currency_code', 'JPY')), 'manual', 'Flat two');
SELECT public.post_transaction('e1998000-0000-4000-8000-000000000003', 'expense', (SELECT k FROM fixture_period), '400', 'JPY',
  'e1996000-0000-4000-8000-0000000000c1', 'e1997100-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-400', 'currency_code', 'JPY')), 'manual', 'Sub one a');
SELECT public.post_transaction('e1998000-0000-4000-8000-000000000004', 'expense', (SELECT k FROM fixture_period), '100', 'JPY',
  'e1996000-0000-4000-8000-0000000000c1', 'e1997100-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-100', 'currency_code', 'JPY')), 'manual', 'Sub one b');
SELECT public.post_transaction('e1998000-0000-4000-8000-000000000005', 'expense', (SELECT k FROM fixture_period), '12.50', 'USD',
  'e1996000-0000-4000-8000-0000000000c1', 'e1997100-0000-4000-8000-000000000002',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000002', 'amount', '-12.50', 'currency_code', 'USD')), 'manual', 'Sub one usd');
SELECT public.post_transaction('e1998000-0000-4000-8000-000000000006', 'expense', (SELECT k FROM fixture_period), '200', 'JPY',
  'e1996000-0000-4000-8000-0000000000e1', 'e1997100-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-200', 'currency_code', 'JPY')), 'manual', 'Parent direct');
RESET ROLE;

-- Item 1: native totals are one entry per currency, each counted once, for a flat category, a subcategory and a parent.
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT native_totals FROM public.monthly_category_rollup((SELECT k FROM fixture_period)) WHERE category_name = 'Rules flat'),
  '[{"currency_code": "JPY", "native_total": "800", "transaction_count": 2}]'::jsonb,
  'a flat category with two JPY expenses has one JPY entry, 800 over 2 transactions'
);
SELECT extensions.is(
  (SELECT native_totals FROM public.monthly_category_rollup((SELECT k FROM fixture_period)) WHERE category_name = 'Rules sub one'),
  '[{"currency_code": "JPY", "native_total": "500", "transaction_count": 2}, {"currency_code": "USD", "native_total": "12.50", "transaction_count": 1}]'::jsonb,
  'a subcategory with two currencies has one entry per currency'
);
SELECT extensions.is(
  (SELECT native_totals FROM public.monthly_category_rollup((SELECT k FROM fixture_period)) WHERE category_name = 'Rules parent'),
  '[{"currency_code": "JPY", "native_total": "700", "transaction_count": 3}, {"currency_code": "USD", "native_total": "12.50", "transaction_count": 1}]'::jsonb,
  'a parent rolls up its own JPY and its subcategories per currency, each transaction once'
);

-- Item 2: a move is refused when it breaks a budget rule in the current period, and the refusal names the amount.
-- Fixtures (superuser): Rules move A own 3000 in the current period with Rules move sub (3000); Rules move B own 2000 and
-- 500 in 2020; Rules move past (1000 in 2020 only). Moving the past subcategory is allowed although 2020 is short (decision 18).
RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d1', (SELECT k FROM fixture_period), 3000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d2', (SELECT k FROM fixture_period), 3000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d4', (SELECT k FROM fixture_period), 2000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d4', '2020-01-01', 500),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000d3', '2020-01-01', 1000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d2', 'e1996000-0000-4000-8000-0000000000d4')$$)->>'message',
  'parent_budget_below_subcategory_budgets',
  'moving a subcategory under a parent whose own budget would be below its subcategories is refused in the current period'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d2', 'e1996000-0000-4000-8000-0000000000d4')$$)->'detail'->>'minimum_jpy',
  '3000', 'the refusal names the amount the parent needs'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d2', 'e1996000-0000-4000-8000-0000000000d4')$$)->'detail'->>'parent_budget_jpy',
  '2000', 'the refusal names the parent budget it was checked against'
);
SELECT extensions.is(
  (SELECT parent_id FROM public.categories WHERE id = 'e1996000-0000-4000-8000-0000000000d2'),
  'e1996000-0000-4000-8000-0000000000d1'::uuid, 'a refused move leaves the subcategory under its parent'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d3', 'e1996000-0000-4000-8000-0000000000d4')$$)->>'ok',
  'true', 'a move is not checked against a past period: Rules move past (2020 only) moves under Rules move B, short in 2020'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT parent_id FROM public.categories WHERE id = 'e1996000-0000-4000-8000-0000000000d3'),
  'e1996000-0000-4000-8000-0000000000d4'::uuid, 'the past-period move took effect'
);
SET LOCAL ROLE authenticated;

-- Item 3, restore: group A. Rules budget A own 6000; Rules A one 3000; Rules A two 2000 then archived; Rules A three 1000.
-- The archived 2,000 still counts (decision 29): 3,000 + 2,000 + 1,000 = 6,000 exactly fits the parent row.
RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a1', (SELECT k FROM fixture_period), 6000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a2', (SELECT k FROM fixture_period), 3000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a3', (SELECT k FROM fixture_period), 2000);
UPDATE public.categories SET archived_at = now() WHERE id = 'e1996000-0000-4000-8000-0000000000a3';
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000a4', (SELECT k FROM fixture_period), 1000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1996000-0000-4000-8000-0000000000a3'$$)->>'ok',
  'true', 'restoring an archived subcategory whose budget already counts is allowed (the parent total does not change)'
);

-- Item 3, restore: group B. Rules budget B has no own row; Rules B one 6000; Rules B two 4000, archived.
-- The archived 4,000 counts toward the top-level total in effect (decision 29).
RESET ROLE;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000b2', (SELECT k FROM fixture_period), 6000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-0000000000b3', (SELECT k FROM fixture_period), 4000);
UPDATE public.categories SET archived_at = now() WHERE id = 'e1996000-0000-4000-8000-0000000000b3';
-- The monthly budget is the total in effect now: Rules move A 3000 + Rules move B 2000 + Rules budget A 6000 + Rules budget B 10000 (6,000 + archived 4,000).
INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', (SELECT k FROM fixture_period), 21000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1996000-0000-4000-8000-0000000000b3'$$)->>'ok',
  'true', 'restoring an archived subcategory whose budget already counts in the monthly total is allowed'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d2', 'e1996000-0000-4000-8000-0000000000d5')$$)->>'message',
  'category_budgets_exceed_monthly_budget',
  'moving a subcategory that takes the period over the monthly budget is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d2', 'e1996000-0000-4000-8000-0000000000d5')$$)->'detail'->>'over_by_jpy',
  '3000', 'the monthly refusal of a move names the excess'
);
RESET ROLE;

-- Item 6: an archived parent refuses a new subcategory and a move to it.
RESET ROLE;
UPDATE public.categories SET archived_at = now() WHERE id = 'e1996000-0000-4000-8000-0000000000e2';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-0000000000e2', 'expense', 'Under archived')$$)->'detail'->>'reason',
  'parent_archived', 'a subcategory cannot be added under an archived parent'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory('e1996000-0000-4000-8000-0000000000d3', 'e1996000-0000-4000-8000-0000000000e2')$$)->'detail'->>'reason',
  'target_archived', 'a subcategory cannot be moved under an archived parent'
);

-- Item 7: names ignore capitals and surrounding spaces among active siblings; other parents and archived rows are separate.
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-0000000000d1', 'expense', 'Lunch')$$,
  'a subcategory named Lunch is allowed'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-0000000000d1', 'expense', 'lunch')$$)->>'code',
  '23505', 'lunch under the same parent as Lunch is refused: capitals are ignored'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-0000000000d1', 'expense', '  LUNCH ')$$)->>'code',
  '23505', 'LUNCH with surrounding spaces under the same parent is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-0000000000d4', 'expense', 'lunch')$$)->>'ok',
  'true', 'the same name under another parent is allowed'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'expense', 'rules top')$$)->>'ok',
  'true', 'a new top-level name is allowed'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'expense', 'RULES FLAT')$$)->>'code',
  '23505', 'a top-level name that differs only in capitals is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'income', 'rules flat')$$)->>'ok',
  'true', 'the same name of the other kind is allowed'
);
RESET ROLE;
UPDATE public.categories SET archived_at = now() WHERE user_id = 'e1995000-0000-4000-8000-000000000001' AND name = 'Lunch' AND parent_id = 'e1996000-0000-4000-8000-0000000000d1';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-0000000000d1', 'expense', 'lunch')$$)->>'ok',
  'true', 'an archived sibling does not block an active one with the same name ignoring capitals'
);

-- Item 5: a posted transaction under a category with active subcategories is refused once the owner has run the setup.
-- Before the setup row exists the owner may file under a parent (the post above, Parent direct, did).
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.post_transaction('e1998000-0000-4000-8000-000000000007', 'expense', (SELECT k FROM fixture_period), '50', 'JPY',
    'e1996000-0000-4000-8000-0000000000e1', 'e1997100-0000-4000-8000-000000000001',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-50', 'currency_code', 'JPY')), 'manual', 'Before setup')$$)->>'ok',
  'true', 'before the setup, a transaction may be filed under a parent that has subcategories'
);
RESET ROLE;
INSERT INTO public.category_setups (user_id, summary) VALUES ('e1995000-0000-4000-8000-000000000001', '{}'::jsonb);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.post_transaction('e1998000-0000-4000-8000-000000000008', 'expense', (SELECT k FROM fixture_period), '60', 'JPY',
    'e1996000-0000-4000-8000-0000000000e1', 'e1997100-0000-4000-8000-000000000001',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-60', 'currency_code', 'JPY')), 'manual', 'After setup')$$)->>'message',
  'transaction_category_refused', 'after the setup, a transaction under a parent with subcategories is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.post_transaction('e1998000-0000-4000-8000-000000000008', 'expense', (SELECT k FROM fixture_period), '60', 'JPY',
    'e1996000-0000-4000-8000-0000000000e1', 'e1997100-0000-4000-8000-000000000001',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-60', 'currency_code', 'JPY')), 'manual', 'After setup')$$)->'detail'->>'reason',
  'category_has_subcategories', 'the refusal names the reason'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.post_transaction('e1998000-0000-4000-8000-000000000009', 'expense', (SELECT k FROM fixture_period), '70', 'JPY',
    'e1996000-0000-4000-8000-0000000000c2', 'e1997100-0000-4000-8000-000000000001',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1997000-0000-4000-8000-000000000001', 'amount', '-70', 'currency_code', 'JPY')), 'manual', 'Sub two')$$)->>'ok',
  'true', 'after the setup, a transaction under a subcategory is allowed'
);

-- Item 9: the guard's bypass changes only the category, for the owner, under the setup setting. Posted transaction 1 (Rules flat).
RESET ROLE;
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.transactions WHERE idempotency_key = 'e1998000-0000-4000-8000-000000000001' AND category_id = 'e1996000-0000-4000-8000-0000000000f1'),
  1, 'the fixture transaction is on Rules flat before the guard checks'
);
SELECT pg_catalog.set_config('faylo.category_setup_owner', 'e1995000-0000-4000-8000-000000000001', true);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.transactions SET category_id = 'e1996000-0000-4000-8000-0000000000c1', note = 'changed'
    WHERE idempotency_key = 'e1998000-0000-4000-8000-000000000001'$$)->>'message',
  'posted financial transaction details are immutable', 'with the setting set by hand, a note change alongside the category is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.transactions SET category_id = 'e1996000-0000-4000-8000-0000000000c1', status = 'voided', voided_at = now(),
    voided_by = 'e1995000-0000-4000-8000-000000000001', void_reason = 'by hand'
    WHERE idempotency_key = 'e1998000-0000-4000-8000-000000000001'$$)->>'message',
  'posted financial transaction details are immutable', 'with the setting set by hand, a void alongside the category change is refused'
);
SELECT pg_catalog.set_config('request.jwt.claim.sub', 'e1995000-0000-4000-8000-000000000002', true);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.transactions SET category_id = 'e1996000-0000-4000-8000-0000000000c1' WHERE idempotency_key = 'e1998000-0000-4000-8000-000000000001'$$)->>'message',
  'posted financial transaction details are immutable', 'the bypass needs the caller to be the owner of the row'
);
SELECT pg_catalog.set_config('request.jwt.claim.sub', 'e1995000-0000-4000-8000-000000000001', true);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.transactions SET category_id = 'e1996000-0000-4000-8000-0000000000c1' WHERE idempotency_key = 'e1998000-0000-4000-8000-000000000001'$$)->>'ok',
  'true', 'the owner with the setting may change only the category'
);
SELECT pg_catalog.set_config('faylo.category_setup_owner', '', true);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.transactions SET category_id = 'e1996000-0000-4000-8000-0000000000f1' WHERE idempotency_key = 'e1998000-0000-4000-8000-000000000001'$$)->>'message',
  'posted financial transaction details are immutable', 'without the setting, a category change is refused'
);

-- Item 12 (#198 round 3, decision 29): an archived subcategory's budget keeps counting for the months it was set in, at both
-- levels. 2026-10-01 is a past period with no monthly budget; 2026-09-01 has no row for the archived subcategory. The restore
-- re-check uses the current period. Fixtures are written as the superuser (ids); the owner acts through the client grants.
RESET ROLE;
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1996000-0000-4000-8000-000000000091', 'e1995000-0000-4000-8000-000000000001', 'expense', 'Round three parent');
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1996000-0000-4000-8000-000000000092', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-000000000091', 'expense', 'Round three kept'),
  ('e1996000-0000-4000-8000-000000000093', 'e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-000000000091', 'expense', 'Round three archived');
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-000000000093', '2026-10-01', 2000);
SET LOCAL ROLE authenticated;

-- Archiving is never refused by a budget rule and deletes no budget row; the parent's October total is the same after it.
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = now() WHERE id = 'e1996000-0000-4000-8000-000000000093'$$)->>'ok',
  'true', 'archiving a subcategory that has a budget row is never refused by a budget rule'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.category_budgets WHERE category_id = 'e1996000-0000-4000-8000-000000000093' AND month_start = '2026-10-01'),
  1, 'the archived subcategory keeps its October budget row'
);
SELECT extensions.is(
  (SELECT budget_in_effect_jpy FROM public.monthly_category_rollup('2026-10-01') WHERE category_id = 'e1996000-0000-4000-8000-000000000091'),
  '2000', 'after the archive the parent in effect for October is still 2,000'
);

-- The roll-up: the parent's October total comes from its subcategories, the archived one included, and the archived row says so.
SELECT extensions.is(
  (SELECT budget_source FROM public.monthly_category_rollup('2026-10-01') WHERE category_id = 'e1996000-0000-4000-8000-000000000091'),
  'subcategories', 'the parent October budget comes from its subcategories'
);
SELECT extensions.ok(
  (SELECT is_archived AND own_budget_jpy = '2000' FROM public.monthly_category_rollup('2026-10-01') WHERE category_id = 'e1996000-0000-4000-8000-000000000093'),
  'the archived subcategory row is marked archived and carries its 2,000 October budget'
);

-- Rule B: a monthly budget cannot go below the parent total that comes from the archived subcategory (no own parent row yet).
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES (auth.uid(), '2026-10-01', 1999)$$)->>'message',
  'monthly_budget_below_category_budgets', 'a monthly budget below a parent total that includes an archived subcategory is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES (auth.uid(), '2026-10-01', 1999)$$)->'detail'->>'minimum_jpy',
  '2000', 'the monthly refusal names the 2,000 the archived subcategory adds to the total'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES (auth.uid(), '2026-10-01', 2000)$$)->>'ok',
  'true', 'a monthly budget equal to that total is allowed'
);

-- Rule A, parent side: the parent's own October row cannot go below the archived subcategory's budget.
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-000000000091', '2026-10-01', 1500)$$)->>'message',
  'parent_budget_below_subcategory_budgets', 'a parent own budget below its archived subcategory''s budget is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-000000000091', '2026-10-01', 1500)$$)->'detail'->>'minimum_jpy',
  '2000', 'that refusal names the 2,000 the parent needs'
);
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-000000000091', '2026-10-01', 2000)$$)->>'ok',
  'true', 'a parent own budget equal to the archived subcategory''s budget is allowed'
);

-- Rule A, subcategory side: an active sibling cannot take the parent over its own row while the archived budget counts.
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-000000000092', '2026-10-01', 1000)$$)->>'message',
  'subcategory_budget_exceeds_parent_budget', 'an active sibling budget that takes the parent over its own row counts the archived budget'
);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 2500
    WHERE category_id = 'e1996000-0000-4000-8000-000000000093' AND month_start = '2026-10-01'$$)->>'message',
  'subcategory_budget_exceeds_parent_budget', 'an archived subcategory budget raised past its parent own row is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 2500
    WHERE category_id = 'e1996000-0000-4000-8000-000000000093' AND month_start = '2026-10-01'$$)->'detail'->>'over_by_jpy',
  '500', 'that refusal names the excess over the parent row'
);

-- A period with no row for the archived subcategory is unaffected: September's parent budget is its own row alone.
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
    VALUES (auth.uid(), 'e1996000-0000-4000-8000-000000000091', '2026-09-01', 500)$$)->>'ok',
  'true', 'a period with no budget row for the archived subcategory is unaffected'
);
SELECT extensions.is(
  (SELECT budget_in_effect_jpy FROM public.monthly_category_rollup('2026-09-01') WHERE category_id = 'e1996000-0000-4000-8000-000000000091'),
  '500', 'the parent September budget is its own row, with nothing from the archived subcategory'
);

-- Restore: a restore in a consistent current period is allowed and leaves October's sums as they were.
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1996000-0000-4000-8000-000000000093'$$)->>'ok',
  'true', 'restoring the subcategory is allowed when the current period is consistent'
);
SELECT extensions.is(
  (SELECT budget_in_effect_jpy FROM public.monthly_category_rollup('2026-10-01') WHERE category_id = 'e1996000-0000-4000-8000-000000000091'),
  '2000', 'a restore leaves the October parent total unchanged'
);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = now() WHERE id = 'e1996000-0000-4000-8000-000000000093'$$)->>'ok',
  'true', 'the subcategory can be archived again'
);

-- Restore re-checks the current period (as before): a fixture that leaves the current period short is written past the
-- triggers, then restoring the archived subcategory is refused.
RESET ROLE;
SET LOCAL session_replication_role = replica;
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-000000000091', (SELECT k FROM fixture_period), 1000),
  ('e1995000-0000-4000-8000-000000000001', 'e1996000-0000-4000-8000-000000000093', (SELECT k FROM fixture_period), 2000);
SET LOCAL session_replication_role = origin;
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1996000-0000-4000-8000-000000000093'$$)->>'message',
  'parent_budget_below_subcategory_budgets', 'restoring a subcategory re-checks the current period and refuses a short parent'
);
SELECT extensions.is(
  pg_temp.refusal($$UPDATE public.categories SET archived_at = NULL WHERE id = 'e1996000-0000-4000-8000-000000000093'$$)->'detail'->>'minimum_jpy',
  '2000', 'the restore refusal names the 2,000 the parent needs in the current period'
);
SELECT extensions.is(
  (SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1996000-0000-4000-8000-000000000093'),
  true, 'a refused restore leaves the subcategory archived'
);
RESET ROLE;

-- Item 11: the private budget and rule helpers are not callable by clients.
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('authenticated', 'private.subcategory_budget_total(uuid, uuid, date)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('authenticated', 'private.top_level_budget_in_effect_total(uuid, date)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('authenticated', 'private.current_budget_period(uuid)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('authenticated', 'private.assert_category_budget_rules(uuid, date)', 'EXECUTE'),
  'the budget helpers are not executable by authenticated'
);

SELECT * FROM extensions.finish();
ROLLBACK;
