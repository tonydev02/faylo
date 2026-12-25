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

COMMIT;
