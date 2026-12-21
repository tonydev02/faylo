BEGIN;

-- Issue #109: the owner can set or correct an investment account's invested so far after its first valuation. The cost
-- base (invested so far plus transfers after its date) drives the account gain. Until it is set, no gain is shown.
-- The table constraints (pair, investment only, non-negative, currency scale) still apply to the write; this RPC repeats
-- the owner, account-kind, archived and date rules so each refusal has a clear message.

CREATE FUNCTION public.set_investment_invested_so_far(
  p_account_id uuid,
  p_invested_so_far text,
  p_invested_so_far_on date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account public.accounts%ROWTYPE;
  v_invested numeric;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT account.* INTO v_account
  FROM public.accounts AS account
  WHERE account.user_id = v_user_id AND account.id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'investment account not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_account.account_kind <> 'investment' THEN
    RAISE EXCEPTION 'invested so far applies only to investment accounts' USING ERRCODE = '22023';
  END IF;
  IF v_account.status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  IF p_invested_so_far IS NULL THEN
    RAISE EXCEPTION 'an invested-so-far amount is required' USING ERRCODE = '22023';
  END IF;
  IF p_invested_so_far_on IS NULL THEN
    RAISE EXCEPTION 'an invested-so-far date is required' USING ERRCODE = '22023';
  END IF;
  IF p_invested_so_far_on > private.owner_local_date(v_user_id) THEN
    RAISE EXCEPTION 'the invested-so-far date cannot be after today' USING ERRCODE = '22023';
  END IF;
  v_invested := p_invested_so_far::numeric;
  IF v_invested < 0 OR NOT private.amount_uses_currency_scale(v_invested, v_account.currency_code) THEN
    RAISE EXCEPTION 'the invested-so-far amount must be non-negative and use the currency precision' USING ERRCODE = '22023';
  END IF;

  UPDATE public.accounts
  SET invested_so_far = v_invested, invested_so_far_on = p_invested_so_far_on
  WHERE user_id = v_user_id AND id = p_account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_investment_invested_so_far(uuid, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_investment_invested_so_far(uuid, text, date) TO authenticated;

-- The cost base (#109): for each investment account with invested so far, the invested amount plus the posted transfers
-- dated after its date, occurring at or before the as-of instant. A transfer dated on the invested-so-far date is already
-- inside the invested amount and is not counted again. Voided transactions and non-transfer entries never count. The
-- cost may be zero or negative, and the app shows no gain for it. Invoker-rights: RLS limits every read to the owner.
CREATE FUNCTION private.investment_cost_base(
  p_user_id uuid,
  p_as_of timestamptz
)
RETURNS TABLE (
  account_id uuid,
  invested_so_far numeric,
  transfers_after_invested numeric,
  cost numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH investments AS (
    SELECT account.id,
           account.invested_so_far,
           account.invested_so_far_on
    FROM public.accounts AS account
    WHERE account.user_id = p_user_id
      AND account.account_kind = 'investment'
      AND account.invested_so_far IS NOT NULL
      AND account.invested_so_far_on IS NOT NULL
  ),
  transfers_after AS (
    SELECT investment.id AS account_id,
           pg_catalog.sum(entry.amount) AS amount
    FROM investments AS investment
    JOIN public.account_entries AS entry
      ON entry.user_id = p_user_id AND entry.account_id = investment.id
    JOIN public.transactions AS transaction_row
      ON transaction_row.user_id = entry.user_id AND transaction_row.id = entry.transaction_id
    WHERE transaction_row.status = 'posted'
      AND transaction_row.transaction_kind = 'transfer'
      AND transaction_row.occurred_on > investment.invested_so_far_on
      AND transaction_row.occurred_at <= p_as_of
    GROUP BY investment.id
  )
  SELECT investment.id,
         investment.invested_so_far,
         COALESCE(movement.amount, 0::numeric),
         investment.invested_so_far + COALESCE(movement.amount, 0::numeric)
  FROM investments AS investment
  LEFT JOIN transfers_after AS movement ON movement.account_id = investment.id;
$$;

-- The read path for the cost: one row per investment account of the owner, active and archived. The cost is null when
-- invested so far is unknown. The as-of instant is the one the caller passes, so the cost and the value it sits beside
-- come from the same moment. Refused with the owner error for anyone else.
CREATE FUNCTION public.investment_account_costs(p_as_of timestamptz DEFAULT pg_catalog.statement_timestamp())
RETURNS TABLE (
  account_id uuid,
  invested_so_far text,
  cost text,
  as_of timestamptz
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
  IF p_as_of IS NULL THEN
    RAISE EXCEPTION 'cost as-of instant is required' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT account.id,
         account.invested_so_far::text,
         base.cost::text,
         p_as_of
  FROM public.accounts AS account
  LEFT JOIN private.investment_cost_base(v_user_id, p_as_of) AS base
    ON base.account_id = account.id
  WHERE account.user_id = v_user_id
    AND account.account_kind = 'investment'
  ORDER BY account.id;
END;
$$;

REVOKE ALL ON FUNCTION private.investment_cost_base(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.investment_cost_base(uuid, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.investment_account_costs(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.investment_account_costs(timestamptz) TO authenticated;

COMMIT;
