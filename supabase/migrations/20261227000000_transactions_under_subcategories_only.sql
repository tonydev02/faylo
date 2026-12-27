-- Issue #227: after the one-time category setup, a transaction goes under a subcategory, never directly under a top-level
-- category (decision 1 of #194). Until now only a top-level category with active subcategories was refused, so a parent whose
-- subcategories were all archived or moved away took transactions, and could then never take a subcategory again.
--
--   * Owners who have not run the setup (no category_setups row) are unaffected.
--   * Rows that already break the rule are not changed or checked. They can be read, voided and corrected. A correction voids
--     the original and posts a replacement, so correct_transaction names the original's category in a transaction-local setting
--     when the replacement keeps it, and the trigger lets that one category through. Another top-level category is refused.
--   * set_up_categories is unaffected: it writes its category_setups row last.
--
-- Two functions are replaced; signatures, security modes, search_path, grants and triggers stay. No table or row changes, so the
-- file can be applied again with the same result.
--
-- Going back: a new migration that replaces both functions with their earlier text, private.enforce_transaction_category_rules
-- from 20261225010000 and public.correct_transaction from 20261110000000. No data has to be restored.

CREATE OR REPLACE FUNCTION private.enforce_transaction_category_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_top_level boolean; -- #227
BEGIN
  IF NEW.category_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT category.parent_id IS NULL INTO v_top_level -- #227: reads the layer; the lock is the same as before
  FROM public.categories AS category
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
  -- #227: a top-level category without active subcategories is refused too, except the category a correction keeps.
  IF COALESCE(v_top_level, false)
     AND EXISTS (SELECT 1 FROM public.category_setups AS setup WHERE setup.user_id = NEW.user_id)
     AND pg_catalog.current_setting('faylo.correction_kept_category', true) IS DISTINCT FROM NEW.category_id::text THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'transaction_category_refused',
      DETAIL = '{"reason":"category_needs_subcategory"}';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.correct_transaction(
  p_transaction_id uuid,
  p_idempotency_key uuid,
  p_transaction_kind public.transaction_kind,
  p_occurred_on date,
  p_amount text,
  p_currency_code text,
  p_category_id uuid,
  p_payment_method_id uuid,
  p_entries jsonb,
  p_reason text,
  p_merchant text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_original public.transactions%ROWTYPE;
  v_existing public.transactions%ROWTYPE;
  v_correction public.transaction_corrections%ROWTYPE;
  v_replacement_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_transaction_id IS NULL OR p_idempotency_key IS NULL OR p_transaction_kind IS NULL
     OR p_occurred_on IS NULL OR p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'transaction, idempotency key, replacement event, date, and non-empty reason are required'
      USING ERRCODE = '22023';
  END IF;
  IF p_transaction_kind NOT IN ('income', 'expense') THEN
    RAISE EXCEPTION 'corrections must replace an income or expense with an income or expense'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text || ':' || p_idempotency_key::text, 0)
  );
  SELECT transaction_row.* INTO v_existing
  FROM public.transactions AS transaction_row
  WHERE transaction_row.user_id = v_user_id AND transaction_row.idempotency_key = p_idempotency_key
  FOR UPDATE;
  IF FOUND THEN
    SELECT correction.* INTO v_correction
    FROM public.transaction_corrections AS correction
    WHERE correction.user_id = v_user_id
      AND correction.original_transaction_id = p_transaction_id
      AND correction.replacement_transaction_id = v_existing.id
      AND correction.reason = pg_catalog.btrim(p_reason);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'idempotency key does not identify this exact correction'
        USING ERRCODE = '23505';
    END IF;
    RETURN public.post_transaction(
      p_idempotency_key, p_transaction_kind, p_occurred_on, p_amount, p_currency_code,
      p_category_id, p_payment_method_id, p_entries, 'manual', p_merchant, p_note, NULL, p_occurred_at
    );
  END IF;

  SELECT transaction_row.* INTO v_original
  FROM public.transactions AS transaction_row
  WHERE transaction_row.user_id = v_user_id AND transaction_row.id = p_transaction_id
  FOR UPDATE;
  IF NOT FOUND OR v_original.status <> 'posted' OR v_original.source <> 'manual'
     OR v_original.transaction_kind NOT IN ('income', 'expense') THEN
    RAISE EXCEPTION 'posted manual income or expense was not found for correction'
      USING ERRCODE = '23514';
  END IF;

  PERFORM public.void_transaction(p_transaction_id, pg_catalog.btrim(p_reason));
  -- #227: a replacement that keeps the original's category may stay on it (see enforce_transaction_category_rules). The
  -- setting lasts for this one post only; a refused post rolls it back with everything else.
  PERFORM pg_catalog.set_config(
    'faylo.correction_kept_category',
    CASE WHEN p_category_id = v_original.category_id THEN p_category_id::text ELSE '' END,
    true
  );
  v_replacement_id := public.post_transaction(
    p_idempotency_key, p_transaction_kind, p_occurred_on, p_amount, p_currency_code,
    p_category_id, p_payment_method_id, p_entries, 'manual', p_merchant, p_note, NULL, p_occurred_at
  );
  PERFORM pg_catalog.set_config('faylo.correction_kept_category', '', true); -- #227
  INSERT INTO public.transaction_corrections (
    user_id, original_transaction_id, replacement_transaction_id, reason
  ) VALUES (
    v_user_id, p_transaction_id, v_replacement_id, pg_catalog.btrim(p_reason)
  );
  RETURN v_replacement_id;
END;
$$;
