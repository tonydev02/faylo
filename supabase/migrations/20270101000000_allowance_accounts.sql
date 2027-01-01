-- Issue #296: the accounts the owner ticked for Available balance on the Daily allowance card. No account ticked means all
-- active bank and cash accounts count, so no row changes. The client role gets no right to write the column: a choice is saved
-- as a whole by set_allowance_accounts.
ALTER TABLE public.accounts ADD COLUMN counts_in_allowance boolean NOT NULL DEFAULT false;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_allowance_kind CHECK (NOT counts_in_allowance OR account_kind IN ('bank', 'cash'));

CREATE OR REPLACE FUNCTION private.guard_account_baseline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.id, NEW.user_id, NEW.account_kind, NEW.currency_code, NEW.opening_balance, NEW.opening_as_of, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.user_id, OLD.account_kind, OLD.currency_code, OLD.opening_balance, OLD.opening_as_of, OLD.created_at) THEN
    RAISE EXCEPTION 'account identity, currency, type, and opening baseline are immutable';
  END IF;

  -- Only one change is allowed on an archived account: a new choice of accounts takes its tick away (#296).
  IF OLD.status = 'archived' AND NOT (
    OLD.counts_in_allowance AND NOT NEW.counts_in_allowance
    AND pg_catalog.to_jsonb(NEW) - 'counts_in_allowance' = pg_catalog.to_jsonb(OLD) - 'counts_in_allowance'
  ) THEN
    RAISE EXCEPTION 'archived accounts are immutable' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- Replaces the whole choice in one step. NULL is "All accounts": every tick goes, also on archived accounts.
CREATE FUNCTION public.set_allowance_accounts(p_account_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_account_ids IS NOT NULL AND (pg_catalog.cardinality(p_account_ids) = 0 OR pg_catalog.array_position(p_account_ids, NULL) IS NOT NULL) THEN
    RAISE EXCEPTION 'choose at least one account' USING ERRCODE = '22023';
  END IF;
  -- Every account of the owner is locked, in one order, so two saves cannot interleave.
  PERFORM 1 FROM public.accounts AS account
  WHERE account.user_id = v_user_id
  ORDER BY account.id
  FOR NO KEY UPDATE;
  IF p_account_ids IS NOT NULL AND EXISTS (
    SELECT 1 FROM unnest(p_account_ids) AS chosen(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.accounts AS account
      WHERE account.user_id = v_user_id
        AND account.id = chosen.id
        AND account.status = 'active'
        AND account.account_kind IN ('bank', 'cash')
    )
  ) THEN
    RAISE EXCEPTION 'account not found' USING ERRCODE = 'P0002';
  END IF;

  -- Only the rows whose tick changes are written; the others keep their updated_at.
  UPDATE public.accounts AS account
  SET counts_in_allowance = COALESCE(account.id = ANY (p_account_ids), false)
  WHERE account.user_id = v_user_id
    AND account.counts_in_allowance IS DISTINCT FROM COALESCE(account.id = ANY (p_account_ids), false);
END;
$$;

REVOKE ALL ON FUNCTION public.set_allowance_accounts(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_allowance_accounts(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
