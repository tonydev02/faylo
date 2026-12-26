BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #191 (spec #183): monthly_category_rollup and monthly_category_spending read budgets in effect. Without defaults they
-- return what they returned from the stored rows; with defaults a month's own value wins, a month without one shows the
-- default, and a past month does not change when a default changes. Synthetic identities and amounts only.
-- k(0) is the current period (the calendar month in Asia/Tokyo), k(-n) is n months earlier.

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at) VALUES
  ('e1910000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'default-reads-owner@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'e1910000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
SET LOCAL request.jwt.claim.sub = 'e1910000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"e1910000-0000-4000-8000-000000000001","role":"authenticated"}';

CREATE FUNCTION pg_temp.k(p_offset integer)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT (date_trunc('month', now() AT TIME ZONE 'Asia/Tokyo') + make_interval(months => p_offset))::date
$$;

-- Category id by its number: 1 Food (parent), 2 Lunch, 3 Dinner, 4 Shopping, 5 Retired, 6 Books, 7 Gym, 8 Old snack (under Food).
CREATE FUNCTION pg_temp.c(p_number integer)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ('e1911000-0000-4000-8000-' || lpad(p_number::text, 12, '0'))::uuid
$$;

-- The two reads as they were before #191, copied from 20261225010000_two_layer_categories.sql and
-- 20261220000000_reporting_period_resolver.sql with only the name changed. They read the stored custom rows only.
CREATE FUNCTION pg_temp.stored_category_rollup(p_month_start date)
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
  WITH included AS (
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
    SELECT child.parent_id AS parent_id,
           pg_catalog.sum(budget.limit_jpy) AS total
    FROM public.categories AS child
    JOIN public.category_budgets AS budget
      ON budget.user_id = child.user_id AND budget.category_id = child.id AND budget.month_start = p_month_start
    WHERE child.user_id = v_user_id AND child.parent_id IS NOT NULL
    GROUP BY child.parent_id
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
    SELECT budget.category_id FROM public.category_budgets AS budget
    WHERE budget.user_id = v_user_id AND budget.month_start = p_month_start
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
         own.limit_jpy::text,
         CASE
           WHEN category.parent_id IS NOT NULL THEN own.limit_jpy::text
           WHEN own.limit_jpy IS NOT NULL THEN own.limit_jpy::text
           ELSE sub_budget.total::text
         END,
         CASE
           WHEN own.limit_jpy IS NOT NULL THEN 'own'
           WHEN category.parent_id IS NULL AND sub_budget.total IS NOT NULL THEN 'subcategories'
         END,
         v_as_of
  FROM qualifying
  JOIN public.categories AS category ON category.user_id = v_user_id AND category.id = qualifying.category_id
  LEFT JOIN public.categories AS parent ON parent.user_id = v_user_id AND parent.id = category.parent_id
  LEFT JOIN native ON native.node_id = category.id
  LEFT JOIN reporting ON reporting.node_id = category.id
  LEFT JOIN sub_budgets AS sub_budget ON sub_budget.parent_id = category.id
  LEFT JOIN public.category_budgets AS own
    ON own.user_id = v_user_id AND own.category_id = category.id AND own.month_start = p_month_start
  ORDER BY COALESCE(parent.name, category.name), category.parent_id NULLS FIRST, category.name;
END;
$$;

CREATE FUNCTION pg_temp.stored_category_spending(p_month_start date)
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

-- One category's budget columns in the roll-up: own|in effect|source|is custom|default. NULL when it has no row.
CREATE FUNCTION pg_temp.line(p_number integer, p_offset integer)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT concat_ws('|', coalesce(r.own_budget_jpy, '-'), coalesce(r.budget_in_effect_jpy, '-'), coalesce(r.budget_source, '-'),
                   r.budget_is_custom::text, coalesce(r.default_budget_jpy, '-'))
  FROM public.monthly_category_rollup(pg_temp.k(p_offset)) AS r
  WHERE r.category_id = pg_temp.c(p_number)
$$;

-- One category's budget in monthly_category_spending. '-' for a row without a budget, NULL when it has no row.
CREATE FUNCTION pg_temp.spending_limit(p_number integer, p_offset integer)
RETURNS text
LANGUAGE sql
STABLE
AS $$
  SELECT string_agg(DISTINCT coalesce(s.budget_limit_jpy, '-'), ',')
  FROM public.monthly_category_spending(pg_temp.k(p_offset)) AS s
  WHERE s.category_id = pg_temp.c(p_number)
$$;

-- Whole results as json, without the read time.
CREATE FUNCTION pg_temp.rollup_json(p_offset integer)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(r) - 'as_of'), '[]'::jsonb) FROM public.monthly_category_rollup(pg_temp.k(p_offset)) AS r
$$;
CREATE FUNCTION pg_temp.spending_json(p_offset integer)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(s) - 'as_of'), '[]'::jsonb) FROM public.monthly_category_spending(pg_temp.k(p_offset)) AS s
$$;

