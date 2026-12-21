BEGIN;

-- Issue #107: typed investment valuations. A valuation is an absolute account value dated by the owner's local date
-- (valued_on), in the account's currency. An investment account's value as of a date is its latest valuation on or
-- before that date plus its posted entries on later local dates up to that date. Entries on the valuation's own local
-- date are already part of the value. Before the first valuation the account has no value. Contributions and the
-- opening snapshot never stand in for a value.

-- Optional cost base on an investment account. Set with the first valuation; #109 adds the later edit path.
ALTER TABLE public.accounts
  ADD COLUMN invested_so_far numeric,
  ADD COLUMN invested_so_far_on date,
  ADD CONSTRAINT accounts_invested_so_far_pair CHECK ((invested_so_far IS NULL) = (invested_so_far_on IS NULL)),
  ADD CONSTRAINT accounts_invested_so_far_investment_only CHECK (invested_so_far IS NULL OR account_kind = 'investment'),
  ADD CONSTRAINT accounts_invested_so_far_scale CHECK (
    invested_so_far IS NULL
    OR (invested_so_far >= 0 AND private.amount_uses_currency_scale(invested_so_far, currency_code))
  );

CREATE TABLE public.investment_valuations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  valued_on date NOT NULL,
  value_amount numeric NOT NULL CHECK (value_amount >= 0),
  note text CHECK (note IS NULL OR pg_catalog.length(pg_catalog.btrim(note)) > 0),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT investment_valuations_user_id_id_key UNIQUE (user_id, id),
  CONSTRAINT investment_valuations_one_per_account_day UNIQUE (user_id, account_id, valued_on),
  CONSTRAINT investment_valuations_value_scale CHECK (private.amount_uses_currency_scale(value_amount, currency_code)),
  CONSTRAINT investment_valuations_account_fk FOREIGN KEY (user_id, account_id, currency_code)
    REFERENCES public.accounts(user_id, id, currency_code) ON DELETE RESTRICT
);

CREATE INDEX investment_valuations_account_latest_idx
  ON public.investment_valuations(user_id, account_id, valued_on DESC);

-- Investment accounts only, enforced in the database as well as in the RPCs. The account's identity is immutable.
CREATE FUNCTION private.guard_investment_valuation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(NEW.id, NEW.user_id, NEW.account_id, NEW.currency_code, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.user_id, OLD.account_id, OLD.currency_code, OLD.created_at) THEN
    RAISE EXCEPTION 'investment valuation account and identity are immutable' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.accounts AS account
    WHERE account.user_id = NEW.user_id
      AND account.id = NEW.account_id
      AND account.account_kind = 'investment'
  ) THEN
    RAISE EXCEPTION 'valuations apply only to investment accounts' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER investment_valuations_guard
BEFORE INSERT OR UPDATE ON public.investment_valuations
FOR EACH ROW EXECUTE FUNCTION private.guard_investment_valuation();

CREATE TRIGGER investment_valuations_touch_updated_at
BEFORE UPDATE ON public.investment_valuations
FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

-- The owner's local date, from user_preferences.timezone (default Asia/Tokyo). Owner-scoped by its argument.
CREATE FUNCTION private.owner_local_date(p_user_id uuid)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (pg_catalog.statement_timestamp() AT TIME ZONE COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = p_user_id),
    'Asia/Tokyo'
  ))::date;
$$;

-- Shared date rule for writes: required, not after the owner's local today, not before the account's opening date.
CREATE FUNCTION private.assert_valuation_date(p_user_id uuid, p_opening_as_of date, p_valued_on date)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF p_valued_on IS NULL THEN
    RAISE EXCEPTION 'a valuation date is required' USING ERRCODE = '22023';
  END IF;
  IF p_valued_on > private.owner_local_date(p_user_id) THEN
    RAISE EXCEPTION 'a valuation cannot be dated after today' USING ERRCODE = '22023';
  END IF;
  IF p_valued_on < p_opening_as_of THEN
    RAISE EXCEPTION 'a valuation cannot be dated before the account opening date' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_investment_valuation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.owner_local_date(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.assert_valuation_date(uuid, date, date) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.investment_valuations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.investment_valuations FORCE ROW LEVEL SECURITY;

CREATE POLICY investment_valuations_owner_only ON public.investment_valuations
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));

