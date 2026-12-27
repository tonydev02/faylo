BEGIN;

-- Issue #145: an owner's overall monthly budget for one reporting period, beside the per-category budgets (#128).
-- Rule: when a monthly budget is set, it is at least the sum of that period's category budgets. Equal is allowed.
-- Removing the monthly budget is allowed; the period then has no overall budget (the app falls back to the sum).
-- The rule is enforced here for both tables, so no client path can break it.
--
-- Concurrency: every write that can change the rule for (owner, period) first takes a transaction-scoped advisory lock
-- on that pair, then reads the other table. Two concurrent transactions for the same period therefore run one after the
-- other, and the second one sees the first one's committed rows. Other periods and owners do not wait for each other.
-- Lock ordering: a statement that writes several periods at once takes their locks in row order; the app writes one
-- period per request, so this is not a practical deadlock risk for a single owner.

CREATE TABLE public.monthly_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  period_key date NOT NULL,
  limit_jpy numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT monthly_budgets_period_key CHECK (private.is_period_key(period_key)),
  CONSTRAINT monthly_budgets_limit_jpy CHECK (
    limit_jpy >= 0 AND limit_jpy < 'Infinity'::numeric AND limit_jpy = pg_catalog.trunc(limit_jpy)
  ),
  CONSTRAINT monthly_budgets_owner_period_key UNIQUE (user_id, period_key)
);

CREATE TRIGGER monthly_budgets_touch_updated_at
BEFORE UPDATE ON public.monthly_budgets
FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

ALTER TABLE public.monthly_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_budgets FORCE ROW LEVEL SECURITY;
CREATE POLICY monthly_budgets_owner_only ON public.monthly_budgets
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));
REVOKE ALL ON TABLE public.monthly_budgets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.monthly_budgets TO authenticated;

-- Serialises the rule for one owner and period (see the header). Hashed to a bigint key; a collision only adds waiting.
CREATE FUNCTION private.lock_monthly_budget_period(p_user_id uuid, p_period_key date)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('faylo.monthly_budget:' || p_user_id::text || ':' || p_period_key::text, 0)
  );
END;
$$;
REVOKE ALL ON FUNCTION private.lock_monthly_budget_period(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.lock_monthly_budget_period(uuid, date) TO authenticated;

-- A monthly budget may not be below the period's category budgets. The message names the minimum in the detail.
CREATE FUNCTION private.enforce_monthly_budget_floor()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_category_total numeric;
BEGIN
  PERFORM private.lock_monthly_budget_period(NEW.user_id, NEW.period_key);
  SELECT COALESCE(pg_catalog.sum(budget.limit_jpy), 0) INTO v_category_total
  FROM public.category_budgets AS budget
  WHERE budget.user_id = NEW.user_id AND budget.month_start = NEW.period_key;
  IF NEW.limit_jpy < v_category_total THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'monthly_budget_below_category_budgets',
      DETAIL = pg_catalog.jsonb_build_object('minimum_jpy', v_category_total::bigint)::text;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_monthly_budget_floor() FROM PUBLIC, anon, authenticated;

-- A category budget may not take the period's category total above its monthly budget, when one is set.
-- The row being written is excluded by id and by its category, because an upsert on (owner, month, category) replaces
-- that same row: BEFORE INSERT fires before the conflict check.
CREATE FUNCTION private.enforce_category_budgets_within_monthly()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_monthly_limit numeric;
  v_other_total numeric;
  v_category_total numeric;
BEGIN
  PERFORM private.lock_monthly_budget_period(NEW.user_id, NEW.month_start);
  SELECT monthly.limit_jpy INTO v_monthly_limit
  FROM public.monthly_budgets AS monthly
  WHERE monthly.user_id = NEW.user_id AND monthly.period_key = NEW.month_start;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(pg_catalog.sum(budget.limit_jpy), 0) INTO v_other_total
  FROM public.category_budgets AS budget
  WHERE budget.user_id = NEW.user_id
    AND budget.month_start = NEW.month_start
    AND budget.id <> NEW.id
    AND budget.category_id <> NEW.category_id;
  v_category_total := v_other_total + NEW.limit_jpy;
  IF v_category_total > v_monthly_limit THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      MESSAGE = 'category_budgets_exceed_monthly_budget',
      DETAIL = pg_catalog.jsonb_build_object(
        'over_by_jpy', (v_category_total - v_monthly_limit)::bigint,
        'monthly_budget_jpy', v_monthly_limit::bigint,
        'category_budgets_jpy', v_category_total::bigint
      )::text;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.enforce_category_budgets_within_monthly() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER monthly_budgets_enforce_category_floor
BEFORE INSERT OR UPDATE ON public.monthly_budgets
FOR EACH ROW EXECUTE FUNCTION private.enforce_monthly_budget_floor();

CREATE TRIGGER category_budgets_enforce_monthly_ceiling
BEFORE INSERT OR UPDATE ON public.category_budgets
FOR EACH ROW EXECUTE FUNCTION private.enforce_category_budgets_within_monthly();

COMMIT;