-- How many categories the two reads and budgets_in_effect disagree on for a period.
CREATE FUNCTION pg_temp.disagreements(p_offset integer)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT count(*)::integer
  FROM (SELECT * FROM public.budgets_in_effect(pg_temp.k(p_offset)) WHERE category_id IS NOT NULL) AS b
  FULL JOIN public.monthly_category_rollup(pg_temp.k(p_offset)) AS r ON r.category_id = b.category_id
  LEFT JOIN (
    SELECT DISTINCT category_id, budget_limit_jpy FROM public.monthly_category_spending(pg_temp.k(p_offset))
  ) AS s ON s.category_id = coalesce(b.category_id, r.category_id)
  WHERE r.budget_in_effect_jpy IS DISTINCT FROM b.budget_in_effect_jpy
     OR r.budget_source IS DISTINCT FROM b.budget_source
     OR coalesce(r.budget_is_custom, false) <> coalesce(b.is_custom, false)
     OR r.own_budget_jpy IS DISTINCT FROM coalesce(b.custom_jpy, b.default_jpy)
     OR (r.own_budget_jpy IS NOT NULL AND r.default_budget_jpy IS DISTINCT FROM b.default_jpy)
     OR s.budget_limit_jpy IS DISTINCT FROM coalesce(b.custom_jpy, b.default_jpy)
$$;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('e1910000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');
INSERT INTO public.categories (id, user_id, kind, name, archived_at) VALUES
  (pg_temp.c(1), 'e1910000-0000-4000-8000-000000000001', 'expense', 'Food', NULL),
  (pg_temp.c(4), 'e1910000-0000-4000-8000-000000000001', 'expense', 'Shopping', NULL),
  (pg_temp.c(5), 'e1910000-0000-4000-8000-000000000001', 'expense', 'Retired',
    ((pg_temp.k(-1) + 14) + time '12:00') AT TIME ZONE 'Asia/Tokyo'),
  (pg_temp.c(6), 'e1910000-0000-4000-8000-000000000001', 'expense', 'Books', NULL),
  (pg_temp.c(7), 'e1910000-0000-4000-8000-000000000001', 'expense', 'Gym', NULL);
INSERT INTO public.categories (id, user_id, parent_id, kind, name, archived_at) VALUES
  (pg_temp.c(2), 'e1910000-0000-4000-8000-000000000001', pg_temp.c(1), 'expense', 'Lunch', NULL),
  (pg_temp.c(3), 'e1910000-0000-4000-8000-000000000001', pg_temp.c(1), 'expense', 'Dinner', NULL),
  (pg_temp.c(8), 'e1910000-0000-4000-8000-000000000001', pg_temp.c(1), 'expense', 'Old snack',
    ((pg_temp.k(-1) + 14) + time '12:00') AT TIME ZONE 'Asia/Tokyo');
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of) VALUES
  ('e1912000-0000-4000-8000-000000000001', 'e1910000-0000-4000-8000-000000000001', 'Reads JPY bank', 'bank', 'JPY', 0, '2020-01-01');
INSERT INTO public.payment_methods (id, user_id, name, method_kind, linked_account_id) VALUES
  ('e1912100-0000-4000-8000-000000000001', 'e1910000-0000-4000-8000-000000000001', 'Reads JPY cash', 'cash', 'e1912000-0000-4000-8000-000000000001');
-- The months' own (custom) budgets. This month: overall 30000, Food 10000, Lunch 3000, Shopping 4000. Last month: Lunch 2000,
-- Dinner 1500, the archived Old snack 500, Shopping 0, Gym 800. Two months ago: none.
INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy)
VALUES ('e1910000-0000-4000-8000-000000000001', pg_temp.k(0), 30000);
INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(1), pg_temp.k(0), 10000),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(2), pg_temp.k(0), 3000),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(4), pg_temp.k(0), 4000),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(2), pg_temp.k(-1), 2000),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(3), pg_temp.k(-1), 1500),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(8), pg_temp.k(-1), 500),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(4), pg_temp.k(-1), 0),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(7), pg_temp.k(-1), 800);
SET LOCAL ROLE authenticated;
SELECT public.post_transaction('e1913000-0000-4000-8000-000000000001', 'expense', pg_temp.k(0), '500', 'JPY',
  pg_temp.c(4), 'e1912100-0000-4000-8000-000000000001',
  jsonb_build_array(jsonb_build_object('account_id', 'e1912000-0000-4000-8000-000000000001', 'amount', '-500', 'currency_code', 'JPY')),
  'manual', 'Reads shop');
