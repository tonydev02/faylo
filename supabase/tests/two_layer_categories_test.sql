BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #198 (slice 1): two-layer categories. A subcategory has no children and its parent is top-level; a category
-- that has transactions cannot be given children; a transaction cannot be filed under a category with children; sibling
-- names are unique (trimmed, archived rows excluded). Flat categories keep working. Synthetic identities and names only,
-- inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('e1980000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'two-layer-owner@test.invalid', now(), now()),
  ('e1980000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'two-layer-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1980000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

-- Fixture rows are written as the test superuser (the client grants do not include ids); the owner acts after that.
-- The other owner's category is used to prove that this owner cannot attach to or rename it.
INSERT INTO public.categories (id, user_id, kind, name)
VALUES ('e1981000-0000-4000-8000-0000000000f1', 'e1980000-0000-4000-8000-000000000002', 'expense', 'Other owner food');
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('e1980000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES ('e1982000-0000-4000-8000-000000000001', 'e1980000-0000-4000-8000-000000000001', 'Two-layer bank', 'bank', 'JPY', 0, '2020-01-01');
INSERT INTO public.payment_methods (id, user_id, name, method_kind, linked_account_id)
VALUES ('e1983000-0000-4000-8000-000000000001', 'e1980000-0000-4000-8000-000000000001', 'Two-layer cash', 'cash', 'e1982000-0000-4000-8000-000000000001');
INSERT INTO public.categories (id, user_id, kind, name)
VALUES
  ('e1981000-0000-4000-8000-000000000001', 'e1980000-0000-4000-8000-000000000001', 'expense', 'Food'),
  ('e1981000-0000-4000-8000-000000000002', 'e1980000-0000-4000-8000-000000000001', 'expense', 'Travel'),
  ('e1981000-0000-4000-8000-000000000003', 'e1980000-0000-4000-8000-000000000001', 'income', 'Salary'),
  ('e1981000-0000-4000-8000-000000000004', 'e1980000-0000-4000-8000-000000000001', 'expense', 'Gifts'),
  ('e1981000-0000-4000-8000-000000000005', 'e1980000-0000-4000-8000-000000000001', 'expense', 'Lifestyle');

-- Returns the SQLSTATE, message and detail of a refused statement, or 'ok'. Runs as the caller's role.
CREATE FUNCTION pg_temp.attempt(p_sql text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
  v_detail text;
  v_code text;
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL, v_code = RETURNED_SQLSTATE;
  RETURN v_code || '|' || v_message || '|' || coalesce(v_detail, '');
END;
$$;

-- Act as the owner: names and archiving go through the client grants, as the app does.
SET LOCAL request.jwt.claim.sub = 'e1980000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1980000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

-- Uniqueness: names are unique among siblings. Top level means parent NULL; the kind is part of the key.
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'expense', 'Food')$$,
  '23505', NULL,
  'a second top-level expense with the same name is refused'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'expense', '  Food ')$$,
  '23505', NULL,
  'a name that differs only by surrounding spaces is the same name'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'income', 'Food')$$,
  'the same name is allowed for an income category (the kind is part of the key)'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1981000-0000-4000-8000-000000000001', 'expense', 'Retired')$$,
  'a subcategory of Food named Retired can be created'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET archived_at = now() WHERE user_id = auth.uid() AND name = 'Retired'$$,
  'the Retired subcategory can be archived'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1981000-0000-4000-8000-000000000001', 'expense', 'Retired')$$,
  'an archived sibling does not block a new active sibling with the same name'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1981000-0000-4000-8000-000000000001', 'expense', 'Groceries')$$,
  'a subcategory of Food named Groceries is allowed'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1981000-0000-4000-8000-000000000001', 'expense', 'Groceries ')$$,
  '23505', NULL,
  'a second Food subcategory with the same trimmed name is refused'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES (auth.uid(), 'e1981000-0000-4000-8000-000000000005', 'expense', 'Groceries')$$,
  'the same subcategory name under a different parent is allowed'
);
SELECT extensions.throws_ok(
  $$UPDATE public.categories SET name = 'Travel' WHERE id = 'e1981000-0000-4000-8000-000000000005'$$,
  '23505', NULL,
  'renaming a top-level expense to the name of another active top-level expense is refused'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET name = 'Groceries & Cooking'
    WHERE user_id = auth.uid() AND parent_id = 'e1981000-0000-4000-8000-000000000001' AND name = 'Groceries'$$,
  'renaming a subcategory to a name that is free among its siblings is allowed'
);

