BEGIN;

-- Daily running-total source for the Dashboard Cash flow card (R1.2, #66).
-- Same inclusion as monthly_dashboard_totals: posted income/expense, owner-local occurred_on in the month,
-- and occurred_at <= statement_timestamp(). Only days with activity are returned; the client fills the calendar.
CREATE FUNCTION public.monthly_daily_cash_flow(p_month_start date)
RETURNS TABLE (
  occurred_on date,
  transaction_kind text,
  transaction_count bigint,
  resolved_total_jpy text,
  resolved_transaction_count bigint,
  unresolved_transaction_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_timezone text;
  v_as_of timestamptz := pg_catalog.statement_timestamp();
  v_current_month date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_month_start IS NULL
     OR pg_catalog.date_trunc('month', p_month_start::timestamp)::date <> p_month_start THEN
    RAISE EXCEPTION 'month start must be the first calendar day' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_month := pg_catalog.date_trunc('month', v_as_of AT TIME ZONE v_timezone)::date;
  IF p_month_start > v_current_month THEN
    RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT reportable.occurred_on,
         reportable.transaction_kind,
         pg_catalog.count(*) AS transaction_count,
         CASE
           WHEN pg_catalog.count(*) FILTER (WHERE reportable.fx_status = 'resolved') > 0
             THEN pg_catalog.sum(reportable.converted_amount_jpy) FILTER (WHERE reportable.fx_status = 'resolved')::text
         END AS resolved_total_jpy,
         pg_catalog.count(*) FILTER (WHERE reportable.fx_status = 'resolved') AS resolved_transaction_count,
         pg_catalog.count(*) FILTER (WHERE reportable.fx_status IS DISTINCT FROM 'resolved') AS unresolved_transaction_count
  FROM private.monthly_reporting_transactions(
    p_month_start,
    (p_month_start + INTERVAL '1 month')::date,
    v_as_of
  ) AS reportable
  GROUP BY reportable.occurred_on, reportable.transaction_kind
  ORDER BY reportable.occurred_on, reportable.transaction_kind;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_daily_cash_flow(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_daily_cash_flow(date) TO authenticated;

COMMIT;
