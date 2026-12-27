BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #198 (slice 1): two-layer categories. A subcategory has no children and its parent is top-level; a category
-- that has transactions cannot be given children; sibling names are unique (trimmed, ignoring capitals; archived rows
-- excluded). Flat categories keep working. A transaction under a category with subcategories is refused only once the
-- owner has run the setup: that is asserted in two_layer_rules_test.sql, not here. Synthetic identities and names only,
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

-- Slice 4: budget in effect and the two budget rules (decisions 3, 16, 17 of #194; #198 constraint 7).
-- A parent's budget in effect for a period is its own row, else the sum of its active subcategories' rows.
-- Rule A: a parent's own row is at least the sum of its active subcategories' rows.
-- Rule B: a monthly budget is at least the sum, over top-level categories, of the budget in effect.
-- Both rules are checked at write time for the period written. Past periods follow the same rules. A move is checked
-- against the current period only (two_layer_rules_test.sql).
-- Fixture rows are written as the superuser (ids), budget writes go through the owner's client grants.
-- Returns the refusal as jsonb: {"ok": true} when the statement succeeded, else {code, message, detail}.
CREATE FUNCTION pg_temp.refusal(p_sql text)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
  v_detail text;
  v_code text;
BEGIN
  EXECUTE p_sql;
  RETURN pg_catalog.jsonb_build_object('ok', true);
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL, v_code = RETURNED_SQLSTATE;
  RETURN pg_catalog.jsonb_build_object('code', v_code, 'message', v_message, 'detail', coalesce(nullif(v_detail, ''), '{}')::jsonb);
END;
$$;

RESET ROLE;
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1981000-0000-4000-8000-0000000000d1', auth.uid(), 'expense', 'Budget Food'),
  ('e1981000-0000-4000-8000-0000000000d5', auth.uid(), 'expense', 'Budget Flat'),
  ('e1981000-0000-4000-8000-0000000000d6', auth.uid(), 'expense', 'Budget Travel');
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1981000-0000-4000-8000-0000000000d2', auth.uid(), 'e1981000-0000-4000-8000-0000000000d1', 'expense', 'Budget Groceries'),
  ('e1981000-0000-4000-8000-0000000000d3', auth.uid(), 'e1981000-0000-4000-8000-0000000000d1', 'expense', 'Budget Lunch'),
  ('e1981000-0000-4000-8000-0000000000d4', auth.uid(), 'e1981000-0000-4000-8000-0000000000d1', 'expense', 'Budget Dinner'),
  ('e1981000-0000-4000-8000-0000000000d8', auth.uid(), 'e1981000-0000-4000-8000-0000000000d1', 'expense', 'Budget Archived'),
  ('e1981000-0000-4000-8000-0000000000d7', auth.uid(), 'e1981000-0000-4000-8000-0000000000d6', 'expense', 'Budget Flights');
SET LOCAL ROLE authenticated;

-- Stage 1: rule A (no monthly budget yet). Subcategory budgets with no parent row: the parent's budget in effect is their sum.
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d2', '2026-12-01', 5000)$$)->>'ok', 'true',
  'a subcategory budget is allowed when its parent has no budget of its own');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d3', '2026-12-01', 4000)$$)->>'ok', 'true',
  'a second subcategory budget is allowed');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d1', '2026-12-01', 9000)$$)->>'ok', 'true',
  'a parent own budget equal to its subcategories'' sum is allowed');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 8000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d1' AND month_start = '2026-12-01'$$)->>'message',
  'parent_budget_below_subcategory_budgets',
  'a parent own budget below its subcategories'' sum is refused');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 8000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d1' AND month_start = '2026-12-01'$$)->'detail'->>'minimum_jpy',
  '9000', 'the parent refusal names the subcategory total as the minimum');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d4', '2026-12-01', 1000)$$)->>'message',
  'subcategory_budget_exceeds_parent_budget',
  'a subcategory budget that pushes the subcategories above the parent own budget is refused');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d4', '2026-12-01', 1000)$$)->'detail'->>'other_subcategory_budgets_jpy',
  '9000', 'that refusal names the parent budget and the other subcategories'' sum');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d4', '2026-12-01', 1000)$$)->'detail'->>'parent_budget_jpy',
  '9000', 'the subcategory refusal exposes the parent budget');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 6000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d2' AND month_start = '2026-12-01'$$)->'detail'->>'over_by_jpy',
  '1000', 'an existing subcategory raised past the parent budget is refused, over by the excess');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 4000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d2' AND month_start = '2026-12-01'$$)->>'ok',
  'true', 'lowering a subcategory budget is allowed');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d4', '2026-12-01', 1000)$$)->>'ok',
  'true', 'with Groceries at 4,000 there is room: Dinner at 1,000 is allowed (4,000 + 4,000 + 1,000 = 9,000)');

