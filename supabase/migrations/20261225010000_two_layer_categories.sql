BEGIN;

-- Issue #198: two-layer categories (decisions 1, 2, 8, 19 of #194). Additive: a flat category (no parent, no children)
-- stays a valid target for transactions and budgets until the owner runs the setup.
--
-- Structure rules, enforced here so that no client path can break them:
--   * exactly two layers: a category with a parent cannot have children;
--   * a parent with transactions cannot be given children (a transaction-bearing category may become a subcategory);
--   * a transaction cannot be filed under a category with active subcategories, once the owner has run the setup (a
--     category_setups row exists). Owners who have not run it are unaffected: the #9 dashboard fixture files transactions
--     under a parent with children;
--   * parent and child share the owner and the kind (the composite foreign key, existing);
--   * names are unique among active siblings: top level = same owner and kind with parent NULL; below a parent = same
--     parent. Names compare ignoring capitals and surrounding spaces (decision 27 of #194); the stored name keeps the case
--     typed. Archived rows are excluded.
--   * a subcategory's budget counts toward its parent and the monthly budget; an archived category's budget row is handled
--     as the rules in the budget section say (see the open question in the pull request).
--   * locking: the parent row is locked FOR UPDATE by a subcategory insert, a move and the archive cascade; a transaction
--     filed under a category locks it FOR KEY SHARE. The two conflict, so the checks cannot race each other.

-- Refuses to apply over existing data that the name rule below would reject: an owner with two active siblings whose names
-- match ignoring capitals and surrounding spaces. Nothing is renamed. The message carries only the number of clashing
-- groups; the check query is in the pull request, so it can be run on the live database before applying.
DO $$
DECLARE
  v_clashes bigint;
BEGIN
  SELECT (
    SELECT count(*) FROM (
      SELECT 1 FROM public.categories
      WHERE archived_at IS NULL AND parent_id IS NULL
      GROUP BY user_id, kind, pg_catalog.lower(pg_catalog.btrim(name))
      HAVING count(*) > 1
    ) AS top_clash
  ) + (
    SELECT count(*) FROM (
      SELECT 1 FROM public.categories
      WHERE archived_at IS NULL AND parent_id IS NOT NULL
      GROUP BY user_id, parent_id, pg_catalog.lower(pg_catalog.btrim(name))
      HAVING count(*) > 1
    ) AS sub_clash
  ) INTO v_clashes;
  IF v_clashes > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '23505',
      MESSAGE = format('%s groups of active sibling categories share a name ignoring capitals and spaces; rename them and apply again. No name was changed.', v_clashes);
  END IF;
END;
$$;

-- Sibling name uniqueness (active rows only), ignoring capitals and surrounding spaces. Two partial indexes because a NULL
-- parent_id never equals another NULL.
CREATE UNIQUE INDEX categories_top_level_active_name_key
  ON public.categories (user_id, kind, pg_catalog.lower(pg_catalog.btrim(name)))
  WHERE parent_id IS NULL AND archived_at IS NULL;
CREATE UNIQUE INDEX categories_subcategory_active_name_key
  ON public.categories (user_id, parent_id, pg_catalog.lower(pg_catalog.btrim(name)))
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
  v_parent_archived boolean;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- The parent is locked FOR UPDATE: this serialises with an archive of the parent (a row update, which the archive
  -- cascade makes), with a move under it, and with a transaction filed under it (which takes FOR KEY SHARE).
  SELECT parent.parent_id IS NOT NULL, parent.archived_at IS NOT NULL
  INTO v_parent_has_parent, v_parent_archived
  FROM public.categories AS parent
  WHERE parent.user_id = NEW.user_id AND parent.id = NEW.parent_id
  FOR UPDATE;
  IF COALESCE(v_parent_has_parent, false) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_hierarchy_refused',
      DETAIL = '{"reason":"parent_is_a_subcategory"}';
  END IF;
  IF COALESCE(v_parent_archived, false) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_hierarchy_refused',
      DETAIL = '{"reason":"parent_archived"}';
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

-- A transaction may not be filed under a category that has active subcategories, once the owner has run the setup
-- (a category_setups row exists). Owners who have not run it are unaffected. The category row is locked FOR KEY SHARE on
-- every write, which conflicts with the FOR UPDATE of a subcategory insert, so the two checks cannot race each other.
CREATE FUNCTION private.enforce_transaction_category_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.categories AS category
  WHERE category.user_id = NEW.user_id AND category.id = NEW.category_id
  FOR KEY SHARE;
  IF EXISTS (SELECT 1 FROM public.category_setups AS setup WHERE setup.user_id = NEW.user_id)
     AND EXISTS (
       SELECT 1 FROM public.categories AS child
       WHERE child.user_id = NEW.user_id AND child.parent_id = NEW.category_id AND child.archived_at IS NULL
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'transaction_category_refused',
      DETAIL = '{"reason":"category_has_subcategories"}';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_transaction_category_rules() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER transactions_enforce_category_rules
BEFORE INSERT OR UPDATE OF category_id ON public.transactions
FOR EACH ROW EXECUTE FUNCTION private.enforce_transaction_category_rules();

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

-- Restoring a category (archived_at back to NULL, by the client grant) re-checks the budget rules for the current period,
-- under that period's lock, and is refused if it breaks one. Skipped during the setup, which checks its own totals.
CREATE FUNCTION private.enforce_restored_category_budget_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period date;
BEGIN
  IF pg_catalog.current_setting('faylo.category_setup_owner', true) = NEW.user_id::text THEN
    RETURN NULL;
  END IF;
  v_period := private.current_budget_period(NEW.user_id);
  PERFORM private.lock_monthly_budget_period(NEW.user_id, v_period);
  PERFORM private.assert_category_budget_rules(NEW.user_id, v_period);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_restored_category_budget_rules() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER categories_enforce_restored_budget_rules
AFTER UPDATE OF archived_at ON public.categories
FOR EACH ROW WHEN (OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL)
EXECUTE FUNCTION private.enforce_restored_category_budget_rules();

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
-- the other write RPCs, because the parent column is not granted to the client. A move that would break a budget rule in
-- the current period is refused with the budget refusal (decision 26): parent_budget_below_subcategory_budgets or
-- category_budgets_exceed_monthly_budget, with the amounts in the detail. Refusals are SQLSTATE 23514 with message
-- category_move_refused and a reason in the detail; a name clash is 23505; a category that is not the owner's, is missing
-- or is archived is P0002.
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
  v_period date;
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
  WHERE target.user_id = v_user_id AND target.id = p_new_parent_id
  FOR UPDATE;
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
      AND pg_catalog.lower(pg_catalog.btrim(sibling.name)) = pg_catalog.lower(pg_catalog.btrim(v_category.name))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'category_name_taken';
  END IF;

  -- Decision 26: the current period must still satisfy the budget rules after the move; a past period is not checked
  -- (decision 18). The lock is the one the budget triggers take, taken before the check.
  v_period := private.current_budget_period(v_user_id);
  PERFORM private.lock_monthly_budget_period(v_user_id, v_period);
  UPDATE public.categories
  SET parent_id = v_target.id
  WHERE user_id = v_user_id AND id = p_category_id;
  PERFORM private.assert_category_budget_rules(v_user_id, v_period);
  RETURN p_category_id;
END;
$$;
REVOKE ALL ON FUNCTION public.move_subcategory(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_subcategory(uuid, uuid) TO authenticated;

-- Budget in effect (#198 slice 4). A parent's budget in effect for a period is its own row, else the sum of its active
-- subcategories' rows for that period (NULL when neither). Archived subcategories are not counted (coordinator decision,
-- round 2 of the PR review; the archived-row rule is an open question in the pull request).
CREATE FUNCTION private.subcategory_budget_total(p_user_id uuid, p_parent_id uuid, p_period_key date)
RETURNS numeric
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT pg_catalog.sum(budget.limit_jpy)
  FROM public.categories AS child
  JOIN public.category_budgets AS budget
    ON budget.user_id = child.user_id AND budget.category_id = child.id AND budget.month_start = p_period_key
  WHERE child.user_id = p_user_id AND child.parent_id = p_parent_id AND child.archived_at IS NULL;
$$;
REVOKE ALL ON FUNCTION private.subcategory_budget_total(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- The sum, over top-level categories (archived ones too, as today), of the budget in effect for one period.
CREATE FUNCTION private.top_level_budget_in_effect_total(p_user_id uuid, p_period_key date)
RETURNS numeric
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT COALESCE(pg_catalog.sum(COALESCE(own.limit_jpy, private.subcategory_budget_total(p_user_id, top.id, p_period_key))), 0)
  FROM public.categories AS top
  LEFT JOIN public.category_budgets AS own
    ON own.user_id = top.user_id AND own.category_id = top.id AND own.month_start = p_period_key
  WHERE top.user_id = p_user_id AND top.parent_id IS NULL;
$$;
REVOKE ALL ON FUNCTION private.top_level_budget_in_effect_total(uuid, date) FROM PUBLIC, anon, authenticated;

-- The owner's current budget period: the calendar month of the period the owner is in (the period resolver's key), in
-- the owner's timezone. Used by the move and restore checks; not callable by clients.
CREATE FUNCTION private.current_budget_period(p_user_id uuid)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.reporting_period_key_for_date(
    p_user_id,
    (pg_catalog.statement_timestamp() AT TIME ZONE COALESCE(
      (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = p_user_id),
      'Asia/Tokyo'
    ))::date
  );
$$;
REVOKE ALL ON FUNCTION private.current_budget_period(uuid) FROM PUBLIC, anon, authenticated;

-- All the budget rules for one period, checked over the whole period (used by the move and the restore). It raises the
-- same refusals as the row triggers: the first parent whose own row is below its active subcategories, then the monthly
-- budget against the top-level total in effect. Archived subcategories are not counted (as in subcategory_budget_total).
CREATE FUNCTION private.assert_category_budget_rules(p_user_id uuid, p_period_key date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parent record;
  v_monthly_limit numeric;
  v_in_effect_total numeric;
BEGIN
  SELECT budget.limit_jpy AS parent_budget_jpy,
         private.subcategory_budget_total(p_user_id, budget.category_id, p_period_key) AS subcategory_total_jpy
  INTO v_parent
  FROM public.category_budgets AS budget
  WHERE budget.user_id = p_user_id AND budget.month_start = p_period_key
    AND private.subcategory_budget_total(p_user_id, budget.category_id, p_period_key) > budget.limit_jpy
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'parent_budget_below_subcategory_budgets',
      DETAIL = pg_catalog.jsonb_build_object(
        'minimum_jpy', v_parent.subcategory_total_jpy::bigint,
        'subcategory_budgets_jpy', v_parent.subcategory_total_jpy::bigint,
        'parent_budget_jpy', v_parent.parent_budget_jpy::bigint
      )::text;
  END IF;

  SELECT monthly.limit_jpy INTO v_monthly_limit
  FROM public.monthly_budgets AS monthly
  WHERE monthly.user_id = p_user_id AND monthly.period_key = p_period_key;
  IF FOUND THEN
    v_in_effect_total := private.top_level_budget_in_effect_total(p_user_id, p_period_key);
    IF v_in_effect_total > v_monthly_limit THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'category_budgets_exceed_monthly_budget',
        DETAIL = pg_catalog.jsonb_build_object(
          'over_by_jpy', (v_in_effect_total - v_monthly_limit)::bigint,
          'monthly_budget_jpy', v_monthly_limit::bigint,
          'category_budgets_jpy', v_in_effect_total::bigint
        )::text;
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_category_budget_rules(uuid, date) FROM PUBLIC, anon, authenticated;

-- Replaces the flat rules of #145 with the two-layer rules. Triggers are AFTER triggers: the rules read the rows as they
-- will be after the statement, and the upsert on (owner, month, category) needs no special case. Each check takes the
-- period's advisory lock first, as before. Refusals stay SQLSTATE 23514; the monthly messages and details are unchanged.
DROP TRIGGER monthly_budgets_enforce_category_floor ON public.monthly_budgets;
DROP TRIGGER category_budgets_enforce_monthly_ceiling ON public.category_budgets;
DROP FUNCTION private.enforce_category_budgets_within_monthly();

-- A monthly budget is at least the top-level budgets in effect for its period.
CREATE OR REPLACE FUNCTION private.enforce_monthly_budget_floor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_in_effect_total numeric;
BEGIN
  PERFORM private.lock_monthly_budget_period(NEW.user_id, NEW.period_key);
  v_in_effect_total := private.top_level_budget_in_effect_total(NEW.user_id, NEW.period_key);
  IF NEW.limit_jpy < v_in_effect_total THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'monthly_budget_below_category_budgets',
      DETAIL = pg_catalog.jsonb_build_object('minimum_jpy', v_in_effect_total::bigint)::text;
  END IF;
  RETURN NULL;
END;
$$;

-- A category budget row is checked against its parent (rule A, both directions) and against the monthly budget (rule B).
CREATE FUNCTION private.enforce_category_budget_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parent_id uuid;
  v_category_archived boolean;
  v_parent_own_limit numeric;
  v_subcategory_total numeric;
  v_monthly_limit numeric;
  v_in_effect_total numeric;
BEGIN
  PERFORM private.lock_monthly_budget_period(NEW.user_id, NEW.month_start);

  SELECT category.parent_id, category.archived_at IS NOT NULL
  INTO v_parent_id, v_category_archived
  FROM public.categories AS category
  WHERE category.user_id = NEW.user_id AND category.id = NEW.category_id;

  -- Rule A, subcategory side: the parent's own row, when there is one, covers its active subcategories.
  IF v_parent_id IS NOT NULL AND NOT v_category_archived THEN
    SELECT budget.limit_jpy INTO v_parent_own_limit
    FROM public.category_budgets AS budget
    WHERE budget.user_id = NEW.user_id AND budget.category_id = v_parent_id AND budget.month_start = NEW.month_start;
    v_subcategory_total := private.subcategory_budget_total(NEW.user_id, v_parent_id, NEW.month_start);
    IF FOUND AND v_subcategory_total > v_parent_own_limit THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'subcategory_budget_exceeds_parent_budget',
        DETAIL = pg_catalog.jsonb_build_object(
          'parent_budget_jpy', v_parent_own_limit::bigint,
          'other_subcategory_budgets_jpy', (v_subcategory_total - NEW.limit_jpy)::bigint,
          'subcategory_budget_jpy', NEW.limit_jpy::bigint,
          'over_by_jpy', (v_subcategory_total - v_parent_own_limit)::bigint
        )::text;
    END IF;
  END IF;

  -- Rule A, parent side: when this row is a parent's own budget, it covers the parent's active subcategories.
  v_subcategory_total := private.subcategory_budget_total(NEW.user_id, NEW.category_id, NEW.month_start);
  IF v_subcategory_total IS NOT NULL AND v_subcategory_total > NEW.limit_jpy THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'parent_budget_below_subcategory_budgets',
      DETAIL = pg_catalog.jsonb_build_object(
        'minimum_jpy', v_subcategory_total::bigint,
        'subcategory_budgets_jpy', v_subcategory_total::bigint,
        'parent_budget_jpy', NEW.limit_jpy::bigint
      )::text;
  END IF;

  -- Rule B: the top-level total in effect may not exceed the monthly budget, when one is set.
  SELECT monthly.limit_jpy INTO v_monthly_limit
  FROM public.monthly_budgets AS monthly
  WHERE monthly.user_id = NEW.user_id AND monthly.period_key = NEW.month_start;
  IF FOUND THEN
    v_in_effect_total := private.top_level_budget_in_effect_total(NEW.user_id, NEW.month_start);
    IF v_in_effect_total > v_monthly_limit THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'category_budgets_exceed_monthly_budget',
        DETAIL = pg_catalog.jsonb_build_object(
          'over_by_jpy', (v_in_effect_total - v_monthly_limit)::bigint,
          'monthly_budget_jpy', v_monthly_limit::bigint,
          'category_budgets_jpy', v_in_effect_total::bigint
        )::text;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_category_budget_rules() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER monthly_budgets_enforce_category_floor
AFTER INSERT OR UPDATE ON public.monthly_budgets
FOR EACH ROW EXECUTE FUNCTION private.enforce_monthly_budget_floor();

CREATE TRIGGER category_budgets_enforce_rules
AFTER INSERT OR UPDATE ON public.category_budgets
FOR EACH ROW EXECUTE FUNCTION private.enforce_category_budget_rules();

-- Reads (#198 slice 5). The parent filter: list_transactions with a parent id also returns its subcategories' transactions.
-- Recreated with the same signature, security mode and grants as #134 (20261225000000); only the category predicate changes.
DROP FUNCTION public.list_transactions(text, text, text, date, date, uuid, integer, integer, boolean, uuid, uuid);
-- #198 slice 5: a parent id as the category filter also matches its subcategories (signature and grants unchanged).
CREATE FUNCTION public.list_transactions(
  p_search text DEFAULT NULL,
  p_kind text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_occurred_from date DEFAULT NULL,
  p_occurred_through date DEFAULT NULL,
  p_transaction_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_missing_jpy_conversion boolean DEFAULT false,
  p_category_id uuid DEFAULT NULL,
  p_account_id uuid DEFAULT NULL
)
RETURNS TABLE (
  transaction_id uuid,
  transaction_kind text,
  occurred_at timestamptz,
  occurred_on date,
  amount text,
  currency_code text,
  category_id uuid,
  category_name text,
  payment_method_id uuid,
  payment_method_name text,
  payment_method_kind text,
  funding_account_id uuid,
  funding_account_name text,
  funding_status text,
  status text,
  merchant text,
  note text,
  void_reason text,
  voided_at timestamptz,
  created_at timestamptz,
  corrected_from_transaction_id uuid,
  corrected_by_transaction_id uuid,
  correction_reason text,
  total_count bigint,
  source text,
  adjustment_reason text,
  voided_by uuid,
  account_movements jsonb,
  reporting_fx jsonb,
  reporting_fx_history jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 OR p_offset IS NULL OR p_offset < 0 OR p_offset > 1000000
     OR (p_kind IS NOT NULL AND p_kind NOT IN ('income', 'expense', 'card_settlement', 'transfer', 'balance_adjustment'))
     OR (p_status IS NOT NULL AND p_status NOT IN ('posted', 'voided'))
     OR (p_occurred_from IS NOT NULL AND p_occurred_through IS NOT NULL AND p_occurred_from > p_occurred_through) THEN
    RAISE EXCEPTION 'invalid transaction list filter or pagination'
      USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH filtered AS (
    SELECT transaction_row.*,
           category.name AS category_name,
           method.name AS payment_method_name,
           method.method_kind::text AS payment_method_kind,
           funding.account_id AS funding_account_id,
           funding.name AS funding_account_name,
           original_link.original_transaction_id AS corrected_from_transaction_id,
           replacement_link.replacement_transaction_id AS corrected_by_transaction_id,
           COALESCE(original_link.reason, replacement_link.reason) AS correction_reason
    FROM public.transactions AS transaction_row
    LEFT JOIN public.categories AS category
      ON category.user_id = transaction_row.user_id AND category.id = transaction_row.category_id
    LEFT JOIN public.payment_methods AS method
      ON method.user_id = transaction_row.user_id AND method.id = transaction_row.payment_method_id
    LEFT JOIN LATERAL (
      SELECT entry.account_id, account.name
      FROM public.account_entries AS entry
      JOIN public.accounts AS account ON account.user_id = entry.user_id AND account.id = entry.account_id
      WHERE entry.user_id = transaction_row.user_id AND entry.transaction_id = transaction_row.id
      ORDER BY CASE WHEN entry.amount < 0 THEN 0 ELSE 1 END, entry.recorded_at, entry.id
      LIMIT 1
    ) AS funding ON true
    LEFT JOIN public.transaction_corrections AS original_link
      ON original_link.user_id = transaction_row.user_id
     AND original_link.replacement_transaction_id = transaction_row.id
    LEFT JOIN public.transaction_corrections AS replacement_link
      ON replacement_link.user_id = transaction_row.user_id
     AND replacement_link.original_transaction_id = transaction_row.id
    WHERE transaction_row.user_id = v_user_id
      AND transaction_row.transaction_kind IN ('income', 'expense', 'card_settlement', 'transfer', 'balance_adjustment')
      AND (p_kind IS NULL OR transaction_row.transaction_kind::text = p_kind)
      AND (p_status IS NULL OR transaction_row.status::text = p_status)
      AND (p_occurred_from IS NULL OR transaction_row.occurred_on >= p_occurred_from)
      AND (p_occurred_through IS NULL OR transaction_row.occurred_on <= p_occurred_through)
      AND (p_transaction_id IS NULL OR transaction_row.id = p_transaction_id)
      AND (p_category_id IS NULL OR transaction_row.category_id = p_category_id OR transaction_row.category_id IN (
        SELECT subcategory.id FROM public.categories AS subcategory
        WHERE subcategory.user_id = v_user_id AND subcategory.parent_id = p_category_id
      ))
      -- An account matches a transaction that has an entry on it: both sides of a transfer, the funding account of a
      -- settlement, an income or expense paid from it. A credit-card expense has no account entry, so it never matches.
      AND (p_account_id IS NULL OR EXISTS (
        SELECT 1
        FROM public.account_entries AS account_filter_entry
        WHERE account_filter_entry.user_id = transaction_row.user_id
          AND account_filter_entry.transaction_id = transaction_row.id
          AND account_filter_entry.account_id = p_account_id
      ))
      AND (NOT p_missing_jpy_conversion OR transaction_row.id IN (
        SELECT reportable.transaction_id
        FROM private.monthly_reporting_transactions(
          COALESCE(p_occurred_from, '-infinity'::date),
          COALESCE(p_occurred_through + 1, 'infinity'::date),
          pg_catalog.statement_timestamp()
        ) AS reportable
        WHERE reportable.fx_status IS DISTINCT FROM 'resolved'
      ))
      AND (p_search IS NULL OR pg_catalog.length(pg_catalog.btrim(p_search)) = 0
        OR pg_catalog.strpos(pg_catalog.lower(COALESCE(transaction_row.merchant, '')), pg_catalog.lower(p_search)) > 0
        OR pg_catalog.strpos(pg_catalog.lower(COALESCE(transaction_row.note, '')), pg_catalog.lower(p_search)) > 0
        OR pg_catalog.strpos(pg_catalog.lower(COALESCE(category.name, '')), pg_catalog.lower(p_search)) > 0
        OR pg_catalog.strpos(pg_catalog.lower(COALESCE(method.name, '')), pg_catalog.lower(p_search)) > 0
        OR pg_catalog.strpos(pg_catalog.lower(COALESCE(transaction_row.adjustment_reason, '')), pg_catalog.lower(p_search)) > 0
        OR pg_catalog.strpos(pg_catalog.lower(COALESCE(transaction_row.void_reason, '')), pg_catalog.lower(p_search)) > 0
        OR EXISTS (
          SELECT 1
          FROM public.account_entries AS search_entry
          JOIN public.accounts AS search_account
            ON search_account.user_id = search_entry.user_id AND search_account.id = search_entry.account_id
          WHERE search_entry.user_id = transaction_row.user_id
            AND search_entry.transaction_id = transaction_row.id
            AND pg_catalog.strpos(pg_catalog.lower(search_account.name), pg_catalog.lower(p_search)) > 0
        ))
  )
  SELECT filtered.id, filtered.transaction_kind::text, filtered.occurred_at, filtered.occurred_on,
         filtered.amount::text, filtered.currency_code, filtered.category_id, filtered.category_name,
         filtered.payment_method_id, filtered.payment_method_name, filtered.payment_method_kind,
         filtered.funding_account_id, filtered.funding_account_name, funding_status.funding_status,
         filtered.status::text, filtered.merchant, filtered.note, filtered.void_reason, filtered.voided_at,
         filtered.created_at, filtered.corrected_from_transaction_id, filtered.corrected_by_transaction_id,
         filtered.correction_reason, pg_catalog.count(*) OVER (), filtered.source::text,
         filtered.adjustment_reason, filtered.voided_by,
         COALESCE(movements.account_movements, '[]'::jsonb),
         current_fx.reporting_fx,
         COALESCE(history.reporting_fx_history, '[]'::jsonb)
  FROM filtered
  LEFT JOIN LATERAL (
    SELECT CASE WHEN filtered.transaction_kind IN ('card_settlement', 'transfer', 'balance_adjustment') THEN 'funded'
                WHEN filtered.payment_method_id IS NULL THEN 'unassigned'
                WHEN filtered.payment_method_kind = 'credit_card' THEN 'credit_card'
                ELSE 'funded' END AS funding_status
  ) AS funding_status ON true
  LEFT JOIN LATERAL (
    SELECT pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'account_id', movement.account_id,
        'account_name', movement_account.name,
        'amount', movement.amount::text,
        'currency_code', movement.currency_code,
        'recorded_at', movement.recorded_at
      ) ORDER BY CASE WHEN movement.amount < 0 THEN 0 ELSE 1 END, movement.recorded_at, movement.id
    ) AS account_movements
    FROM public.account_entries AS movement
    JOIN public.accounts AS movement_account
      ON movement_account.user_id = movement.user_id AND movement_account.id = movement.account_id
    WHERE movement.user_id = filtered.user_id AND movement.transaction_id = filtered.id
  ) AS movements ON true
  LEFT JOIN LATERAL (
    SELECT pg_catalog.jsonb_build_object(
      'id', snapshot.id,
      'revision', snapshot.revision,
      'status', snapshot.status,
      'rate_to_jpy', snapshot.rate_to_jpy::text,
      'converted_amount_jpy', snapshot.converted_amount_jpy::text,
      'source_kind', snapshot.source_kind,
      'provider_code', snapshot.provider_code,
      'provider_metadata', snapshot.provider_metadata,
      'requested_on', snapshot.requested_on,
      'rate_effective_on', snapshot.rate_effective_on,
      'fetched_at', snapshot.fetched_at,
      'override_note', snapshot.override_note,
      'resolution_reason', snapshot.resolution_reason,
      'created_at', snapshot.created_at
    ) AS reporting_fx
    FROM public.transaction_reporting_fx_snapshots AS snapshot
    WHERE snapshot.user_id = filtered.user_id AND snapshot.transaction_id = filtered.id
    ORDER BY snapshot.revision DESC
    LIMIT 1
  ) AS current_fx ON true
  LEFT JOIN LATERAL (
    SELECT pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', snapshot.id,
        'revision', snapshot.revision,
        'status', snapshot.status,
        'rate_to_jpy', snapshot.rate_to_jpy::text,
        'converted_amount_jpy', snapshot.converted_amount_jpy::text,
        'source_kind', snapshot.source_kind,
        'provider_code', snapshot.provider_code,
        'provider_metadata', snapshot.provider_metadata,
        'requested_on', snapshot.requested_on,
        'rate_effective_on', snapshot.rate_effective_on,
        'fetched_at', snapshot.fetched_at,
        'override_note', snapshot.override_note,
        'resolution_reason', snapshot.resolution_reason,
        'created_at', snapshot.created_at
      ) ORDER BY snapshot.revision DESC
    ) AS reporting_fx_history
    FROM public.transaction_reporting_fx_snapshots AS snapshot
    WHERE snapshot.user_id = filtered.user_id AND snapshot.transaction_id = filtered.id
  ) AS history ON true
  ORDER BY filtered.occurred_on DESC, filtered.occurred_at DESC, filtered.created_at DESC, filtered.id DESC
  LIMIT p_limit OFFSET p_offset;
END;
$$;
REVOKE ALL ON FUNCTION public.list_transactions(text, text, text, date, date, uuid, integer, integer, boolean, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_transactions(text, text, text, date, date, uuid, integer, integer, boolean, uuid, uuid)
  TO authenticated;

NOTIFY pgrst, 'reload schema';

-- One row per category that has posted expense in the period or a budget row for it, plus the top-level category above
-- any such subcategory. Spend uses the same base as monthly_category_spending (private.monthly_reporting_transactions:
-- posted expenses, stored latest FX snapshot). A top-level row's spend is its own direct spend plus its subcategories'
-- spend, each transaction counted once. Budgets: own row, and for a top-level category its budget in effect (own row, else
-- the active subcategories' sum; budget_source says which). native_totals is one object per currency; JPY fields follow
-- the existing rule (resolved subtotal only, counts of unresolved kept apart). Archived rows keep their history.
CREATE FUNCTION public.monthly_category_rollup(p_month_start date)
RETURNS TABLE (
  category_id uuid,
  parent_category_id uuid,
  category_name text,
  parent_category_name text,
  is_archived boolean,
  native_totals jsonb,
  included_transaction_count bigint,
  resolved_total_jpy text,
  resolved_transaction_count bigint,
  unresolved_transaction_count bigint,
  own_budget_jpy text,
  budget_in_effect_jpy text,
  budget_source text,
  as_of timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_timezone text;
  v_as_of timestamptz := pg_catalog.statement_timestamp();
  v_current_month date;
  v_period_start date;
  v_period_end date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_month_start IS NULL OR NOT private.is_period_key(p_month_start) THEN
    RAISE EXCEPTION 'month start must be the first calendar day' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_month := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);
  IF p_month_start > v_current_month THEN
    RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
  END IF;
  SELECT resolved.start_on, resolved.end_on
  INTO v_period_start, v_period_end
  FROM private.resolve_reporting_period(v_user_id, p_month_start) AS resolved;

  RETURN QUERY
  WITH included AS (
    SELECT reportable.category_id, reportable.currency_code, reportable.amount,
           reportable.fx_status, reportable.converted_amount_jpy
    FROM private.monthly_reporting_transactions(v_period_start, v_period_end + 1, v_as_of) AS reportable
    WHERE reportable.transaction_kind = 'expense'
  ),
  -- Each transaction lands on its own category, and once more on its parent when it has one. A parent with direct spend
  -- (legacy data) keeps that spend on its own row only.
  rolled AS (
    SELECT included.category_id AS node_id, included.currency_code, included.amount,
           included.fx_status, included.converted_amount_jpy
    FROM included
    UNION ALL
    SELECT node.parent_id, included.currency_code, included.amount,
           included.fx_status, included.converted_amount_jpy
    FROM included
    JOIN public.categories AS node
      ON node.user_id = v_user_id AND node.id = included.category_id AND node.parent_id IS NOT NULL
  ),
  native AS (
    SELECT grouped.node_id,
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'currency_code', grouped.currency_code,
               'native_total', grouped.native_total,
               'transaction_count', grouped.transaction_count
             ) ORDER BY grouped.currency_code
           ) AS native_totals
    FROM (
      SELECT rolled.node_id, rolled.currency_code,
             pg_catalog.sum(rolled.amount)::text AS native_total,
             pg_catalog.count(*) AS transaction_count
      FROM rolled
      GROUP BY rolled.node_id, rolled.currency_code
    ) AS grouped
    GROUP BY grouped.node_id
  ),
  sub_budgets AS (
    SELECT child.parent_id AS parent_id,
           pg_catalog.sum(budget.limit_jpy) AS total
    FROM public.categories AS child
    JOIN public.category_budgets AS budget
      ON budget.user_id = child.user_id AND budget.category_id = child.id AND budget.month_start = p_month_start
    WHERE child.user_id = v_user_id AND child.parent_id IS NOT NULL AND child.archived_at IS NULL
    GROUP BY child.parent_id
  ),
  reporting AS (
    SELECT rolled.node_id,
           pg_catalog.sum(rolled.converted_amount_jpy) FILTER (WHERE rolled.fx_status = 'resolved') AS resolved_total_jpy,
           pg_catalog.count(*) FILTER (WHERE rolled.fx_status = 'resolved') AS resolved_transaction_count,
           pg_catalog.count(*) FILTER (WHERE rolled.fx_status IS DISTINCT FROM 'resolved') AS unresolved_transaction_count,
           pg_catalog.count(*) AS included_transaction_count
    FROM rolled
    GROUP BY rolled.node_id
  ),
  candidates AS (
    SELECT native.node_id AS category_id FROM native
    UNION
    SELECT budget.category_id FROM public.category_budgets AS budget
    WHERE budget.user_id = v_user_id AND budget.month_start = p_month_start
  ),
  qualifying AS (
    SELECT candidate.category_id FROM candidates AS candidate
    UNION
    SELECT node.parent_id FROM candidates AS candidate
    JOIN public.categories AS node ON node.user_id = v_user_id AND node.id = candidate.category_id
    WHERE node.parent_id IS NOT NULL
  )
  SELECT category.id,
         category.parent_id,
         category.name,
         parent.name,
         category.archived_at IS NOT NULL,
         COALESCE(native.native_totals, '[]'::jsonb),
         COALESCE(reporting.included_transaction_count, 0::bigint),
         CASE WHEN reporting.resolved_transaction_count > 0 THEN reporting.resolved_total_jpy::text END,
         COALESCE(reporting.resolved_transaction_count, 0::bigint),
         COALESCE(reporting.unresolved_transaction_count, 0::bigint),
         own.limit_jpy::text,
         CASE
           WHEN category.parent_id IS NOT NULL THEN own.limit_jpy::text
           WHEN own.limit_jpy IS NOT NULL THEN own.limit_jpy::text
           ELSE sub_budget.total::text
         END,
         CASE
           WHEN own.limit_jpy IS NOT NULL THEN 'own'
           WHEN category.parent_id IS NULL AND sub_budget.total IS NOT NULL THEN 'subcategories'
         END,
         v_as_of
  FROM qualifying
  JOIN public.categories AS category ON category.user_id = v_user_id AND category.id = qualifying.category_id
  LEFT JOIN public.categories AS parent ON parent.user_id = v_user_id AND parent.id = category.parent_id
  LEFT JOIN native ON native.node_id = category.id
  LEFT JOIN reporting ON reporting.node_id = category.id
  LEFT JOIN sub_budgets AS sub_budget ON sub_budget.parent_id = category.id
  LEFT JOIN public.category_budgets AS own
    ON own.user_id = v_user_id AND own.category_id = category.id AND own.month_start = p_month_start
  ORDER BY COALESCE(parent.name, category.name), category.parent_id NULLS FIRST, category.name;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_category_rollup(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_category_rollup(date) TO authenticated;

-- Setup (#198 slice 6, decision 20 of #194). Starting set, one-time, owner-scoped.

-- Transactions are append-only (guard_transaction_mutation). The one change the setup may make to a posted transaction is
-- its category, and only inside set_up_categories for its owner: the function sets a transaction-local setting that the
-- guard reads. Nothing else changes: amounts, dates, status and voids keep the existing rules.
CREATE OR REPLACE FUNCTION private.guard_transaction_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financial transactions are append-only; void the event instead';
  END IF;

  -- The setup's one exception (decision 28): the category alone changes, for the owner who is running the setup (the
  -- transaction-local setting set_up_categories makes), and the caller is that owner. Every other column is compared.
  IF NEW.category_id IS DISTINCT FROM OLD.category_id
     AND pg_catalog.current_setting('faylo.category_setup_owner', true) = NEW.user_id::text
     AND (SELECT auth.uid()) = NEW.user_id
     AND (pg_catalog.to_jsonb(NEW) - 'category_id' - 'updated_at') = (pg_catalog.to_jsonb(OLD) - 'category_id' - 'updated_at') THEN
    NEW.updated_at := pg_catalog.clock_timestamp();
    RETURN NEW;
  END IF;

  IF ROW(NEW.id, NEW.user_id, NEW.idempotency_key, NEW.transaction_kind, NEW.occurred_at, NEW.occurred_on,
         NEW.amount, NEW.currency_code, NEW.category_id, NEW.payment_method_id, NEW.source,
         NEW.merchant, NEW.note, NEW.adjustment_reason, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.user_id, OLD.idempotency_key, OLD.transaction_kind, OLD.occurred_at, OLD.occurred_on,
         OLD.amount, OLD.currency_code, OLD.category_id, OLD.payment_method_id, OLD.source,
         OLD.merchant, OLD.note, OLD.adjustment_reason, OLD.created_at) THEN
    RAISE EXCEPTION 'posted financial transaction details are immutable';
  END IF;

  IF OLD.status <> 'posted' OR NEW.status <> 'voided'
     OR NEW.voided_at IS NULL OR NEW.voided_by IS DISTINCT FROM NEW.user_id
     OR NEW.void_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(NEW.void_reason)) = 0 THEN
    RAISE EXCEPTION 'the only transaction update allowed is a reasoned posted-to-voided transition';
  END IF;

  NEW.updated_at := pg_catalog.clock_timestamp();
  RETURN NEW;
END;
$$;

-- One row per owner once the setup has run. Its existence is the "set up" state; nothing is inferred from the data.
CREATE TABLE public.category_setups (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  set_up_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  summary jsonb NOT NULL
);
ALTER TABLE public.category_setups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_setups FORCE ROW LEVEL SECURITY;
CREATE POLICY category_setups_owner_only ON public.category_setups
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));
REVOKE ALL ON TABLE public.category_setups FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.category_setups TO authenticated;