-- Another owner's rows are never changed by this owner (RLS hides them, so the update matches nothing).
UPDATE public.categories SET name = 'Hijacked' WHERE id = 'e1981000-0000-4000-8000-0000000000f1';

-- The structure rules below are enforced by the database whichever path writes (the app, a move, the setup).
-- They are exercised here as the table owner so that the rule, not the client grant, is what is under test.
RESET ROLE;

SELECT extensions.is(
  (SELECT name FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000f1'),
  'Other owner food',
  'the other owner''s category is not renamed by this owner'
);

-- Depth: a category with a parent cannot have children.
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES ('e1980000-0000-4000-8000-000000000001',
      (SELECT id FROM public.categories WHERE user_id = 'e1980000-0000-4000-8000-000000000001' AND name = 'Groceries & Cooking'),
      'expense', 'Sub of sub')$$,
  '23514', NULL,
  'a subcategory cannot be the parent of another category'
);
SELECT extensions.throws_ok(
  $$UPDATE public.categories SET parent_id = 'e1981000-0000-4000-8000-000000000005'
    WHERE id = 'e1981000-0000-4000-8000-000000000001'$$,
  '23514', NULL,
  'a parent with subcategories cannot itself become a subcategory'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES ('e1980000-0000-4000-8000-000000000001', 'e1981000-0000-4000-8000-000000000003', 'expense', 'Wrong kind')$$,
  '23503', NULL,
  'a subcategory must have the same kind as its parent (existing rule, still enforced)'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES ('e1980000-0000-4000-8000-000000000001', 'e1981000-0000-4000-8000-0000000000f1', 'expense', 'Other owner child')$$,
  '23503', NULL,
  'a subcategory cannot be attached to another owner''s category'
);

-- Transactions: a category that has transactions cannot be given children; a category that has children cannot be
-- filed under. Posting goes through the existing RPC, which is security definer, so the owner's claims are set.
SELECT extensions.lives_ok(
  $$SELECT public.post_transaction(
    'e1984000-0000-4000-8000-000000000001', 'expense', '2026-12-10', '500', 'JPY',
    'e1981000-0000-4000-8000-000000000004', 'e1983000-0000-4000-8000-000000000001',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-500', 'currency_code', 'JPY'
    )), 'manual', 'Gift wrap')$$,
  'a posted expense can be filed under Gifts, a flat category'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name)
    VALUES ('e1980000-0000-4000-8000-000000000001', 'e1981000-0000-4000-8000-000000000004', 'expense', 'Birthday')$$,
  '23514', NULL,
  'a category with a posted transaction cannot be given a subcategory'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET parent_id = 'e1981000-0000-4000-8000-000000000005'
    WHERE id = 'e1981000-0000-4000-8000-000000000004'$$,
  'a category with transactions can become a subcategory of a parent that has none'
);
SELECT extensions.lives_ok(
  $$SELECT public.post_transaction(
    'e1984000-0000-4000-8000-000000000003', 'expense', '2026-12-13', '300', 'JPY',
    (SELECT id FROM public.categories WHERE user_id = 'e1980000-0000-4000-8000-000000000001' AND name = 'Groceries & Cooking'),
    'e1983000-0000-4000-8000-000000000001',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-300', 'currency_code', 'JPY'
    )), 'manual', 'Filed under a subcategory')$$,
  'a posted expense can be filed under a subcategory'
);


-- Slice 2: tint (ten keys, NULL = derive) and the icon key set (the Lucide-based list from the approved mockup). Owner
-- writes through the client grants; the fixture names are synthetic.
RESET ROLE;
SET LOCAL ROLE authenticated;