-- An archived subcategory's budget keeps counting toward its parent for the months it was set in (decision 29, #198 round 3).
-- Food's subcategories sum to 9,000 for December, so an archived Budget Archived row of 2,000 takes the parent over.
UPDATE public.categories SET archived_at = now() WHERE id = 'e1981000-0000-4000-8000-0000000000d8';
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d8', '2026-12-01', 2000)$$)->>'message',
  'subcategory_budget_exceeds_parent_budget', 'a budget row of an archived subcategory counts toward its parent total (decision 29)');

-- Removing the parent's own row: the parent falls back to its subcategories, which is never above the own row.
SELECT extensions.is(pg_temp.refusal($$DELETE FROM public.category_budgets
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d1' AND month_start = '2026-12-01'$$)->>'ok',
  'true', 'the parent own budget can be removed; the parent then shows its subcategories'' sum');

-- Stage 2: rule B. Top-level budgets in effect for December: Food 9,000 (from subcategories), Flat 12,000, Travel 3,000.
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d5', '2026-12-01', 12000);
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d7', '2026-12-01', 3000);
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
  VALUES (auth.uid(), '2026-12-01', 20000)$$)->>'message',
  'monthly_budget_below_category_budgets', 'a monthly budget below the top-level budgets in effect is refused');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
  VALUES (auth.uid(), '2026-12-01', 20000)$$)->'detail'->>'minimum_jpy',
  '24000', 'the monthly refusal names the top-level total in effect (Food 9,000 + Flat 12,000 + Travel 3,000)');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
  VALUES (auth.uid(), '2026-12-01', 24000)$$)->>'ok', 'true', 'a monthly budget equal to the total is allowed');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 4000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d7' AND month_start = '2026-12-01'$$)->>'message',
  'category_budgets_exceed_monthly_budget', 'a subcategory raise that lifts its top-level category over the monthly budget is refused');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 4000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d7' AND month_start = '2026-12-01'$$)->'detail'->>'category_budgets_jpy',
  '25000', 'that refusal names the category total with the new value, and the monthly budget');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 4000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d7' AND month_start = '2026-12-01'$$)->'detail'->>'over_by_jpy',
  '1000', 'and the over-by amount');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d6', '2026-12-01', 500)$$)->>'message',
  'parent_budget_below_subcategory_budgets', 'a parent own budget below its subcategories is refused, even where the monthly total would allow it');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 9000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d2' AND month_start = '2026-12-01'$$)->>'message',
  'category_budgets_exceed_monthly_budget', 'a subcategory raise under a parent with no own row counts toward the monthly rule');
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 9000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d2' AND month_start = '2026-12-01'$$)->'detail'->>'category_budgets_jpy',
  '29000', 'Food becomes 14,000 (+5,000), so the top-level total is 29,000 (Food 14,000 + Flat 12,000 + Travel 3,000)');
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
  VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d1', '2026-12-01', 9000)$$)->>'ok',
  'true', 'a parent own budget equal to its subcategories is allowed when it does not raise the monthly total');

-- A parent own budget counts toward the monthly rule: raising Food to 10,000 takes the total from 24,000 to 25,000.
SELECT extensions.is(pg_temp.refusal($$UPDATE public.category_budgets SET limit_jpy = 10000
  WHERE category_id = 'e1981000-0000-4000-8000-0000000000d1' AND month_start = '2026-12-01'$$)->>'message',
  'category_budgets_exceed_monthly_budget', 'a parent own budget raised past the monthly budget is refused');

