BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #198 (slice 6): the one-time setup. The owner's existing categories are mapped to the starting set of #194: moved
-- (keeping id, name, transactions and budgets) or merged (transactions and budget rows re-pointed; the old category
-- archived). Totals per period are identical before and after; a second run is refused; another owner is never touched.
-- This file has its own owner, because the setup maps every existing category of its owner.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e1990000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'setup-owner@test.invalid', now(), now()),
  ('e1990000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'setup-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1990000-0000-4000-8000-000000000001')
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

-- Fixtures (superuser, with ids). The owner's existing categories are the flat ones and one legacy parent with a child.
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('e1990000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES ('e1992000-0000-4000-8000-000000000001', 'e1990000-0000-4000-8000-000000000001', 'Setup bank', 'bank', 'JPY', 0, '2020-01-01');
INSERT INTO public.payment_methods (id, user_id, name, method_kind, linked_account_id)
VALUES ('e1993000-0000-4000-8000-000000000001', 'e1990000-0000-4000-8000-000000000001', 'Setup cash', 'cash', 'e1992000-0000-4000-8000-000000000001');
INSERT INTO public.categories (id, user_id, kind, name, icon) VALUES
  ('e1991000-0000-4000-8000-0000000000a1', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Dining out', 'fork'),
  ('e1991000-0000-4000-8000-0000000000a2', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Groceries', 'basket'),
  ('e1991000-0000-4000-8000-0000000000a3', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Grocery run', NULL),
  ('e1991000-0000-4000-8000-0000000000a4', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Rent', 'house'),
  ('e1991000-0000-4000-8000-0000000000a5', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Gifts', 'gift'),
  ('e1991000-0000-4000-8000-0000000000a6', 'e1990000-0000-4000-8000-000000000001', 'income', 'Salary', NULL),
  ('e1991000-0000-4000-8000-0000000000a7', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Old parent', NULL),
  ('e1991000-0000-4000-8000-0000000000a9', 'e1990000-0000-4000-8000-000000000001', 'expense', 'Retired old', NULL);
UPDATE public.categories SET archived_at = '2026-06-01T00:00:00Z' WHERE id = 'e1991000-0000-4000-8000-0000000000a9';
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1991000-0000-4000-8000-0000000000a8', 'e1990000-0000-4000-8000-000000000001', 'e1991000-0000-4000-8000-0000000000a7', 'expense', 'Old child');
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1991000-0000-4000-8000-0000000000e1', 'e1990000-0000-4000-8000-000000000002', 'expense', 'Other owner dining');

-- Posted history for the owner (through the RPC, as the app does), then the identity FX snapshots the app would save.
SET LOCAL request.jwt.claim.sub = 'e1990000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1990000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000001', 'expense', '2026-12-03', '1200', 'JPY',
  'e1991000-0000-4000-8000-0000000000a1', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '-1200', 'currency_code', 'JPY')), 'manual', 'Dinner out');
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000002', 'expense', '2026-12-04', '800', 'JPY',
  'e1991000-0000-4000-8000-0000000000a2', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '-800', 'currency_code', 'JPY')), 'manual', 'Groceries');
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000003', 'expense', '2026-12-05', '300', 'JPY',
  'e1991000-0000-4000-8000-0000000000a3', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '-300', 'currency_code', 'JPY')), 'manual', 'Grocery run');
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000004', 'expense', '2026-12-01', '90000', 'JPY',
  'e1991000-0000-4000-8000-0000000000a4', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '-90000', 'currency_code', 'JPY')), 'manual', 'Rent');
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000005', 'expense', '2026-12-06', '500', 'JPY',
  'e1991000-0000-4000-8000-0000000000a5', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '-500', 'currency_code', 'JPY')), 'manual', 'Gift');
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000006', 'income', '2026-12-25', '300000', 'JPY',
  'e1991000-0000-4000-8000-0000000000a6', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '300000', 'currency_code', 'JPY')), 'manual', 'Pay');
