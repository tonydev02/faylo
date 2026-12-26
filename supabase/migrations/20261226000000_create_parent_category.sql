-- Issue #200: a top-level category is created with its "Other <Name>" subcategory in one transaction (decision 1 of #194).
-- Security invoker, like the other owner-facing RPCs of #198: the caller's own rows, under the same row-level security. The
-- owner check and the grants follow archive_category. Validation is the table's own (name, icon and tint checks, and the
-- active top-level name index), so a refused call raises the same errors a direct insert raises: a name already in use is
-- 23505 on categories_top_level_active_name_key, and nothing is created, because the function is one transaction.
-- The "Other" subcategory has the parent's kind and icon and a NULL tint (it inherits the parent's colour), as set-up does.

CREATE FUNCTION public.create_parent_category(p_name text, p_kind public.category_kind, p_icon text, p_tint text)
RETURNS TABLE (parent_id uuid, other_subcategory_id uuid)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_parent_id uuid;
  v_other_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.categories (user_id, kind, name, icon, tint)
  VALUES (v_user_id, p_kind, p_name, p_icon, p_tint)
  RETURNING id INTO v_parent_id;

  INSERT INTO public.categories (user_id, parent_id, kind, name, icon)
  VALUES (v_user_id, v_parent_id, p_kind, 'Other ' || p_name, p_icon)
  RETURNING id INTO v_other_id;

  RETURN QUERY SELECT v_parent_id, v_other_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_parent_category(text, public.category_kind, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_parent_category(text, public.category_kind, text, text) TO authenticated;