-- Monthly can be removed; then no overall rule applies. The rule also holds for an earlier period.
SELECT extensions.is(pg_temp.refusal($$DELETE FROM public.monthly_budgets WHERE period_key = '2026-12-01'$$)->>'ok',
  'true', 'the monthly budget can be removed');
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy)
VALUES (auth.uid(), 'e1981000-0000-4000-8000-0000000000d5', '2026-11-01', 500);
SELECT extensions.is(pg_temp.refusal($$INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
  VALUES (auth.uid(), '2026-11-01', 400)$$)->>'message',
  'monthly_budget_below_category_budgets', 'an earlier period follows the same monthly rule');

-- Slice 5: reads. monthly_category_rollup gives each top-level category and each subcategory its spend for a period (each
-- posted expense counted once; a parent's spend is its subcategories' spend plus any direct spend), and its own budget,
-- budget in effect and source. list_transactions accepts a parent id as its category filter and returns its subcategories.
-- Fixture: Read Food (parent) with Read Lunch, Read Dinner and an archived Read Snacks; Read Flat (flat).
RESET ROLE;
INSERT INTO public.categories (id, user_id, kind, name) VALUES
  ('e1981000-0000-4000-8000-0000000000f2', auth.uid(), 'expense', 'Read Food'),
  ('e1981000-0000-4000-8000-0000000000f3', auth.uid(), 'expense', 'Read Flat');
INSERT INTO public.categories (id, user_id, parent_id, kind, name) VALUES
  ('e1981000-0000-4000-8000-0000000000f4', auth.uid(), 'e1981000-0000-4000-8000-0000000000f2', 'expense', 'Read Lunch'),
  ('e1981000-0000-4000-8000-0000000000f5', auth.uid(), 'e1981000-0000-4000-8000-0000000000f2', 'expense', 'Read Dinner'),
  ('e1981000-0000-4000-8000-0000000000f6', auth.uid(), 'e1981000-0000-4000-8000-0000000000f2', 'expense', 'Read Snacks');
SET LOCAL ROLE authenticated;

SELECT public.post_transaction('e1984000-0000-4000-8000-0000000000f1', 'expense', '2026-12-05', '1000', 'JPY',
  'e1981000-0000-4000-8000-0000000000f4', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-1000', 'currency_code', 'JPY')),
  'manual', 'Read lunch');
SELECT public.post_transaction('e1984000-0000-4000-8000-0000000000f2', 'expense', '2026-12-06', '2500', 'JPY',
  'e1981000-0000-4000-8000-0000000000f5', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-2500', 'currency_code', 'JPY')),
  'manual', 'Read dinner');
SELECT public.post_transaction('e1984000-0000-4000-8000-0000000000f3', 'expense', '2026-12-07', '300', 'JPY',
  'e1981000-0000-4000-8000-0000000000f6', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-300', 'currency_code', 'JPY')),
  'manual', 'Read snacks');
SELECT public.post_transaction('e1984000-0000-4000-8000-0000000000f4', 'expense', '2026-12-08', '700', 'JPY',
  'e1981000-0000-4000-8000-0000000000f3', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-700', 'currency_code', 'JPY')),
  'manual', 'Read flat');
-- Posting does not save a reporting FX snapshot; the app does. For JPY the identity snapshot (rate 1) is what the app saves.
DO $$
DECLARE
  v_transaction record;
BEGIN
  FOR v_transaction IN
    SELECT transaction_row.id, transaction_row.occurred_on
    FROM public.transactions AS transaction_row
    WHERE transaction_row.user_id = auth.uid() AND transaction_row.transaction_kind = 'expense'
      AND transaction_row.currency_code = 'JPY' AND transaction_row.status = 'posted'
  LOOP
    PERFORM public.record_transaction_reporting_fx_snapshot(
      v_transaction.id, pg_catalog.gen_random_uuid(),
      'resolved', 1, 'identity', NULL, v_transaction.occurred_on, NULL, '{}'::jsonb, NULL, '[]'::jsonb, NULL, NULL
    );
  END LOOP;
END;
$$;
UPDATE public.categories SET archived_at = now() WHERE id = 'e1981000-0000-4000-8000-0000000000f6';

INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  (auth.uid(), 'e1981000-0000-4000-8000-0000000000f4', '2026-12-01', 1500),
  (auth.uid(), 'e1981000-0000-4000-8000-0000000000f5', '2026-12-01', 2000),
  (auth.uid(), 'e1981000-0000-4000-8000-0000000000f3', '2026-12-01', 800);

SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  '3800', 'a parent spend is the sum of its subcategories (1,000 + 2,500 + 300 archived)'
);
SELECT extensions.is(
  (SELECT included_transaction_count FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  3::bigint, 'each transaction is counted once in its parent'
);
SELECT extensions.is(
  (SELECT native_totals->0->>'native_total' FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  '3800', 'native totals are kept per currency (all three are JPY)'
);
SELECT extensions.is(
  (SELECT budget_in_effect_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  '3500', 'a parent without its own budget shows the sum of its subcategories'' budgets in effect'
);
SELECT extensions.is(
  (SELECT budget_source FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  'subcategories', 'that budget is marked as coming from the subcategories'
);
SELECT extensions.is(
  (SELECT own_budget_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  NULL::text, 'the parent has no budget row of its own'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Lunch'),
  '1000', 'a subcategory shows its own spend'
);
SELECT extensions.is(
  (SELECT budget_source FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Lunch'),
  'own', 'a subcategory with a row shows its own budget'
);
SELECT extensions.is(
  (SELECT budget_source FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Snacks'),
  NULL::text, 'a subcategory with no row has no budget source'
);
SELECT extensions.ok(
  (SELECT is_archived FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Snacks'),
  'an archived subcategory keeps its spend in the period and is marked archived'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Flat'),
  '700', 'a flat category keeps its own spend and budget'
);
SELECT extensions.is(
  (SELECT budget_in_effect_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Flat'),
  '800', 'a flat category budget is its own budget in effect, from own'
);
SELECT extensions.is(
  (SELECT budget_source FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Flat'),
  'own', 'and the source is own'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Other owner food'),
  0, 'another owner''s categories are not in the rollup'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_category_rollup('2999-01-01')$$,
  '22023', NULL, 'a period more than 12 months ahead is refused, as in the existing monthly report'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_category_rollup('2026-12-15')$$,
  '22023', NULL, 'a period key that is not the first day of a month is refused'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.monthly_category_rollup(date)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.monthly_category_rollup(date)', 'EXECUTE')
  AND NOT (SELECT prosecdef FROM pg_catalog.pg_proc WHERE oid = 'public.monthly_category_rollup(date)'::regprocedure),
  'monthly_category_rollup is security invoker and granted to authenticated only'
);

-- list_transactions: a parent id as the category filter returns its subcategories' transactions, and nothing else.
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.list_transactions(p_category_id => 'e1981000-0000-4000-8000-0000000000f2')),
  3, 'the category filter on a parent returns its three subcategories'' transactions'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.list_transactions(p_category_id => 'e1981000-0000-4000-8000-0000000000f4')),
  1, 'the category filter on one subcategory returns only its transactions'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.list_transactions(p_category_id => 'e1981000-0000-4000-8000-0000000000f3')),
  1, 'the category filter on a flat category is unchanged'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.list_transactions(text, text, text, date, date, uuid, integer, integer, boolean, uuid, uuid)', 'EXECUTE'),
  'list_transactions keeps its grants (anon has none)'
);

-- A posted expense with no saved reporting FX is unresolved: counted apart, kept out of the JPY subtotal.
SELECT public.post_transaction('e1984000-0000-4000-8000-0000000000f5', 'expense', '2026-12-09', '500', 'JPY',
  'e1981000-0000-4000-8000-0000000000f4', 'e1983000-0000-4000-8000-000000000001',
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('account_id', 'e1982000-0000-4000-8000-000000000001', 'amount', '-500', 'currency_code', 'JPY')),
  'manual', 'Read unresolved');
SELECT extensions.is(
  (SELECT unresolved_transaction_count FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Lunch'),
  1::bigint, 'an expense with no saved FX snapshot is counted as unresolved'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  '3800', 'the unresolved expense is kept out of the resolved JPY subtotal of its parent'
);
SELECT extensions.is(
  (SELECT included_transaction_count FROM public.monthly_category_rollup('2026-12-01') WHERE category_name = 'Read Food'),
  4::bigint, 'the unresolved expense is still an included transaction of its parent'
);

SELECT * FROM extensions.finish();
ROLLBACK;
