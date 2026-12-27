BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #129: category icons. Synthetic identities and names only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1290000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'icon-owner@test.invalid', now(), now()),
  ('f1290000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'icon-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1290000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

-- A category that predates the column: no icon saved, so the app derives one from its name.
INSERT INTO public.categories (id, user_id, kind, name)
VALUES ('f1291000-0000-4000-8000-000000000001', 'f1290000-0000-4000-8000-000000000001', 'expense', 'Dining out');

-- The column: nullable text, with no default, so an existing category stays unset.
SELECT extensions.ok(
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = 'public.categories'::regclass AND attname = 'icon' AND NOT attisdropped
      AND atttypid = 'text'::regtype AND NOT attnotnull
  ),
  'categories has a nullable text icon column'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE user_id = 'f1290000-0000-4000-8000-000000000001' AND icon IS NOT NULL),
  '0',
  'no existing category has a saved icon after the migration'
);

-- Only the icon set can be saved, enforced by the table as well as the app.
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, kind, name, icon)
    VALUES ('f1290000-0000-4000-8000-000000000001', 'expense', 'Unknown icon', 'skull')$$,
  '23514', NULL,
  'an icon outside the icon set is refused by the table'
);
SELECT extensions.throws_ok(
  $$UPDATE public.categories SET icon = '' WHERE id = 'f1291000-0000-4000-8000-000000000001'$$,
  '23514', NULL,
  'an empty icon is refused by the table; no icon is stored as NULL'
);

-- Column grants: the owner's role may set the icon on insert and update, and anonymous may not touch it.
SELECT extensions.ok(
  pg_catalog.has_column_privilege('authenticated', 'public.categories', 'icon', 'INSERT')
  AND pg_catalog.has_column_privilege('authenticated', 'public.categories', 'icon', 'UPDATE')
  AND NOT pg_catalog.has_column_privilege('anon', 'public.categories', 'icon', 'UPDATE')
  AND NOT pg_catalog.has_column_privilege('anon', 'public.categories', 'icon', 'INSERT'),
  'authenticated can insert and update the icon; anon cannot'
);

-- Act as the owner: a saved icon is stored and read back, and a rename keeps it.
SET LOCAL request.jwt.claim.sub = 'f1290000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1290000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, kind, name, icon)
    VALUES (auth.uid(), 'expense', 'Coffee', 'cup')$$,
  'the owner can insert a category with a saved icon'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET icon = 'gift' WHERE id = 'f1291000-0000-4000-8000-000000000001'$$,
  'the owner can change an icon'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET name = 'Eating out' WHERE id = 'f1291000-0000-4000-8000-000000000001'$$,
  'the owner can rename a category'
);
SELECT extensions.is(
  (SELECT icon FROM public.categories WHERE id = 'f1291000-0000-4000-8000-000000000001'),
  'gift',
  'a saved icon survives a rename'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET icon = NULL WHERE id = 'f1291000-0000-4000-8000-000000000001'$$,
  'the owner can clear an icon back to the name default'
);
SELECT extensions.is(
  (SELECT icon FROM public.categories WHERE name = 'Coffee'),
  'cup',
  'the owner reads back the icon saved on insert'
);

-- Another owner cannot change the owner's icon: the row is not visible, so nothing is updated.
SET LOCAL request.jwt.claim.sub = 'f1290000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f1290000-0000-4000-8000-000000000002","role":"authenticated"}';
UPDATE public.categories SET icon = 'card' WHERE name = 'Coffee';
SELECT extensions.is(
  (SELECT count(*)::text FROM public.categories WHERE name = 'Coffee'),
  '0',
  'another owner cannot see the owner''s category'
);
RESET ROLE;
SELECT extensions.is(
  (SELECT icon FROM public.categories WHERE user_id = 'f1290000-0000-4000-8000-000000000001' AND name = 'Coffee'),
  'cup',
  'another owner''s update leaves the owner''s icon unchanged'
);

SELECT * FROM extensions.finish();
ROLLBACK;
