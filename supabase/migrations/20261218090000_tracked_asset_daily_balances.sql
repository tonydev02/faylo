BEGIN;

-- R1.2 Tracked Assets line (#70): owner-scoped daily balance reconstruction for included bank and cash accounts.
-- Each row is one included account on one owner-local day on or after its opening date. The balance uses the same
-- rules as public.account_balances_as_of: the immutable opening snapshot plus posted entries dated on or after the
-- opening date, with economic time at or before the statement time. A day's balance includes entries whose
-- owner-local occurred_on is that day or earlier, so the last day matches the current balance exactly.
-- Voided transactions, archived accounts, investment accounts and accounts not marked for inclusion are excluded,
-- the same as the current Tracked Assets total. The function is invoker-rights, so RLS also applies to every read.
CREATE FUNCTION public.tracked_asset_daily_balances(
  p_start_date date,
  p_end_date date
)
RETURNS TABLE (
  account_id uuid,
  account_kind text,
  currency_code text,
  opening_as_of date,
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

  RETURN QUERY
  SELECT account.id,
         account.account_kind::text,
         account.currency_code,
         account.opening_as_of,
         series.balance_ts::date,
         (
           account.opening_balance + COALESCE((
             SELECT pg_catalog.sum(entry.amount)
             FROM public.account_entries AS entry
             JOIN public.transactions AS transaction_row
               ON transaction_row.user_id = entry.user_id AND transaction_row.id = entry.transaction_id
             WHERE entry.user_id = account.user_id
               AND entry.account_id = account.id
               AND transaction_row.status = 'posted'
               AND transaction_row.occurred_on >= account.opening_as_of
               AND transaction_row.occurred_on <= series.balance_ts::date
               AND transaction_row.occurred_at <= pg_catalog.statement_timestamp()
           ), 0::numeric)
         )::text
  FROM public.accounts AS account
  CROSS JOIN LATERAL pg_catalog.generate_series(
    GREATEST(p_start_date, account.opening_as_of)::timestamp,
    p_end_date::timestamp,
    interval '1 day'
  ) AS series(balance_ts)
  WHERE account.user_id = v_user_id
    AND account.status = 'active'
    AND account.include_in_assets
    AND account.account_kind IN ('bank', 'cash')
  ORDER BY account.id, series.balance_ts;
END;
$$;

REVOKE ALL ON FUNCTION public.tracked_asset_daily_balances(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tracked_asset_daily_balances(date, date) TO authenticated;

COMMIT;