SELECT public.post_transaction('e1994000-0000-4000-8000-000000000007', 'expense', '2026-12-07', '400', 'JPY',
  'e1991000-0000-4000-8000-0000000000a8', 'e1993000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1992000-0000-4000-8000-000000000001', 'amount', '-400', 'currency_code', 'JPY')), 'manual', 'Old child spend');
DO $$
DECLARE
  v_transaction record;
BEGIN
  FOR v_transaction IN
    SELECT transaction_row.id, transaction_row.occurred_on FROM public.transactions AS transaction_row
    WHERE transaction_row.user_id = 'e1990000-0000-4000-8000-000000000001' AND transaction_row.status = 'posted'
  LOOP
    PERFORM public.record_transaction_reporting_fx_snapshot(v_transaction.id, pg_catalog.gen_random_uuid(),
      'resolved', 1, 'identity', NULL, v_transaction.occurred_on, NULL, '{}'::jsonb, NULL, '[]'::jsonb, NULL, NULL);
  END LOOP;
END;
$$;
-- December budgets: Dining out 6,000; Groceries 5,000; Grocery run 1,000; Old child 800 (its parent has none). Monthly 100,000.
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1990000-0000-4000-8000-000000000001', 'e1991000-0000-4000-8000-0000000000a1', '2026-12-01', 6000),
  ('e1990000-0000-4000-8000-000000000001', 'e1991000-0000-4000-8000-0000000000a2', '2026-12-01', 5000),
  ('e1990000-0000-4000-8000-000000000001', 'e1991000-0000-4000-8000-0000000000a3', '2026-12-01', 1000),
  ('e1990000-0000-4000-8000-000000000001', 'e1991000-0000-4000-8000-0000000000a8', '2026-12-01', 800);
INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES
  ('e1990000-0000-4000-8000-000000000001', '2026-12-01', 100000);

-- Probes taken before the setup (as the owner, through the reporting RPC and the tables).
CREATE TEMP TABLE probe (name text PRIMARY KEY, value text) ON COMMIT DROP;
GRANT SELECT ON probe TO authenticated;
INSERT INTO probe VALUES
  ('spend_dec', (SELECT pg_catalog.sum(resolved_total_jpy::numeric)::text FROM public.monthly_category_rollup('2026-12-01') WHERE parent_category_id IS NULL)),
  ('in_effect_dec', (SELECT pg_catalog.sum(budget_in_effect_jpy::numeric)::text FROM public.monthly_category_rollup('2026-12-01') WHERE parent_category_id IS NULL)),
  ('budget_dec', (SELECT pg_catalog.sum(limit_jpy)::text FROM public.category_budgets WHERE user_id = 'e1990000-0000-4000-8000-000000000001')),
  ('posted_count', (SELECT count(*)::text FROM public.transactions WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND status = 'posted'));

-- Act as the owner from here on.
SET LOCAL ROLE authenticated;

-- Before the setup a posted transaction's category is still immutable (the guard allows the change only inside the setup).
RESET ROLE;
SELECT extensions.throws_ok(
  $$UPDATE public.transactions SET category_id = 'e1991000-0000-4000-8000-0000000000a4'
    WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND category_id = 'e1991000-0000-4000-8000-0000000000a1'$$,
  'P0001', NULL, 'a posted transaction''s category cannot be changed outside the setup'
);
SET LOCAL ROLE authenticated;

