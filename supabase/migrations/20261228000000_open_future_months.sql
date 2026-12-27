-- Issue #231: the next 12 reporting periods can be read. Past and current periods return exactly what they returned before.
-- No table and no row changes. No BEGIN/COMMIT here, as in the other recent migrations.

-- Rows of future periods are included only when the caller passes p_future_from. With NULL (every existing caller, and every past
-- or current period) the added condition is NULL, so the filter is the old one: occurred_at <= p_as_of.
DROP FUNCTION private.monthly_reporting_transactions(date, date, timestamptz);
CREATE FUNCTION private.monthly_reporting_transactions(
  p_occurred_from date,
  p_occurred_before date,
  p_as_of timestamptz,
  p_future_from date DEFAULT NULL -- #231
)
RETURNS TABLE (
  transaction_id uuid,
  transaction_kind text,
  occurred_on date,
  amount numeric,
  currency_code text,
  category_id uuid,
  fx_status text,
  converted_amount_jpy numeric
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
  IF p_occurred_from IS NULL OR p_occurred_before IS NULL OR p_occurred_from >= p_occurred_before OR p_as_of IS NULL THEN
    RAISE EXCEPTION 'valid reporting date range and as-of instant are required' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT transaction_row.id,
         transaction_row.transaction_kind::text,
         transaction_row.occurred_on,
         transaction_row.amount,
         transaction_row.currency_code,
         transaction_row.category_id,
         latest_snapshot.status,
         latest_snapshot.converted_amount_jpy
  FROM public.transactions AS transaction_row
  LEFT JOIN LATERAL (
    SELECT snapshot.status, snapshot.converted_amount_jpy
    FROM public.transaction_reporting_fx_snapshots AS snapshot
    WHERE snapshot.user_id = transaction_row.user_id
      AND snapshot.transaction_id = transaction_row.id
    ORDER BY snapshot.revision DESC
    LIMIT 1
  ) AS latest_snapshot ON true
  WHERE transaction_row.user_id = v_user_id
    AND transaction_row.status = 'posted'
    AND transaction_row.transaction_kind IN ('income', 'expense')
    AND transaction_row.occurred_on >= p_occurred_from
    AND transaction_row.occurred_on < p_occurred_before
    AND (transaction_row.occurred_at <= p_as_of OR transaction_row.occurred_on >= p_future_from); -- #231
END;
$$;
REVOKE ALL ON FUNCTION private.monthly_reporting_transactions(date, date, timestamptz, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.monthly_reporting_transactions(date, date, timestamptz, date) TO authenticated;

-- The one rule for future periods. NULL for a past or current period. For one of the next 12 periods: the first day after the
-- current period, so later days of the current period stay out until their date. Further ahead is refused.
CREATE FUNCTION private.future_reporting_from(p_user_id uuid, p_period_key date, p_current_key date)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF p_user_id IS NULL OR p_period_key IS NULL OR p_current_key IS NULL THEN
    RAISE EXCEPTION 'reporting period owner and period keys are required' USING ERRCODE = '22023';
  END IF;
  IF p_period_key <= p_current_key THEN
    RETURN NULL;
  END IF;
  IF p_period_key > (p_current_key + INTERVAL '12 months')::date THEN
    RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT resolved.end_on + 1 FROM private.resolve_reporting_period(p_user_id, p_current_key) AS resolved);
END;
$$;
REVOKE ALL ON FUNCTION private.future_reporting_from(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.future_reporting_from(uuid, date, date) TO authenticated;

-- The 12 periods after the current one, nearest first. reporting_periods (current and earlier) is unchanged.
CREATE FUNCTION public.upcoming_reporting_periods()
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
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_key := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);

  RETURN QUERY
  SELECT keys.key, resolved.start_on, resolved.end_on
  FROM (
    SELECT (v_current_key + pg_catalog.make_interval(months => generated.step))::date AS key
    FROM pg_catalog.generate_series(1, 12) AS generated(step)
  ) AS keys
  CROSS JOIN LATERAL private.resolve_reporting_period(v_user_id, keys.key) AS resolved
  ORDER BY keys.key;
END;
$$;
REVOKE ALL ON FUNCTION public.upcoming_reporting_periods() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upcoming_reporting_periods() TO authenticated;

CREATE OR REPLACE FUNCTION public.reporting_period(p_period_key date DEFAULT NULL)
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
    PERFORM private.future_reporting_from(v_user_id, p_period_key, v_current_key); -- #231
    v_key := p_period_key;
  END IF;

  RETURN QUERY
  SELECT v_key, resolved.start_on, resolved.end_on
  FROM private.resolve_reporting_period(v_user_id, v_key) AS resolved;
END;
$$;
REVOKE ALL ON FUNCTION public.reporting_period(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reporting_period(date) TO authenticated;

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
  v_future_from date; -- #231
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
  v_future_from := private.future_reporting_from(v_user_id, v_month_start, v_current_month); -- #231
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
      v_as_of,
      v_future_from -- #231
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

CREATE OR REPLACE FUNCTION public.monthly_category_rollup(p_month_start date)
RETURNS TABLE (
  category_id uuid,
  parent_category_id uuid,
  category_name text,
  parent_category_name text,
  is_archived boolean,
  native_totals jsonb,
  included_transaction_count bigint,
  resolved_total_jpy text,
  resolved_transaction_count bigint,
  unresolved_transaction_count bigint,
  own_budget_jpy text,
  budget_in_effect_jpy text,
  budget_source text,
  budget_is_custom boolean,
  default_budget_jpy text,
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
  v_period_start date;
  v_period_end date;
  v_future_from date; -- #231
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_month_start IS NULL OR NOT private.is_period_key(p_month_start) THEN
    RAISE EXCEPTION 'month start must be the first calendar day' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_month := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);
  v_future_from := private.future_reporting_from(v_user_id, p_month_start, v_current_month); -- #231
  SELECT resolved.start_on, resolved.end_on
  INTO v_period_start, v_period_end
  FROM private.resolve_reporting_period(v_user_id, p_month_start) AS resolved;

  RETURN QUERY
  WITH budgets AS (
    -- One row per expense category: its value of its own in effect (the month's custom value, else its default) and where
    -- it comes from. All NULL (is_custom false) for a category with neither.
    SELECT budget.category_id, budget.parent_id,
           COALESCE(budget.custom_jpy, budget.default_jpy) AS value_jpy,
           budget.custom_jpy IS NOT NULL AS is_custom,
           budget.default_jpy
    FROM private.category_budgets_in_effect(v_user_id, p_month_start) AS budget
  ),
  included AS (
    SELECT reportable.category_id, reportable.currency_code, reportable.amount,
           reportable.fx_status, reportable.converted_amount_jpy
    FROM private.monthly_reporting_transactions(v_period_start, v_period_end + 1, v_as_of, v_future_from) AS reportable -- #231
    WHERE reportable.transaction_kind = 'expense'
  ),
  -- Each transaction lands on its own category, and once more on its parent when it has one. A parent with direct spend
  -- (legacy data) keeps that spend on its own row only.
  rolled AS (
    SELECT included.category_id AS node_id, included.currency_code, included.amount,
           included.fx_status, included.converted_amount_jpy
    FROM included
    UNION ALL
    SELECT node.parent_id, included.currency_code, included.amount,
           included.fx_status, included.converted_amount_jpy
    FROM included
    JOIN public.categories AS node
      ON node.user_id = v_user_id AND node.id = included.category_id AND node.parent_id IS NOT NULL
  ),
  native AS (
    SELECT grouped.node_id,
           pg_catalog.jsonb_agg(
             pg_catalog.jsonb_build_object(
               'currency_code', grouped.currency_code,
               'native_total', grouped.native_total,
               'transaction_count', grouped.transaction_count
             ) ORDER BY grouped.currency_code
           ) AS native_totals
    FROM (
      SELECT rolled.node_id, rolled.currency_code,
             pg_catalog.sum(rolled.amount)::text AS native_total,
             pg_catalog.count(*) AS transaction_count
      FROM rolled
      GROUP BY rolled.node_id, rolled.currency_code
    ) AS grouped
    GROUP BY grouped.node_id
  ),
  sub_budgets AS (
    SELECT budgets.parent_id,
           pg_catalog.sum(budgets.value_jpy) AS total
    FROM budgets
    WHERE budgets.parent_id IS NOT NULL
    GROUP BY budgets.parent_id
  ),
  reporting AS (
    SELECT rolled.node_id,
           pg_catalog.sum(rolled.converted_amount_jpy) FILTER (WHERE rolled.fx_status = 'resolved') AS resolved_total_jpy,
           pg_catalog.count(*) FILTER (WHERE rolled.fx_status = 'resolved') AS resolved_transaction_count,
           pg_catalog.count(*) FILTER (WHERE rolled.fx_status IS DISTINCT FROM 'resolved') AS unresolved_transaction_count,
           pg_catalog.count(*) AS included_transaction_count
    FROM rolled
    GROUP BY rolled.node_id
  ),
  candidates AS (
    SELECT native.node_id AS category_id FROM native
    UNION
    SELECT budgets.category_id FROM budgets
    WHERE budgets.value_jpy IS NOT NULL
  ),
  qualifying AS (
    SELECT candidate.category_id FROM candidates AS candidate
    UNION
    SELECT node.parent_id FROM candidates AS candidate
    JOIN public.categories AS node ON node.user_id = v_user_id AND node.id = candidate.category_id
    WHERE node.parent_id IS NOT NULL
  )
  SELECT category.id,
         category.parent_id,
         category.name,
         parent.name,
         category.archived_at IS NOT NULL,
         COALESCE(native.native_totals, '[]'::jsonb),
         COALESCE(reporting.included_transaction_count, 0::bigint),
         CASE WHEN reporting.resolved_transaction_count > 0 THEN reporting.resolved_total_jpy::text END,
         COALESCE(reporting.resolved_transaction_count, 0::bigint),
         COALESCE(reporting.unresolved_transaction_count, 0::bigint),
         own.value_jpy::text,
         CASE
           WHEN category.parent_id IS NOT NULL THEN own.value_jpy::text
           WHEN own.value_jpy IS NOT NULL THEN own.value_jpy::text
           ELSE sub_budget.total::text
         END,
         CASE
           WHEN own.value_jpy IS NOT NULL THEN 'own'
           WHEN category.parent_id IS NULL AND sub_budget.total IS NOT NULL THEN 'subcategories'
         END,
         COALESCE(own.is_custom, false),
         own.default_jpy::text,
         v_as_of
  FROM qualifying
  JOIN public.categories AS category ON category.user_id = v_user_id AND category.id = qualifying.category_id
  LEFT JOIN public.categories AS parent ON parent.user_id = v_user_id AND parent.id = category.parent_id
  LEFT JOIN native ON native.node_id = category.id
  LEFT JOIN reporting ON reporting.node_id = category.id
  LEFT JOIN sub_budgets AS sub_budget ON sub_budget.parent_id = category.id
  LEFT JOIN budgets AS own ON own.category_id = category.id
  ORDER BY COALESCE(parent.name, category.name), category.parent_id NULLS FIRST, category.name;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_category_rollup(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_category_rollup(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.monthly_category_income(p_month_start date)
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
  v_future_from date; -- #231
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
  v_future_from := private.future_reporting_from(v_user_id, p_month_start, v_current_month); -- #231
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
      v_as_of,
      v_future_from -- #231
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

NOTIFY pgrst, 'reload schema';
