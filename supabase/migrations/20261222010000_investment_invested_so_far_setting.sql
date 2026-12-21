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

COMMIT;