SELECT public.post_transaction('e1913000-0000-4000-8000-000000000002', 'expense', pg_temp.k(0), '1200', 'JPY',
  pg_temp.c(2), 'e1912100-0000-4000-8000-000000000001',
  jsonb_build_array(jsonb_build_object('account_id', 'e1912000-0000-4000-8000-000000000001', 'amount', '-1200', 'currency_code', 'JPY')),
  'manual', 'Reads lunch');
SELECT public.post_transaction('e1913000-0000-4000-8000-000000000003', 'expense', pg_temp.k(-1), '700', 'JPY',
  pg_temp.c(4), 'e1912100-0000-4000-8000-000000000001',
  jsonb_build_array(jsonb_build_object('account_id', 'e1912000-0000-4000-8000-000000000001', 'amount', '-700', 'currency_code', 'JPY')),
  'manual', 'Reads shop last month');

-- A. Without defaults the reads return what the stored rows gave.
SELECT extensions.is(
  (SELECT coalesce(jsonb_agg(to_jsonb(r) - ARRAY['as_of', 'budget_is_custom', 'default_budget_jpy']), '[]'::jsonb)
   FROM public.monthly_category_rollup(pg_temp.k(m.n)) AS r),
  (SELECT coalesce(jsonb_agg(to_jsonb(r) - 'as_of'), '[]'::jsonb) FROM pg_temp.stored_category_rollup(pg_temp.k(m.n)) AS r),
  '1 without defaults the roll-up equals the stored-row result, period ' || m.n)
FROM (VALUES (0), (-1), (-2)) AS m(n);
SELECT extensions.is(
  pg_temp.spending_json(m.n),
  (SELECT coalesce(jsonb_agg(to_jsonb(s) - 'as_of'), '[]'::jsonb) FROM pg_temp.stored_category_spending(pg_temp.k(m.n)) AS s),
  '2 without defaults the category spending equals the stored-row result, period ' || m.n)
FROM (VALUES (0), (-1), (-2)) AS m(n);
SELECT extensions.is(pg_temp.line(1, -1), '-|4000|subcategories|false|-', '3 without defaults a parent shows its subcategories'' sum, the archived one included');
SELECT extensions.is(pg_temp.line(4, -1), '0|0|own|true|-', '4 without defaults a zero budget is a custom value');
SELECT extensions.is(
  (SELECT count(*)::integer FROM (VALUES (0), (-1)) AS m(n), LATERAL public.monthly_category_rollup(pg_temp.k(m.n)) AS r
   WHERE r.budget_is_custom <> (r.own_budget_jpy IS NOT NULL) OR r.default_budget_jpy IS NOT NULL),
  0, '5 without defaults every own budget is custom and no default is shown');

-- B. Setting defaults changes no past month.
RESET ROLE;
CREATE TEMP TABLE kept_past (n integer PRIMARY KEY, rollup jsonb, spending jsonb) ON COMMIT DROP;
GRANT ALL ON kept_past TO authenticated;
SET LOCAL ROLE authenticated;
INSERT INTO kept_past SELECT m.n, pg_temp.rollup_json(m.n), pg_temp.spending_json(m.n) FROM (VALUES (-1), (-2)) AS m(n);
SELECT public.set_default_budget(NULL, 40000);
SELECT public.set_default_budget(pg_temp.c(1), 12000);
SELECT public.set_default_budget(pg_temp.c(3), 5000);
SELECT public.set_default_budget(pg_temp.c(4), 6000);
SELECT public.set_default_budget(pg_temp.c(7), 900);
SELECT extensions.is(pg_temp.rollup_json(kept_past.n), kept_past.rollup, '6 a past roll-up is unchanged by new defaults, period ' || kept_past.n) FROM kept_past ORDER BY kept_past.n;
SELECT extensions.is(pg_temp.spending_json(kept_past.n), kept_past.spending, '7 past category spending is unchanged by new defaults, period ' || kept_past.n) FROM kept_past ORDER BY kept_past.n;

-- C. This month: its own values win, the rest show the default.
SELECT extensions.is(pg_temp.line(1, 0), '10000|10000|own|true|12000', '8 a parent''s custom value wins, with its default beside it');
SELECT extensions.is(pg_temp.line(2, 0), '3000|3000|own|true|-', '9 a custom value without a default');
SELECT extensions.is(pg_temp.line(3, 0), '5000|5000|own|false|5000', '10 a subcategory without a custom value shows its default');
SELECT extensions.is(pg_temp.line(4, 0), '4000|4000|own|true|6000', '11 a flat category''s custom value wins');
SELECT extensions.is(pg_temp.line(7, 0), '900|900|own|false|900', '12 a category with a default and no spending has a row');
SELECT extensions.ok(pg_temp.line(6, 0) IS NULL, '13 a category with no budget and no spending has no row');
SELECT extensions.is(
  (SELECT r.included_transaction_count || '|' || r.native_totals::text || '|' || coalesce(r.resolved_total_jpy, '-')
   FROM public.monthly_category_rollup(pg_temp.k(0)) AS r WHERE r.category_id = pg_temp.c(7)),
  '0|[]|-', '14 a row that exists only for a default has no spending');
