BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #296: the accounts ticked for Available balance. Synthetic identities, names and amounts only, inside a rolled-back
-- transaction. The owner's accounts are f2961000-...; the other user's account is f2961000-...0009.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f2960000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'allowance-owner@test.invalid', now(), now()),
  ('f2960000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'allowance-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f2960000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES
  ('f2961000-0000-4000-8000-000000000001', 'f2960000-0000-4000-8000-000000000001', 'Main bank', 'bank', 'JPY', 1000, '2026-01-01'),
  ('f2961000-0000-4000-8000-000000000002', 'f2960000-0000-4000-8000-000000000001', 'Wallet', 'cash', 'JPY', 2000, '2026-01-01'),
  ('f2961000-0000-4000-8000-000000000003', 'f2960000-0000-4000-8000-000000000001', 'Travel fund', 'investment', 'JPY', 3000, '2026-01-01'),
  ('f2961000-0000-4000-8000-000000000004', 'f2960000-0000-4000-8000-000000000001', 'Dong account', 'bank', 'VND', 5000000, '2026-01-01'),
  ('f2961000-0000-4000-8000-000000000005', 'f2960000-0000-4000-8000-000000000001', 'Old bank', 'bank', 'JPY', 500, '2026-01-01'),
  ('f2961000-0000-4000-8000-000000000006', 'f2960000-0000-4000-8000-000000000001', 'Closed wallet', 'cash', 'JPY', 700, '2026-01-01'),
  ('f2961000-0000-4000-8000-000000000009', 'f2960000-0000-4000-8000-000000000002', 'Other bank', 'bank', 'JPY', 100, '2026-01-01');

-- Two accounts are archived while they are ticked, so the archived-with-tick cases exist.
UPDATE public.accounts SET counts_in_allowance = true WHERE name IN ('Old bank', 'Closed wallet');
UPDATE public.accounts SET status = 'archived' WHERE name IN ('Old bank', 'Closed wallet');

SELECT extensions.is(
  (SELECT format_type(atttypid, atttypmod) FROM pg_catalog.pg_attribute
   WHERE attrelid = 'public.accounts'::regclass AND attname = 'counts_in_allowance' AND NOT attisdropped),
  'boolean', 'counts_in_allowance is a boolean');
SELECT extensions.ok(
  (SELECT attnotnull FROM pg_catalog.pg_attribute WHERE attrelid = 'public.accounts'::regclass AND attname = 'counts_in_allowance'),
  'counts_in_allowance is not null');
SELECT extensions.is(
  (SELECT pg_catalog.pg_get_expr(d.adbin, d.adrelid) FROM pg_catalog.pg_attrdef AS d
   JOIN pg_catalog.pg_attribute AS a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
   WHERE d.adrelid = 'public.accounts'::regclass AND a.attname = 'counts_in_allowance'),
  'false', 'counts_in_allowance defaults to false');
SELECT extensions.ok(
  (SELECT NOT counts_in_allowance FROM public.accounts WHERE id = 'f2961000-0000-4000-8000-000000000001'),
  'a new account is not ticked');

SELECT extensions.ok(
  pg_catalog.has_column_privilege('authenticated', 'public.accounts', 'counts_in_allowance', 'SELECT')
  AND NOT pg_catalog.has_column_privilege('authenticated', 'public.accounts', 'counts_in_allowance', 'INSERT')
  AND NOT pg_catalog.has_column_privilege('authenticated', 'public.accounts', 'counts_in_allowance', 'UPDATE')
  AND NOT pg_catalog.has_column_privilege('anon', 'public.accounts', 'counts_in_allowance', 'UPDATE'),
  'the client role reads the column and cannot write it');
SELECT extensions.ok(
  pg_catalog.has_function_privilege('authenticated', 'public.set_allowance_accounts(uuid[])', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('anon', 'public.set_allowance_accounts(uuid[])', 'EXECUTE'),
  'the signed-in client can run the save and anon cannot');

CREATE TEMP TABLE baseline AS
SELECT md5(string_agg(concat_ws('|', id, name, opening_balance, opening_as_of, include_in_assets, status, account_kind, currency_code), ',' ORDER BY id)) AS digest
FROM public.accounts;

-- The owner signs in and saves a bank and a cash account.
SET LOCAL request.jwt.claim.sub = 'f2960000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f2960000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

SELECT extensions.lives_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000001', 'f2961000-0000-4000-8000-000000000002']::uuid[])$$,
  'the owner saves a bank and a cash account');
SELECT extensions.is(
  (SELECT string_agg(name, ',' ORDER BY name) FROM public.accounts WHERE counts_in_allowance),
  'Main bank,Wallet', 'exactly the two chosen accounts are ticked');

RESET ROLE;
SELECT extensions.is(
  (SELECT md5(string_agg(concat_ws('|', id, name, opening_balance, opening_as_of, include_in_assets, status, account_kind, currency_code), ',' ORDER BY id))
   FROM public.accounts),
  (SELECT digest FROM baseline), 'a save changes no opening balance, name, net worth switch, status, kind or currency');
SELECT extensions.is(
  (SELECT string_agg(name, ',' ORDER BY name) FROM public.accounts WHERE counts_in_allowance AND name = 'Old bank'),
  NULL, 'an archived ticked account loses its tick on a new choice');

SET LOCAL ROLE authenticated;
CREATE TEMP TABLE before_repeat AS SELECT id, updated_at FROM public.accounts;
SELECT extensions.lives_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000001', 'f2961000-0000-4000-8000-000000000001', 'f2961000-0000-4000-8000-000000000002']::uuid[])$$,
  'a repeated id is fine');
