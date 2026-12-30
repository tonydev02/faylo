-- Issue #285: correct an account's opening balance or opening date, with history. Old and new values are kept in
-- account_opening_corrections, and only public.correct_account_opening writes there. No stored row is changed here.

CREATE TABLE public.account_opening_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL,
  currency_code text NOT NULL,
  old_opening_balance numeric NOT NULL,
  new_opening_balance numeric NOT NULL,
  old_opening_as_of date NOT NULL,
  new_opening_as_of date NOT NULL,
  reason text CHECK (reason IS NULL OR pg_catalog.length(reason) BETWEEN 1 AND 500),
  corrected_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  -- The database transaction that wrote the row. guard_account_baseline accepts a new opening only in that transaction.
  written_in xid8 NOT NULL DEFAULT pg_catalog.pg_current_xact_id(),
  CONSTRAINT account_opening_corrections_user_id_id_key UNIQUE (user_id, id),
  CONSTRAINT account_opening_corrections_changes_something CHECK (
    old_opening_balance <> new_opening_balance OR old_opening_as_of <> new_opening_as_of
  ),
  CONSTRAINT account_opening_corrections_scale CHECK (
    private.amount_uses_currency_scale(old_opening_balance, currency_code)
    AND private.amount_uses_currency_scale(new_opening_balance, currency_code)
  ),
  CONSTRAINT account_opening_corrections_account_fk FOREIGN KEY (user_id, account_id, currency_code)
    REFERENCES public.accounts(user_id, id, currency_code) ON DELETE RESTRICT
);

CREATE INDEX account_opening_corrections_account_idx
  ON public.account_opening_corrections(user_id, account_id, corrected_at DESC);

ALTER TABLE public.account_opening_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_opening_corrections FORCE ROW LEVEL SECURITY;

CREATE POLICY account_opening_corrections_owner_only ON public.account_opening_corrections
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));

REVOKE ALL ON TABLE public.account_opening_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.account_opening_corrections TO authenticated;

CREATE FUNCTION private.reject_opening_correction_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'opening balance corrections are append-only';
END;
$$;
REVOKE ALL ON FUNCTION private.reject_opening_correction_mutation() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER account_opening_corrections_reject_mutation
BEFORE UPDATE OR DELETE ON public.account_opening_corrections
FOR EACH ROW EXECUTE FUNCTION private.reject_opening_correction_mutation();

