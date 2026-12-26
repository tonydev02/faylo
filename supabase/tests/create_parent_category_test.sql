BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #200: create_parent_category makes a top-level category and its "Other <Name>" subcategory in one transaction.
-- Synthetic identities and names only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f2000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'parent-owner@test.invalid', now(), now()),
  ('f2000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'parent-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f2000000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

SELECT extensions.ok(
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc AS proc
    WHERE proc.oid = 'public.create_parent_category(text, public.category_kind, text, text)'::regprocedure
      AND NOT proc.prosecdef
  ),
  'create_parent_category exists and is security invoker'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'f2000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f2000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- Creates both rows and returns their ids.
SELECT extensions.is(
  (SELECT count(*)::text FROM public.create_parent_category('Dining out', 'expense', 'fork', 'green')),
  '1',
  'the call returns one row with the parent and its Other subcategory'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name = 'Dining out' AND parent_id IS NULL AND archived_at IS NULL),
  '1',
  'the parent row is created once'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name = 'Other Dining out' AND parent_id IS NOT NULL),
  '1',
  'the Other subcategory is created under the parent'
);

-- The Other subcategory has the parent's kind and icon, and a NULL tint so it inherits the parent's colour.
SELECT extensions.is(
  (SELECT kind::text || '|' || icon || '|' || COALESCE(tint, 'null')
   FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name = 'Other Dining out'),
  'expense|fork|null',
  'Other has the parent kind, the parent icon and no tint of its own'
);
SELECT extensions.is(
  (SELECT kind::text || '|' || icon || '|' || tint
   FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name = 'Dining out'),
  'expense|fork|green',
  'the parent keeps the icon and tint it was given'
);

-- An income parent gets an income Other.
SELECT extensions.is(
  (SELECT count(*)::text FROM public.create_parent_category('Gifts', 'income', 'banknote', NULL)),
  '1',
  'an income parent is created with its Other subcategory'
);
SELECT extensions.is(
  (SELECT kind::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name = 'Other Gifts'),
  'income',
  'the income Other subcategory is income'
);

-- A name already in use is refused with the sibling-name error, and nothing is created.
SELECT extensions.throws_ok(
  $$SELECT * FROM public.create_parent_category('Dining out', 'expense', 'fork', 'green')$$,
  '23505', NULL,
  'a top-level name already in use is refused with 23505'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name IN ('Dining out', 'Other Dining out')),
  '2',
  'a refused call creates no rows: still one parent and one Other'
);

-- The sibling-name check ignores capitals: the same name in capitals is refused the same way (#200 round 4 D1).
SELECT extensions.throws_ok(
  $$SELECT * FROM public.create_parent_category('DINING OUT', 'expense', 'fork', NULL)$$,
  '23505', NULL,
  'a top-level name in capitals that matches an existing one is refused with 23505'
);

-- A blank name is refused by the table's non-blank check (23514), and nothing is created.
SELECT extensions.throws_ok(
  $$SELECT * FROM public.create_parent_category('   ', 'expense', 'fork', NULL)$$,
  '23514', NULL,
  'a blank top-level name is refused by the table check'
);

-- The icon and tint checks are the table's: an unknown icon is refused and nothing is created.
SELECT extensions.throws_ok(
  $$SELECT * FROM public.create_parent_category('Unknown icon', 'expense', 'skull', NULL)$$,
  '23514', NULL,
  'an icon outside the icon set is refused by the table, through the function'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001' AND name LIKE 'Unknown icon%'),
  '0',
  'the refused icon call creates no rows'
);

-- Another user is not the owner: refused, and nothing is created for either user.
SET LOCAL request.jwt.claim.sub = 'f2000000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f2000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.throws_ok(
  $$SELECT * FROM public.create_parent_category('Other user', 'expense', 'fork', NULL)$$,
  '42501', NULL,
  'a signed-in user who is not the owner is refused'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000002'),
  '0',
  'the other user cannot create rows through the function'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f2000000-0000-4000-8000-000000000001'),
  '0',
  'the other user cannot see the owner rows (row-level security)'
);

-- Anonymous callers have no execute right.
RESET ROLE;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.create_parent_category('Anon', 'expense', 'fork', NULL)$$,
  '42501', NULL,
  'anon cannot execute create_parent_category'
);
RESET ROLE;

SELECT * FROM extensions.finish();
ROLLBACK;
