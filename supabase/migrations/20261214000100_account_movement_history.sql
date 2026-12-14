BEGIN;

CREATE FUNCTION public.account_movement_history(
  p_account_id uuid,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  transaction_id uuid,
  transaction_kind text,
  occurred_at timestamptz,
  occurred_on date,
  transaction_status text,
  description text,
  amount text,
  currency_code text,
  recorded_at timestamptz,
  counterpart_account_id uuid,
  counterpart_amount text,
  counterpart_currency_code text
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
  IF p_account_id IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'invalid account movement history request' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT transaction_row.id,
         transaction_row.transaction_kind::text,
         transaction_row.occurred_at,
         transaction_row.occurred_on,
         transaction_row.status::text,
         COALESCE(
           transaction_row.adjustment_reason,
           transaction_row.merchant,
           transaction_row.note,
           CASE transaction_row.transaction_kind
             WHEN 'income' THEN 'Income'
             WHEN 'expense' THEN 'Expense'
             WHEN 'transfer' THEN 'Account transfer'
             WHEN 'card_settlement' THEN 'Card settlement'
             ELSE 'Balance adjustment'
           END
         ),
         account_entry.amount::text,
         account_entry.currency_code,
         account_entry.recorded_at,
         counterpart.account_id,
         counterpart.amount::text,
         counterpart.currency_code
  FROM public.account_entries AS account_entry
  JOIN public.transactions AS transaction_row
    ON transaction_row.user_id = account_entry.user_id
   AND transaction_row.id = account_entry.transaction_id
  LEFT JOIN LATERAL (
    SELECT other_entry.account_id, other_entry.amount, other_entry.currency_code
    FROM public.account_entries AS other_entry
    WHERE other_entry.user_id = account_entry.user_id
      AND other_entry.transaction_id = account_entry.transaction_id
      AND other_entry.account_id <> p_account_id
    ORDER BY other_entry.recorded_at, other_entry.id
    LIMIT 1
  ) AS counterpart ON true
  WHERE account_entry.user_id = v_user_id
    AND account_entry.account_id = p_account_id
    AND transaction_row.transaction_kind IN ('income', 'expense', 'card_settlement', 'transfer', 'balance_adjustment')
  ORDER BY account_entry.recorded_at DESC, account_entry.id DESC
  LIMIT p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.account_movement_history(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_movement_history(uuid, integer) TO authenticated;

COMMIT;
