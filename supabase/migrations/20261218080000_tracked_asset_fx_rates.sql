BEGIN;

-- R1.2 Tracked Assets (#68): one daily provider request per owner and currency.
-- The claim is taken before the request, so a failed or slow request is not retried until the next owner-local day.
CREATE TABLE public.fx_rate_refresh_claims (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  provider_code text NOT NULL DEFAULT 'frankfurter' CHECK (provider_code = 'frankfurter'),
  base_currency text NOT NULL CHECK (base_currency ~ '^[A-Z]{3}$' AND base_currency <> 'JPY'),
  claimed_on date NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY (user_id, provider_code, base_currency, claimed_on)
);
ALTER TABLE public.fx_rate_refresh_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_rate_refresh_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY fx_rate_refresh_claims_owner_select ON public.fx_rate_refresh_claims
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));
REVOKE ALL ON TABLE public.fx_rate_refresh_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.fx_rate_refresh_claims TO authenticated;

CREATE FUNCTION public.claim_daily_fx_rate_refresh(
  p_base_currency text,
  p_claim_on date
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_inserted integer;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_base_currency IS NULL OR p_base_currency !~ '^[A-Z]{3}$'
     OR p_base_currency = 'JPY' OR p_claim_on IS NULL THEN
    RAISE EXCEPTION 'a foreign currency and claim date are required' USING ERRCODE = '22023';
  END IF;
  -- The owner's local date is at most one calendar day from the UTC date, so this window admits every timezone
  -- without letting a client mint claims for arbitrary days.
  IF p_claim_on < CURRENT_DATE - 1 OR p_claim_on > CURRENT_DATE + 1 THEN
    RAISE EXCEPTION 'the claim date must be within one day of today' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.fx_rate_refresh_claims (user_id, base_currency, claimed_on)
  VALUES (v_user_id, p_base_currency, p_claim_on)
  ON CONFLICT (user_id, provider_code, base_currency, claimed_on) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted = 1;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_daily_fx_rate_refresh(text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_fx_rate_refresh(text, date) TO authenticated;

-- Stores one Frankfurter lookup window (exactly seven days before the request date) in the owner's rate cache.
CREATE FUNCTION public.record_fx_rate_observations(
  p_base_currency text,
  p_requested_from date,
  p_requested_through date,
  p_fetched_at timestamptz,
  p_observations jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row jsonb;
  v_effective_on date;
  v_rate numeric;
  v_count integer := 0;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_base_currency IS NULL OR p_base_currency !~ '^[A-Z]{3}$' OR p_base_currency = 'JPY'
     OR p_requested_from IS NULL OR p_requested_through IS NULL
     OR p_requested_through - p_requested_from <> 7
     OR p_fetched_at IS NULL
     OR p_observations IS NULL OR jsonb_typeof(p_observations) <> 'array' THEN
    RAISE EXCEPTION 'invalid FX rate observation window' USING ERRCODE = '22023';
  END IF;
  FOR v_row IN SELECT pg_catalog.jsonb_array_elements(p_observations)
  LOOP
    IF jsonb_typeof(v_row) <> 'object'
       OR NOT (v_row ? 'effective_on') OR NOT (v_row ? 'rate')
       OR NOT (v_row ? 'providers') OR jsonb_typeof(v_row->'providers') <> 'array' THEN
      RAISE EXCEPTION 'malformed Frankfurter observation' USING ERRCODE = '22023';
    END IF;
    v_effective_on := (v_row->>'effective_on')::date;
    v_rate := (v_row->>'rate')::numeric;
    IF v_effective_on < p_requested_from OR v_effective_on > p_requested_through
       OR v_rate <= 0 OR v_rate >= 'Infinity'::numeric
       OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_row->'providers') AS provider(value) WHERE jsonb_typeof(provider.value) <> 'string') THEN
      RAISE EXCEPTION 'Frankfurter observation is outside the requested pair or date window' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.fx_rate_cache (
      user_id, base_currency, quote_currency, rate, provider_code, effective_on,
      requested_from, requested_through, fetched_at, provider_metadata
    ) VALUES (
      v_user_id, p_base_currency, 'JPY', v_rate, 'frankfurter', v_effective_on,
      p_requested_from, p_requested_through, p_fetched_at,
      pg_catalog.jsonb_build_object('providers', v_row->'providers')
    )
    ON CONFLICT (user_id, provider_code, base_currency, quote_currency, effective_on)
    DO UPDATE SET rate = EXCLUDED.rate,
                  requested_from = EXCLUDED.requested_from,
                  requested_through = EXCLUDED.requested_through,
                  fetched_at = EXCLUDED.fetched_at,
                  provider_metadata = EXCLUDED.provider_metadata;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.record_fx_rate_observations(text, date, date, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_fx_rate_observations(text, date, date, timestamptz, jsonb) TO authenticated;

-- Latest cached Frankfurter rate per currency, regardless of age (staleness is decided by the caller).
CREATE FUNCTION public.get_latest_reporting_fx_rates(
  p_base_currencies text[]
)
RETURNS TABLE (
  base_currency text,
  rate text,
  effective_on date,
  fetched_at timestamptz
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
  IF p_base_currencies IS NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_base_currencies) AS code(value) WHERE code.value !~ '^[A-Z]{3}$' OR code.value = 'JPY') THEN
    RAISE EXCEPTION 'foreign currency codes are required' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT DISTINCT ON (cache.base_currency)
    cache.base_currency, cache.rate::text, cache.effective_on, cache.fetched_at
  FROM public.fx_rate_cache AS cache
  WHERE cache.user_id = v_user_id
    AND cache.provider_code = 'frankfurter'
    AND cache.quote_currency = 'JPY'
    AND cache.base_currency = ANY (p_base_currencies)
  ORDER BY cache.base_currency, cache.effective_on DESC, cache.fetched_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.get_latest_reporting_fx_rates(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_latest_reporting_fx_rates(text[]) TO authenticated;

COMMIT;
