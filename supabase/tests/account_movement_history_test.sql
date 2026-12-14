BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e3110000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'movement-owner@test.invalid', now(), now()),
  ('e3110000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'movement-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e3110000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES
  ('e3220000-0000-4000-8000-000000000001', 'e3110000-0000-4000-8000-000000000002', 'Other owner account', 'bank', 'USD', 0, '2020-01-01'),
  ('e3220000-0000-4000-8000-000000000002', 'e3110000-0000-4000-8000-000000000001', 'USD history account', 'bank', 'USD', 0, '2020-01-01'),
  ('e3220000-0000-4000-8000-000000000003', 'e3110000-0000-4000-8000-000000000001', 'JPY history account', 'bank', 'JPY', 0, '2020-01-01');

SET LOCAL request.jwt.claim.sub = 'e3110000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e3110000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'income', 'History income'), (auth.uid(), 'expense', 'History expense');
INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id)
VALUES (auth.uid(), 'USD cash method', 'cash', 'e3220000-0000-4000-8000-000000000002');

SELECT public.post_transaction(
  'e3330000-0000-4000-8000-000000000001', 'income', '2026-01-02', '250.00', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'History income'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'USD cash method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'e3220000-0000-4000-8000-000000000002', 'amount', '250.00', 'currency_code', 'USD'
  )), 'manual', 'Exact USD income'
);
SELECT public.post_transaction(
  'e3330000-0000-4000-8000-000000000002', 'expense', '2026-01-03', '12.34', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'History expense'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'USD cash method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'e3220000-0000-4000-8000-000000000002', 'amount', '-12.34', 'currency_code', 'USD'
  )), 'manual', 'Exact USD expense'
);
SELECT public.post_transaction(
  'e3330000-0000-4000-8000-000000000003', 'transfer', '2026-01-04', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'e3220000-0000-4000-8000-000000000002', 'amount', '-12.34', 'currency_code', 'USD'),
    pg_catalog.jsonb_build_object('account_id', 'e3220000-0000-4000-8000-000000000003', 'amount', '1234.00', 'currency_code', 'JPY')
  ), 'manual', 'USD to JPY transfer'
);
SELECT public.post_transaction(
  'e3330000-0000-4000-8000-000000000004', 'expense', (CURRENT_DATE + 1), '5.67', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'History expense'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'USD cash method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'e3220000-0000-4000-8000-000000000002', 'amount', '-5.67', 'currency_code', 'USD'
  )), 'manual', 'Future voided movement'
);
SELECT public.void_transaction(
  (SELECT id FROM public.transactions WHERE idempotency_key = 'e3330000-0000-4000-8000-000000000004'),
  'Synthetic future movement void regression'
);

SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50)),
  4,
  'an authorized owner receives every recorded movement for the requested account'
);
SELECT extensions.is(
  (SELECT movement.amount FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement
   WHERE movement.description = 'Exact USD income'),
  '250.00'::text,
  'movement amounts retain exact decimal text including trailing fractional zeros'
);
SELECT extensions.is(
  (SELECT movement.amount FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement
   WHERE movement.description = 'Exact USD expense'),
  '-12.34'::text,
  'negative fractional movements retain their exact decimal text'
);
SELECT extensions.is(
  (SELECT movement.counterpart_account_id FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement
   WHERE movement.description = 'USD to JPY transfer'),
  'e3220000-0000-4000-8000-000000000003'::uuid,
  'a transfer includes the other account as its counterpart'
);
SELECT extensions.is(
  (SELECT movement.counterpart_amount FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement
   WHERE movement.description = 'USD to JPY transfer'),
  '1234.00'::text,
  'transfer counterpart amounts preserve their exact native-currency text'
);
SELECT extensions.is(
  (SELECT movement.counterpart_amount FROM public.account_movement_history('e3220000-0000-4000-8000-000000000003', 50) AS movement
   WHERE movement.description = 'USD to JPY transfer'),
  '-12.34'::text,
  'the receiving account exposes the source-currency transfer counterpart'
);
SELECT extensions.is(
  (SELECT movement.transaction_status FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement
   WHERE movement.description = 'Future voided movement'),
  'voided'::text,
  'future-dated voided movements remain present with their voided status'
);
SELECT extensions.is(
  (SELECT movement.occurred_on > CURRENT_DATE FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement
   WHERE movement.description = 'Future voided movement'),
  true,
  'movement history retains the future economic date of a voided entry'
);
SELECT extensions.is(
  (SELECT pg_catalog.array_agg(movement.description) FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50) AS movement),
  ARRAY['Future voided movement', 'USD to JPY transfer', 'Exact USD expense', 'Exact USD income']::text[],
  'movement history is ordered newest recorded movement first'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 2)),
  2,
  'the requested row limit is applied'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 1)),
  1,
  'a single-row request returns at most one movement'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.account_movement_history('e3220000-0000-4000-8000-000000000001', 50)),
  0,
  'owner authorization does not expose another user account history'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 0)$$,
  '22023', NULL, 'a zero row limit is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 51)$$,
  '22023', NULL, 'a row limit above the hard maximum is rejected'
);

DO $$
DECLARE
  row_number integer;
BEGIN
  FOR row_number IN 1..51 LOOP
    PERFORM public.post_transaction(
      ('e3440000-0000-4000-8000-' || pg_catalog.lpad(row_number::text, 12, '0'))::uuid,
      'balance_adjustment', '2026-01-05', '0.01', 'USD', NULL, NULL,
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'account_id', 'e3220000-0000-4000-8000-000000000002', 'amount', '0.01', 'currency_code', 'USD'
      )), 'manual', NULL, NULL, 'Synthetic row limit fixture'
    );
  END LOOP;
END;
$$;
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50)),
  50,
  'the history never returns more than its hard maximum of 50 rows'
);

SET LOCAL request.jwt.claim.sub = 'e3110000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"e3110000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.throws_ok(
  $$SELECT * FROM public.account_movement_history('e3220000-0000-4000-8000-000000000002', 50)$$,
  '42501', NULL, 'a non-owner authenticated user cannot call account movement history'
);

SELECT * FROM extensions.finish();
ROLLBACK;