-- The opening amount and date may change only from the old to the new values of a history row written in this same database
-- transaction. No client role can write that table. Identity, owner, type, currency and creation time never change.
CREATE OR REPLACE FUNCTION private.guard_account_baseline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF ROW(NEW.id, NEW.user_id, NEW.account_kind, NEW.currency_code, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.user_id, OLD.account_kind, OLD.currency_code, OLD.created_at) THEN
    RAISE EXCEPTION 'account identity, currency, type, and opening baseline are immutable';
  END IF;

  IF ROW(NEW.opening_balance, NEW.opening_as_of) IS DISTINCT FROM ROW(OLD.opening_balance, OLD.opening_as_of) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.account_opening_corrections AS correction
      WHERE correction.user_id = OLD.user_id
        AND correction.account_id = OLD.id
        AND correction.written_in = pg_catalog.pg_current_xact_id()
        AND correction.old_opening_balance = OLD.opening_balance
        AND correction.old_opening_as_of = OLD.opening_as_of
        AND correction.new_opening_balance = NEW.opening_balance
        AND correction.new_opening_as_of = NEW.opening_as_of
    ) THEN
      RAISE EXCEPTION 'account identity, currency, type, and opening baseline are immutable';
    END IF;
  END IF;

  IF OLD.status = 'archived' THEN
    RAISE EXCEPTION 'archived accounts are immutable' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.correct_account_opening(
  p_account_id uuid,
  p_opening_balance text,
  p_opening_as_of date,
  p_reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account public.accounts%ROWTYPE;
  v_balance numeric;
  v_reason text := NULLIF(pg_catalog.btrim(p_reason), '');
  v_first_opening_before date;
  v_first_opening_after date;
  v_blocking_count bigint;
  v_blocking_first date;
  v_correction_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;

  -- post_transaction locks this row for every entry it writes, and record_investment_valuation locks it too, so neither can
  -- slip in under the date check. An event without an account entry and a moved valuation date do not lock it: accepted for one owner.
  SELECT account.* INTO v_account
  FROM public.accounts AS account
  WHERE account.user_id = v_user_id AND account.id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_account.status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  IF v_account.account_kind NOT IN ('bank', 'cash', 'investment') THEN
    RAISE EXCEPTION 'this account type has no opening balance to correct' USING ERRCODE = '22023';
  END IF;

  IF p_opening_balance IS NULL OR p_opening_balance !~ '^-?[0-9]{1,18}(\.[0-9]{1,4})?$' THEN
    RAISE EXCEPTION 'the opening balance must be a decimal number' USING ERRCODE = '22023';
  END IF;
  v_balance := p_opening_balance::numeric;
  IF NOT private.amount_uses_currency_scale(v_balance, v_account.currency_code) THEN
    RAISE EXCEPTION 'the opening balance must use the currency precision' USING ERRCODE = '22023';
  END IF;
  IF p_opening_as_of IS NULL OR NOT pg_catalog.isfinite(p_opening_as_of) THEN
    RAISE EXCEPTION 'an opening date is required' USING ERRCODE = '22023';
  END IF;
  IF p_opening_as_of > private.owner_local_date(v_user_id) THEN
    RAISE EXCEPTION 'the opening date cannot be after today' USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.length(v_reason) > 500 THEN
    RAISE EXCEPTION 'the reason must have at most 500 characters' USING ERRCODE = '22023';
  END IF;
  IF v_balance = v_account.opening_balance AND p_opening_as_of = v_account.opening_as_of THEN
    RAISE EXCEPTION 'the opening balance and date are unchanged' USING ERRCODE = '22023';
  END IF;

  -- A later opening date must leave nothing behind it: this account's posted entries, its typed values, and the posted
  -- events without an account entry that would then predate every account (post_transaction refuses those).
  IF p_opening_as_of > v_account.opening_as_of THEN
    SELECT LEAST(pg_catalog.min(account.opening_as_of), v_account.opening_as_of),
           LEAST(pg_catalog.min(account.opening_as_of), p_opening_as_of)
    INTO v_first_opening_before, v_first_opening_after
    FROM public.accounts AS account
    WHERE account.user_id = v_user_id AND account.id <> p_account_id;

    SELECT pg_catalog.count(*), pg_catalog.min(dated.dated_on) INTO v_blocking_count, v_blocking_first
    FROM (
      SELECT transaction_row.occurred_on AS dated_on
      FROM public.account_entries AS entry
      JOIN public.transactions AS transaction_row
        ON transaction_row.user_id = entry.user_id AND transaction_row.id = entry.transaction_id
      WHERE entry.user_id = v_user_id AND entry.account_id = p_account_id
        AND transaction_row.status = 'posted' AND transaction_row.occurred_on < p_opening_as_of
      UNION ALL
      SELECT valuation.valued_on
      FROM public.investment_valuations AS valuation
      WHERE valuation.user_id = v_user_id AND valuation.account_id = p_account_id
        AND valuation.valued_on < p_opening_as_of
      UNION ALL
      SELECT transaction_row.occurred_on
      FROM public.transactions AS transaction_row
      WHERE transaction_row.user_id = v_user_id AND transaction_row.status = 'posted'
        AND transaction_row.occurred_on >= v_first_opening_before AND transaction_row.occurred_on < v_first_opening_after
        AND NOT EXISTS (
          SELECT 1 FROM public.account_entries AS entry
          WHERE entry.user_id = transaction_row.user_id AND entry.transaction_id = transaction_row.id
        )
    ) AS dated;
    IF v_blocking_count > 0 THEN
      RAISE EXCEPTION 'entries are dated before the new opening date' USING ERRCODE = '22023',
        DETAIL = pg_catalog.format('%s %s', v_blocking_count, pg_catalog.to_char(v_blocking_first, 'YYYY-MM-DD'));
    END IF;
  END IF;

  -- The history row comes first: guard_account_baseline looks for it.
  INSERT INTO public.account_opening_corrections (
    user_id, account_id, currency_code, old_opening_balance, new_opening_balance, old_opening_as_of, new_opening_as_of, reason
  ) VALUES (
    v_user_id, p_account_id, v_account.currency_code, v_account.opening_balance, v_balance,
    v_account.opening_as_of, p_opening_as_of, v_reason
  )
  RETURNING id INTO v_correction_id;

  UPDATE public.accounts
  SET opening_balance = v_balance, opening_as_of = p_opening_as_of
  WHERE user_id = v_user_id AND id = p_account_id;

  RETURN v_correction_id;
END;
$$;

REVOKE ALL ON FUNCTION public.correct_account_opening(uuid, text, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.correct_account_opening(uuid, text, date, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
