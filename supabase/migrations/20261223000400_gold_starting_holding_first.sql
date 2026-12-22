BEGIN;

-- Issue #110, decision B: the starting holding is the earliest entry of a gold account. Every buy, sell and price update
-- must be dated on or after it, and an account with other entries must keep a starting holding. A trigger checks the
-- whole account after every insert, update or delete, so no RPC or edit can break the rule. Deleting the starting holding
-- while other entries exist gets its own message from delete_gold_entry.

CREATE FUNCTION private.assert_gold_starting_first()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_account_id uuid;
  v_starting_on date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_user_id := OLD.user_id;
    v_account_id := OLD.account_id;
  ELSE
    v_user_id := NEW.user_id;
    v_account_id := NEW.account_id;
  END IF;

  SELECT entry.occurred_on INTO v_starting_on
  FROM public.gold_entries AS entry
  WHERE entry.user_id = v_user_id
    AND entry.account_id = v_account_id
    AND entry.kind = 'starting';

  IF v_starting_on IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.gold_entries AS entry
      WHERE entry.user_id = v_user_id AND entry.account_id = v_account_id
    ) THEN
      RAISE EXCEPTION 'entries need a starting holding first' USING ERRCODE = '22023';
    END IF;
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gold_entries AS entry
    WHERE entry.user_id = v_user_id
      AND entry.account_id = v_account_id
      AND entry.occurred_on < v_starting_on
  ) THEN
    RAISE EXCEPTION 'entries cannot be dated before the starting holding' USING ERRCODE = '22023';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER gold_entries_a_starting_first
AFTER INSERT OR UPDATE OR DELETE ON public.gold_entries
FOR EACH ROW EXECUTE FUNCTION private.assert_gold_starting_first();

-- Same contract as 20261223000100, plus the starting-holding refusal with its own message.
CREATE OR REPLACE FUNCTION public.delete_gold_entry(p_entry_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account_id uuid;
  v_account_status public.account_status;
  v_kind text;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT entry.account_id, account.status, entry.kind INTO v_account_id, v_account_status, v_kind
  FROM public.gold_entries AS entry
  JOIN public.accounts AS account
    ON account.user_id = entry.user_id AND account.id = entry.account_id
  WHERE entry.user_id = v_user_id AND entry.id = p_entry_id
  FOR UPDATE OF account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'gold entry not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_account_status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'starting' AND EXISTS (
    SELECT 1 FROM public.gold_entries AS other
    WHERE other.user_id = v_user_id AND other.account_id = v_account_id AND other.id <> p_entry_id
  ) THEN
    RAISE EXCEPTION 'the starting holding cannot be deleted while other entries exist' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.gold_entries
  WHERE user_id = v_user_id AND id = p_entry_id;
END;
$$;

REVOKE ALL ON FUNCTION private.assert_gold_starting_first() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_gold_entry(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_gold_entry(uuid) TO authenticated;

COMMIT;