REVOKE ALL ON TABLE public.investment_valuations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.investment_valuations TO authenticated;

-- Writes go through the owner-checked RPCs below; clients have no direct insert, update or delete grant.
CREATE FUNCTION public.record_investment_valuation(
  p_account_id uuid,
  p_valued_on date,
  p_value text,
  p_invested_so_far text DEFAULT NULL,
  p_invested_so_far_on date DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account public.accounts%ROWTYPE;
  v_value numeric;
  v_invested numeric;
  v_invested_on date;
  v_valuation_id uuid;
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
    RAISE EXCEPTION 'valuations apply only to investment accounts' USING ERRCODE = '22023';
  END IF;
  IF v_account.status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  PERFORM private.assert_valuation_date(v_user_id, v_account.opening_as_of, p_valued_on);
  IF p_value IS NULL THEN
    RAISE EXCEPTION 'a value is required' USING ERRCODE = '22023';
  END IF;
  v_value := p_value::numeric;

  IF p_invested_so_far IS NOT NULL THEN
    v_invested := p_invested_so_far::numeric;
    v_invested_on := COALESCE(p_invested_so_far_on, p_valued_on);
    IF v_invested_on > private.owner_local_date(v_user_id) THEN
      RAISE EXCEPTION 'the invested-so-far date cannot be after today' USING ERRCODE = '22023';
    END IF;
    UPDATE public.accounts
    SET invested_so_far = v_invested, invested_so_far_on = v_invested_on
    WHERE user_id = v_user_id AND id = p_account_id;
  ELSIF p_invested_so_far_on IS NOT NULL THEN
    RAISE EXCEPTION 'an invested-so-far date needs an amount' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.investment_valuations (user_id, account_id, currency_code, valued_on, value_amount, note)
  VALUES (v_user_id, p_account_id, v_account.currency_code, p_valued_on, v_value, p_note)
  RETURNING id INTO v_valuation_id;
  RETURN v_valuation_id;
END;
$$;

CREATE FUNCTION public.update_investment_valuation(
  p_valuation_id uuid,
  p_valued_on date,
  p_value text,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_valuation public.investment_valuations%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_value numeric;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT valuation.* INTO v_valuation
  FROM public.investment_valuations AS valuation
  WHERE valuation.user_id = v_user_id AND valuation.id = p_valuation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'investment valuation not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT account.* INTO v_account
  FROM public.accounts AS account
  WHERE account.user_id = v_user_id AND account.id = v_valuation.account_id;
  IF v_account.status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  PERFORM private.assert_valuation_date(v_user_id, v_account.opening_as_of, p_valued_on);
  IF p_value IS NULL THEN
    RAISE EXCEPTION 'a value is required' USING ERRCODE = '22023';
  END IF;
  v_value := p_value::numeric;

  -- An invested-so-far date that matched this valuation's old date follows it when the date changes.
  IF v_account.invested_so_far_on = v_valuation.valued_on AND p_valued_on <> v_valuation.valued_on THEN
    UPDATE public.accounts
    SET invested_so_far_on = p_valued_on
    WHERE user_id = v_user_id AND id = v_account.id;
  END IF;

  -- A missing note keeps the stored note; the owner clears it by editing it to a note of its own.
  UPDATE public.investment_valuations
  SET valued_on = p_valued_on, value_amount = v_value, note = COALESCE(p_note, note)
  WHERE user_id = v_user_id AND id = p_valuation_id;
  RETURN p_valuation_id;
END;
$$;

CREATE FUNCTION public.delete_investment_valuation(p_valuation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account_status public.account_status;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT account.status INTO v_account_status
  FROM public.investment_valuations AS valuation
  JOIN public.accounts AS account
    ON account.user_id = valuation.user_id AND account.id = valuation.account_id
  WHERE valuation.user_id = v_user_id AND valuation.id = p_valuation_id
  FOR UPDATE OF valuation;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'investment valuation not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_account_status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.investment_valuations
  WHERE user_id = v_user_id AND id = p_valuation_id;
END;
$$;

-- Read path: one row per investment account (active and archived). value and balance are NULL until the first valuation.
-- The as-of date is the owner's local date of p_as_of. transfers_since sums posted entries on later local dates, up to
-- that date and at or before p_as_of. It is invoker-rights, so RLS also applies to every read.
CREATE FUNCTION public.investment_account_values(p_as_of timestamptz DEFAULT pg_catalog.statement_timestamp())
RETURNS TABLE (
  account_id uuid,
  account_name text,
  currency_code text,
  account_status text,
  invested_so_far text,
  invested_so_far_on date,
  valuation_id uuid,
  valued_on date,
  value_amount text,
  transfers_since text,
  balance text,
  local_today date,
  as_of timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_local_today date;
  v_as_of_date date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_as_of IS NULL THEN
    RAISE EXCEPTION 'balance as-of instant is required' USING ERRCODE = '22023';
  END IF;
  SELECT (pg_catalog.statement_timestamp() AT TIME ZONE COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ))::date INTO v_local_today;
  SELECT (p_as_of AT TIME ZONE COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ))::date INTO v_as_of_date;

  RETURN QUERY
  WITH owner_accounts AS (
    SELECT account.id, account.name, account.currency_code, account.status,
           account.invested_so_far, account.invested_so_far_on
    FROM public.accounts AS account
    WHERE account.user_id = v_user_id
      AND account.account_kind = 'investment'
  ),
  latest_valuation AS (
    SELECT DISTINCT ON (valuation.account_id)
           valuation.account_id, valuation.id, valuation.valued_on, valuation.value_amount
    FROM public.investment_valuations AS valuation
    WHERE valuation.user_id = v_user_id
      AND valuation.valued_on <= v_as_of_date
    ORDER BY valuation.account_id, valuation.valued_on DESC
  ),
  movements_since AS (
    SELECT latest.account_id, pg_catalog.sum(entry.amount) AS amount
    FROM latest_valuation AS latest
    JOIN public.account_entries AS entry
      ON entry.user_id = v_user_id AND entry.account_id = latest.account_id
    JOIN public.transactions AS transaction_row
      ON transaction_row.user_id = entry.user_id AND transaction_row.id = entry.transaction_id
    WHERE transaction_row.status = 'posted'
      AND transaction_row.occurred_on > latest.valued_on
      AND transaction_row.occurred_on <= v_as_of_date
      AND transaction_row.occurred_at <= p_as_of
    GROUP BY latest.account_id
  )
  SELECT account.id,
         account.name,
         account.currency_code,
         account.status::text,
         account.invested_so_far::text,
         account.invested_so_far_on,
         latest.id,
         latest.valued_on,
         latest.value_amount::text,
         CASE WHEN latest.id IS NULL THEN NULL ELSE COALESCE(movement.amount, 0::numeric)::text END,
         CASE WHEN latest.id IS NULL THEN NULL ELSE (latest.value_amount + COALESCE(movement.amount, 0::numeric))::text END,
         v_local_today,
         p_as_of
  FROM owner_accounts AS account
  LEFT JOIN latest_valuation AS latest ON latest.account_id = account.id
  LEFT JOIN movements_since AS movement ON movement.account_id = account.id
  ORDER BY account.status, pg_catalog.lower(account.name), account.id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_investment_valuation(uuid, date, text, text, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_investment_valuation(uuid, date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_investment_valuation(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.investment_account_values(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_investment_valuation(uuid, date, text, text, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_investment_valuation(uuid, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_investment_valuation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.investment_account_values(timestamptz) TO authenticated;

COMMIT;
