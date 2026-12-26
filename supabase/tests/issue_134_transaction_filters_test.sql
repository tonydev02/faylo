BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- #134: list_transactions filters by category and by account. Synthetic data only.
CREATE TEMP TABLE issue134_accounts (label text PRIMARY KEY, account_id uuid NOT NULL);
CREATE TEMP TABLE issue134_categories (label text PRIMARY KEY, category_id uuid NOT NULL);
CREATE TEMP TABLE issue134_transactions (label text PRIMARY KEY, transaction_id uuid NOT NULL);
GRANT SELECT, INSERT ON TABLE pg_temp.issue134_accounts, pg_temp.issue134_categories, pg_temp.issue134_transactions TO authenticated;

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('13400000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'issue134-owner@test.invalid', now(), now()),
  ('13400000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'issue134-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, '13400000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('13400000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

SET LOCAL request.jwt.claim.sub = '13400000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"13400000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES
  (auth.uid(), 'Issue 134 synthetic account A', 'bank', 'JPY', 100000, '2026-01-01'),
  (auth.uid(), 'Issue 134 synthetic account B', 'bank', 'JPY', 0, '2026-01-01');
INSERT INTO pg_temp.issue134_accounts
SELECT 'a', id FROM public.accounts WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic account A'
UNION ALL
SELECT 'b', id FROM public.accounts WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic account B';

INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id)
SELECT auth.uid(), 'Issue 134 debit A', 'debit_card'::public.payment_method_kind, account_id FROM pg_temp.issue134_accounts WHERE label = 'a'
UNION ALL
SELECT auth.uid(), 'Issue 134 debit B', 'debit_card'::public.payment_method_kind, account_id FROM pg_temp.issue134_accounts WHERE label = 'b'
UNION ALL
SELECT auth.uid(), 'Issue 134 synthetic card', 'credit_card'::public.payment_method_kind, NULL;

INSERT INTO public.categories (user_id, kind, name)
VALUES
  (auth.uid(), 'expense', 'Issue 134 synthetic expense X'),
  (auth.uid(), 'expense', 'Issue 134 synthetic expense Y'),
  (auth.uid(), 'income', 'Issue 134 synthetic income');
INSERT INTO pg_temp.issue134_categories
SELECT 'x', id FROM public.categories WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic expense X'
UNION ALL
SELECT 'y', id FROM public.categories WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic expense Y'
UNION ALL
SELECT 'income', id FROM public.categories WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic income';

-- An expense paid from account A (category X), a card expense (category Y), an income into B, a transfer A to B,
-- and a card settlement from A. Each has a different set of account entries.
INSERT INTO pg_temp.issue134_transactions
SELECT 'expense_a', public.post_transaction(
  '13400000-0000-4000-8000-000000000101', 'expense', '2026-12-05', '1000', 'JPY',
  (SELECT category_id FROM pg_temp.issue134_categories WHERE label = 'x'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Issue 134 debit A'), jsonb_build_array(jsonb_build_object('account_id', (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'a'), 'amount', '-1000', 'currency_code', 'JPY')),
  'manual', 'Issue 134 expense from A', NULL, NULL, NULL);
INSERT INTO pg_temp.issue134_transactions
SELECT 'card_expense', public.post_transaction(
  '13400000-0000-4000-8000-000000000102', 'expense', '2026-12-06', '2000', 'JPY',
  (SELECT category_id FROM pg_temp.issue134_categories WHERE label = 'y'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic card'), '[]'::jsonb,
  'manual', 'Issue 134 card expense', NULL, NULL, NULL);
INSERT INTO pg_temp.issue134_transactions
SELECT 'income_b', public.post_transaction(
  '13400000-0000-4000-8000-000000000103', 'income', '2026-12-07', '3000', 'JPY',
  (SELECT category_id FROM pg_temp.issue134_categories WHERE label = 'income'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Issue 134 debit B'), jsonb_build_array(jsonb_build_object('account_id', (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'b'), 'amount', '3000', 'currency_code', 'JPY')),
  'manual', 'Issue 134 income into B', NULL, NULL, NULL);
INSERT INTO pg_temp.issue134_transactions
SELECT 'transfer_a_to_b', public.post_transaction(
  '13400000-0000-4000-8000-000000000104', 'transfer', '2026-12-08', NULL, NULL, NULL, NULL,
  jsonb_build_array(
    jsonb_build_object('account_id', (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'a'), 'amount', '-500', 'currency_code', 'JPY'),
    jsonb_build_object('account_id', (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'b'), 'amount', '500', 'currency_code', 'JPY')
  ),
  'manual', NULL, 'Issue 134 transfer', NULL, NULL);
INSERT INTO pg_temp.issue134_transactions
SELECT 'settlement_from_a', public.post_transaction(
  '13400000-0000-4000-8000-000000000105', 'card_settlement', '2026-12-09', '4000', 'JPY', NULL,
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Issue 134 synthetic card'),
  jsonb_build_array(jsonb_build_object('account_id', (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'a'), 'amount', '-4000', 'currency_code', 'JPY')),
  'manual', NULL, 'Issue 134 settlement', NULL, NULL);

SELECT extensions.is(
  (SELECT count(*)::int FROM public.list_transactions(p_limit => 100, p_category_id => NULL, p_account_id => NULL)),
  5,
  'with the new parameters null every transaction of the owner is listed, as before'
);

SELECT extensions.is(
  (SELECT array_agg(label ORDER BY label) FROM pg_temp.issue134_transactions AS created
   WHERE created.transaction_id IN (SELECT transaction_id FROM public.list_transactions(p_limit => 100, p_category_id => (SELECT category_id FROM pg_temp.issue134_categories WHERE label = 'x')))),
  ARRAY['expense_a'],
  'a category filter returns only the transactions in that category'
);

SELECT extensions.is(
  (SELECT array_agg(label ORDER BY label) FROM pg_temp.issue134_transactions AS created
   WHERE created.transaction_id IN (SELECT transaction_id FROM public.list_transactions(p_limit => 100, p_account_id => (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'a')))),
  ARRAY['expense_a', 'settlement_from_a', 'transfer_a_to_b'],
  'an account filter returns expenses, income, transfers and settlements that have an entry on the account'
);

SELECT extensions.is(
  (SELECT array_agg(label ORDER BY label) FROM pg_temp.issue134_transactions AS created
   WHERE created.transaction_id IN (SELECT transaction_id FROM public.list_transactions(p_limit => 100, p_account_id => (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'b')))),
  ARRAY['income_b', 'transfer_a_to_b'],
  'a transfer matches both of its accounts: the receiving side too'
);

SELECT extensions.is(
  (SELECT count(*)::int FROM public.list_transactions(p_limit => 100, p_account_id => (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'a'))
   WHERE transaction_id IN (SELECT transaction_id FROM pg_temp.issue134_transactions WHERE label = 'card_expense')),
  0,
  'a credit-card expense has no account entry, so no account filter matches it'
);

SELECT extensions.is(
  (SELECT array_agg(label ORDER BY label) FROM pg_temp.issue134_transactions AS created
   WHERE created.transaction_id IN (SELECT transaction_id FROM public.list_transactions(
     p_limit => 100,
     p_account_id => (SELECT account_id FROM pg_temp.issue134_accounts WHERE label = 'a'),
     p_category_id => (SELECT category_id FROM pg_temp.issue134_categories WHERE label = 'x'),
     p_kind => 'expense'
   ))),
  ARRAY['expense_a'],
  'category, account, kind and the other filters combine with AND'
);

SELECT extensions.is(
  (SELECT count(*)::int FROM public.list_transactions(p_limit => 100, p_account_id => '00000000-0000-4000-8000-000000000999')),
  0,
  'an account id the owner does not have matches nothing'
);

SELECT extensions.is(
  (SELECT count(*)::int FROM public.list_transactions(p_limit => 100, p_category_id => '00000000-0000-4000-8000-000000000998')),
  0,
  'a category id the owner does not have matches nothing'
);


-- The other owner cannot list with the new filters; the owner check still applies.
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '13400000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"13400000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.throws_ok(
  $$SELECT * FROM public.list_transactions(p_account_id => '13400000-0000-4000-8000-0000000000aa')$$,
  '42501', NULL,
  'the account filter preserves owner authorization'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.list_transactions(p_category_id => '13400000-0000-4000-8000-0000000000bb')$$,
  '42501', NULL,
  'the category filter preserves owner authorization'
);

-- Security settings and grants are those of the function before #134.
RESET ROLE;
SELECT extensions.is(
  (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = 'public.list_transactions(text,text,text,date,date,uuid,integer,integer,boolean,uuid,uuid)'::regprocedure),
  false,
  'list_transactions stays SECURITY INVOKER'
);
SELECT extensions.ok(
  (SELECT EXISTS (SELECT 1 FROM unnest(proconfig) AS setting WHERE setting IN ('search_path=""', 'search_path=')) FROM pg_catalog.pg_proc WHERE oid = 'public.list_transactions(text,text,text,date,date,uuid,integer,integer,boolean,uuid,uuid)'::regprocedure),
  'list_transactions keeps an empty search_path'
);
SELECT extensions.ok(
  has_function_privilege('authenticated', 'public.list_transactions(text,text,text,date,date,uuid,integer,integer,boolean,uuid,uuid)', 'EXECUTE'),
  'authenticated may execute list_transactions'
);
SELECT extensions.ok(
  NOT has_function_privilege('anon', 'public.list_transactions(text,text,text,date,date,uuid,integer,integer,boolean,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.list_transactions(text,text,text,date,date,uuid,integer,integer,boolean,uuid,uuid)', 'EXECUTE'),
  'anon and PUBLIC may not execute list_transactions'
);
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_catalog.pg_proc WHERE proname = 'list_transactions' AND pronamespace = 'public'::regnamespace),
  1,
  'the earlier nine-argument list_transactions is gone, so PostgREST sees one function'
);

SELECT * FROM extensions.finish();
ROLLBACK;