SELECT extensions.is(
  (SELECT string_agg(name, ',' ORDER BY name) FROM public.accounts WHERE counts_in_allowance),
  'Main bank,Wallet', 'a repeated id still gives the same two accounts');
RESET ROLE;
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.accounts AS a JOIN before_repeat AS b USING (id) WHERE a.updated_at IS DISTINCT FROM b.updated_at),
  0, 'a save that changes no tick leaves every updated_at as it was');
SET LOCAL ROLE authenticated;
SELECT extensions.lives_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000004']::uuid[])$$,
  'a second save replaces the set');
SELECT extensions.is(
  (SELECT string_agg(name, ',' ORDER BY name) FROM public.accounts WHERE counts_in_allowance),
  'Dong account', 'the second save leaves only the new account ticked');

SELECT extensions.lives_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000001', 'f2961000-0000-4000-8000-000000000002']::uuid[])$$,
  'the owner saves the two accounts again');
SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000001', 'f2961000-0000-4000-8000-000000000003']::uuid[])$$,
  'P0002', NULL, 'an investment account is refused and the save fails');
SELECT extensions.is(
  (SELECT string_agg(name, ',' ORDER BY name) FROM public.accounts WHERE counts_in_allowance),
  'Main bank,Wallet', 'a failed save leaves the old set as it was');

SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY[]::uuid[])$$, '22023', NULL, 'an empty list is refused');
SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000001', NULL]::uuid[])$$, '22023', NULL, 'a list with NULL is refused');
SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2969999-0000-4000-8000-000000000001']::uuid[])$$, 'P0002', NULL, 'an unknown account is refused');
SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000009']::uuid[])$$, 'P0002', NULL, 'another user''s account is refused');
SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000005']::uuid[])$$, 'P0002', NULL, 'an archived account is refused');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET name = 'Old bank renamed' WHERE name = 'Old bank'$$, '23514', 'archived accounts are immutable',
  'an archived account cannot be renamed by the owner');

RESET ROLE;
UPDATE public.accounts SET counts_in_allowance = true WHERE id = 'f2961000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;

SELECT extensions.lives_ok(
  $$SELECT public.set_allowance_accounts(NULL)$$, 'NULL means all accounts and is saved');
RESET ROLE;
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.accounts WHERE counts_in_allowance AND user_id = 'f2960000-0000-4000-8000-000000000001'),
  0, 'NULL clears every tick of the owner, also on archived accounts');
SELECT extensions.ok(
  (SELECT counts_in_allowance FROM public.accounts WHERE id = 'f2961000-0000-4000-8000-000000000009'),
  'a save leaves the ticks of another user as they were');
UPDATE public.accounts SET counts_in_allowance = false WHERE id = 'f2961000-0000-4000-8000-000000000009';

-- An archived ticked account that is renamed and unticked in one change is still refused.
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES ('f2961000-0000-4000-8000-000000000007', 'f2960000-0000-4000-8000-000000000001', 'Closed cash', 'cash', 'JPY', 10, '2026-01-01');
UPDATE public.accounts SET counts_in_allowance = true WHERE name = 'Closed cash';
UPDATE public.accounts SET status = 'archived' WHERE name = 'Closed cash';
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET name = 'Closed cash renamed', counts_in_allowance = false WHERE name = 'Closed cash'$$,
  '23514', 'archived accounts are immutable', 'a rename together with the tick is refused on an archived account');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET counts_in_allowance = true WHERE name = 'Closed wallet'$$,
  '23514', 'archived accounts are immutable', 'an archived account cannot be ticked directly');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET counts_in_allowance = true WHERE name = 'Travel fund'$$,
  '23514', NULL, 'an investment account cannot be ticked directly');

-- The other signed-in user is refused and changes nothing.
SET LOCAL request.jwt.claim.sub = 'f2960000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f2960000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT public.set_allowance_accounts(ARRAY['f2961000-0000-4000-8000-000000000009']::uuid[])$$,
  '42501', NULL, 'the other user is refused by the owner check');
RESET ROLE;
SELECT extensions.is(
  (SELECT string_agg(name, ',' ORDER BY name) FROM public.accounts WHERE counts_in_allowance),
  'Closed cash', 'the other user changes nothing: only the archived account left ticked by the owner is still ticked');

SELECT * FROM extensions.finish();
ROLLBACK;
