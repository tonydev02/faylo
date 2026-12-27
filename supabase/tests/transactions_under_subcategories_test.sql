BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #227: after the one-time setup a transaction goes under a subcategory only (decision 1 of #194). A parent whose
-- subcategories are all archived or moved away refuses transactions, so it can still take a subcategory. Rows from before the
-- rule can be read, voided and corrected without a category change. Synthetic data; the file has its own owner.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e2270000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'parent-tx-owner@test.invalid', now(), now()),
  ('e2270000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'parent-tx-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e2270000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

-- {"ok": true} when the statement succeeded, else {code, message, detail}.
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
CREATE FUNCTION pg_temp.needs_subcategory() RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"code":"23514","message":"transaction_category_refused","detail":{"reason":"category_needs_subcategory"}}'::jsonb
$$;
-- The signed-in user's category by parent name (NULL: top level) and name.
CREATE FUNCTION pg_temp.cat(p_parent text, p_name text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT child.id
  FROM public.categories AS child
  LEFT JOIN public.categories AS parent ON parent.id = child.parent_id
  WHERE child.user_id = auth.uid() AND child.name = p_name AND parent.name IS NOT DISTINCT FROM p_parent
$$;
CREATE FUNCTION pg_temp.tx(p_key uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT transaction_row.id FROM public.transactions AS transaction_row WHERE transaction_row.idempotency_key = p_key
$$;
CREATE FUNCTION pg_temp.post(p_key uuid, p_kind public.transaction_kind, p_category uuid, p_amount text)
RETURNS uuid LANGUAGE sql AS $$
  SELECT public.post_transaction(p_key, p_kind, (now() AT TIME ZONE 'Asia/Tokyo')::date, p_amount, 'JPY', p_category, NULL,
    '[]'::jsonb, 'manual', 'Synthetic')
$$;
CREATE FUNCTION pg_temp.fix(p_original uuid, p_key uuid, p_category uuid, p_amount text)
RETURNS uuid LANGUAGE sql AS $$
  SELECT public.correct_transaction(p_original, p_key, 'expense', (now() AT TIME ZONE 'Asia/Tokyo')::date, p_amount, 'JPY',
    p_category, NULL, '[]'::jsonb, 'Synthetic correction')
$$;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of) VALUES
  ('e2272000-0000-4000-8000-000000000001', 'e2270000-0000-4000-8000-000000000001', 'Synthetic bank', 'bank', 'JPY', 0, '2020-01-01'),
  ('e2272000-0000-4000-8000-000000000002', 'e2270000-0000-4000-8000-000000000002', 'Other synthetic bank', 'bank', 'JPY', 0, '2020-01-01');
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e2271000-0000-4000-8000-0000000000a1', 'e2270000-0000-4000-8000-000000000001', 'expense', 'Study'),
  ('e2271000-0000-4000-8000-0000000000a2', 'e2270000-0000-4000-8000-000000000001', 'income', 'Side job'),
  ('e2271000-0000-4000-8000-0000000000b1', 'e2270000-0000-4000-8000-000000000002', 'expense', 'Other owner flat');

SET LOCAL request.jwt.claim.sub = 'e2270000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e2270000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- Before the setup nothing changes.
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000001', 'expense', 'e2271000-0000-4000-8000-0000000000a1', '100')$$)->>'ok',
  'true', '1 before the setup, an expense is filed under a top-level category');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000002', 'income', 'e2271000-0000-4000-8000-0000000000a2', '200')$$)->>'ok',
  'true', '2 before the setup, an income is filed under a top-level category');

-- The setup still re-files transactions.
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.set_up_categories('[
    {"category_id":"e2271000-0000-4000-8000-0000000000a1","action":"merge","parent":"Education","subcategory":"Books"},
    {"category_id":"e2271000-0000-4000-8000-0000000000a2","action":"move","parent":"Side Income"}]'::jsonb)$$)->>'ok',
  'true', '3 the setup succeeds');
SELECT extensions.is(
  (SELECT category_id FROM public.transactions WHERE id = pg_temp.tx('e2273000-0000-4000-8000-000000000001')),
  pg_temp.cat('Education', 'Books'), '4 the setup re-filed the merged transaction under its subcategory');