-- Refusals, each leaving the categories unchanged.
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.set_up_categories('[{"category_id":"e1991000-0000-4000-8000-0000000000a1","action":"merge","parent":"Food & Drinks","subcategory":"Dinner"}]'::jsonb)$$)->>'message',
  'category_setup_mapping_incomplete', 'a mapping that leaves categories out is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.set_up_categories('[]'::jsonb)$$)->>'message',
  'category_setup_mapping_incomplete', 'an empty mapping is refused while the owner has categories'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.categories WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  9, 'the refusals changed nothing'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.transactions WHERE category_id = 'e1991000-0000-4000-8000-0000000000a1'),
  1, 'the transaction stayed on its category after the refusals'
);
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.set_up_categories(jsonb_build_array(
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a1','action','merge','parent','Food & Drinks','subcategory','Dinner'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a2','action','merge','parent','Food & Drinks','subcategory','Groceries & Cooking'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a3','action','merge','parent','Food & Drinks','subcategory','Groceries & Cooking'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a4','action','merge','parent','Housing & Utilities','subcategory','Rent'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a5','action','move','parent','Shopping'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a6','action','merge','parent','Employment','subcategory','Salary'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a8','action','move','parent','Lifestyle'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a7','action','merge','parent','Lifestyle','subcategory','Other Lifestyle'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a9','action','move','parent','Healthcare')))$$)->>'message',
  'category_name_taken', 'a category moved under a parent that already has a subcategory of its name is refused'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.set_up_categories(jsonb_build_array(
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a1','action','merge','parent','Food & Drinks','subcategory','Nothing here'))) $$)->>'message',
  'category_setup_mapping_incomplete', 'a mapping that does not cover every category is refused before any subcategory is checked'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.categories WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND archived_at IS NULL),
  8, 'the refused setups left the eight active categories unchanged'
);

-- The valid setup. Groceries and Grocery run both merge into Groceries & Cooking for December: the budget rows are summed.
SELECT extensions.lives_ok(
  $$SELECT public.set_up_categories(jsonb_build_array(
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a1','action','merge','parent','Food & Drinks','subcategory','Dinner'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a2','action','merge','parent','Food & Drinks','subcategory','Groceries & Cooking'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a3','action','merge','parent','Food & Drinks','subcategory','Groceries & Cooking'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a4','action','merge','parent','Housing & Utilities','subcategory','Rent'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a5','action','move','parent','Family & Support'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a6','action','merge','parent','Employment','subcategory','Salary'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a8','action','move','parent','Lifestyle'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a7','action','merge','parent','Lifestyle','subcategory','Other Lifestyle'),
    jsonb_build_object('category_id','e1991000-0000-4000-8000-0000000000a9','action','move','parent','Healthcare')))$$,
  'the valid mapping is applied'
);
RESET ROLE;

SELECT extensions.is(
  (SELECT summary->>'moved' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '3', 'three categories were moved under a parent (Gifts, Old child, Retired old)'
);
SELECT extensions.is(
  (SELECT summary->>'merged' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '6', 'six categories were merged into a starting subcategory'
);
SELECT extensions.is(
  (SELECT summary->>'created_parents' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '15', 'the starting set creates 15 parents'
);
SELECT extensions.is(
  (SELECT summary->>'created_subcategories' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '69', 'and 69 subcategories (57 expense, 12 income), each with an Other subcategory for each expense parent'
);
SELECT extensions.is(
  (SELECT summary->>'transactions_refiled' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '5', 'the transactions of the merged categories are re-pointed (five of them)'
);
SELECT extensions.is(
  (SELECT summary->>'budget_rows_combined' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '1', 'the December budget rows of Groceries and Grocery run are combined (one clash)'
);
SELECT extensions.is(
  (SELECT summary->'budget_clashes'->0->>'combined_limit_jpy' FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  '6000', 'the clash keeps the sum: 5,000 + 1,000'
);
SELECT extensions.is(
  (SELECT budget_limit::text FROM (SELECT limit_jpy AS budget_limit FROM public.category_budgets AS budget
    JOIN public.categories AS category ON category.id = budget.category_id
    WHERE budget.user_id = 'e1990000-0000-4000-8000-000000000001' AND category.name = 'Groceries & Cooking' AND budget.month_start = '2026-12-01') AS row_value),
  '6000', 'Groceries & Cooking carries the combined December budget'
);
SELECT extensions.is(
  (SELECT category.name FROM public.transactions AS transaction_row
   JOIN public.categories AS category ON category.id = transaction_row.category_id
   WHERE transaction_row.idempotency_key = 'e1994000-0000-4000-8000-000000000001'),
  'Dinner', 'a merged transaction now sits under its starting subcategory'
);
SELECT extensions.is(
  (SELECT category_id FROM public.transactions WHERE idempotency_key = 'e1994000-0000-4000-8000-000000000005'),
  'e1991000-0000-4000-8000-0000000000a5'::uuid, 'a moved category keeps its transactions on its own id'
);
SELECT extensions.ok(
  (SELECT parent_id = (SELECT id FROM public.categories WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND name = 'Family & Support' AND parent_id IS NULL)
     AND archived_at IS NULL AND name = 'Gifts'
   FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a5'),
  'a moved category keeps its name and is active under its new parent'
);
SELECT extensions.ok(
  (SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a1')
  AND (SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a2')
  AND (SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a7'),
  'merged categories are archived, not deleted'
);
SELECT extensions.ok(
  (SELECT archived_at IS NULL AND parent_id = (SELECT id FROM public.categories WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND name = 'Lifestyle' AND parent_id IS NULL)
   FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a8'),
  'the child of the legacy parent is moved out to Lifestyle and stays active'
);
SELECT extensions.is(
  (SELECT limit_jpy::text FROM public.category_budgets WHERE category_id = 'e1991000-0000-4000-8000-0000000000a8' AND month_start = '2026-12-01'),
  '800', 'a moved category keeps its own budget row'
);
SELECT extensions.ok(
  (SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a9')
  AND (SELECT parent_id FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000a9') = (SELECT id FROM public.categories WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND name = 'Healthcare' AND parent_id IS NULL),
  'an archived category that is moved stays archived under its new parent'
);
SELECT extensions.ok(
  (SELECT summary->>'budget_total_before_jpy' = summary->>'budget_total_after_jpy' AND summary->>'budget_total_after_jpy' = '12800'
   FROM public.category_setups WHERE user_id = 'e1990000-0000-4000-8000-000000000001'),
  'the budget total is the same before and after (12,800)'
);
SELECT extensions.ok(
  (SELECT count(*) = 1 FROM probe WHERE name = 'budget_dec' AND value = '12800'),
  'the budget total probed before the setup was 12,800 as well'
);
SELECT extensions.ok(
  (SELECT count(*) = 1 FROM probe WHERE name = 'in_effect_dec' AND value = '12800'),
  'the top-level budget in effect before the setup was 12,800'
);

-- After the setup, the same probes as the owner: spend, budget in effect and transaction count are unchanged.
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT pg_catalog.sum(resolved_total_jpy::numeric)::text FROM public.monthly_category_rollup('2026-12-01') WHERE parent_category_id IS NULL),
  (SELECT value FROM probe WHERE name = 'spend_dec'),
  'the December spend total per period is identical before and after the setup'
);
SELECT extensions.is(
  (SELECT pg_catalog.sum(budget_in_effect_jpy::numeric)::text FROM public.monthly_category_rollup('2026-12-01') WHERE parent_category_id IS NULL),
  (SELECT value FROM probe WHERE name = 'in_effect_dec'),
  'the top-level budget in effect per period is identical before and after the setup'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.transactions WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND status = 'posted'),
  (SELECT value FROM probe WHERE name = 'posted_count'),
  'no posted transaction is added or lost'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.categories WHERE user_id = 'e1990000-0000-4000-8000-000000000001' AND parent_id IS NULL AND archived_at IS NULL),
  15, 'the owner has fifteen active top-level categories after the setup'
);
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.set_up_categories('[]'::jsonb)$$)->>'message',
  'categories_already_set_up', 'a second run of the setup is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_up_categories('[]'::jsonb)$$, '23505', NULL,
  'the second setup is refused with a unique violation for the owner'
);

-- Another owner's categories are untouched, and the setup record is invisible to other owners.
RESET ROLE;
SET LOCAL request.jwt.claim.sub = 'e1990000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e1990000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.category_setups),
  0, 'another user cannot see the setup record'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.set_up_categories(jsonb)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.set_up_categories(jsonb)', 'EXECUTE'),
  'set_up_categories is callable by authenticated only'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT name FROM public.categories WHERE id = 'e1991000-0000-4000-8000-0000000000e1'),
  'Other owner dining', 'another owner''s category is not touched by the setup'
);

SELECT * FROM extensions.finish();
ROLLBACK;
