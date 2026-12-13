BEGIN;

CREATE OR REPLACE FUNCTION public.void_transaction(p_transaction_id uuid, p_reason text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_transaction_id uuid;
  v_current_status public.transaction_status;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_transaction_id IS NULL OR p_reason IS NULL OR pg_catalog.length(pg_catalog.btrim(p_reason)) = 0 THEN
    RAISE EXCEPTION 'transaction ID and non-empty void reason are required' USING ERRCODE = '22023';
  END IF;

  SELECT transaction_row.status
  INTO v_current_status
  FROM public.transactions AS transaction_row
  WHERE transaction_row.id = p_transaction_id
    AND transaction_row.user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'posted transaction was not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_current_status <> 'posted' THEN
    RAISE EXCEPTION 'transaction is already voided and cannot be voided again'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.transactions AS transaction_row
  SET status = 'voided',
      voided_at = pg_catalog.clock_timestamp(),
      voided_by = v_user_id,
      void_reason = pg_catalog.btrim(p_reason)
  WHERE transaction_row.id = p_transaction_id
    AND transaction_row.user_id = v_user_id
    AND transaction_row.status = 'posted'
  RETURNING transaction_row.id INTO v_transaction_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'transaction is already voided and cannot be voided again'
      USING ERRCODE = '23514';
  END IF;
  RETURN v_transaction_id;
END;
$$;

COMMIT;
