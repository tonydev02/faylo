BEGIN;

-- Issue #130: each income category's received total for one reporting period, for the Categories income tab.
-- Same rules as monthly_category_spending (#128): the owner's reporting period, posted income only, the latest FX
-- snapshot per transaction, converted yen summed for resolved rows and unresolved rows counted apart. Transfers,
-- card settlements and balance adjustments are not income and are excluded. Archived categories are still returned.
-- No budget is read: income is not budgeted. Nothing existing changes.
CREATE FUNCTION public.monthly_category_income(p_month_start date)
RETURNS TABLE (
  category_id uuid,
  category_name text,
  parent_category_name text,
  currency_code text,
  native_total text,
  transaction_count bigint,
  resolved_total_jpy text,
  resolved_transaction_count bigint,
  unresolved_transaction_count bigint,
  included_transaction_count bigint,
  as_of timestamptz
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
  v_month_start date;
  v_period_start date;
  v_period_end date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_month_start IS NULL
     OR NOT private.is_period_key(p_month_start) THEN
    RAISE EXCEPTION 'month start must be the first calendar day' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_month := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);
  IF p_month_start > v_current_month THEN
    RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
  END IF;
  v_month_start := p_month_start;
  SELECT resolved.start_on, resolved.end_on
  INTO v_period_start, v_period_end
  FROM private.resolve_reporting_period(v_user_id, v_month_start) AS resolved;

  RETURN QUERY
  WITH included AS (
    SELECT reportable.category_id,
           reportable.currency_code,
           reportable.amount,
           reportable.fx_status,
           reportable.converted_amount_jpy
    FROM private.monthly_reporting_transactions(
      v_period_start,
      v_period_end + 1,
      v_as_of
    ) AS reportable
    WHERE reportable.transaction_kind = 'income'
  ),
  native AS (
    SELECT included.category_id,
           included.currency_code,
           pg_catalog.sum(included.amount)::text AS native_total,
           pg_catalog.count(*) AS transaction_count
    FROM included
    GROUP BY included.category_id, included.currency_code
  ),
  reporting AS (
    SELECT included.category_id,
           pg_catalog.sum(included.converted_amount_jpy) FILTER (WHERE included.fx_status = 'resolved') AS resolved_total_jpy,
           pg_catalog.count(*) FILTER (WHERE included.fx_status = 'resolved') AS resolved_transaction_count,
           pg_catalog.count(*) FILTER (WHERE included.fx_status IS DISTINCT FROM 'resolved') AS unresolved_transaction_count,
           pg_catalog.count(*) AS included_transaction_count
    FROM included
    GROUP BY included.category_id
  )
  SELECT category.id,
         category.name,
         parent.name,
         native.currency_code,
         native.native_total,
         COALESCE(native.transaction_count, 0::bigint),
         CASE WHEN reporting.resolved_transaction_count > 0 THEN reporting.resolved_total_jpy::text END,
         COALESCE(reporting.resolved_transaction_count, 0::bigint),
         COALESCE(reporting.unresolved_transaction_count, 0::bigint),
         COALESCE(reporting.included_transaction_count, 0::bigint),
         v_as_of
  FROM native
  JOIN public.categories AS category
    ON category.user_id = v_user_id AND category.id = native.category_id
  LEFT JOIN public.categories AS parent
    ON parent.user_id = category.user_id AND parent.id = category.parent_id
  LEFT JOIN reporting ON reporting.category_id = category.id
  ORDER BY parent.name NULLS FIRST, category.name, native.currency_code NULLS FIRST;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_category_income(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_category_income(date) TO authenticated;

COMMIT;
