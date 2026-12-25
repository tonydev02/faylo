BEGIN;

-- Issue #198: two-layer categories (decisions 1, 2, 8, 19 of #194). Additive: a flat category (no parent, no children)
-- stays a valid target for transactions and budgets until the owner runs the setup.
--
-- Structure rules, enforced here so that no client path can break them:
--   * exactly two layers: a category with a parent cannot have children;
--   * a parent with transactions cannot be given children (a transaction-bearing category may become a subcategory);
--   * a transaction cannot be filed under a category that has children: NOT in this slice, see the open question in the
--     pull request (the existing #9 dashboard fixture files transactions under a parent with children);
--   * parent and child share the owner and the kind (the composite foreign key, existing);
--   * names are unique among active siblings: top level = same owner and kind with parent NULL; below a parent = same
--     parent. Names compare after trimming surrounding spaces (the app trims before saving). Archived rows are excluded.
--     Case is significant, as it is today (no case folding exists for categories).

-- Sibling name uniqueness (active rows only). Two partial indexes because a NULL parent_id never equals another NULL.
CREATE UNIQUE INDEX categories_top_level_active_name_key
  ON public.categories (user_id, kind, pg_catalog.btrim(name))
  WHERE parent_id IS NULL AND archived_at IS NULL;
CREATE UNIQUE INDEX categories_subcategory_active_name_key
  ON public.categories (user_id, parent_id, pg_catalog.btrim(name))
  WHERE parent_id IS NOT NULL AND archived_at IS NULL;

-- Depth and the transaction-bearing rule, checked on the row being written. Refusals are SQLSTATE 23514 with the
-- message category_hierarchy_refused and a detail naming the reason.
CREATE FUNCTION private.enforce_category_hierarchy()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_parent_has_parent boolean;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT parent.parent_id IS NOT NULL INTO v_parent_has_parent
  FROM public.categories AS parent
  WHERE parent.user_id = NEW.user_id AND parent.id = NEW.parent_id;
  IF COALESCE(v_parent_has_parent, false) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_hierarchy_refused',
      DETAIL = '{"reason":"parent_is_a_subcategory"}';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.categories AS child
    WHERE child.user_id = NEW.user_id AND child.parent_id = NEW.id
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_hierarchy_refused',
      DETAIL = '{"reason":"subcategory_has_children"}';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.transactions AS transaction_row
    WHERE transaction_row.user_id = NEW.user_id AND transaction_row.category_id = NEW.parent_id
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_hierarchy_refused',
      DETAIL = '{"reason":"parent_has_transactions"}';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_category_hierarchy() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.enforce_category_hierarchy() TO authenticated;

CREATE TRIGGER categories_enforce_hierarchy
BEFORE INSERT OR UPDATE OF parent_id ON public.categories
FOR EACH ROW EXECUTE FUNCTION private.enforce_category_hierarchy();

-- Icon keys (#198 slice 2): the known set grows to the Lucide-based set of the approved Categories mockup (decision 25 of #194).
-- The 19 keys of #129 keep their names and stay valid; the set is the same list as src/lib/categories/icons.ts, which a
-- unit test keeps in step with this check. The name is the mockup's (kebab-case Lucide names, plus the mockup's custom
-- names people, plane, book, trend, which have no Lucide equivalent in the picker).
ALTER TABLE public.categories DROP CONSTRAINT categories_icon_known;
ALTER TABLE public.categories ADD CONSTRAINT categories_icon_known CHECK (
  icon IS NULL OR icon IN (
  'fork', 'cup', 'basket', 'gamepad', 'heart', 'train', 'bolt', 'bag', 'card', 'house',
  'pulse', 'gift', 'dumbbell', 'wallet', 'laptop', 'percent', 'refund', 'briefcase', 'tag', 'activity',
  'apple', 'award', 'baby', 'backpack', 'badge-check', 'bandage', 'banknote', 'bath', 'bed', 'bed-double',
  'beef', 'beer', 'bell', 'bike', 'bone', 'book', 'book-open', 'bookmark', 'bot', 'brain',
  'bus', 'calculator', 'calendar', 'camera', 'car', 'carrot', 'cat', 'chart-pie', 'circle-dollar-sign', 'clock',
  'cloud', 'code', 'coffee', 'coins', 'compass', 'contact', 'cookie', 'credit-card', 'croissant', 'cross',
  'cup-soda', 'dices', 'dog', 'droplet', 'drum', 'egg-fried', 'ellipsis', 'eye', 'film', 'flag',
  'flame', 'flask-conical', 'flower-2', 'footprints', 'fuel', 'gem', 'glasses', 'globe', 'graduation-cap', 'guitar',
  'hammer', 'hand-coins', 'hand-heart', 'handshake', 'headphones', 'heart-handshake', 'heart-pulse', 'hospital', 'hotel', 'ice-cream-cone',
  'key', 'landmark', 'leaf', 'library', 'lightbulb', 'luggage', 'map', 'map-pin', 'monitor', 'moon',
  'mountain', 'music', 'notebook', 'package', 'paintbrush', 'palette', 'palmtree', 'party-popper', 'paw-print', 'pen-tool',
  'pencil', 'people', 'piggy-bank', 'pill', 'pizza', 'plane', 'plug', 'popcorn', 'presentation', 'printer',
  'receipt', 'route', 'salad', 'sandwich', 'scissors', 'server', 'ship', 'shirt', 'shopping-basket', 'shopping-cart',
  'smartphone', 'smile', 'sofa', 'soup', 'sparkles', 'spray-can', 'star', 'stethoscope', 'store', 'sun',
  'syringe', 'tent', 'thermometer', 'ticket', 'train-front', 'tram-front', 'trash-2', 'trend', 'trending-up', 'trophy',
  'truck', 'tv', 'umbrella', 'user', 'user-round', 'utensils-crossed', 'volleyball', 'washing-machine', 'watch', 'wifi',
  'wine', 'zap'
  )
);

-- Tint (#198 slice 2): the colour of a category's tile. Ten keys: the five existing tints and clay, gold, sky, indigo, pink
-- (the approved mockup's palette). NULL means derived, as today at the top level, and "same as the parent" below one.
ALTER TABLE public.categories
  ADD COLUMN tint text,
  ADD CONSTRAINT categories_tint_known CHECK (
    tint IS NULL OR tint IN ('green', 'blue', 'violet', 'teal', 'neutral', 'clay', 'gold', 'sky', 'indigo', 'pink')
  );
GRANT INSERT (tint) ON public.categories TO authenticated;
GRANT UPDATE (tint) ON public.categories TO authenticated;

-- Archiving a parent archives its active subcategories in the same statement, whichever path archives it. The trigger is
-- the one cascade: a direct update of archived_at and archive_category both reach it. An archived subcategory keeps its own
-- archived_at; a subcategory's archive does not touch its parent.
CREATE FUNCTION private.archive_subcategories_with_parent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.parent_id IS NULL AND NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN
    UPDATE public.categories AS child
    SET archived_at = NEW.archived_at
    WHERE child.user_id = NEW.user_id AND child.parent_id = NEW.id AND child.archived_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.archive_subcategories_with_parent() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.archive_subcategories_with_parent() TO authenticated;

CREATE TRIGGER categories_archive_subcategories
AFTER UPDATE OF archived_at ON public.categories
FOR EACH ROW EXECUTE FUNCTION private.archive_subcategories_with_parent();

-- Archives a category (the owner's only) and returns how many active subcategories went with it. Runs as the caller:
-- the client already has UPDATE on archived_at, and RLS limits the rows to the owner.
CREATE FUNCTION public.archive_category(p_category_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_subcategory_count integer;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT count(*)::integer INTO v_subcategory_count
  FROM public.categories AS child
  WHERE child.user_id = v_user_id AND child.parent_id = p_category_id AND child.archived_at IS NULL;

  UPDATE public.categories
  SET archived_at = pg_catalog.now()
  WHERE user_id = v_user_id AND id = p_category_id AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'category not found or already archived' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_subcategory_count;
END;
$$;
REVOKE ALL ON FUNCTION public.archive_category(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_category(uuid) TO authenticated;

-- Moves an active subcategory to another active top-level category of the same owner and kind. Security definer, like
-- the other write RPCs, because the parent column is not granted to the client. Budgets are not rechecked by a move
-- (decision 18: past budgets are not rechecked; the current period's rule question is open in the pull request).
-- Refusals are SQLSTATE 23514 with message category_move_refused and a reason in the detail; a name clash is 23505;
-- a category that is not the owner's, is missing or is archived is P0002.
CREATE FUNCTION public.move_subcategory(p_category_id uuid, p_new_parent_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_category public.categories%ROWTYPE;
  v_target public.categories%ROWTYPE;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_category_id IS NULL OR p_new_parent_id IS NULL THEN
    RAISE EXCEPTION 'subcategory and new parent are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_category FROM public.categories AS category
  WHERE category.user_id = v_user_id AND category.id = p_category_id AND category.archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'category not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_category.parent_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_move_refused', DETAIL = '{"reason":"not_a_subcategory"}';
  END IF;

  SELECT * INTO v_target FROM public.categories AS target
  WHERE target.user_id = v_user_id AND target.id = p_new_parent_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'category not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_target.archived_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_move_refused', DETAIL = '{"reason":"target_archived"}';
  END IF;
  IF v_target.kind <> v_category.kind THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_move_refused', DETAIL = '{"reason":"kind_mismatch"}';
  END IF;
  IF v_target.parent_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_move_refused', DETAIL = '{"reason":"target_is_subcategory"}';
  END IF;
  IF v_target.id = v_category.parent_id THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_move_refused', DETAIL = '{"reason":"same_parent"}';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.transactions AS transaction_row
    WHERE transaction_row.user_id = v_user_id AND transaction_row.category_id = v_target.id
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_move_refused', DETAIL = '{"reason":"parent_has_transactions"}';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.categories AS sibling
    WHERE sibling.user_id = v_user_id AND sibling.parent_id = v_target.id AND sibling.archived_at IS NULL
      AND pg_catalog.btrim(sibling.name) = pg_catalog.btrim(v_category.name)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'category_name_taken';
  END IF;

  UPDATE public.categories
  SET parent_id = v_target.id
  WHERE user_id = v_user_id AND id = p_category_id;
  RETURN p_category_id;
END;
$$;
REVOKE ALL ON FUNCTION public.move_subcategory(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_subcategory(uuid, uuid) TO authenticated;

COMMIT;
