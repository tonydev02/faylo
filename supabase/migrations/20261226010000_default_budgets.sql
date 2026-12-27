-- Issue #190 (spec #183): default budgets. A default is versioned by the period it takes effect from. A month's own row in
-- monthly_budgets or category_budgets is a custom value and wins; no existing row is changed by this migration.
--   * Value in effect: the custom row, else the latest default version at or before the period, else none. A category's
--     default stops after the period the category was archived in; its custom rows keep counting (decision 29 of #194).
--   * Rules, on values in effect: a parent's own value >= its subcategories' sum; the overall value >= the top-level total.
--   * A default change is checked against the defaults alone, the current period, and each later period with a custom row.
--     Past periods are never checked and never change.
-- Locking: every custom write takes the owner's defaults lock in shared mode and then its period's lock (through
-- lock_monthly_budget_period); every default write takes the defaults lock exclusively. A default change therefore sees every
-- committed custom row of every later period, and no custom write can slip in between.

CREATE TABLE public.monthly_budget_defaults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  effective_from_period_key date NOT NULL,
  limit_jpy numeric,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT monthly_budget_defaults_period_key CHECK (private.is_period_key(effective_from_period_key)),
  CONSTRAINT monthly_budget_defaults_limit_jpy CHECK (
    limit_jpy IS NULL
    OR (limit_jpy >= 0 AND limit_jpy < 'Infinity'::numeric AND limit_jpy = pg_catalog.trunc(limit_jpy))
  ),
  CONSTRAINT monthly_budget_defaults_owner_period_key UNIQUE (user_id, effective_from_period_key)
);
COMMENT ON COLUMN public.monthly_budget_defaults.limit_jpy IS 'NULL means no default from this period on.';

CREATE TABLE public.category_budget_defaults (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL,
  category_kind public.category_kind NOT NULL DEFAULT 'expense' CHECK (category_kind = 'expense'),
  effective_from_period_key date NOT NULL,
  limit_jpy numeric,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT category_budget_defaults_period_key CHECK (private.is_period_key(effective_from_period_key)),
  CONSTRAINT category_budget_defaults_limit_jpy CHECK (
    limit_jpy IS NULL
    OR (limit_jpy >= 0 AND limit_jpy < 'Infinity'::numeric AND limit_jpy = pg_catalog.trunc(limit_jpy))
  ),
  -- Also the index the resolver uses: latest version at or before a period, per category.
  CONSTRAINT category_budget_defaults_owner_category_period_key UNIQUE (user_id, category_id, effective_from_period_key),
  CONSTRAINT category_budget_defaults_category_fk FOREIGN KEY (user_id, category_id, category_kind)
    REFERENCES public.categories(user_id, id, kind) ON DELETE RESTRICT
);
COMMENT ON COLUMN public.category_budget_defaults.limit_jpy IS 'NULL means no default from this period on.';

CREATE TRIGGER monthly_budget_defaults_touch_updated_at
BEFORE UPDATE ON public.monthly_budget_defaults
FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();
CREATE TRIGGER category_budget_defaults_touch_updated_at
BEFORE UPDATE ON public.category_budget_defaults
FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

-- Owner-only, forced, like the budget tables. Clients read; only the functions below write, so no client path can rewrite a
-- past version or skip a rule.
ALTER TABLE public.monthly_budget_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_budget_defaults FORCE ROW LEVEL SECURITY;
CREATE POLICY monthly_budget_defaults_owner_only ON public.monthly_budget_defaults
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));
REVOKE ALL ON TABLE public.monthly_budget_defaults FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.monthly_budget_defaults TO authenticated;

ALTER TABLE public.category_budget_defaults ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.category_budget_defaults FORCE ROW LEVEL SECURITY;
CREATE POLICY category_budget_defaults_owner_only ON public.category_budget_defaults
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));
REVOKE ALL ON TABLE public.category_budget_defaults FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.category_budget_defaults TO authenticated;

-- Locks (see the header).
CREATE FUNCTION private.lock_budget_defaults(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('faylo.budget_defaults:' || p_user_id::text, 0)
  );
