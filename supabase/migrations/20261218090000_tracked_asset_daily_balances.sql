BEGIN;

-- R1.2 Tracked Assets line (#70): owner-scoped daily balance reconstruction for included bank and cash accounts.
-- Each row is one included account on one owner-local day on or after its opening date. The balance uses the same
-- rules as public.account_balances_as_of: the immutable opening snapshot plus posted entries dated on or after the
-- opening date, with economic time at or before the statement time. A day's balance includes entries whose
-- owner-local occurred_on is that day or earlier, so the last day matches the current balance exactly.
-- Voided transactions, archived accounts, investment accounts and accounts not marked for inclusion are omitted, as in
-- the current total. The window ends no later than the owner's local today. The function is invoker-rights, so RLS
-- also applies to every read. Each account's balance is its opening snapshot, plus movements before the window, plus a
-- running sum of its daily movements inside the window: one pass over the entries, not one sum per account per day.
CREATE FUNCTION public.tracked_asset_daily_balances(
  p_start_date date,
  p_end_date date
)
RETURNS TABLE (
  account_id uuid,
  account_kind text,
  currency_code text,
  opening_as_of date,
  opening_balance text,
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
  -- A day after the owner's local today has no settled balance yet; the line never reports one.
  IF p_end_date > v_today THEN
    RAISE EXCEPTION 'the daily balance window cannot end after the owner''s local today' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH owner_accounts AS (
    SELECT account.id,
           account.account_kind::text AS account_kind,
           account.currency_code,
           account.opening_as_of,
           account.opening_balance
    FROM public.accounts AS account
    WHERE account.user_id = v_user_id
      AND account.status = 'active'
      AND account.include_in_assets
      AND account.account_kind IN ('bank', 'cash')
  ),
  countable_entries AS (
    SELECT account.id AS account_id,
           transaction_row.occurred_on,
           entry.amount
    FROM owner_accounts AS account
    JOIN public.account_entries AS entry
      ON entry.user_id = v_user_id AND entry.account_id = account.id
    JOIN public.transactions AS transaction_row
      ON transaction_row.user_id = entry.user_id AND transaction_row.id = entry.transaction_id
    WHERE transaction_row.status = 'posted'
      AND transaction_row.occurred_on >= account.opening_as_of
      AND transaction_row.occurred_at <= pg_catalog.statement_timestamp()
  ),
  movements_before_window AS (
    SELECT countable.account_id,
           pg_catalog.sum(countable.amount) AS amount
    FROM countable_entries AS countable
    WHERE countable.occurred_on < p_start_date
    GROUP BY countable.account_id
  ),
  movements_by_day AS (
    SELECT countable.account_id,
           countable.occurred_on AS movement_date,
           pg_catalog.sum(countable.amount) AS amount
    FROM countable_entries AS countable
    WHERE countable.occurred_on >= p_start_date
      AND countable.occurred_on <= p_end_date
    GROUP BY countable.account_id, countable.occurred_on
  ),
  days AS (
    SELECT account.id AS account_id,
           account.account_kind,
           account.currency_code,
           account.opening_as_of,
           account.opening_balance,
           series.balance_ts::date AS balance_date,
           COALESCE(movement.amount, 0::numeric) AS movement_amount
    FROM owner_accounts AS account
    CROSS JOIN LATERAL pg_catalog.generate_series(
      GREATEST(p_start_date, account.opening_as_of)::timestamp,
      p_end_date::timestamp,
      interval '1 day'
    ) AS series(balance_ts)
    LEFT JOIN movements_by_day AS movement
      ON movement.account_id = account.id AND movement.movement_date = series.balance_ts::date
  )
  SELECT daily.account_id,
         daily.account_kind,
         daily.currency_code,
         daily.opening_as_of,
         daily.opening_balance::text,
         daily.balance_date,
         (
           daily.opening_balance
           + COALESCE(before_window.amount, 0::numeric)
           + pg_catalog.sum(daily.movement_amount) OVER (
               PARTITION BY daily.account_id
               ORDER BY daily.balance_date
               ROWS UNBOUNDED PRECEDING
             )
         )::text
  FROM days AS daily
  LEFT JOIN movements_before_window AS before_window
    ON before_window.account_id = daily.account_id
  ORDER BY daily.account_id, daily.balance_date;
END;
$$;

REVOKE ALL ON FUNCTION public.tracked_asset_daily_balances(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracked_asset_daily_balances(date, date) TO authenticated;

COMMIT;
