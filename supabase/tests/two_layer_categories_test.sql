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


-- Slice 3: archive and move. Archiving a parent archives its active subcategories in the same statement (the trigger
-- covers a direct update as well as archive_category, which also reports the count); archiving a subcategory leaves the
-- parent; a parent with subcategories cannot be deleted; a subcategory moves to another active top-level category of the
-- same owner and kind, keeping its id, name and transactions. Refusals carry a reason in the detail (23514), except a
-- name clash (23505) and a category that is not the owner's or is archived (P0002).
-- Fixtures with ids are written as the superuser (the client grants do not include ids).
RESET ROLE;
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1981000-0000-4000-8000-0000000000a1', auth.uid(), 'expense', 'Parent A'),
  ('e1981000-0000-4000-8000-0000000000a2', auth.uid(), 'expense', 'Parent D'),
  ('e1981000-0000-4000-8000-0000000000a3', auth.uid(), 'expense', 'Parent B'),
  ('e1981000-0000-4000-8000-0000000000a4', auth.uid(), 'expense', 'Parent C'),
  ('e1981000-0000-4000-8000-0000000000a5', auth.uid(), 'expense', 'Parent E'),
  ('e1981000-0000-4000-8000-0000000000a6', auth.uid(), 'expense', 'Parent F'),
  ('e1981000-0000-4000-8000-0000000000a7', auth.uid(), 'expense', 'Parent G');
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1981000-0000-4000-8000-0000000000b1', auth.uid(), 'e1981000-0000-4000-8000-0000000000a1', 'expense', 'A1'),
  ('e1981000-0000-4000-8000-0000000000b2', auth.uid(), 'e1981000-0000-4000-8000-0000000000a1', 'expense', 'A2'),
  ('e1981000-0000-4000-8000-0000000000b3', auth.uid(), 'e1981000-0000-4000-8000-0000000000a1', 'expense', 'A3'),
  ('e1981000-0000-4000-8000-0000000000b4', auth.uid(), 'e1981000-0000-4000-8000-0000000000a3', 'expense', 'B1'),
  ('e1981000-0000-4000-8000-0000000000b5', auth.uid(), 'e1981000-0000-4000-8000-0000000000a4', 'expense', 'C1'),
  ('e1981000-0000-4000-8000-0000000000b6', auth.uid(), 'e1981000-0000-4000-8000-0000000000a2', 'expense', 'Rent'),
  ('e1981000-0000-4000-8000-0000000000b7', auth.uid(), 'e1981000-0000-4000-8000-0000000000a5', 'expense', 'E1');
-- A subcategory of another owner, for the ownership check below (fixture written by the superuser).
INSERT INTO public.categories (id, user_id, parent_id, kind, name)
VALUES ('e1981000-0000-4000-8000-0000000000c1', 'e1980000-0000-4000-8000-000000000002', 'e1981000-0000-4000-8000-0000000000f1', 'expense', 'Other owner sub');

SET LOCAL ROLE authenticated;

SELECT public.post_transaction(
  'e1984000-0000-4000-8000-0000000000e1', 'expense', '2026-12-15', '400', 'JPY',
  'e1981000-0000-4000-8000-0000000000b1', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-400', 'currency_code', 'JPY'
  )), 'manual', 'A1 history');
SELECT public.post_transaction(
  'e1984000-0000-4000-8000-0000000000e2', 'expense', '2026-12-16', '600', 'JPY',
  'e1981000-0000-4000-8000-0000000000a6', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-600', 'currency_code', 'JPY'
  )), 'manual', 'Parent F history');
SELECT public.post_transaction(
  'e1984000-0000-4000-8000-0000000000e3', 'expense', '2026-12-17', '250', 'JPY',
  'e1981000-0000-4000-8000-0000000000b6', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-250', 'currency_code', 'JPY'
  )), 'manual', 'Rent history');