END;
$$;
REVOKE ALL ON FUNCTION private.lock_budget_defaults(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.lock_monthly_budget_period(p_user_id uuid, p_period_key date)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('faylo.budget_defaults:' || p_user_id::text, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('faylo.monthly_budget:' || p_user_id::text || ':' || p_period_key::text, 0)
  );
END;
$$;

-- The resolver. These functions run as the caller: a client sees its own rows through RLS, and the definer functions and
-- triggers pass the owner's id.

-- The period a category was archived in, in the owner's timezone and period settings. Reads no auth.uid(), so budget rows can
-- be written by a migration or a fixture without a signed-in user.
CREATE FUNCTION private.budget_archive_period(p_user_id uuid, p_archived_at timestamptz)
RETURNS date
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.reporting_period_key_for_settings(
    private.reporting_period_start_day(p_user_id)::integer,
    private.reporting_period_start_shift(p_user_id),
    (p_archived_at AT TIME ZONE COALESCE(
      (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = p_user_id),
      'Asia/Tokyo'
    ))::date
  );
$$;
REVOKE ALL ON FUNCTION private.budget_archive_period(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.budget_archive_period(uuid, timestamptz) TO authenticated;

-- One row per expense category: its custom value and its default for the period, each NULL when there is none.
CREATE FUNCTION private.category_budgets_in_effect(p_user_id uuid, p_period_key date)
RETURNS TABLE (
  category_id uuid,
  parent_id uuid,
  category_name text,
  is_archived boolean,
  custom_jpy numeric,
  default_jpy numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT category.id, category.parent_id, category.name, category.archived_at IS NOT NULL,
         custom.limit_jpy, inherited.limit_jpy
  FROM public.categories AS category
  LEFT JOIN public.category_budgets AS custom
    ON custom.user_id = category.user_id AND custom.category_id = category.id AND custom.month_start = p_period_key
  LEFT JOIN LATERAL (
    SELECT version.limit_jpy
    FROM public.category_budget_defaults AS version
    WHERE version.user_id = category.user_id AND version.category_id = category.id
      AND version.effective_from_period_key <= p_period_key
    ORDER BY version.effective_from_period_key DESC
    LIMIT 1
  ) AS inherited
    ON category.archived_at IS NULL
    OR p_period_key <= private.budget_archive_period(category.user_id, category.archived_at)
  WHERE category.user_id = p_user_id AND category.kind = 'expense';
$$;
REVOKE ALL ON FUNCTION private.category_budgets_in_effect(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.category_budgets_in_effect(uuid, date) TO authenticated;

-- Always one row: the overall custom value and the overall default for the period.
CREATE FUNCTION private.monthly_budget_in_effect(p_user_id uuid, p_period_key date)
RETURNS TABLE (custom_jpy numeric, default_jpy numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    (SELECT monthly.limit_jpy FROM public.monthly_budgets AS monthly
     WHERE monthly.user_id = p_user_id AND monthly.period_key = p_period_key),
    (SELECT version.limit_jpy FROM public.monthly_budget_defaults AS version
     WHERE version.user_id = p_user_id AND version.effective_from_period_key <= p_period_key
     ORDER BY version.effective_from_period_key DESC
     LIMIT 1);
$$;
REVOKE ALL ON FUNCTION private.monthly_budget_in_effect(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.monthly_budget_in_effect(uuid, date) TO authenticated;

-- One row per top-level expense category: its own value, its subcategories' sum, and its budget in effect. With
-- p_defaults_only the custom values are ignored (the check on the defaults alone).
CREATE FUNCTION private.top_level_budgets(p_user_id uuid, p_period_key date, p_defaults_only boolean)
RETURNS TABLE (
  category_id uuid,
  category_name text,
  own_jpy numeric,
  subcategories_jpy numeric,
  in_effect_jpy numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH resolved AS (
    SELECT budget.category_id, budget.parent_id, budget.category_name,
           CASE WHEN p_defaults_only THEN budget.default_jpy
                ELSE COALESCE(budget.custom_jpy, budget.default_jpy) END AS value_jpy
    FROM private.category_budgets_in_effect(p_user_id, p_period_key) AS budget
  ),
  subcategories AS (
    SELECT resolved.parent_id, pg_catalog.sum(resolved.value_jpy) AS total_jpy
    FROM resolved
    WHERE resolved.parent_id IS NOT NULL
    GROUP BY resolved.parent_id
  )
  SELECT top.category_id, top.category_name, top.value_jpy, subcategories.total_jpy,
         COALESCE(top.value_jpy, subcategories.total_jpy)
  FROM resolved AS top
  LEFT JOIN subcategories ON subcategories.parent_id = top.category_id
  WHERE top.parent_id IS NULL;
$$;
REVOKE ALL ON FUNCTION private.top_level_budgets(uuid, date, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.top_level_budgets(uuid, date, boolean) TO authenticated;

-- The two helpers of #198 keep their signatures and grants; they now read values in effect.
CREATE OR REPLACE FUNCTION private.subcategory_budget_total(p_user_id uuid, p_parent_id uuid, p_period_key date)
RETURNS numeric
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT top.subcategories_jpy
  FROM private.top_level_budgets(p_user_id, p_period_key, false) AS top
  WHERE top.category_id = p_parent_id;
$$;

CREATE OR REPLACE FUNCTION private.top_level_budget_in_effect_total(p_user_id uuid, p_period_key date)
RETURNS numeric
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT COALESCE(pg_catalog.sum(top.in_effect_jpy), 0)
  FROM private.top_level_budgets(p_user_id, p_period_key, false) AS top;
$$;

-- Rule checks. None of these is callable by clients.

-- The first broken rule of a period as {"rule": message, ...amounts}, or NULL when both rules hold.
CREATE FUNCTION private.budget_rule_breach(p_user_id uuid, p_period_key date, p_defaults_only boolean)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
DECLARE
  v_parent record;
  v_monthly_limit numeric;
  v_total numeric;
BEGIN
  SELECT top.category_id, top.own_jpy, top.subcategories_jpy
  INTO v_parent
  FROM private.top_level_budgets(p_user_id, p_period_key, p_defaults_only) AS top
  WHERE top.subcategories_jpy > top.own_jpy
  ORDER BY top.category_name, top.category_id
  LIMIT 1;
  IF FOUND THEN
    RETURN pg_catalog.jsonb_build_object(
      'rule', 'parent_budget_below_subcategory_budgets',
      'category_id', v_parent.category_id,
      'minimum_jpy', v_parent.subcategories_jpy::bigint,
      'subcategory_budgets_jpy', v_parent.subcategories_jpy::bigint,
      'parent_budget_jpy', v_parent.own_jpy::bigint
    );
  END IF;

  SELECT CASE WHEN p_defaults_only THEN monthly.default_jpy ELSE COALESCE(monthly.custom_jpy, monthly.default_jpy) END
  INTO v_monthly_limit
  FROM private.monthly_budget_in_effect(p_user_id, p_period_key) AS monthly;
  SELECT COALESCE(pg_catalog.sum(top.in_effect_jpy), 0)
  INTO v_total
  FROM private.top_level_budgets(p_user_id, p_period_key, p_defaults_only) AS top;
  IF v_total > v_monthly_limit THEN
    RETURN pg_catalog.jsonb_build_object(
      'rule', 'category_budgets_exceed_monthly_budget',
      'over_by_jpy', (v_total - v_monthly_limit)::bigint,
      'monthly_budget_jpy', v_monthly_limit::bigint,
      'category_budgets_jpy', v_total::bigint
    );
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.budget_rule_breach(uuid, date, boolean) FROM PUBLIC, anon, authenticated;

-- The defaults alone, for active categories. p_next_period_key is the period after the current one: a category archived in
-- the current period no longer has a default there.
CREATE FUNCTION private.assert_budget_defaults(p_user_id uuid, p_next_period_key date)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_breach jsonb := private.budget_rule_breach(p_user_id, p_next_period_key, true);
BEGIN
  IF v_breach IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = v_breach ->> 'rule',
      DETAIL = ((v_breach - 'rule' - 'category_id') || '{"scope":"default"}'::jsonb)::text;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_budget_defaults(uuid, date) FROM PUBLIC, anon, authenticated;

-- Used by move_subcategory and the restore trigger with the current period: that period first (messages and details as
-- before), then the defaults alone.
CREATE OR REPLACE FUNCTION private.assert_category_budget_rules(p_user_id uuid, p_period_key date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_breach jsonb := private.budget_rule_breach(p_user_id, p_period_key, false);
BEGIN
  IF v_breach IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = v_breach ->> 'rule',
      DETAIL = (v_breach - 'rule' - 'category_id')::text;
  END IF;
  PERFORM private.assert_budget_defaults(p_user_id, (p_period_key + INTERVAL '1 month')::date);
END;
$$;

-- After a default change: the current period, then every later period with a custom row, in order. Names the first that breaks.
CREATE FUNCTION private.assert_default_budget_change(p_user_id uuid, p_current_period_key date)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_period date;
  v_breach jsonb;
BEGIN
  FOR v_period IN
    SELECT periods.period_key
    FROM (
      SELECT p_current_period_key AS period_key
      UNION
      SELECT budget.month_start FROM public.category_budgets AS budget
      WHERE budget.user_id = p_user_id AND budget.month_start > p_current_period_key
      UNION
      SELECT monthly.period_key FROM public.monthly_budgets AS monthly
      WHERE monthly.user_id = p_user_id AND monthly.period_key > p_current_period_key
    ) AS periods
    ORDER BY periods.period_key
  LOOP
    v_breach := private.budget_rule_breach(p_user_id, v_period, false);
    IF v_breach IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'default_budget_blocked_by_period',
        DETAIL = (pg_catalog.jsonb_build_object('period_key', pg_catalog.to_char(v_period, 'YYYY-MM-DD')) || v_breach)::text;
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_default_budget_change(uuid, date) FROM PUBLIC, anon, authenticated;

-- The rules around one category's value, worded for the owner who is editing that category. No value, nothing to check.
CREATE FUNCTION private.check_category_budget(p_user_id uuid, p_category_id uuid, p_period_key date, p_defaults_only boolean)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_scope jsonb := CASE WHEN p_defaults_only THEN '{"scope":"default"}'::jsonb ELSE '{}'::jsonb END;
  v_parent_id uuid;
  v_value numeric;
  v_own numeric;
  v_subcategory_total numeric;
  v_breach jsonb;
BEGIN
  SELECT budget.parent_id,
         CASE WHEN p_defaults_only THEN budget.default_jpy ELSE COALESCE(budget.custom_jpy, budget.default_jpy) END
  INTO v_parent_id, v_value
  FROM private.category_budgets_in_effect(p_user_id, p_period_key) AS budget
  WHERE budget.category_id = p_category_id;
  IF v_value IS NULL THEN
    RETURN;
  END IF;

  -- Rule A, for the category itself or for its parent.
  SELECT top.own_jpy, top.subcategories_jpy
  INTO v_own, v_subcategory_total
  FROM private.top_level_budgets(p_user_id, p_period_key, p_defaults_only) AS top
  WHERE top.category_id = COALESCE(v_parent_id, p_category_id);
  IF v_subcategory_total > v_own THEN
    IF v_parent_id IS NOT NULL THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'subcategory_budget_exceeds_parent_budget',
        DETAIL = (pg_catalog.jsonb_build_object(
          'parent_budget_jpy', v_own::bigint,
          'other_subcategory_budgets_jpy', (v_subcategory_total - v_value)::bigint,
          'subcategory_budget_jpy', v_value::bigint,
          'over_by_jpy', (v_subcategory_total - v_own)::bigint
        ) || v_scope)::text;
    END IF;
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'parent_budget_below_subcategory_budgets',
      DETAIL = (pg_catalog.jsonb_build_object(
        'minimum_jpy', v_subcategory_total::bigint,
        'subcategory_budgets_jpy', v_subcategory_total::bigint,
        'parent_budget_jpy', v_own::bigint
      ) || v_scope)::text;
  END IF;

  -- Rule B only: another parent that is already short in this period is not this edit's concern, as before.
  SELECT pg_catalog.jsonb_build_object(
           'over_by_jpy', (total.jpy - monthly.limit_jpy)::bigint,
           'monthly_budget_jpy', monthly.limit_jpy::bigint,
           'category_budgets_jpy', total.jpy::bigint
         )
  INTO v_breach
  FROM (
    SELECT CASE WHEN p_defaults_only THEN overall.default_jpy ELSE COALESCE(overall.custom_jpy, overall.default_jpy) END AS limit_jpy
    FROM private.monthly_budget_in_effect(p_user_id, p_period_key) AS overall
  ) AS monthly
  CROSS JOIN (
    SELECT COALESCE(pg_catalog.sum(top.in_effect_jpy), 0) AS jpy
    FROM private.top_level_budgets(p_user_id, p_period_key, p_defaults_only) AS top
  ) AS total
  WHERE total.jpy > monthly.limit_jpy;
  IF FOUND THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_budgets_exceed_monthly_budget',
      DETAIL = (v_breach || v_scope)::text;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.check_category_budget(uuid, uuid, date, boolean) FROM PUBLIC, anon, authenticated;

-- Rule B, worded for the owner who is editing the overall budget.
CREATE FUNCTION private.check_monthly_budget(p_user_id uuid, p_period_key date, p_defaults_only boolean)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_scope jsonb := CASE WHEN p_defaults_only THEN '{"scope":"default"}'::jsonb ELSE '{}'::jsonb END;
  v_limit numeric;
  v_total numeric;
BEGIN
  SELECT CASE WHEN p_defaults_only THEN monthly.default_jpy ELSE COALESCE(monthly.custom_jpy, monthly.default_jpy) END
  INTO v_limit
  FROM private.monthly_budget_in_effect(p_user_id, p_period_key) AS monthly;
  SELECT COALESCE(pg_catalog.sum(top.in_effect_jpy), 0)
  INTO v_total
  FROM private.top_level_budgets(p_user_id, p_period_key, p_defaults_only) AS top;
  IF v_limit < v_total THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'monthly_budget_below_category_budgets',
      DETAIL = (pg_catalog.jsonb_build_object('minimum_jpy', v_total::bigint) || v_scope)::text;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.check_monthly_budget(uuid, date, boolean) FROM PUBLIC, anon, authenticated;

-- The triggers on the custom rows. A removed row, or one moved to another key, uncovers the default of the key it left; that
-- value is checked there. Two callers check for themselves and set a transaction-local setting to skip that half: the
-- one-time setup, and set_budget_this_and_later.
CREATE OR REPLACE FUNCTION private.enforce_monthly_budget_floor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF (TG_OP = 'DELETE' OR OLD.period_key <> NEW.period_key)
       AND pg_catalog.current_setting('faylo.category_setup_owner', true) IS DISTINCT FROM OLD.user_id::text
       AND pg_catalog.current_setting('faylo.budget_default_change_owner', true) IS DISTINCT FROM OLD.user_id::text THEN
      PERFORM private.lock_monthly_budget_period(OLD.user_id, OLD.period_key);
      PERFORM private.check_monthly_budget(OLD.user_id, OLD.period_key, false);
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM private.lock_monthly_budget_period(NEW.user_id, NEW.period_key);
    PERFORM private.check_monthly_budget(NEW.user_id, NEW.period_key, false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.enforce_category_budget_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF (TG_OP = 'DELETE' OR OLD.month_start <> NEW.month_start OR OLD.category_id <> NEW.category_id)
       AND pg_catalog.current_setting('faylo.category_setup_owner', true) IS DISTINCT FROM OLD.user_id::text
       AND pg_catalog.current_setting('faylo.budget_default_change_owner', true) IS DISTINCT FROM OLD.user_id::text THEN
      PERFORM private.lock_monthly_budget_period(OLD.user_id, OLD.month_start);
      PERFORM private.check_category_budget(OLD.user_id, OLD.category_id, OLD.month_start, false);
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM private.lock_monthly_budget_period(NEW.user_id, NEW.month_start);
    PERFORM private.check_category_budget(NEW.user_id, NEW.category_id, NEW.month_start, false);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER monthly_budgets_enforce_default_fallback
AFTER DELETE ON public.monthly_budgets
FOR EACH ROW EXECUTE FUNCTION private.enforce_monthly_budget_floor();
CREATE TRIGGER category_budgets_enforce_default_fallback
AFTER DELETE ON public.category_budgets
FOR EACH ROW EXECUTE FUNCTION private.enforce_category_budget_rules();

-- Writes one default version, effective from p_period_key (NULL category = the overall budget; NULL amount = no default from
-- then on). Versions from that period or later are replaced; earlier ones are kept. Clearing writes no row when there is
-- nothing earlier to end. The caller holds the defaults lock and checks the rules.
CREATE FUNCTION private.write_budget_default(p_user_id uuid, p_category_id uuid, p_period_key date, p_limit_jpy numeric)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_earlier numeric;
BEGIN
  IF p_category_id IS NULL THEN
    DELETE FROM public.monthly_budget_defaults AS version
    WHERE version.user_id = p_user_id AND version.effective_from_period_key >= p_period_key;
    SELECT version.limit_jpy INTO v_earlier
    FROM public.monthly_budget_defaults AS version
    WHERE version.user_id = p_user_id
    ORDER BY version.effective_from_period_key DESC
    LIMIT 1;
    IF p_limit_jpy IS NOT NULL OR v_earlier IS NOT NULL THEN
      INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy)
      VALUES (p_user_id, p_period_key, p_limit_jpy);
    END IF;
  ELSE
    DELETE FROM public.category_budget_defaults AS version
    WHERE version.user_id = p_user_id AND version.category_id = p_category_id
      AND version.effective_from_period_key >= p_period_key;
    SELECT version.limit_jpy INTO v_earlier
    FROM public.category_budget_defaults AS version
    WHERE version.user_id = p_user_id AND version.category_id = p_category_id
    ORDER BY version.effective_from_period_key DESC
    LIMIT 1;
    IF p_limit_jpy IS NOT NULL OR v_earlier IS NOT NULL THEN
      INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy)
      VALUES (p_user_id, p_category_id, p_period_key, p_limit_jpy);
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.write_budget_default(uuid, uuid, date, numeric) FROM PUBLIC, anon, authenticated;

-- Restoring a category (#198), now also ending a default that stopped while the category was archived: from the period after
-- the archive there is none until the owner sets one, so months that showed no budget keep showing none. A category restored in
-- the period it was archived in keeps its default.
CREATE OR REPLACE FUNCTION private.enforce_restored_category_budget_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_period date;
  v_archive_period date;
BEGIN
  IF pg_catalog.current_setting('faylo.category_setup_owner', true) = NEW.user_id::text THEN
    RETURN NULL;
  END IF;
  v_period := private.current_budget_period(NEW.user_id);
  PERFORM private.lock_budget_defaults(NEW.user_id);
  v_archive_period := private.budget_archive_period(NEW.user_id, OLD.archived_at);
  IF v_archive_period < v_period THEN
    PERFORM private.write_budget_default(NEW.user_id, NEW.id, (v_archive_period + INTERVAL '1 month')::date, NULL);
  END IF;
  PERFORM private.lock_monthly_budget_period(NEW.user_id, v_period);
  PERFORM private.assert_category_budget_rules(NEW.user_id, v_period);
  -- A default that comes back applies to later periods again, so their custom rows are checked as after a default change.
  IF EXISTS (
    SELECT 1
    FROM private.category_budgets_in_effect(NEW.user_id, (v_period + INTERVAL '1 month')::date) AS budget
    WHERE budget.category_id = NEW.id AND budget.default_jpy IS NOT NULL
  ) THEN
    PERFORM private.assert_default_budget_change(NEW.user_id, v_period);
  END IF;
  RETURN NULL;
END;
$$;

-- The one-time setup re-points a merged category's custom rows to its target. A default left on the merged category would
-- then appear in the months those rows covered and count twice. The setup is refused while category defaults exist.
CREATE FUNCTION private.refuse_category_setup_with_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.category_budget_defaults AS version
    WHERE version.user_id = NEW.user_id AND version.limit_jpy IS NOT NULL
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_setup_refused',
      DETAIL = '{"reason":"default_budgets_exist"}';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.refuse_category_setup_with_defaults() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER category_setups_refuse_with_defaults
BEFORE INSERT ON public.category_setups
FOR EACH ROW EXECUTE FUNCTION private.refuse_category_setup_with_defaults();

CREATE FUNCTION private.assert_budget_amount(p_limit_jpy numeric)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_limit_jpy IS NULL OR p_limit_jpy < 0 OR p_limit_jpy >= 'Infinity'::numeric
     OR p_limit_jpy <> pg_catalog.trunc(p_limit_jpy) THEN
    RAISE EXCEPTION 'budget amount must be whole yen, zero or more' USING ERRCODE = '22023';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_budget_amount(numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.assert_budget_amount(numeric) TO authenticated;

-- Public functions. In all of them a NULL p_category_id means the overall budget.

-- Read: the overall row first (category_id NULL), then one row per expense category that is active or has a budget in effect.
-- custom_jpy is the month's own value, default_jpy the default beside it; budget_in_effect_jpy is what the month shows (for a
-- parent without a value of its own, its subcategories' sum, budget_source 'subcategories').
CREATE FUNCTION public.budgets_in_effect(p_period_key date)
RETURNS TABLE (
  category_id uuid,
  parent_category_id uuid,
  category_name text,
  is_archived boolean,
  is_custom boolean,
  custom_jpy text,
  default_jpy text,
  budget_in_effect_jpy text,
  budget_source text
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
  IF p_period_key IS NULL OR NOT private.is_period_key(p_period_key) THEN
    RAISE EXCEPTION 'period key must be the first calendar day of a month' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT NULL::uuid, NULL::uuid, NULL::text, false, monthly.custom_jpy IS NOT NULL,
         monthly.custom_jpy::text, monthly.default_jpy::text,
         COALESCE(monthly.custom_jpy, monthly.default_jpy)::text,
         CASE WHEN COALESCE(monthly.custom_jpy, monthly.default_jpy) IS NOT NULL THEN 'own' END
  FROM private.monthly_budget_in_effect(v_user_id, p_period_key) AS monthly;

  RETURN QUERY
  SELECT budget.category_id, budget.parent_id, budget.category_name, budget.is_archived, budget.custom_jpy IS NOT NULL,
         budget.custom_jpy::text, budget.default_jpy::text,
         COALESCE(budget.custom_jpy, budget.default_jpy, top.in_effect_jpy)::text,
         CASE
           WHEN COALESCE(budget.custom_jpy, budget.default_jpy) IS NOT NULL THEN 'own'
           WHEN top.in_effect_jpy IS NOT NULL THEN 'subcategories'
         END
  FROM private.category_budgets_in_effect(v_user_id, p_period_key) AS budget
  LEFT JOIN private.top_level_budgets(v_user_id, p_period_key, false) AS top ON top.category_id = budget.category_id
  LEFT JOIN public.categories AS parent ON parent.user_id = v_user_id AND parent.id = budget.parent_id
  WHERE NOT budget.is_archived OR COALESCE(budget.custom_jpy, budget.default_jpy, top.in_effect_jpy) IS NOT NULL
  ORDER BY COALESCE(parent.name, budget.category_name), budget.parent_id NULLS FIRST, budget.category_name, budget.category_id;
END;
$$;
REVOKE ALL ON FUNCTION public.budgets_in_effect(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.budgets_in_effect(date) TO authenticated;

-- "This month only": saves a custom value. Runs as the caller; the row triggers check the rules.
CREATE FUNCTION public.set_budget_override(p_category_id uuid, p_period_key date, p_limit_jpy numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_period_key IS NULL OR NOT private.is_period_key(p_period_key) THEN
    RAISE EXCEPTION 'period key must be the first calendar day of a month' USING ERRCODE = '22023';
  END IF;
  PERFORM private.assert_budget_amount(p_limit_jpy);

  IF p_category_id IS NULL THEN
    INSERT INTO public.monthly_budgets AS monthly (user_id, period_key, limit_jpy)
    VALUES (v_user_id, p_period_key, p_limit_jpy)
    ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy;
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.categories AS category
    WHERE category.user_id = v_user_id AND category.id = p_category_id
      AND category.kind = 'expense' AND category.archived_at IS NULL
  ) THEN
    RAISE EXCEPTION 'category not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.category_budgets AS budget (user_id, category_id, month_start, limit_jpy)
  VALUES (v_user_id, p_category_id, p_period_key, p_limit_jpy)
  ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy;
END;
$$;
REVOKE ALL ON FUNCTION public.set_budget_override(uuid, date, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_budget_override(uuid, date, numeric) TO authenticated;

-- "Reset to default": removes a custom value. True when there was one. Refused when the default that takes its place breaks a
-- rule for that period.
CREATE FUNCTION public.remove_budget_override(p_category_id uuid, p_period_key date)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_period_key IS NULL OR NOT private.is_period_key(p_period_key) THEN
    RAISE EXCEPTION 'period key must be the first calendar day of a month' USING ERRCODE = '22023';
  END IF;
  IF p_category_id IS NULL THEN
    DELETE FROM public.monthly_budgets AS monthly
    WHERE monthly.user_id = v_user_id AND monthly.period_key = p_period_key;
  ELSE
    DELETE FROM public.category_budgets AS budget
    WHERE budget.user_id = v_user_id AND budget.category_id = p_category_id AND budget.month_start = p_period_key;
  END IF;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.remove_budget_override(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remove_budget_override(uuid, date) TO authenticated;

-- Sets a default from the current period, or clears it with a NULL amount. Security definer, like the other write RPCs whose
-- tables clients cannot write; it checks the owner itself and filters every statement by that owner. The category row is locked
-- before the defaults lock, in the order move_subcategory takes them.
CREATE FUNCTION public.set_default_budget(p_category_id uuid, p_limit_jpy numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_period date;
  v_next_period date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_limit_jpy IS NOT NULL THEN
    PERFORM private.assert_budget_amount(p_limit_jpy);
  END IF;
  IF p_category_id IS NOT NULL THEN
    PERFORM 1 FROM public.categories AS category
    WHERE category.user_id = v_user_id AND category.id = p_category_id
      AND category.kind = 'expense' AND category.archived_at IS NULL
    FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'category not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  PERFORM private.lock_budget_defaults(v_user_id);
  v_period := private.current_budget_period(v_user_id);
  v_next_period := (v_period + INTERVAL '1 month')::date;

  PERFORM private.write_budget_default(v_user_id, p_category_id, v_period, p_limit_jpy);
  IF p_category_id IS NULL THEN
    PERFORM private.check_monthly_budget(v_user_id, v_next_period, true);
  ELSE
    PERFORM private.check_category_budget(v_user_id, p_category_id, v_next_period, true);
  END IF;
  PERFORM private.assert_default_budget_change(v_user_id, v_period);
END;
$$;
REVOKE ALL ON FUNCTION public.set_default_budget(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_default_budget(uuid, numeric) TO authenticated;

-- "This month and later months": the default from the current period, and the current period's custom value removed. One
-- transaction; the rules are checked on the result, not between the two steps.
CREATE FUNCTION public.set_budget_this_and_later(p_category_id uuid, p_limit_jpy numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_period date;
  v_next_period date;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  PERFORM private.assert_budget_amount(p_limit_jpy);
  IF p_category_id IS NOT NULL THEN
    PERFORM 1 FROM public.categories AS category
    WHERE category.user_id = v_user_id AND category.id = p_category_id
      AND category.kind = 'expense' AND category.archived_at IS NULL
    FOR KEY SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'category not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  PERFORM private.lock_budget_defaults(v_user_id);
  v_period := private.current_budget_period(v_user_id);
  v_next_period := (v_period + INTERVAL '1 month')::date;

  PERFORM private.write_budget_default(v_user_id, p_category_id, v_period, p_limit_jpy);
  PERFORM pg_catalog.set_config('faylo.budget_default_change_owner', v_user_id::text, true);
  IF p_category_id IS NULL THEN
    DELETE FROM public.monthly_budgets AS monthly
    WHERE monthly.user_id = v_user_id AND monthly.period_key = v_period;
  ELSE
    DELETE FROM public.category_budgets AS budget
    WHERE budget.user_id = v_user_id AND budget.category_id = p_category_id AND budget.month_start = v_period;
  END IF;
  PERFORM pg_catalog.set_config('faylo.budget_default_change_owner', '', true);

  IF p_category_id IS NULL THEN
    PERFORM private.check_monthly_budget(v_user_id, v_next_period, true);
  ELSE
    PERFORM private.check_category_budget(v_user_id, p_category_id, v_next_period, true);
  END IF;
  PERFORM private.assert_default_budget_change(v_user_id, v_period);
END;
$$;
REVOKE ALL ON FUNCTION public.set_budget_this_and_later(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_budget_this_and_later(uuid, numeric) TO authenticated;

-- "Use <month>'s budgets as the default": from the current period, the defaults equal the values in effect for p_period_key,
-- custom ones included. A value with no budget in that month has no default afterwards. A parent takes only a value of its own,
-- never its subcategories' sum. Archived categories are left out. The month's custom rows stay. Returns how many values were set.
CREATE FUNCTION public.adopt_budgets_as_default(p_period_key date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_period date;
  v_monthly numeric;
  v_category_values jsonb;
  v_entry record;
  v_count integer;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_period_key IS NULL OR NOT private.is_period_key(p_period_key) THEN
    RAISE EXCEPTION 'period key must be the first calendar day of a month' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.categories AS category
  WHERE category.user_id = v_user_id AND category.kind = 'expense'
  ORDER BY category.id
  FOR KEY SHARE;
  PERFORM private.lock_budget_defaults(v_user_id);
  v_period := private.current_budget_period(v_user_id);

  -- Everything is read before anything is written.
  SELECT COALESCE(monthly.custom_jpy, monthly.default_jpy) INTO v_monthly
  FROM private.monthly_budget_in_effect(v_user_id, p_period_key) AS monthly;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'category_id', budget.category_id,
           'limit_jpy', COALESCE(budget.custom_jpy, budget.default_jpy)
         )), '[]'::jsonb),
         pg_catalog.count(COALESCE(budget.custom_jpy, budget.default_jpy))::integer
  INTO v_category_values, v_count
  FROM private.category_budgets_in_effect(v_user_id, p_period_key) AS budget
  WHERE NOT budget.is_archived;
  v_count := v_count + CASE WHEN v_monthly IS NULL THEN 0 ELSE 1 END;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'the period has no budgets to use as the default' USING ERRCODE = 'P0002';
  END IF;

  PERFORM private.write_budget_default(v_user_id, NULL, v_period, v_monthly);
  FOR v_entry IN
    SELECT (entry ->> 'category_id')::uuid AS category_id, (entry ->> 'limit_jpy')::numeric AS limit_jpy
    FROM pg_catalog.jsonb_array_elements(v_category_values) AS entry
  LOOP
    PERFORM private.write_budget_default(v_user_id, v_entry.category_id, v_period, v_entry.limit_jpy);
  END LOOP;

  PERFORM private.assert_budget_defaults(v_user_id, (v_period + INTERVAL '1 month')::date);
  PERFORM private.assert_default_budget_change(v_user_id, v_period);
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.adopt_budgets_as_default(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adopt_budgets_as_default(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
