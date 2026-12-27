BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #233: an account's own icon and colour. Synthetic identities, names and amounts only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f2330000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'tile-owner@test.invalid', now(), now()),
  ('f2330000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'tile-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f2330000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES ('f2331000-0000-4000-8000-000000000001', 'f2330000-0000-4000-8000-000000000001', 'Tile bank', 'bank', 'JPY', 1000, '2026-01-01');

SELECT extensions.is(
  (SELECT count(*)::integer FROM pg_catalog.pg_attribute
   WHERE attrelid = 'public.accounts'::regclass AND attname IN ('icon', 'tint') AND NOT attisdropped
     AND atttypid = 'text'::regtype AND NOT attnotnull AND NOT atthasdef),
  2, 'accounts has a nullable text icon and tint, with no default');
SELECT extensions.ok(
  (SELECT icon IS NULL AND tint IS NULL FROM public.accounts WHERE id = 'f2331000-0000-4000-8000-000000000001'),
  'an account created without a choice stores none');

-- One list of icons and one list of colours for accounts and categories.
CREATE TEMP TABLE check_keys AS
SELECT c.conname::text AS name, m[1] AS key
FROM pg_catalog.pg_constraint AS c, LATERAL regexp_matches(pg_catalog.pg_get_constraintdef(c.oid), '''([a-z0-9-]+)''', 'g') AS m
WHERE c.conname IN ('accounts_icon_known', 'categories_icon_known', 'accounts_tint_known', 'categories_tint_known');
SELECT extensions.is((SELECT count(DISTINCT key)::integer FROM check_keys WHERE name = 'accounts_icon_known'), 172, 'accounts know 172 icons');
SELECT extensions.set_eq(
  $$SELECT key FROM check_keys WHERE name = 'accounts_icon_known'$$, $$SELECT key FROM check_keys WHERE name = 'categories_icon_known'$$,
  'accounts and categories know the same icons');
SELECT extensions.is((SELECT count(DISTINCT key)::integer FROM check_keys WHERE name = 'accounts_tint_known'), 10, 'accounts know ten colours');
SELECT extensions.set_eq(
  $$SELECT key FROM check_keys WHERE name = 'accounts_tint_known'$$, $$SELECT key FROM check_keys WHERE name = 'categories_tint_known'$$,
  'accounts and categories know the same colours');

SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET icon = 'skull' WHERE id = 'f2331000-0000-4000-8000-000000000001'$$, '23514', NULL, 'an unknown icon is refused');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET tint = 'amber' WHERE id = 'f2331000-0000-4000-8000-000000000001'$$, '23514', NULL, 'an unknown colour is refused');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET icon = '' WHERE id = 'f2331000-0000-4000-8000-000000000001'$$, '23514', NULL, 'an empty icon is refused; no choice is NULL');

SELECT extensions.ok(
  (SELECT bool_and(pg_catalog.has_column_privilege('authenticated', 'public.accounts', col, priv)
                   AND NOT pg_catalog.has_column_privilege('anon', 'public.accounts', col, priv))
   FROM unnest(ARRAY['icon', 'tint']) AS col, unnest(ARRAY['INSERT', 'UPDATE']) AS priv),
  'authenticated can insert and update both columns; anon cannot');

SET LOCAL request.jwt.claim.sub = 'f2330000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f2330000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

SELECT extensions.lives_ok(
  $$INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, icon, tint)
    VALUES (auth.uid(), 'Tile wallet', 'cash', 'USD', 10, '2026-01-01', 'vault', 'pink')$$,
  'the owner can create an account with an icon and a colour');
UPDATE public.accounts SET tint = 'gold' WHERE name = 'Tile bank';
SELECT extensions.is((SELECT concat_ws('/', coalesce(icon, '-'), coalesce(tint, '-')) FROM public.accounts WHERE name = 'Tile bank'), '-/gold', 'a colour is stored without an icon');
UPDATE public.accounts SET icon = 'piggy-bank' WHERE name = 'Tile bank';
UPDATE public.accounts SET name = 'Tile bank renamed', include_in_assets = false WHERE name = 'Tile bank';
SELECT extensions.is((SELECT icon || '/' || tint FROM public.accounts WHERE name = 'Tile bank renamed'), 'piggy-bank/gold', 'a rename and the net worth switch keep the choice');
UPDATE public.accounts SET icon = NULL, tint = NULL WHERE name = 'Tile bank renamed';
SELECT extensions.ok((SELECT icon IS NULL AND tint IS NULL FROM public.accounts WHERE name = 'Tile bank renamed'), 'the owner can clear both');
SELECT extensions.is((SELECT opening_balance::text FROM public.accounts WHERE name = 'Tile bank renamed'), '1000', 'the opening balance is untouched');
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, kind, name, icon) VALUES (auth.uid(), 'expense', 'Tile category', 'vault')$$,
  'a category can use a new icon');

UPDATE public.accounts SET status = 'archived' WHERE name = 'Tile wallet';
SELECT extensions.is((SELECT icon || '/' || tint FROM public.accounts WHERE name = 'Tile wallet'), 'vault/pink', 'archiving keeps the stored choice');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET icon = 'coins' WHERE name = 'Tile wallet'$$, '23514', 'archived accounts are immutable', 'an archived account''s icon cannot change');

SET LOCAL request.jwt.claim.sub = 'f2330000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f2330000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.is((SELECT count(*)::integer FROM public.accounts WHERE name LIKE 'Tile %'), 0, 'another user sees none of the accounts');
UPDATE public.accounts SET icon = 'coins' WHERE name = 'Tile bank renamed';
RESET ROLE;
SELECT extensions.ok((SELECT icon IS NULL FROM public.accounts WHERE name = 'Tile bank renamed'), 'another user''s update changes nothing');

SELECT * FROM extensions.finish();
ROLLBACK;
