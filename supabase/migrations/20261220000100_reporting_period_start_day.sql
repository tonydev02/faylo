BEGIN;

-- Issue #101: the owner's reporting period start day (1-28, default 1) for the Dashboard and every monthly report.
-- Default 1 keeps reporting periods equal to calendar months. The business-day shift and holiday calendar are #102.

ALTER TABLE public.user_preferences
  ADD COLUMN period_start_day smallint NOT NULL DEFAULT 1,
  ADD CONSTRAINT user_preferences_period_start_day_range CHECK (period_start_day BETWEEN 1 AND 28);
GRANT UPDATE (period_start_day), INSERT (period_start_day) ON public.user_preferences TO authenticated;

-- Stored start day for an owner. A missing preference row means the default day 1.
CREATE FUNCTION private.reporting_period_start_day(p_user_id uuid)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT preference.period_start_day FROM public.user_preferences AS preference WHERE preference.user_id = p_user_id),
    1::smallint
  );
$$;
REVOKE ALL ON FUNCTION private.reporting_period_start_day(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reporting_period_start_day(uuid) TO authenticated;

-- Nominal start of the period named after p_period_key (its first day). With day D <= 15 it is day D of the named
-- month; with D >= 16 it is day D of the month before. Pure: no owner data.
CREATE FUNCTION private.reporting_period_nominal_start(p_period_key date, p_start_day smallint)
RETURNS date
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_start_day <= 15 THEN p_period_key + (p_start_day - 1)
    ELSE (p_period_key - INTERVAL '1 month')::date + (p_start_day - 1)
  END;
$$;
REVOKE ALL ON FUNCTION private.reporting_period_nominal_start(date, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reporting_period_nominal_start(date, smallint) TO authenticated;

-- The private resolver and its companion read the owner's start day. Only the signed-in owner may be resolved: under
-- RLS another owner's preference row is invisible, so a foreign id would silently read the defaults otherwise.
CREATE OR REPLACE FUNCTION private.resolve_reporting_period(p_user_id uuid, p_period_key date)
RETURNS TABLE (
  start_on date,
  end_on date
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_start_day smallint;
BEGIN
  IF p_user_id IS NULL OR p_period_key IS NULL THEN
    RAISE EXCEPTION 'reporting period owner and period key are required' USING ERRCODE = '22023';
  END IF;
  IF NOT private.is_period_key(p_period_key) THEN
    RAISE EXCEPTION 'period key must be the first calendar day of a month' USING ERRCODE = '22023';
  END IF;
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'reporting period owner must be the signed-in owner' USING ERRCODE = '42501';
  END IF;
  v_start_day := private.reporting_period_start_day(p_user_id);

  RETURN QUERY
  SELECT private.reporting_period_nominal_start(p_period_key, v_start_day),
         private.reporting_period_nominal_start((p_period_key + INTERVAL '1 month')::date, v_start_day) - 1;
END;
$$;

CREATE OR REPLACE FUNCTION private.reporting_period_key_for_date(p_user_id uuid, p_local_date date)
RETURNS date
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_start_day smallint;
  v_key date;
BEGIN
  IF p_user_id IS NULL OR p_local_date IS NULL THEN
    RAISE EXCEPTION 'reporting period owner and local date are required' USING ERRCODE = '22023';
  END IF;
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'reporting period owner must be the signed-in owner' USING ERRCODE = '42501';
  END IF;
  v_start_day := private.reporting_period_start_day(p_user_id);
  v_key := pg_catalog.date_trunc('month', p_local_date::timestamp)::date;
  -- The period containing the date is either the one named after its month or a neighbour: a period that has not
  -- started yet is the month before, and a later period that has already started is the month after.
  IF private.reporting_period_nominal_start(v_key, v_start_day) > p_local_date THEN
    v_key := (v_key - INTERVAL '1 month')::date;
  ELSIF private.reporting_period_nominal_start((v_key + INTERVAL '1 month')::date, v_start_day) <= p_local_date THEN
    v_key := (v_key + INTERVAL '1 month')::date;
  END IF;
  RETURN v_key;
END;
$$;

-- The owner's most recent periods, newest first, ending with the current period. Read-only, owner only.
CREATE FUNCTION public.reporting_periods(p_count integer DEFAULT 12)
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
  IF p_count IS NULL OR p_count < 1 OR p_count > 24 THEN
    RAISE EXCEPTION 'period count must be between 1 and 24' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = v_user_id),
    'Asia/Tokyo'
  ) INTO v_timezone;
  v_current_key := private.reporting_period_key_for_date(v_user_id, (v_as_of AT TIME ZONE v_timezone)::date);

  RETURN QUERY
  SELECT keys.key, resolved.start_on, resolved.end_on
  FROM (
    SELECT (v_current_key - pg_catalog.make_interval(months => generated.step))::date AS key
    FROM pg_catalog.generate_series(0, p_count - 1) AS generated(step)
  ) AS keys
  CROSS JOIN LATERAL private.resolve_reporting_period(v_user_id, keys.key) AS resolved
  ORDER BY keys.key DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.reporting_periods(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reporting_periods(integer) TO authenticated;

-- Settings save: an owner-checked upsert of the start day. Owners without a preference row get one with the table
-- defaults for currency and time zone. Invoker rights keep RLS in force, and the explicit owner check refuses any id
-- other than the signed-in owner.
CREATE FUNCTION public.save_reporting_period_start_day(p_user_id uuid, p_period_start_day integer)
RETURNS smallint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_saved smallint;
BEGIN
  IF p_user_id IS NULL OR p_period_start_day IS NULL THEN
    RAISE EXCEPTION 'reporting period owner and start day are required' USING ERRCODE = '22023';
  END IF;
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'reporting period owner must be the signed-in owner' USING ERRCODE = '42501';
  END IF;
  IF p_period_start_day < 1 OR p_period_start_day > 28 THEN
    RAISE EXCEPTION 'period start day must be between 1 and 28' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.user_preferences AS preference (user_id, period_start_day)
  VALUES (p_user_id, p_period_start_day::smallint)
  ON CONFLICT (user_id) DO UPDATE SET period_start_day = EXCLUDED.period_start_day
  RETURNING preference.period_start_day INTO v_saved;
  RETURN v_saved;
END;
$$;
REVOKE ALL ON FUNCTION public.save_reporting_period_start_day(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_reporting_period_start_day(uuid, integer) TO authenticated;

COMMIT;
