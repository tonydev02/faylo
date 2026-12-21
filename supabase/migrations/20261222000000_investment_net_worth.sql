BEGIN;

-- Issue #108: investment values in Estimated net worth.
--
-- The value of an investment account on an owner-local day is its latest valuation on or before that day, plus posted
-- entries dated after that valuation's date and no later than that day, at or before the statement time. Entries on the
-- valuation's own date are already inside the valuation. Before the first valuation there is no value; contributions and
-- the opening snapshot never stand in for one. This is the #107 formula, moved into one helper so the current value
-- (investment_account_values), the card total and the daily line (investment_account_daily_balances) cannot drift apart.

-- The formula. Invoker-rights: RLS applies to every table it reads, and the caller passes the owner it has checked.
CREATE FUNCTION private.investment_values_on(
  p_user_id uuid,
  p_day date,
  p_as_of timestamptz
)
RETURNS TABLE (
  account_id uuid,
  valuation_id uuid,
  valued_on date,
  value_amount numeric,
  transfers_since numeric,
  balance numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH latest AS (
    SELECT DISTINCT ON (valuation.account_id)
           valuation.account_id,
           valuation.id,
           valuation.valued_on,
           valuation.value_amount
    FROM public.investment_valuations AS valuation
    WHERE valuation.user_id = p_user_id
      AND valuation.valued_on <= p_day
    ORDER BY valuation.account_id, valuation.valued_on DESC
  ),
  movements_since AS (
    SELECT latest.account_id,
           pg_catalog.sum(entry.amount) AS amount
    FROM latest
    JOIN public.account_entries AS entry
      ON entry.user_id = p_user_id AND entry.account_id = latest.account_id
    JOIN public.transactions AS transaction_row
      ON transaction_row.user_id = entry.user_id AND transaction_row.id = entry.transaction_id
    WHERE transaction_row.status = 'posted'
      AND transaction_row.occurred_on > latest.valued_on
      AND transaction_row.occurred_on <= p_day
      AND transaction_row.occurred_at <= p_as_of
    GROUP BY latest.account_id
  )
  SELECT latest.account_id,
         latest.id,
         latest.valued_on,
         latest.value_amount,
         COALESCE(movement.amount, 0::numeric),
         latest.value_amount + COALESCE(movement.amount, 0::numeric)
  FROM latest
  LEFT JOIN movements_since AS movement ON movement.account_id = latest.account_id;
$$;

-- Read path for the current value: one row per investment account, active and archived, as before. Its output shape is
-- unchanged; only its body now calls the shared formula.
CREATE OR REPLACE FUNCTION public.investment_account_values(p_as_of timestamptz DEFAULT pg_catalog.statement_timestamp())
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
  SELECT account.id,
         account.name,
         account.currency_code,
         account.status::text,
         account.invested_so_far::text,
         account.invested_so_far_on,
         current_value.valuation_id,
         current_value.valued_on,
         current_value.value_amount::text,
         current_value.transfers_since::text,
         current_value.balance::text,
         v_local_today,
         p_as_of
  FROM public.accounts AS account
  LEFT JOIN private.investment_values_on(v_user_id, v_as_of_date, p_as_of) AS current_value
    ON current_value.account_id = account.id
  WHERE account.user_id = v_user_id
    AND account.account_kind = 'investment'
  ORDER BY account.status, pg_catalog.lower(account.name), account.id;
END;
$$;

-- Daily line rows: one row per included, active investment account per owner-local day from its first valuation through
-- p_end_date. A day with no valuation yet has no row. joined_on and joining_balance are the account's first valuation,
-- which is what the line counts as the account joining (the same role the opening snapshot plays for bank and cash).
-- Only active accounts marked for inclusion are listed; the app applies the same rule to the card total.
CREATE FUNCTION public.investment_account_daily_balances(
  p_start_date date,
  p_end_date date
)
RETURNS TABLE (
  account_id uuid,
  currency_code text,
  joined_on date,
  joining_balance text,
  balance_date date,
  balance text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_timezone text;
  v_today date;
  v_now timestamptz := pg_catalog.statement_timestamp();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date THEN
    RAISE EXCEPTION 'a start date and an end date on or after it are required' USING ERRCODE = '22023';
  END IF;
  -- The longest Dashboard window is 90 days; a larger request is refused rather than scanned.
  IF p_end_date - p_start_date > 90 THEN
    RAISE EXCEPTION 'the daily balance window is at most 90 days' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE((
    SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id
  ), 'Asia/Tokyo')
  INTO v_timezone;
  v_today := (pg_catalog.statement_timestamp() AT TIME ZONE v_timezone)::date;
  IF p_end_date > v_today THEN
    RAISE EXCEPTION 'the daily balance window cannot end after the owner''s local today' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH included_accounts AS (
    SELECT account.id, account.currency_code
    FROM public.accounts AS account
    WHERE account.user_id = v_user_id
      AND account.account_kind = 'investment'
      AND account.status = 'active'
      AND account.include_in_assets
  ),
  first_valuations AS (
    SELECT DISTINCT ON (valuation.account_id)
           valuation.account_id,
           valuation.valued_on,
           valuation.value_amount
    FROM public.investment_valuations AS valuation
    WHERE valuation.user_id = v_user_id
    ORDER BY valuation.account_id, valuation.valued_on ASC
  ),
  days AS (
    SELECT series.day::date AS day
    FROM pg_catalog.generate_series(p_start_date::timestamp, p_end_date::timestamp, interval '1 day') AS series(day)
  )
  SELECT included.id,
         included.currency_code,
         first_value.valued_on,
         first_value.value_amount::text,
         days.day,
         daily.balance::text
  FROM included_accounts AS included
  JOIN first_valuations AS first_value ON first_value.account_id = included.id
  CROSS JOIN days
  JOIN LATERAL private.investment_values_on(v_user_id, days.day, v_now) AS daily
    ON daily.account_id = included.id
  ORDER BY included.id, days.day;
END;
$$;

REVOKE ALL ON FUNCTION private.investment_values_on(uuid, date, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.investment_values_on(uuid, date, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.investment_account_values(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.investment_account_values(timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.investment_account_daily_balances(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.investment_account_daily_balances(date, date) TO authenticated;

COMMIT;