SELECT extensions.is(
  (SELECT string_agg(coalesce(pg_temp.spending_limit(m.n, 0), 'no row'), ',' ORDER BY m.n) FROM (VALUES (1), (2), (3), (4), (6), (7)) AS m(n)),
  '10000,3000,5000,4000,no row,900', '15 category spending shows the same values in effect');

-- D. This month without its own values: everything is inherited.
RESET ROLE;
DELETE FROM public.monthly_budgets WHERE user_id = 'e1910000-0000-4000-8000-000000000001' AND period_key = pg_temp.k(0);
DELETE FROM public.category_budgets WHERE user_id = 'e1910000-0000-4000-8000-000000000001' AND month_start = pg_temp.k(0);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.line(1, 0), '12000|12000|own|false|12000', '16 the parent falls back to its default');
SELECT extensions.is(pg_temp.line(2, 0), '-|-|-|false|-', '17 a category with spending and no budget at all has none');
SELECT extensions.is(pg_temp.line(4, 0), '6000|6000|own|false|6000', '18 the flat category falls back to its default');
SELECT public.set_default_budget(pg_temp.c(1), NULL);
SELECT public.set_default_budget(pg_temp.c(2), 1000);
SELECT public.set_default_budget(pg_temp.c(7), 0);
SELECT extensions.is(pg_temp.line(1, 0), '-|6000|subcategories|false|-', '19 a parent without a value of its own shows its subcategories'' defaults');
SELECT extensions.is(pg_temp.line(7, 0), '0|0|own|false|0', '20 a zero default is a value');
SELECT public.set_budget_override(pg_temp.c(2), pg_temp.k(0), 2500);
SELECT extensions.is(pg_temp.line(1, 0), '-|7500|subcategories|false|-', '20a the sum takes one subcategory''s custom value and the other''s default');
SELECT extensions.is(pg_temp.line(2, 0), '2500|2500|own|true|1000', '20b the custom subcategory keeps its default beside it');
SELECT public.remove_budget_override(pg_temp.c(2), pg_temp.k(0));

-- E. Archived categories, and a default that changes after a month has ended. The versions are seeded from two months ago.
RESET ROLE;
INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(5), pg_temp.k(-2), 700),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(8), pg_temp.k(-2), 300),
  ('e1910000-0000-4000-8000-000000000001', pg_temp.c(6), pg_temp.k(-2), 1000);
SET LOCAL ROLE authenticated;
SELECT extensions.is(pg_temp.line(5, -2), '700|700|own|false|700', '21 an archived category keeps its default before the month it was archived in');
SELECT extensions.is(pg_temp.line(5, -1), '700|700|own|false|700', '22 and in that month');
SELECT extensions.ok(pg_temp.line(5, 0) IS NULL AND pg_temp.spending_limit(5, 0) IS NULL, '23 and has no row after it');
SELECT extensions.is(pg_temp.line(8, -1), '500|500|own|true|300', '24 an archived subcategory''s custom value wins over its default');
SELECT extensions.is(pg_temp.line(1, -2), '-|300|subcategories|false|-', '25 the parent''s sum counts an archived subcategory''s default');
SELECT extensions.is(pg_temp.line(1, -1), '-|4000|subcategories|false|-', '26 the parent''s sum counts each custom value once, not its default too');
SELECT public.set_default_budget(pg_temp.c(6), 2000);
SELECT extensions.is(pg_temp.line(6, -1), '1000|1000|own|false|1000', '27 last month keeps the default it had after the default changes');
SELECT extensions.is(pg_temp.line(6, 0), '2000|2000|own|false|2000', '28 this month shows the new default');

-- F. The Categories read, the Dashboard read and the resolver agree on every category.
SELECT extensions.is(pg_temp.disagreements(m.n), 0, '29 the three reads agree, period ' || m.n) FROM (VALUES (0), (-1), (-2)) AS m(n);

-- G. The recreated function keeps its rights.
SELECT extensions.ok(
  NOT has_function_privilege('anon', 'public.monthly_category_rollup(date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.monthly_category_rollup(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.monthly_category_spending(date)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.monthly_category_spending(date)', 'EXECUTE')
  AND NOT (SELECT bool_or(prosecdef) FROM pg_proc WHERE oid IN ('public.monthly_category_rollup(date)'::regprocedure, 'public.monthly_category_spending(date)'::regprocedure)),
  '30 both reads are security invoker and granted to authenticated only');

SELECT * FROM extensions.finish();
ROLLBACK;
