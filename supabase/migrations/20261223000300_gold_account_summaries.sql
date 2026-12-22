BEGIN;

-- Issue #110 review items 4 to 6: the Accounts list and the Dashboard need, per gold account, only the grams held today and
-- whether it has any entry. This owner-scoped read returns one row per gold account, so neither page loads every entry.
-- Grams held follow the same rule as the value: starting plus buys minus sells dated on or before the day.

CREATE FUNCTION public.gold_account_summaries(p_day date)
RETURNS TABLE (
  account_id uuid,
  grams_held text,
  entry_count integer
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
  IF p_day IS NULL THEN
    RAISE EXCEPTION 'summary day is required' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT account.id,
         pg_catalog.coalesce(
           pg_catalog.sum(CASE WHEN entry.kind = 'sell' THEN -entry.grams ELSE entry.grams END)
             FILTER (WHERE entry.kind IN ('starting', 'buy', 'sell') AND entry.occurred_on <= p_day),
           0
         )::text,
         pg_catalog.count(entry.id)::integer
  FROM public.accounts AS account
  LEFT JOIN public.gold_entries AS entry
    ON entry.account_id = account.id
   AND entry.user_id = v_user_id
  WHERE account.user_id = v_user_id
    AND account.account_kind = 'gold'
  GROUP BY account.id, account.name
  ORDER BY pg_catalog.lower(account.name), account.id;
END;
$$;

REVOKE ALL ON FUNCTION public.gold_account_summaries(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gold_account_summaries(date) TO authenticated;

COMMIT;