-- Archiving a parent: archive_category returns the number of active subcategories it archived.
SELECT extensions.is(
  public.archive_category('e1981000-0000-4000-8000-0000000000a1'),
  3,
  'archive_category reports the three active subcategories archived with Parent A'
);
SELECT extensions.ok(
  NOT EXISTS (
    SELECT 1 FROM public.categories
    WHERE user_id = auth.uid() AND parent_id = 'e1981000-0000-4000-8000-0000000000a1' AND archived_at IS NULL
  ),
  'no active subcategory is left under the archived parent'
);
SELECT extensions.ok(
  (SELECT count(DISTINCT archived_at) FROM public.categories
    WHERE parent_id = 'e1981000-0000-4000-8000-0000000000a1') = 1
  AND (SELECT archived_at FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000b1')
    = (SELECT archived_at FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000a1'),
  'the subcategories are archived at the same instant as the parent'
);
-- A direct update (the client grant) takes the same path: the trigger archives the active subcategories.
SELECT extensions.lives_ok(
  $$UPDATE public.categories SET archived_at = now() WHERE id = 'e1981000-0000-4000-8000-0000000000a3'$$,
  'archiving Parent B with a direct update is allowed'
);
SELECT extensions.ok(
  (SELECT archived_at IS NOT NULL FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000b4'),
  'a direct parent archive also archives its subcategory (trigger path)'
);
-- Archiving a subcategory leaves its parent alone.
SELECT extensions.is(
  public.archive_category('e1981000-0000-4000-8000-0000000000b5'),
  0,
  'archiving a subcategory archives nothing else'
);
SELECT extensions.ok(
  (SELECT archived_at IS NULL FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000a4'),
  'archiving a subcategory leaves its parent active'
);
SELECT extensions.throws_ok(
  $$SELECT public.archive_category('e1981000-0000-4000-8000-0000000000a1')$$,
  'P0002', NULL,
  'archiving a category that is already archived is refused'
);
SELECT extensions.throws_ok(
  $$DELETE FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000a4'$$,
  '23503', NULL,
  'a parent with subcategories cannot be deleted, even when the subcategory is archived'
);

-- Move: a subcategory goes to another active top-level category of the same owner and kind.
SELECT extensions.is(
  public.move_subcategory('e1981000-0000-4000-8000-0000000000b6', 'e1981000-0000-4000-8000-0000000000a5'),
  'e1981000-0000-4000-8000-0000000000b6'::uuid,
  'a subcategory moves to a different top-level category and the function returns its id'
);
SELECT extensions.is(
  (SELECT parent_id FROM public.categories WHERE id = 'e1981000-0000-4000-8000-0000000000b6'),
  'e1981000-0000-4000-8000-0000000000a5'::uuid,
  'Rent is now under Parent E'
);
SELECT extensions.is(
  (SELECT category_id FROM public.transactions WHERE idempotency_key = 'e1984000-0000-4000-8000-0000000000e3'),
  'e1981000-0000-4000-8000-0000000000b6'::uuid,
  'a move keeps the transactions of the moved subcategory on it (its history follows)'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000a6', 'e1981000-0000-4000-8000-0000000000a5')$$,
  '23514', NULL,
  'a top-level category cannot be moved (only subcategories move)'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-0000000000b6')$$,
  '23514', NULL,
  'a subcategory cannot move under another subcategory'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-0000000000a5')$$,
  '23514', NULL,
  'a subcategory cannot move to the parent it already has'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-000000000999'::uuid)$$,
  'P0002', NULL,
  'a move to a category that does not exist is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-000000000003')$$,
  '23514', NULL,
  'a subcategory cannot move to a category of the other kind'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-0000000000a6')$$,
  '23514', NULL,
  'a subcategory cannot move to a parent that has transactions of its own'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-0000000000a1')$$,
  '23514', NULL,
  'a subcategory cannot move to an archived parent'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b5', 'e1981000-0000-4000-8000-0000000000a2')$$,
  'P0002', NULL,
  'an archived subcategory cannot be moved'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000c1', 'e1981000-0000-4000-8000-0000000000a2')$$,
  'P0002', NULL,
  'another owner''s subcategory cannot be moved by this owner'
);
-- Name clash: Parent G already has an active subcategory named E1, so E1 cannot come in.
INSERT INTO public.categories (user_id, parent_id, kind, name)
VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000a7', 'expense', 'E1');
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-0000000000a7')$$,
  '23505', NULL,
  'a move that would give a parent two subcategories with the same name is refused'
);
SELECT extensions.lives_ok(
  $$SELECT public.archive_category('e1981000-0000-4000-8000-0000000000a2')$$,
  'a parent with no active subcategories can be archived (Parent D after Rent left)'
);
SELECT extensions.throws_ok(
  $$SELECT public.move_subcategory('e1981000-0000-4000-8000-0000000000b7', 'e1981000-0000-4000-8000-0000000000a2')$$,
  '23514', NULL,
  'a subcategory cannot move to an archived parent (Parent D)'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.move_subcategory(uuid, uuid)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.move_subcategory(uuid, uuid)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('anon', 'public.archive_category(uuid)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.archive_category(uuid)', 'EXECUTE'),
  'archive_category and move_subcategory are callable by authenticated only'
);

SELECT * FROM extensions.finish();
ROLLBACK;
