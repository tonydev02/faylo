BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #130: monthly_category_income returns each income category's period total under the same reporting rules as
-- monthly_category_spending: stored conversions only, unconverted counted apart, the owner's reporting period, no
-- transfers, settlements or adjustments, and archived categories still returned. Synthetic data only.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('c1300000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'income-owner@test.invalid', now(), now()),
  ('c1300000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'income-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'c1300000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES
  ('c1300000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo'),
  ('c1300000-0000-4000-8000-000000000002', 'JPY', 'Asia/Tokyo');

-- The other owner's income in the same period. The owner must not see it. Posting needs the allowlisted owner, so the
-- allowlist names the other owner for these rows only (as fx_reporting_test does), then the owner is restored.
UPDATE private.owner_allowlist SET owner_user_id = 'c1300000-0000-4000-8000-000000000002' WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'c1300000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"c1300000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic other income account', 'bank', 'JPY', 0, '2023-01-01');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'income', 'Synthetic other owner income');
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000e1', 'income', '2024-01-06'::date, '9999', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic other owner income'), NULL, '[]'::jsonb);
RESET ROLE;
UPDATE private.owner_allowlist SET owner_user_id = 'c1300000-0000-4000-8000-000000000001' WHERE singleton;

-- The owner's fixtures.
SET LOCAL request.jwt.claim.sub = 'c1300000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"c1300000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES
  (auth.uid(), 'Synthetic income account A', 'bank', 'JPY', 0, '2023-01-01'),
  (auth.uid(), 'Synthetic income account B', 'bank', 'JPY', 0, '2023-01-01');
INSERT INTO public.payment_methods (user_id, name, method_kind)
VALUES (auth.uid(), 'Synthetic income card', 'credit_card');
INSERT INTO public.categories (user_id, kind, name)
VALUES
  (auth.uid(), 'income', 'Synthetic salary'),
  (auth.uid(), 'income', 'Synthetic freelance'),
  (auth.uid(), 'income', 'Synthetic refunds'),
  (auth.uid(), 'income', 'Synthetic archived income'),
  (auth.uid(), 'income', 'Synthetic quiet income'),
  (auth.uid(), 'expense', 'Synthetic income test expense');

-- January 2024 (start day 1, the default for an owner with no setting).
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000a1', 'income', '2024-01-05'::date, '500000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic salary'), NULL, '[]'::jsonb);
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000a2', 'income', '2024-01-10'::date, '100', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic freelance'), NULL, '[]'::jsonb);
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000a3', 'income', '2024-01-12'::date, '120', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic refunds'), NULL, '[]'::jsonb);
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000a4', 'income', '2024-01-15'::date, '2000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic archived income'), NULL, '[]'::jsonb);
-- A February income, which is outside January.
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000a5', 'income', '2024-02-02'::date, '1000', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic salary'), NULL, '[]'::jsonb);

-- Transfers, a card settlement and a balance adjustment in January. None has an income category, so none may add to one.
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000b1', 'transfer', '2024-01-07'::date, NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', (SELECT id::text FROM public.accounts WHERE user_id = auth.uid() AND name = 'Synthetic income account A'), 'amount', '-2000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', (SELECT id::text FROM public.accounts WHERE user_id = auth.uid() AND name = 'Synthetic income account B'), 'amount', '2000', 'currency_code', 'JPY')
  ), 'manual', NULL, NULL, NULL);
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000b2', 'card_settlement', '2024-01-20'::date, '300', 'JPY', NULL,
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Synthetic income card'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', (SELECT id::text FROM public.accounts WHERE user_id = auth.uid() AND name = 'Synthetic income account A'),
    'amount', '-300', 'currency_code', 'JPY')), 'manual', NULL, NULL, NULL);
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000b3', 'balance_adjustment', '2024-01-21'::date, '25', 'JPY', NULL, NULL,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', (SELECT id::text FROM public.accounts WHERE user_id = auth.uid() AND name = 'Synthetic income account A'),
    'amount', '25', 'currency_code', 'JPY')), 'manual', NULL, NULL, 'Synthetic adjustment');