-- The setup's own setting would otherwise last until the end of this test transaction.
SELECT pg_catalog.set_config('faylo.category_setup_owner', '', true);

-- S1, expense: every subcategory archived.
SELECT public.archive_category(category.id) FROM public.categories AS category
WHERE category.parent_id = pg_temp.cat(NULL, 'Education') AND category.archived_at IS NULL;
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.categories WHERE parent_id = pg_temp.cat(NULL, 'Education') AND archived_at IS NULL),
  0, '5 every subcategory of Education can be archived');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000003', 'expense', pg_temp.cat(NULL, 'Education'), '300')$$),
  pg_temp.needs_subcategory(), '6 an expense directly under Education is refused');
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.transactions WHERE category_id = pg_temp.cat(NULL, 'Education')),
  0, '7 Education has no transaction of its own');
SELECT extensions.is(
  pg_temp.refusal($$INSERT INTO public.categories (user_id, parent_id, kind, name) VALUES (auth.uid(), pg_temp.cat(NULL, 'Education'), 'expense', 'Seminars')$$)->>'ok',
  'true', '8 Education still takes a new subcategory');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000004', 'expense', pg_temp.cat('Education', 'Seminars'), '400')$$)->>'ok',
  'true', '9 the new subcategory takes a transaction');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000005', 'expense', pg_temp.cat(NULL, 'Education'), '500')$$)->'detail'->>'reason',
  'category_has_subcategories', '10 a parent with an active subcategory keeps its earlier refusal');

-- S1, income: every subcategory moved away.
SELECT public.move_subcategory(category.id, pg_temp.cat(NULL, 'Other Income')) FROM public.categories AS category
WHERE category.parent_id = pg_temp.cat(NULL, 'Side Income');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000006', 'income', pg_temp.cat(NULL, 'Side Income'), '600')$$),
  pg_temp.needs_subcategory(), '11 an income directly under Side Income is refused');
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.move_subcategory(pg_temp.cat('Other Income', 'Freelancing'), pg_temp.cat(NULL, 'Side Income'))$$)->>'ok',
  'true', '12 a subcategory can move back under Side Income');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000007', 'income', pg_temp.cat('Side Income', 'Freelancing'), '700')$$)->>'ok',
  'true', '13 and takes an income there');

-- An archived parent keeps its earlier refusal, and an event without a category is not affected.
SELECT public.archive_category(pg_temp.cat(NULL, 'Travel'));
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000008', 'expense', pg_temp.cat(NULL, 'Travel'), '800')$$)->>'code',
  '23503', '14 an archived parent is refused as before');
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.post_transaction('e2273000-0000-4000-8000-000000000009', 'balance_adjustment',
    (now() AT TIME ZONE 'Asia/Tokyo')::date, '900', 'JPY', NULL, NULL,
    '[{"account_id":"e2272000-0000-4000-8000-000000000001","amount":"900","currency_code":"JPY"}]'::jsonb,
    'manual', NULL, NULL, 'Synthetic adjustment')$$)->>'ok',
  'true', '15 an event without a category is not affected');

-- Rows from before this rule: written while the setup row is set aside, as the old rule allowed them.
SELECT public.archive_category(category.id) FROM public.categories AS category
WHERE category.parent_id IN (pg_temp.cat(NULL, 'Healthcare'), pg_temp.cat(NULL, 'Subscriptions')) AND category.archived_at IS NULL;
RESET ROLE;
CREATE TEMP TABLE kept_setup ON COMMIT DROP AS
SELECT * FROM public.category_setups WHERE user_id = 'e2270000-0000-4000-8000-000000000001';
DELETE FROM public.category_setups WHERE user_id = 'e2270000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT pg_temp.post('e2273000-0000-4000-8000-000000000011', 'expense', pg_temp.cat(NULL, 'Healthcare'), '500');
SELECT pg_temp.post('e2273000-0000-4000-8000-000000000012', 'expense', pg_temp.cat(NULL, 'Healthcare'), '300');
RESET ROLE;
INSERT INTO public.category_setups SELECT * FROM kept_setup;
SET LOCAL ROLE authenticated;