-- The starting set of #194 (decisions 4-7 and the starting-set lists), with the mockup's icons and tints. Parents carry
-- an icon and a tint; subcategories take their parent's tint (NULL) and their own icon; "Other ..." subcategories use the
-- parent's icon, as the approved mockup does.
-- Runs the one-time setup for the signed-in owner. p_mapping is a JSON array with one entry per existing category of the
-- owner (active or archived): {"category_id": uuid, "action": "move", "parent": "<starting parent>"} moves the category,
-- keeping its id, name, transactions and budget rows, under that parent; {"category_id": uuid, "action": "merge",
-- "parent": "<starting parent>", "subcategory": "<starting subcategory>"} re-points its transactions and budget rows to the
-- subcategory and archives the category (nothing is deleted except a budget row folded into an existing row for the same
-- period, which is reported). Every category must be mapped once. Security definer, like the other write RPCs; it
-- checks the owner itself and filters every statement by that owner.
CREATE FUNCTION public.set_up_categories(p_mapping jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing_count integer;
  v_mapped_count integer;
  v_entry record;
  v_target uuid;
  v_row_count integer;
  v_budget record;
  v_clash record;
  v_clashes jsonb := '[]'::jsonb;
  v_moved integer := 0;
  v_merged integer := 0;
  v_transactions_refiled integer := 0;
  v_budget_rows_repointed integer := 0;
  v_budget_total_before numeric;
  v_budget_total_after numeric;
  v_summary jsonb;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  -- One setup per owner: the lock makes a concurrent second call wait, then see the row and be refused as already set up.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('faylo.category_setup:' || v_user_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.category_setups AS setup WHERE setup.user_id = v_user_id) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'categories_already_set_up';
  END IF;
  IF p_mapping IS NULL OR pg_catalog.jsonb_typeof(p_mapping) <> 'array' THEN
    RAISE EXCEPTION 'the mapping must be a JSON array' USING ERRCODE = '22023';
  END IF;

  CREATE TEMP TABLE setup_starting_parents (
    name text PRIMARY KEY,
    kind public.category_kind NOT NULL,
    icon text NOT NULL,
    tint text NOT NULL,
    position integer NOT NULL
  ) ON COMMIT DROP;
  INSERT INTO setup_starting_parents (name, kind, icon, tint, position) VALUES
      ('Housing & Utilities', 'expense', 'house', 'blue', 1),
      ('Lifestyle', 'expense', 'heart', 'violet', 2),
      ('Shopping', 'expense', 'bag', 'teal', 3),
      ('Food & Drinks', 'expense', 'fork', 'green', 4),
      ('Transport', 'expense', 'train', 'blue', 5),
      ('Entertainment', 'expense', 'gamepad', 'gold', 6),
      ('Education', 'expense', 'book', 'indigo', 7),
      ('Healthcare', 'expense', 'pulse', 'green', 8),
      ('Travel', 'expense', 'plane', 'clay', 9),
      ('Subscriptions', 'expense', 'card', 'sky', 10),
      ('Family & Support', 'expense', 'people', 'pink', 11),
      ('Employment', 'income', 'briefcase', 'green', 12),
      ('Side Income', 'income', 'laptop', 'blue', 13),
      ('Investment Income', 'income', 'trend', 'teal', 14),
      ('Other Income', 'income', 'gift', 'violet', 15);

  CREATE TEMP TABLE setup_starting_subs (
    parent_name text NOT NULL,
    name text NOT NULL,
    icon text NOT NULL,
    PRIMARY KEY (parent_name, name)
  ) ON COMMIT DROP;
  INSERT INTO setup_starting_subs (parent_name, name, icon) VALUES
      ('Housing & Utilities', 'Rent', 'house'),
      ('Housing & Utilities', 'Water', 'droplet'),
      ('Housing & Utilities', 'Gas', 'flame'),
      ('Housing & Utilities', 'Electricity', 'zap'),
      ('Housing & Utilities', 'Internet', 'wifi'),
      ('Housing & Utilities', 'Phone Bill', 'smartphone'),
      ('Housing & Utilities', 'Other Housing & Utilities', 'house'),
      ('Lifestyle', 'Hair & Grooming', 'scissors'),
      ('Lifestyle', 'Dating', 'heart'),
      ('Lifestyle', 'Fitness', 'dumbbell'),
      ('Lifestyle', 'Other Lifestyle', 'heart'),
      ('Shopping', 'Gifts', 'gift'),
      ('Shopping', 'Daily Essentials', 'package'),
      ('Shopping', 'Clothing & Accessories', 'shirt'),
      ('Shopping', 'Electronics', 'monitor'),
      ('Shopping', 'Personal Care', 'bath'),
      ('Shopping', 'Household Supplies', 'spray-can'),
      ('Shopping', 'Other Shopping', 'bag'),
      ('Food & Drinks', 'Groceries & Cooking', 'shopping-basket'),
      ('Food & Drinks', 'Breakfast', 'croissant'),
      ('Food & Drinks', 'Lunch', 'sandwich'),
      ('Food & Drinks', 'Dinner', 'soup'),
      ('Food & Drinks', 'Drinks & Cafés', 'coffee'),
      ('Food & Drinks', 'Snacks & Convenience Food', 'cookie'),
      ('Food & Drinks', 'Other Food & Drinks', 'fork'),
      ('Transport', 'Commuting', 'train-front'),
      ('Transport', 'Private Transport', 'car'),
      ('Transport', 'Business Transport', 'briefcase'),
      ('Transport', 'Other Transport', 'train'),
      ('Entertainment', 'Tickets & Events', 'ticket'),
      ('Entertainment', 'Games & Top-ups', 'dices'),
      ('Entertainment', 'Sports & Activities', 'volleyball'),
      ('Entertainment', 'Nightlife', 'wine'),
      ('Entertainment', 'Other Entertainment', 'gamepad'),
      ('Education', 'Books', 'book-open'),
      ('Education', 'Courses', 'graduation-cap'),
      ('Education', 'Certifications', 'badge-check'),
      ('Education', 'Other Education', 'book'),
      ('Healthcare', 'Medicine', 'pill'),
      ('Healthcare', 'Health Checkups', 'stethoscope'),
      ('Healthcare', 'Medical & Dental', 'smile'),
      ('Healthcare', 'Supplements', 'flask-conical'),
      ('Healthcare', 'Other Healthcare', 'pulse'),
      ('Travel', 'Flights', 'plane'),
      ('Travel', 'Accommodation', 'bed-double'),
      ('Travel', 'Shopping', 'shopping-cart'),
      ('Travel', 'Food & Drinks', 'utensils-crossed'),
      ('Travel', 'Local Transport', 'bus'),
      ('Travel', 'Tickets & Activities', 'ticket'),
      ('Travel', 'Other Travel', 'plane'),
      ('Subscriptions', 'AI Tools', 'bot'),
      ('Subscriptions', 'Software & Cloud', 'cloud'),
      ('Subscriptions', 'Streaming', 'tv'),
      ('Subscriptions', 'Other Subscriptions', 'card'),
      ('Family & Support', 'Family Allowance', 'hand-coins'),
      ('Family & Support', 'Family Purchases', 'shopping-cart'),
      ('Family & Support', 'Other Support', 'people'),
      ('Employment', 'Salary', 'banknote'),
      ('Employment', 'Bonus', 'award'),
      ('Employment', 'Allowances', 'hand-coins'),
      ('Employment', 'Other Employment', 'briefcase'),
      ('Side Income', 'Freelancing', 'laptop'),
      ('Side Income', 'Business Income', 'store'),
      ('Side Income', 'Other Side Income', 'laptop'),
      ('Investment Income', 'Dividends', 'trending-up'),
      ('Investment Income', 'Interest', 'percent'),
      ('Investment Income', 'Other Investment Income', 'trend'),
      ('Other Income', 'Gifts Received', 'gift'),
      ('Other Income', 'Miscellaneous Income', 'ellipsis');

  CREATE TEMP TABLE setup_entries (
    category_id uuid NOT NULL,
    action text,
    parent_name text,
    subcategory_name text
  ) ON COMMIT DROP;
  INSERT INTO setup_entries (category_id, action, parent_name, subcategory_name)
  SELECT (entry ->> 'category_id')::uuid, entry ->> 'action', entry ->> 'parent', entry ->> 'subcategory'
  FROM pg_catalog.jsonb_array_elements(p_mapping) AS entry;

  -- The snapshot of the owner's categories before anything changes; the rest of the function reads only this.
  CREATE TEMP TABLE setup_before ON COMMIT DROP AS
  SELECT category.id, category.name, category.kind, category.parent_id, category.archived_at,
         EXISTS (SELECT 1 FROM public.categories AS child
                 WHERE child.user_id = category.user_id AND child.parent_id = category.id) AS has_children,
         EXISTS (SELECT 1 FROM public.category_budgets AS budget
                 WHERE budget.user_id = category.user_id AND budget.category_id = category.id) AS has_budget
  FROM public.categories AS category
  WHERE category.user_id = v_user_id;
  SELECT count(*)::integer INTO v_existing_count FROM setup_before;
  SELECT count(*)::integer INTO v_mapped_count FROM setup_entries;

  -- Coverage: every existing category exactly once, and nothing else.
  IF v_mapped_count <> v_existing_count
     OR (SELECT count(DISTINCT entry.category_id) FROM setup_entries AS entry) <> v_existing_count
     OR EXISTS (SELECT 1 FROM setup_entries AS entry WHERE NOT EXISTS (
       SELECT 1 FROM setup_before AS existing WHERE existing.id = entry.category_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '22023',
      MESSAGE = 'category_setup_mapping_incomplete',
      DETAIL = pg_catalog.jsonb_build_object('existing', v_existing_count, 'mapped', v_mapped_count)::text;
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS entry WHERE entry.action IS NULL OR entry.action NOT IN ('move', 'merge')) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'category_setup_action_unknown';
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS entry WHERE NOT EXISTS (
       SELECT 1 FROM setup_starting_parents AS parent WHERE parent.name = entry.parent_name)) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'category_setup_parent_unknown';
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS entry
             JOIN setup_before AS existing ON existing.id = entry.category_id
             JOIN setup_starting_parents AS parent ON parent.name = entry.parent_name
             WHERE parent.kind <> existing.kind) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_setup_refused',
      DETAIL = '{"reason":"kind_mismatch"}';
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS entry WHERE entry.action = 'merge' AND NOT EXISTS (
       SELECT 1 FROM setup_starting_subs AS sub
       WHERE sub.parent_name = entry.parent_name AND sub.name = entry.subcategory_name)) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'category_setup_subcategory_unknown';
  END IF;
  -- A moved category keeps its name, so the name must be free under its new parent (among the starting subcategories
  -- and among the other categories moved there).
  IF EXISTS (SELECT 1 FROM setup_entries AS entry
             JOIN setup_before AS existing ON existing.id = entry.category_id
             JOIN setup_starting_subs AS sub ON sub.parent_name = entry.parent_name
             WHERE entry.action = 'move' AND pg_catalog.lower(pg_catalog.btrim(sub.name)) = pg_catalog.lower(pg_catalog.btrim(existing.name))) THEN
    RAISE EXCEPTION USING ERRCODE = '23505',
      MESSAGE = 'category_name_taken';
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS first_entry
             JOIN setup_before AS first_existing ON first_existing.id = first_entry.category_id
             JOIN setup_entries AS second_entry ON second_entry.action = 'move' AND second_entry.parent_name = first_entry.parent_name
                                               AND second_entry.category_id <> first_entry.category_id
             JOIN setup_before AS second_existing ON second_existing.id = second_entry.category_id
             WHERE first_entry.action = 'move'
               AND pg_catalog.lower(pg_catalog.btrim(first_existing.name)) = pg_catalog.lower(pg_catalog.btrim(second_existing.name))) THEN
    RAISE EXCEPTION USING ERRCODE = '23505',
      MESSAGE = 'category_name_taken';
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS entry
             JOIN setup_before AS existing ON existing.id = entry.category_id
             WHERE entry.action = 'move' AND existing.archived_at IS NOT NULL AND existing.has_budget) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_setup_refused',
      DETAIL = '{"reason":"archived_category_with_budget_must_merge"}';
  END IF;
  IF EXISTS (SELECT 1 FROM setup_entries AS parent_entry
             JOIN setup_before AS parent_existing ON parent_existing.id = parent_entry.category_id AND parent_existing.has_children
             JOIN setup_before AS child ON child.parent_id = parent_existing.id
             JOIN setup_entries AS child_entry ON child_entry.category_id = child.id
             WHERE parent_entry.action = 'move' AND child_entry.action = 'merge') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'category_setup_refused',
      DETAIL = '{"reason":"parent_has_merged_children"}';
  END IF;

  -- From here the transaction re-pointing is allowed for this owner only, and only for this function (transaction-local).
  PERFORM pg_catalog.set_config('faylo.category_setup_owner', v_user_id::text, true);
  SELECT COALESCE(pg_catalog.sum(budget.limit_jpy), 0::numeric) INTO v_budget_total_before
  FROM public.category_budgets AS budget WHERE budget.user_id = v_user_id;

  -- Archive every existing category first, so the starting set can reuse their names (the name rule excludes archived
  -- rows). Each one is put back below (moved) or stays archived (merged), from the snapshot.
  UPDATE public.categories AS category
  SET archived_at = pg_catalog.now()
  WHERE category.user_id = v_user_id AND category.archived_at IS NULL;

  -- The starting set.
  CREATE TEMP TABLE setup_targets (
    parent_name text NOT NULL,
    subcategory_name text,
    kind public.category_kind NOT NULL,
    category_id uuid NOT NULL
  ) ON COMMIT DROP;
  WITH inserted AS (
    INSERT INTO public.categories (user_id, kind, name, icon, tint)
    SELECT v_user_id, parent.kind, parent.name, parent.icon, parent.tint
    FROM setup_starting_parents AS parent
    ORDER BY parent.position
    RETURNING id, name, kind
  )
  INSERT INTO setup_targets (parent_name, subcategory_name, kind, category_id)
  SELECT inserted.name, NULL, inserted.kind, inserted.id FROM inserted;
  WITH inserted AS (
    INSERT INTO public.categories (user_id, parent_id, kind, name, icon)
    SELECT v_user_id, target.category_id, target.kind, sub.name, sub.icon
    FROM setup_starting_subs AS sub
    JOIN setup_targets AS target ON target.subcategory_name IS NULL AND target.parent_name = sub.parent_name
    RETURNING id, name, parent_id, kind
  )
  INSERT INTO setup_targets (parent_name, subcategory_name, kind, category_id)
  SELECT target.parent_name, inserted.name, inserted.kind, inserted.id
  FROM inserted
  JOIN setup_targets AS target ON target.subcategory_name IS NULL AND target.category_id = inserted.parent_id;

  -- Each existing category: children first, then flat categories, then parents, so that a parent has no children left
  -- when it moves or merges.
  FOR v_entry IN
    SELECT entry.category_id, entry.action, entry.parent_name, entry.subcategory_name, existing.archived_at, existing.has_children
    FROM setup_entries AS entry
    JOIN setup_before AS existing ON existing.id = entry.category_id
    ORDER BY (CASE WHEN existing.has_children THEN 2 WHEN existing.parent_id IS NOT NULL THEN 0 ELSE 1 END), existing.name, entry.category_id
  LOOP
    IF v_entry.action = 'move' THEN
      SELECT target.category_id INTO v_target FROM setup_targets AS target
      WHERE target.subcategory_name IS NULL AND target.parent_name = v_entry.parent_name;
      UPDATE public.categories
      SET parent_id = v_target, archived_at = v_entry.archived_at
      WHERE user_id = v_user_id AND id = v_entry.category_id;
      v_moved := v_moved + 1;
    ELSE
      SELECT target.category_id INTO v_target FROM setup_targets AS target
      WHERE target.subcategory_name = v_entry.subcategory_name AND target.parent_name = v_entry.parent_name;

      WITH repointed AS (
        UPDATE public.transactions
        SET category_id = v_target
        WHERE user_id = v_user_id AND category_id = v_entry.category_id
        RETURNING 1
      )
      SELECT count(*)::integer INTO v_row_count FROM repointed;
      v_transactions_refiled := v_transactions_refiled + v_row_count;

      FOR v_budget IN
        SELECT budget.id, budget.month_start, budget.limit_jpy
        FROM public.category_budgets AS budget
        WHERE budget.user_id = v_user_id AND budget.category_id = v_entry.category_id
        ORDER BY budget.month_start
      LOOP
        SELECT budget_row.id, budget_row.limit_jpy INTO v_clash
        FROM public.category_budgets AS budget_row
        WHERE budget_row.user_id = v_user_id AND budget_row.category_id = v_target AND budget_row.month_start = v_budget.month_start;
        IF FOUND THEN
          -- Same period already budgeted under the target: keep the sum on the target's row and remove the folded row.
          DELETE FROM public.category_budgets WHERE id = v_budget.id;
          UPDATE public.category_budgets SET limit_jpy = v_clash.limit_jpy + v_budget.limit_jpy WHERE id = v_clash.id;
          v_clashes := v_clashes || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'from_category_id', v_entry.category_id,
            'to_category_id', v_target,
            'month_start', v_budget.month_start,
            'from_limit_jpy', v_budget.limit_jpy::bigint,
            'to_limit_jpy', v_clash.limit_jpy::bigint,
            'combined_limit_jpy', (v_clash.limit_jpy + v_budget.limit_jpy)::bigint
          ));
        ELSE
          UPDATE public.category_budgets SET category_id = v_target WHERE id = v_budget.id;
          v_budget_rows_repointed := v_budget_rows_repointed + 1;
        END IF;
      END LOOP;
      v_merged := v_merged + 1;
    END IF;
  END LOOP;

  SELECT COALESCE(pg_catalog.sum(budget.limit_jpy), 0::numeric) INTO v_budget_total_after
  FROM public.category_budgets AS budget WHERE budget.user_id = v_user_id;
  IF v_budget_total_after <> v_budget_total_before THEN
    RAISE EXCEPTION 'the budget total changed during the setup' USING ERRCODE = 'XX000';
  END IF;

  v_summary := pg_catalog.jsonb_build_object(
    'created_parents', (SELECT count(*) FROM setup_targets AS target WHERE target.subcategory_name IS NULL),
    'created_subcategories', (SELECT count(*) FROM setup_targets AS target WHERE target.subcategory_name IS NOT NULL),
    'moved', v_moved,
    'merged', v_merged,
    'transactions_refiled', v_transactions_refiled,
    'budget_rows_repointed', v_budget_rows_repointed,
    'budget_rows_combined', pg_catalog.jsonb_array_length(v_clashes),
    'budget_clashes', v_clashes,
    'budget_total_before_jpy', v_budget_total_before::bigint,
    'budget_total_after_jpy', v_budget_total_after::bigint
  );
  INSERT INTO public.category_setups (user_id, summary) VALUES (v_user_id, v_summary);
  RETURN v_summary;
END;
$$;
REVOKE ALL ON FUNCTION public.set_up_categories(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_up_categories(jsonb) TO authenticated;

COMMIT;
