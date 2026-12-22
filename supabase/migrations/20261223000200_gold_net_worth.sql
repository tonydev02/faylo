BEGIN;

-- Issue #110: gold accounts count in Estimated net worth exactly like a valued investment account (#108). The shared
-- formula private.investment_values_on now also values each gold account: grams held on the day (starting plus buys,
-- minus sells, dated on or before it) times the latest price per gram on or before it, rounded to whole yen. Half a yen
-- rounds away from zero, the same rule as the Estimated net worth conversion. Gold has no transfer movements in its
-- value: a transfer into or out of a gold account never changes it. No price yet means no value.

CREATE OR REPLACE FUNCTION private.investment_values_on(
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
  ),
  investment_values AS (
    SELECT latest.account_id,
           latest.id AS valuation_id,
           latest.valued_on,
           latest.value_amount,
           COALESCE(movement.amount, 0::numeric) AS transfers_since,
           latest.value_amount + COALESCE(movement.amount, 0::numeric) AS balance
    FROM latest
    LEFT JOIN movements_since AS movement ON movement.account_id = latest.account_id
  ),
  latest_price AS (
    SELECT DISTINCT ON (entry.account_id)
           entry.account_id,
           entry.id AS price_id,
           entry.occurred_on,
           entry.price_per_gram
    FROM public.gold_entries AS entry
    WHERE entry.user_id = p_user_id
      AND entry.kind = 'price'
      AND entry.occurred_on <= p_day
    ORDER BY entry.account_id, entry.occurred_on DESC
  ),
  grams_held AS (
    SELECT entry.account_id,
           pg_catalog.sum(CASE WHEN entry.kind = 'sell' THEN -entry.grams ELSE entry.grams END) AS grams
    FROM public.gold_entries AS entry
    WHERE entry.user_id = p_user_id
      AND entry.kind IN ('starting', 'buy', 'sell')
      AND entry.occurred_on <= p_day
    GROUP BY entry.account_id
  ),
  gold_values AS (
    SELECT price.account_id,
           price.price_id,
           price.occurred_on,
           pg_catalog.round(COALESCE(held.grams, 0::numeric) * price.price_per_gram) AS value_amount
    FROM latest_price AS price
    LEFT JOIN grams_held AS held ON held.account_id = price.account_id
  )
  SELECT investment_values.account_id,
         investment_values.valuation_id,
         investment_values.valued_on,
         investment_values.value_amount,
         investment_values.transfers_since,
         investment_values.balance
  FROM investment_values
  UNION ALL
  SELECT gold.account_id,
         gold.price_id,
         gold.occurred_on,
         gold.value_amount,
         0::numeric,
         gold.value_amount
  FROM gold_values AS gold;
$$;

-- The current value read now lists gold accounts too, and reports the account kind so the app can tell them apart. Its
-- return type changes (account_kind is added), so it is dropped and recreated with its grants.
DROP FUNCTION public.investment_account_values(timestamptz);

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
  as_of timestamptz,
  account_kind text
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
         p_as_of,
         account.account_kind::text
  FROM public.accounts AS account
  LEFT JOIN private.investment_values_on(v_user_id, v_as_of_date, p_as_of) AS current_value
    ON current_value.account_id = account.id
  WHERE account.user_id = v_user_id
    AND account.account_kind IN ('investment', 'gold')
  ORDER BY account.status, pg_catalog.lower(account.name), account.id;
END;
$$;

REVOKE ALL ON FUNCTION public.investment_account_values(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.investment_account_values(timestamptz) TO authenticated;

-- The daily line (#108, gold #110). An account joins the line on its first value date: its first valuation, or for gold
-- its first price update. The joining balance is its value on that date, which the line leaves out of the change figure.
CREATE OR REPLACE FUNCTION public.investment_account_daily_balances(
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
      AND account.account_kind IN ('investment', 'gold')
      AND account.status = 'active'
      AND account.include_in_assets
  ),
  first_value_days AS (
    SELECT source.account_id, pg_catalog.min(source.value_on) AS first_on
    FROM (
      SELECT valuation.account_id, valuation.valued_on AS value_on
      FROM public.investment_valuations AS valuation
      WHERE valuation.user_id = v_user_id
      UNION ALL
      SELECT entry.account_id, entry.occurred_on AS value_on
      FROM public.gold_entries AS entry
      WHERE entry.user_id = v_user_id
        AND entry.kind = 'price'
    ) AS source
    GROUP BY source.account_id
  ),
  joins AS (
    SELECT first_day.account_id, first_day.first_on, joined.balance AS joining_balance
    FROM first_value_days AS first_day
    JOIN LATERAL private.investment_values_on(v_user_id, first_day.first_on, v_now) AS joined
      ON joined.account_id = first_day.account_id
  ),
  days AS (
    SELECT series.day::date AS day
    FROM pg_catalog.generate_series(p_start_date::timestamp, p_end_date::timestamp, interval '1 day') AS series(day)
  )
  SELECT included.id,
         included.currency_code,
         joins.first_on,
         joins.joining_balance::text,
         days.day,
         daily.balance::text
  FROM included_accounts AS included
  JOIN joins ON joins.account_id = included.id
  CROSS JOIN days
  JOIN LATERAL private.investment_values_on(v_user_id, days.day, v_now) AS daily
    ON daily.account_id = included.id
  ORDER BY included.id, days.day;
END;
$$;

COMMIT;