SELECT extensions.ok(
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'tint' AND is_nullable = 'YES'
  ),
  'categories has a nullable tint column'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, kind, name, tint)
    SELECT auth.uid(), 'expense', 'Tint ' || tint, tint
    FROM unnest(ARRAY['green', 'blue', 'violet', 'teal', 'neutral', 'clay', 'gold', 'sky', 'indigo', 'pink']::text[]) AS tint$$,
  'the owner can create a category with each of the ten tints'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'expense', 'No tint yet')$$,
  'a category with no tint is valid (the tint is derived from its icon at the top level)'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, kind, name, tint) VALUES (auth.uid(), 'expense', 'Red tint', 'red')$$,
  '23514', NULL,
  'a tint outside the ten keys is refused'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, kind, name, tint) VALUES (auth.uid(), 'expense', 'Empty tint', '')$$,
  '23514', NULL,
  'an empty tint is refused; no tint is stored as NULL'
);
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET tint = 'indigo' WHERE user_id = auth.uid() AND name = 'No tint yet'$$,
  'the owner can change a tint'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, parent_id, kind, name, tint)
    SELECT auth.uid(), parent.id, 'expense', 'Tinted sub', NULL FROM public.categories AS parent
    WHERE parent.user_id = auth.uid() AND parent.name = 'Tint clay'$$,
  'a subcategory with no tint of its own (same as its parent) is valid'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.categories (user_id, kind, name, icon)
    SELECT auth.uid(), 'expense', 'Icon ' || icon, icon
    FROM unnest(ARRAY['fork', 'cup', 'basket', 'gamepad', 'heart', 'train', 'bolt', 'bag', 'card', 'house', 'pulse', 'gift', 'dumbbell', 'wallet', 'laptop', 'percent', 'refund', 'briefcase', 'tag', 'activity', 'apple', 'award', 'baby', 'backpack', 'badge-check', 'bandage', 'banknote', 'bath', 'bed', 'bed-double', 'beef', 'beer', 'bell', 'bike', 'bone', 'book', 'book-open', 'bookmark', 'bot', 'brain', 'bus', 'calculator', 'calendar', 'camera', 'car', 'carrot', 'cat', 'chart-pie', 'circle-dollar-sign', 'clock', 'cloud', 'code', 'coffee', 'coins', 'compass', 'contact', 'cookie', 'credit-card', 'croissant', 'cross', 'cup-soda', 'dices', 'dog', 'droplet', 'drum', 'egg-fried', 'ellipsis', 'eye', 'film', 'flag', 'flame', 'flask-conical', 'flower-2', 'footprints', 'fuel', 'gem', 'glasses', 'globe', 'graduation-cap', 'guitar', 'hammer', 'hand-coins', 'hand-heart', 'handshake', 'headphones', 'heart-handshake', 'heart-pulse', 'hospital', 'hotel', 'ice-cream-cone', 'key', 'landmark', 'leaf', 'library', 'lightbulb', 'luggage', 'map', 'map-pin', 'monitor', 'moon', 'mountain', 'music', 'notebook', 'package', 'paintbrush', 'palette', 'palmtree', 'party-popper', 'paw-print', 'pen-tool', 'pencil', 'people', 'piggy-bank', 'pill', 'pizza', 'plane', 'plug', 'popcorn', 'presentation', 'printer', 'receipt', 'route', 'salad', 'sandwich', 'scissors', 'server', 'ship', 'shirt', 'shopping-basket', 'shopping-cart', 'smartphone', 'smile', 'sofa', 'soup', 'sparkles', 'spray-can', 'star', 'stethoscope', 'store', 'sun', 'syringe', 'tent', 'thermometer', 'ticket', 'train-front', 'tram-front', 'trash-2', 'trend', 'trending-up', 'trophy', 'truck', 'tv', 'umbrella', 'user', 'user-round', 'utensils-crossed', 'volleyball', 'washing-machine', 'watch', 'wifi', 'wine', 'zap']::text[]) AS icon$$,
  'every icon key in the mockup set (the 19 existing keys and the new ones) is accepted'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.categories (user_id, kind, name, icon) VALUES (auth.uid(), 'expense', 'Unknown icon', 'shopping-bag-x')$$,
  '23514', NULL,
  'an icon key outside the set is refused'
);

SELECT * FROM extensions.finish();
ROLLBACK;