-- An expense in January, which the income view must not return.
SELECT public.post_transaction('c1300000-0000-4000-8000-0000000000c1', 'expense', '2024-01-08'::date, '700', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic income test expense'), NULL, '[]'::jsonb);

-- Stored conversions. JPY income uses an identity snapshot; the USD freelance income has a manual rate of 150.25.
SELECT public.record_transaction_reporting_fx_snapshot(
  (SELECT id FROM public.transactions WHERE user_id = auth.uid() AND occurred_on = '2024-01-05' AND transaction_kind = 'income'),
  'c1300000-0000-4000-8000-0000000000d1', 'resolved', 1, 'identity', NULL, '2024-01-05'::date, NULL, '{}'::jsonb, NULL, '[]'::jsonb, NULL, NULL
);
SELECT public.record_transaction_reporting_fx_snapshot(
  (SELECT id FROM public.transactions WHERE user_id = auth.uid() AND occurred_on = '2024-01-15' AND transaction_kind = 'income'),
  'c1300000-0000-4000-8000-0000000000d2', 'resolved', 1, 'identity', NULL, '2024-01-15'::date, NULL, '{}'::jsonb, NULL, '[]'::jsonb, NULL, NULL
);
SELECT public.override_transaction_reporting_fx(
  (SELECT id FROM public.transactions WHERE user_id = auth.uid() AND occurred_on = '2024-01-10' AND transaction_kind = 'income'),
  'c1300000-0000-4000-8000-0000000000d3', 150.25, '2024-01-10'::date, 'Synthetic manual income rate.'
);
-- The refunds income has no snapshot, so it is unresolved. The February income is in its own period.

-- Archive the archived category; it still has January income.
UPDATE public.categories SET archived_at = now() WHERE user_id = auth.uid() AND name = 'Synthetic archived income';

SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_category_income('2024-01-01')),
  4,
  'January returns one row per income category with income, and none for the quiet category or the expense'
);
SELECT extensions.ok(
  NOT EXISTS (SELECT 1 FROM public.monthly_category_income('2024-01-01') WHERE category_name IN ('Synthetic quiet income', 'Synthetic income test expense')),
  'a category with no January income and an expense category are not returned'
);
SELECT extensions.is(
  (SELECT native_total::numeric FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic salary' AND currency_code = 'JPY'),
  500000::numeric,
  'salary native total is the January income only (no February, no transfer, settlement or adjustment)'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy::numeric FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic salary' AND currency_code = 'JPY'),
  500000::numeric,
  'salary resolved yen total is its stored conversion'
);
SELECT extensions.is(
  (SELECT resolved_transaction_count FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic salary' AND currency_code = 'JPY'),
  1::bigint,
  'salary has one resolved transaction'
);
SELECT extensions.is(
  (SELECT native_total::numeric FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic freelance' AND currency_code = 'USD'),
  100::numeric,
  'freelance native total is the USD amount received'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy::numeric FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic freelance' AND currency_code = 'USD'),
  15025::numeric,
  'freelance converts with its stored rate (100 x 150.25)'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic refunds' AND currency_code = 'USD'),
  NULL::text,
  'an unconverted income has no resolved yen total, never zero'
);
SELECT extensions.is(
  (SELECT unresolved_transaction_count FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic refunds' AND currency_code = 'USD'),
  1::bigint,
  'the refunds income counts one unresolved transaction'
);
SELECT extensions.is(
  (SELECT native_total::numeric FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic refunds' AND currency_code = 'USD'),
  120::numeric,
  'the refunds native amount is kept for the not-converted note'
);
SELECT extensions.is(
  (SELECT archived_at IS NOT NULL FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic archived income'),
  true,
  'the archived category is archived'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy::numeric FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic archived income' AND currency_code = 'JPY'),
  2000::numeric,
  'an archived category with income in the period is still returned'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_category_income('2024-01-01') WHERE category_name = 'Synthetic other owner income'),
  0,
  'another owner''s income is not visible to the owner'
);
SELECT extensions.is(
  (SELECT native_total::numeric FROM public.monthly_category_income('2024-02-01') WHERE category_name = 'Synthetic salary' AND currency_code = 'JPY'),
  1000::numeric,
  'February returns its own income'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_category_income('2999-01-01')$$,
  '22023', NULL,
  'a period more than 12 months ahead is refused'
);
RESET ROLE;

-- Another owner who is not the allowlisted owner is refused.
SET LOCAL request.jwt.claim.sub = 'c1300000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"c1300000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_category_income('2024-01-01')$$,
  '42501', NULL,
  'a user who is not the database owner is refused'
);
RESET ROLE;

SELECT extensions.ok(
  NOT has_function_privilege('anon', 'public.monthly_category_income(date)', 'EXECUTE'),
  'anon cannot execute monthly_category_income'
);
SELECT extensions.ok(
  has_function_privilege('authenticated', 'public.monthly_category_income(date)', 'EXECUTE'),
  'authenticated can execute monthly_category_income'
);

SELECT * FROM extensions.finish();
ROLLBACK;
