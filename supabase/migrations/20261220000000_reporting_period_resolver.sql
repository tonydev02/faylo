BEGIN;

-- Shape-only check: a period key is the first calendar day of some month. It does not depend on the
-- owner's start day, so it stays valid when pay-cycle start days are added.
CREATE FUNCTION private.is_period_key(p_key date)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_key IS NOT NULL AND pg_catalog.date_trunc('month', p_key::timestamp)::date = p_key;
$$;
REVOKE ALL ON FUNCTION private.is_period_key(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.is_period_key(date) TO authenticated;

-- Issue #100: one private resolver for reporting periods (calendar months for now).
-- A reporting period is identified by its period key (the first calendar day of the month).
-- Business-day and pay-cycle shifts (#97) are NOT implemented; the owner argument is accepted so they can use it later.

CREATE FUNCTION private.resolve_reporting_period(p_user_id uuid, p_period_key date)
RETURNS TABLE (
  start_on date,
  end_on date
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL OR p_period_key IS NULL THEN
    RAISE EXCEPTION 'reporting period owner and period key are required' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_period_key(p_period_key) THEN
    RAISE EXCEPTION 'period key must be the first calendar day of a month' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT p_period_key, (p_period_key + INTERVAL '1 month')::date - 1;
END;
$$;
REVOKE ALL ON FUNCTION private.resolve_reporting_period(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.resolve_reporting_period(uuid, date) TO authenticated;

CREATE FUNCTION private.reporting_period_key_for_date(p_user_id uuid, p_local_date date)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL OR p_local_date IS NULL THEN
    RAISE EXCEPTION 'reporting period owner and local date are required' USING ERRCODE = '22023';
  END IF;

  RETURN pg_catalog.date_trunc('month', p_local_date::timestamp)::date;
END;
$$;
REVOKE ALL ON FUNCTION private.reporting_period_key_for_date(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reporting_period_key_for_date(uuid, date) TO authenticated;

-- Read-only period bounds for the owner. Reports expose these so the app never recomputes boundaries.
-- A NULL key means the owner's current period (owner-local today). Future periods are refused.
CREATE FUNCTION public.reporting_period(p_period_key date DEFAULT NULL)
RETURNS TABLE (
  period_key date,
  start_on date,
  end_on date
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
  v_current_key date;
  v_key date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_key := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);

  IF p_period_key IS NULL THEN
    v_key := v_current_key;
  ELSE
    IF NOT private.is_period_key(p_period_key) THEN
      RAISE EXCEPTION 'month start must be the first calendar day' USING ERRCODE = '22023';
    END IF;
    IF p_period_key > v_current_key THEN
      RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
    END IF;
    v_key := p_period_key;
  END IF;

  RETURN QUERY
  SELECT v_key, resolved.start_on, resolved.end_on
  FROM private.resolve_reporting_period(v_user_id, v_key) AS resolved;
END;
$$;
REVOKE ALL ON FUNCTION public.reporting_period(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reporting_period(date) TO authenticated;

-- Reports: same signatures, return shapes, inclusion rules and error messages. Only the period bounds change source.

CREATE OR REPLACE FUNCTION public.transaction_totals(p_month_start date DEFAULT NULL)
RETURNS TABLE (
  transaction_kind text,
  currency_code text,
  total_amount text,
  transaction_count bigint,
  resolved_total_jpy text,
  resolved_transaction_count bigint,
  unresolved_transaction_count bigint,
  included_transaction_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_timezone text;
  v_month_start date;
  v_period_start date;
  v_period_end date;
  v_as_of timestamptz := pg_catalog.statement_timestamp();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_month_start IS NOT NULL
     AND NOT private.is_period_key(p_month_start) THEN
    RAISE EXCEPTION 'month start must be the first calendar day'
      USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_month_start := COALESCE(p_month_start,
    private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date));
  SELECT resolved.start_on, resolved.end_on
  INTO v_period_start, v_period_end
  FROM private.resolve_reporting_period(v_user_id, v_month_start) AS resolved;

  RETURN QUERY
  WITH included AS (
    SELECT *
    FROM private.monthly_reporting_transactions(
      v_period_start,
      v_period_end + 1,
      v_as_of
    )
  ),
  native AS (
    SELECT included.transaction_kind,
           included.currency_code,
           pg_catalog.sum(included.amount)::text AS total_amount,
           pg_catalog.count(*) AS transaction_count
    FROM included
    GROUP BY included.transaction_kind, included.currency_code
  ),
  reporting AS (
    SELECT included.transaction_kind,
           pg_catalog.sum(included.converted_amount_jpy) FILTER (WHERE included.fx_status = 'resolved') AS resolved_total_jpy,
           pg_catalog.count(*) FILTER (WHERE included.fx_status = 'resolved') AS resolved_transaction_count,
           pg_catalog.count(*) FILTER (WHERE included.fx_status IS DISTINCT FROM 'resolved') AS unresolved_transaction_count,
           pg_catalog.count(*) AS included_transaction_count
    FROM included
    GROUP BY included.transaction_kind
  )
  SELECT native.transaction_kind,
         native.currency_code,
         native.total_amount,
         native.transaction_count,
         CASE WHEN reporting.resolved_transaction_count > 0 THEN reporting.resolved_total_jpy::text END,
         reporting.resolved_transaction_count,
         reporting.unresolved_transaction_count,
         reporting.included_transaction_count
  FROM native
  JOIN reporting ON reporting.transaction_kind = native.transaction_kind
  ORDER BY native.transaction_kind, native.currency_code;
END;
$$;
REVOKE ALL ON FUNCTION public.transaction_totals(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transaction_totals(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.monthly_dashboard_totals(
  p_month_start date DEFAULT NULL,
  p_month_count integer DEFAULT 6
)
RETURNS TABLE (
  month_start date,
  transaction_kind text,
  currency_code text,
  total_amount text,
  transaction_count bigint,
  resolved_total_jpy text,
  resolved_transaction_count bigint,
  unresolved_transaction_count bigint,
  included_transaction_count bigint,
  coverage_status text,
  comparable_to_previous boolean,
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
  v_first_month date;
  v_range_start date;
  v_range_end date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_month_count IS NULL OR p_month_count < 1 OR p_month_count > 12 THEN
    RAISE EXCEPTION 'month count must be between 1 and 12' USING ERRCODE = '22023';
  END IF;
  IF p_month_start IS NOT NULL
     AND NOT private.is_period_key(p_month_start) THEN
    RAISE EXCEPTION 'month start must be the first calendar day' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_month := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);
  v_month_start := COALESCE(p_month_start, v_current_month);
  IF v_month_start > v_current_month THEN
    RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
  END IF;
  v_first_month := (v_month_start - ((p_month_count - 1) * INTERVAL '1 month'))::date;
  SELECT resolved.start_on INTO v_range_start
  FROM private.resolve_reporting_period(v_user_id, v_first_month) AS resolved;
  SELECT resolved.end_on + 1 INTO v_range_end
  FROM private.resolve_reporting_period(v_user_id, v_month_start) AS resolved;

  RETURN QUERY
  WITH month_grid AS (
    SELECT keys.month_start,
           resolved.start_on,
           resolved.end_on
    FROM (
      SELECT generated.month_start::date AS month_start
      FROM pg_catalog.generate_series(
        (v_first_month - INTERVAL '1 month')::date,
        v_month_start,
        INTERVAL '1 month'
      ) AS generated(month_start)
    ) AS keys
    CROSS JOIN LATERAL private.resolve_reporting_period(v_user_id, keys.month_start) AS resolved
  ),
  coverage_raw AS (
    SELECT month_grid.month_start,
           pg_catalog.count(account.id)::integer AS account_count,
           pg_catalog.count(account.id) FILTER (WHERE account.opening_as_of <= month_grid.start_on)::integer AS open_at_start_count,
           pg_catalog.count(account.id) FILTER (
             WHERE account.opening_as_of <= month_grid.end_on
           )::integer AS open_by_end_count,
           COALESCE(
             pg_catalog.string_agg(
               account.id::text || ':' || CASE
                 WHEN account.opening_as_of <= month_grid.start_on THEN 'open_full_month'
                 WHEN account.opening_as_of <= month_grid.end_on THEN 'opened_during_month'
                 ELSE 'not_open'
               END,
               ',' ORDER BY account.id
             ) FILTER (WHERE account.id IS NOT NULL),
             ''
           ) AS coverage_signature
    FROM month_grid
    LEFT JOIN public.accounts AS account ON account.user_id = v_user_id
    GROUP BY month_grid.month_start, month_grid.start_on, month_grid.end_on
  ),
  coverage_classified AS (
    SELECT coverage_raw.month_start,
           CASE
             WHEN coverage_raw.account_count = 0 OR coverage_raw.open_by_end_count = 0 THEN 'insufficient_history'
             WHEN coverage_raw.open_at_start_count = coverage_raw.account_count THEN 'fully_tracked'
             ELSE 'partial_account_coverage'
           END AS coverage_status,
           coverage_raw.coverage_signature
    FROM coverage_raw
  ),
  coverage_lagged AS (
    SELECT coverage_classified.month_start,
           coverage_classified.coverage_status,
           coverage_classified.coverage_signature,
           pg_catalog.lag(coverage_classified.month_start) OVER (ORDER BY coverage_classified.month_start) AS previous_month_start,
           pg_catalog.lag(coverage_classified.coverage_status) OVER (ORDER BY coverage_classified.month_start) AS previous_coverage_status,
           pg_catalog.lag(coverage_classified.coverage_signature) OVER (ORDER BY coverage_classified.month_start) AS previous_coverage_signature
    FROM coverage_classified
  ),
  report_months AS (
    SELECT coverage_lagged.month_start,
           coverage_lagged.coverage_status,
           (
             coverage_lagged.month_start < v_current_month
             AND coverage_lagged.previous_month_start = (coverage_lagged.month_start - INTERVAL '1 month')::date
             AND coverage_lagged.coverage_status <> 'insufficient_history'
             AND coverage_lagged.previous_coverage_status <> 'insufficient_history'
             AND coverage_lagged.coverage_signature = coverage_lagged.previous_coverage_signature
           ) AS comparable_to_previous
    FROM coverage_lagged
    WHERE coverage_lagged.month_start >= v_first_month
  ),
  included AS (
    SELECT grid.month_start,
           reportable.transaction_kind,
           reportable.currency_code,
           reportable.amount,
           reportable.fx_status,
           reportable.converted_amount_jpy
    FROM private.monthly_reporting_transactions(
      v_range_start,
      v_range_end,
      v_as_of
    ) AS reportable
    JOIN month_grid AS grid
      ON reportable.occurred_on BETWEEN grid.start_on AND grid.end_on
  ),
  native AS (
    SELECT included.month_start,
           included.transaction_kind,
           included.currency_code,
           pg_catalog.sum(included.amount)::text AS total_amount,
           pg_catalog.count(*) AS transaction_count
    FROM included
    GROUP BY included.month_start, included.transaction_kind, included.currency_code
  ),
  reporting AS (
    SELECT included.month_start,
           included.transaction_kind,
           pg_catalog.sum(included.converted_amount_jpy) FILTER (WHERE included.fx_status = 'resolved') AS resolved_total_jpy,
           pg_catalog.count(*) FILTER (WHERE included.fx_status = 'resolved') AS resolved_transaction_count,
           pg_catalog.count(*) FILTER (WHERE included.fx_status IS DISTINCT FROM 'resolved') AS unresolved_transaction_count,
           pg_catalog.count(*) AS included_transaction_count
    FROM included
    GROUP BY included.month_start, included.transaction_kind
  ),
  report_kinds AS (
    SELECT report_months.month_start, kinds.transaction_kind, report_months.coverage_status,
           report_months.comparable_to_previous
    FROM report_months
    CROSS JOIN (VALUES ('income'::text), ('expense'::text)) AS kinds(transaction_kind)
  ),
  populated_rows AS (
    SELECT native.month_start,
           native.transaction_kind,
           native.currency_code,
           native.total_amount,
           native.transaction_count,
           CASE WHEN reporting.resolved_transaction_count > 0 THEN reporting.resolved_total_jpy::text END AS resolved_total_jpy,
           reporting.resolved_transaction_count,
           reporting.unresolved_transaction_count,
           reporting.included_transaction_count
    FROM native
    JOIN reporting USING (month_start, transaction_kind)
  ),
  empty_rows AS (
    SELECT report_kinds.month_start,
           report_kinds.transaction_kind,
           NULL::text AS currency_code,
           NULL::text AS total_amount,
           0::bigint AS transaction_count,
           NULL::text AS resolved_total_jpy,
           0::bigint AS resolved_transaction_count,
           0::bigint AS unresolved_transaction_count,
           0::bigint AS included_transaction_count
    FROM report_kinds
    WHERE NOT EXISTS (
      SELECT 1 FROM native
      WHERE native.month_start = report_kinds.month_start
        AND native.transaction_kind = report_kinds.transaction_kind
    )
  ),
  all_rows AS (
    SELECT * FROM populated_rows
    UNION ALL
    SELECT * FROM empty_rows
  )
  SELECT all_rows.month_start,
         all_rows.transaction_kind,
         all_rows.currency_code,
         all_rows.total_amount,
         all_rows.transaction_count,
         all_rows.resolved_total_jpy,
         all_rows.resolved_transaction_count,
         all_rows.unresolved_transaction_count,
         all_rows.included_transaction_count,
         report_kinds.coverage_status,
         report_kinds.comparable_to_previous,
         v_as_of
  FROM all_rows
  JOIN report_kinds USING (month_start, transaction_kind)
  ORDER BY all_rows.month_start, all_rows.transaction_kind, all_rows.currency_code NULLS FIRST;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_dashboard_totals(date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_dashboard_totals(date, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.monthly_category_spending(p_month_start date)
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
  budget_limit_jpy text,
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
    WHERE reportable.transaction_kind = 'expense'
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
  ),
  candidates AS (
    SELECT native.category_id FROM native
    UNION
    SELECT budget.category_id
    FROM public.category_budgets AS budget
    WHERE budget.user_id = v_user_id AND budget.month_start = v_month_start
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
         budget.limit_jpy::text,
         v_as_of
  FROM candidates
  JOIN public.categories AS category
    ON category.user_id = v_user_id AND category.id = candidates.category_id
  LEFT JOIN public.categories AS parent
    ON parent.user_id = category.user_id AND parent.id = category.parent_id
  LEFT JOIN native ON native.category_id = category.id
  LEFT JOIN reporting ON reporting.category_id = category.id
  LEFT JOIN public.category_budgets AS budget
    ON budget.user_id = category.user_id
   AND budget.category_id = category.id
   AND budget.month_start = v_month_start
  ORDER BY parent.name NULLS FIRST, category.name, native.currency_code NULLS FIRST;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_category_spending(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_category_spending(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.monthly_daily_cash_flow(p_month_start date)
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
  SELECT resolved.start_on, resolved.end_on
  INTO v_period_start, v_period_end
  FROM private.resolve_reporting_period(v_user_id, p_month_start) AS resolved;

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
    v_period_start,
    v_period_end + 1,
    v_as_of
  ) AS reportable
  GROUP BY reportable.occurred_on, reportable.transaction_kind
  ORDER BY reportable.occurred_on, reportable.transaction_kind;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_daily_cash_flow(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_daily_cash_flow(date) TO authenticated;

COMMIT;