SELECT extensions.is(
  (SELECT count(*)::integer FROM public.list_transactions(p_category_id => pg_temp.cat(NULL, 'Healthcare'))),
  2, '16 the older rows are still listed under their category');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.fix(pg_temp.tx('e2273000-0000-4000-8000-000000000011'), 'e2273000-0000-4000-8000-000000000021', pg_temp.cat(NULL, 'Healthcare'), '650')$$)->>'ok',
  'true', '17 correcting only the amount keeps the category');
SELECT extensions.is(
  (SELECT pg_catalog.string_agg(amount::text || ' ' || status::text, ', ' ORDER BY amount)
   FROM public.transactions WHERE category_id = pg_temp.cat(NULL, 'Healthcare')),
  '300 posted, 500 voided, 650 posted', '18 the original is voided and the replacement is posted in the same category');
-- A retry of the same correction (#219): the same id, and no new row.
SELECT extensions.is(
  pg_temp.fix(pg_temp.tx('e2273000-0000-4000-8000-000000000011'), 'e2273000-0000-4000-8000-000000000021', pg_temp.cat(NULL, 'Healthcare'), '650'),
  pg_temp.tx('e2273000-0000-4000-8000-000000000021'), '18a retrying the same correction returns the same transaction');
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.transactions WHERE category_id = pg_temp.cat(NULL, 'Healthcare')),
  3, '18b the retry adds no transaction');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000013', 'expense', pg_temp.cat(NULL, 'Healthcare'), '10')$$),
  pg_temp.needs_subcategory(), '19 the exception ends with the correction: a new expense there is refused');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.fix(pg_temp.tx('e2273000-0000-4000-8000-000000000012'), 'e2273000-0000-4000-8000-000000000022', pg_temp.cat(NULL, 'Subscriptions'), '300')$$),
  pg_temp.needs_subcategory(), '20 a correction to another top-level category is refused');
SELECT extensions.is(
  (SELECT status::text FROM public.transactions WHERE id = pg_temp.tx('e2273000-0000-4000-8000-000000000012')),
  'posted', '21 the refused correction leaves the original posted');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.fix(pg_temp.tx('e2273000-0000-4000-8000-000000000004'), 'e2273000-0000-4000-8000-000000000023', pg_temp.cat(NULL, 'Healthcare'), '400')$$),
  pg_temp.needs_subcategory(), '22 a correction from a subcategory to a top-level category is refused');
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.fix(pg_temp.tx('e2273000-0000-4000-8000-000000000021'), 'e2273000-0000-4000-8000-000000000024', pg_temp.cat('Education', 'Seminars'), '650')$$)->>'ok',
  'true', '23 an older row can be corrected to a subcategory');
SELECT extensions.is(
  pg_temp.refusal($$SELECT public.void_transaction(pg_temp.tx('e2273000-0000-4000-8000-000000000012'), 'Synthetic void')$$)->>'ok',
  'true', '24 an older row can be voided');

-- Grants and security modes are unchanged.
RESET ROLE;
SELECT extensions.ok(
  pg_catalog.has_function_privilege('authenticated', 'public.correct_transaction(uuid,uuid,public.transaction_kind,date,text,text,uuid,uuid,jsonb,text,text,text,timestamptz)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('anon', 'public.correct_transaction(uuid,uuid,public.transaction_kind,date,text,text,uuid,uuid,jsonb,text,text,text,timestamptz)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('authenticated', 'private.enforce_transaction_category_rules()', 'EXECUTE')
  AND (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = 'public.correct_transaction(uuid,uuid,public.transaction_kind,date,text,text,uuid,uuid,jsonb,text,text,text,timestamptz)'::regprocedure)
  AND NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = 'private.enforce_transaction_category_rules()'::regprocedure),
  '25 grants and security modes are unchanged');

-- Another owner who has not run the setup is unaffected by this owner's setup.
UPDATE private.owner_allowlist SET owner_user_id = 'e2270000-0000-4000-8000-000000000002' WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'e2270000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e2270000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  pg_temp.refusal($$SELECT pg_temp.post('e2273000-0000-4000-8000-000000000031', 'expense', 'e2271000-0000-4000-8000-0000000000b1', '100')$$)->>'ok',
  'true', '26 an owner who has not run the setup still files under a top-level category');

SELECT * FROM extensions.finish();
ROLLBACK;
