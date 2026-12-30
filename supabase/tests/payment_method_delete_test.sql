-- #289: the owner can delete a payment method that no transaction uses. A used one is refused, posted or voided.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Synthetic identities only, inside this rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('a1111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'faylo-owner@test.invalid', now(), now()),
  ('b2222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'other-user@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'a1111111-1111-4111-8111-111111111111')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'a1111111-1111-4111-8111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"a1111111-1111-4111-8111-111111111111","role":"authenticated"}';

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('a1111111-1111-4111-8111-111111111111', 'JPY', 'Asia/Tokyo');
INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES ('a1111111-1111-4111-8111-111111111111', 'Everyday account', 'bank', 'JPY', 100000, '2026-01-01');
INSERT INTO public.categories (user_id, kind, name)
VALUES ('a1111111-1111-4111-8111-111111111111', 'expense', 'Food');
INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id)
SELECT 'a1111111-1111-4111-8111-111111111111', method.name, 'debit_card', account.id
FROM public.accounts AS account, (VALUES ('Spare card'), ('Archived spare card'), ('Posted card'), ('Voided card')) AS method(name);
UPDATE public.payment_methods SET archived_at = pg_catalog.clock_timestamp() WHERE name = 'Archived spare card';

SELECT extensions.lives_ok(
  $$SELECT public.post_transaction(
    ('d0000000-0000-4000-8000-00000000000' || row_number() OVER (ORDER BY method.name))::uuid, 'expense', '2026-01-02', '100', 'JPY',
    (SELECT id FROM public.categories WHERE name = 'Food'), method.id,
    jsonb_build_array(jsonb_build_object('account_id', method.linked_account_id::text, 'amount', '-100', 'currency_code', 'JPY')))
  FROM public.payment_methods AS method WHERE method.name IN ('Posted card', 'Voided card')$$,
  'two methods each get a transaction'
);
SELECT extensions.lives_ok(
  $$SELECT public.void_transaction(entry.id, 'Synthetic duplicate') FROM public.transactions AS entry
    JOIN public.payment_methods AS method ON method.id = entry.payment_method_id WHERE method.name = 'Voided card'$$,
  'one of the two transactions is voided'
);

-- Another user sees none of these methods, so their delete removes nothing.
SET LOCAL request.jwt.claim.sub = 'b2222222-2222-4222-8222-222222222222';
SET LOCAL request.jwt.claims = '{"sub":"b2222222-2222-4222-8222-222222222222","role":"authenticated"}';
DELETE FROM public.payment_methods WHERE name IN ('Spare card', 'Archived spare card');
SET LOCAL request.jwt.claim.sub = 'a1111111-1111-4111-8111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"a1111111-1111-4111-8111-111111111111","role":"authenticated"}';
SELECT extensions.is((SELECT pg_catalog.count(*)::integer FROM public.payment_methods), 4, 'another user cannot delete the owner''s payment methods');

SELECT extensions.throws_ok($$DELETE FROM public.payment_methods WHERE name = 'Posted card'$$, '23503', NULL, 'a method with a posted transaction cannot be deleted');
SELECT extensions.throws_ok($$DELETE FROM public.payment_methods WHERE name = 'Voided card'$$, '23503', NULL, 'a method with only a voided transaction cannot be deleted');
DELETE FROM public.payment_methods WHERE name IN ('Spare card', 'Archived spare card');
SELECT extensions.results_eq(
  $$SELECT name FROM public.payment_methods ORDER BY name$$,
  ARRAY['Posted card', 'Voided card'],
  'the owner can delete an unused method, active or archived'
);
SELECT extensions.is((SELECT pg_catalog.count(*)::integer FROM public.accounts WHERE name = 'Everyday account'), 1, 'the linked account is untouched');

RESET ROLE;
SET LOCAL ROLE anon;
SET LOCAL request.jwt.claims = '{}';
SELECT extensions.throws_ok($$DELETE FROM public.payment_methods$$, '42501', NULL, 'a signed-out visitor cannot delete payment methods');
RESET ROLE;

SELECT * FROM extensions.finish();
ROLLBACK;
