-- Issue #191 (spec #183): the two category reads take budgets in effect instead of stored rows. For each category that is the
-- month's own (custom) value, else its default for the month, else none, from private.category_budgets_in_effect (#190).
-- Spending is read exactly as before. While an owner has no default rows, every column that existed before returns what it
-- returned before. A past month keeps its figures: a default change writes a version from the current period on, so an earlier
-- period still resolves to the version that was in effect then (#190). No table and no row changes.

-- monthly_category_rollup (#198) gains two columns, so it is dropped and created again: budget_is_custom (the month has its
-- own value) and default_budget_jpy (the default for the month, also beside a custom value). own_budget_jpy is now the
-- category's own value in effect. A category with a default and no spending has a row.
DROP FUNCTION public.monthly_category_rollup(date);
CREATE FUNCTION public.monthly_category_rollup(p_month_start date)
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
  IF p_month_start > v_current_month THEN
    RAISE EXCEPTION 'future months are not available in historical reporting' USING ERRCODE = '22023';
  END IF;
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
    FROM private.monthly_reporting_transactions(v_period_start, v_period_end + 1, v_as_of) AS reportable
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

-- monthly_category_spending keeps its signature; budget_limit_jpy is the category's own value in effect.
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
  WITH budgets AS (
    -- Expense categories with a value of their own in effect: the month's custom value, else the default.
    SELECT budget.category_id, COALESCE(budget.custom_jpy, budget.default_jpy) AS value_jpy
    FROM private.category_budgets_in_effect(v_user_id, v_month_start) AS budget
    WHERE COALESCE(budget.custom_jpy, budget.default_jpy) IS NOT NULL
  ),
  included AS (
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
    SELECT budgets.category_id FROM budgets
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
         budgets.value_jpy::text,
         v_as_of
  FROM candidates
  JOIN public.categories AS category
    ON category.user_id = v_user_id AND category.id = candidates.category_id
  LEFT JOIN public.categories AS parent
    ON parent.user_id = category.user_id AND parent.id = category.parent_id
  LEFT JOIN native ON native.category_id = category.id
  LEFT JOIN reporting ON reporting.category_id = category.id
  LEFT JOIN budgets ON budgets.category_id = category.id
  ORDER BY parent.name NULLS FIRST, category.name, native.currency_code NULLS FIRST;
END;
$$;
REVOKE ALL ON FUNCTION public.monthly_category_spending(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monthly_category_spending(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
