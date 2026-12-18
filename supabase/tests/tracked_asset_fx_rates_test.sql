BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Synthetic owners and fixed dates, so the assertions do not depend on the clock.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('c1111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'tracked-owner@test.invalid', now(), now()),
  ('d2222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'tracked-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'c1111111-1111-4111-8111-111111111111')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

SELECT extensions.has_table('public', 'fx_rate_refresh_claims', 'daily refresh claims table exists');
SELECT extensions.ok(
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.fx_rate_refresh_claims'::regclass),
  'daily refresh claims force row-level security'
);
SELECT extensions.ok(
  NOT pg_catalog.has_table_privilege('anon', 'public.fx_rate_refresh_claims', 'SELECT')
  AND NOT pg_catalog.has_table_privilege('authenticated', 'public.fx_rate_refresh_claims', 'INSERT'),
  'clients cannot read as anon or insert claims directly'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.claim_daily_fx_rate_refresh(text, date)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.claim_daily_fx_rate_refresh(text, date)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('anon', 'public.record_fx_rate_observations(text, date, date, timestamptz, jsonb)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.record_fx_rate_observations(text, date, date, timestamptz, jsonb)', 'EXECUTE')
  AND NOT pg_catalog.has_function_privilege('anon', 'public.get_latest_reporting_fx_rates(text[])', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.get_latest_reporting_fx_rates(text[])', 'EXECUTE'),
  'the three RPCs are executable by authenticated only'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'c1111111-1111-4111-8111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"c1111111-1111-4111-8111-111111111111","role":"authenticated"}';
SET LOCAL ROLE authenticated;

SELECT extensions.is(public.claim_daily_fx_rate_refresh('USD', current_date), true, 'first USD claim of the day is granted');
SELECT extensions.is(public.claim_daily_fx_rate_refresh('USD', current_date), false, 'second USD claim the same day is refused (at most one request per currency per day)');
SELECT extensions.is(public.claim_daily_fx_rate_refresh('EUR', current_date), true, 'a different currency has its own daily claim');
SELECT extensions.is(public.claim_daily_fx_rate_refresh('USD', current_date + 1), true, 'the next day (owner timezone ahead of UTC) gets a new USD claim');
SELECT extensions.is(public.claim_daily_fx_rate_refresh('USD', current_date - 1), true, 'the previous day (owner timezone behind UTC) gets its own USD claim');
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('USD', current_date + 2)$$, '22023', NULL,
  'a claim two days ahead is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('USD', current_date - 2)$$, '22023', NULL,
  'a claim two days behind is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('JPY', current_date)$$, '22023', NULL,
  'JPY is never claimed for a provider refresh'
);
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('usd', current_date)$$, '22023', NULL,
  'lower-case currency codes are rejected'
);
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('USD', NULL)$$, '22023', NULL,
  'a claim needs a date'
);
SELECT extensions.is((SELECT count(*)::integer FROM public.fx_rate_refresh_claims), 4, 'owner sees their four claims');
SELECT extensions.throws_ok(
  $$INSERT INTO public.fx_rate_refresh_claims (user_id, base_currency, claimed_on) VALUES ('c1111111-1111-4111-8111-111111111111', 'GBP', current_date)$$,
  '42501', NULL, 'clients cannot insert claims directly'
);

-- Window validation: exactly seven days, observations inside it, positive rates, provider arrays.
SELECT extensions.throws_ok(
  $$SELECT public.record_fx_rate_observations('USD', '2026-12-10', '2026-12-18', now(), '[]'::jsonb)$$,
  '22023', NULL, 'an eight-day window is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', now(), '[{"effective_on":"2026-12-19","rate":"153.2","providers":["ECB"]}]'::jsonb)$$,
  '22023', NULL, 'an observation after the requested date is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', now(), '[{"effective_on":"2026-12-16","rate":"0","providers":["ECB"]}]'::jsonb)$$,
  '22023', NULL, 'a zero rate is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', now(), '[{"effective_on":"2026-12-16","rate":"153.2","providers":"ECB"}]'::jsonb)$$,
  '22023', NULL, 'providers must be an array'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_fx_rate_observations('JPY', '2026-12-11', '2026-12-18', now(), '[]'::jsonb)$$,
  '22023', NULL, 'JPY is not recorded as a foreign rate'
);
SELECT extensions.is(
  public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', '2026-12-18T01:00:00Z', '[
    {"effective_on":"2026-12-16","rate":"153.2","providers":["ECB"]},
    {"effective_on":"2026-12-18","rate":"153.5","providers":["ECB"]}
  ]'::jsonb),
  2,
  'a valid window stores both observations'
);
SELECT extensions.is(
  (SELECT rate::text FROM public.fx_rate_cache WHERE base_currency = 'USD' AND effective_on = '2026-12-18'),
  '153.5', 'the stored rate is exact'
);
SELECT extensions.is(
  public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', '2026-12-18T02:00:00Z', '[
    {"effective_on":"2026-12-18","rate":"153.6","providers":["ECB"]}
  ]'::jsonb),
  1,
  'a repeat lookup updates the same effective date'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.fx_rate_cache WHERE base_currency = 'USD' AND effective_on = '2026-12-18'),
  1, 'a repeat lookup does not duplicate the effective date'
);
SELECT extensions.is(
  public.record_fx_rate_observations('EUR', '2026-12-01', '2026-12-08', '2026-12-08T01:00:00Z', '[
    {"effective_on":"2026-12-05","rate":"170","providers":["ECB"]}
  ]'::jsonb),
  1,
  'an older-dated window is stored for the EUR fallback'
);

-- Latest reader: one row per currency, newest effective date, no age filter.
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.get_latest_reporting_fx_rates(ARRAY['USD', 'EUR'])),
  2, 'latest reader returns one row per currency'
);
SELECT extensions.is(
  (SELECT rate || ' ' || effective_on::text FROM public.get_latest_reporting_fx_rates(ARRAY['USD']) LIMIT 1),
  '153.6 2026-12-18', 'USD latest is the newest effective date with its exact rate'
);
SELECT extensions.is(
  (SELECT effective_on::text FROM public.get_latest_reporting_fx_rates(ARRAY['EUR']) LIMIT 1),
  '2026-12-05', 'an old cached rate is still returned (age is decided by the app)'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.get_latest_reporting_fx_rates(ARRAY[]::text[])),
  0, 'an empty currency list returns no rows'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.get_latest_reporting_fx_rates(ARRAY['JPY'])$$, '22023', NULL,
  'JPY is not a foreign currency in the latest reader'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.get_latest_reporting_fx_rates(NULL)$$, '22023', NULL,
  'a null currency list is rejected'
);

-- Owner isolation: a second owner sees and claims nothing of the first owner's.
RESET ROLE;
UPDATE private.owner_allowlist SET owner_user_id = 'd2222222-2222-4222-8222-222222222222' WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'd2222222-2222-4222-8222-222222222222';
SET LOCAL request.jwt.claims = '{"sub":"d2222222-2222-4222-8222-222222222222","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is((SELECT count(*)::integer FROM public.fx_rate_cache), 0, 'other owner cannot read the owner rate cache');
SELECT extensions.is((SELECT count(*)::integer FROM public.fx_rate_refresh_claims), 0, 'other owner cannot read the owner claims');
SELECT extensions.is((SELECT count(*)::integer FROM public.get_latest_reporting_fx_rates(ARRAY['USD', 'EUR'])), 0, 'other owner gets no latest rate from the owner cache');
SELECT extensions.is(public.claim_daily_fx_rate_refresh('USD', current_date), true, 'the other owner has an independent daily USD claim');
SELECT extensions.is(
  public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', '2026-12-18T03:00:00Z', '[
    {"effective_on":"2026-12-18","rate":"150.0","providers":["ECB"]}
  ]'::jsonb),
  1, 'the other owner can cache their own rate for the same currency and date'
);
SELECT extensions.is(
  (SELECT rate::text FROM public.get_latest_reporting_fx_rates(ARRAY['USD'])),
  '150.0', 'each owner reads only their own latest rate'
);

-- A user who is not the allowlisted owner is refused by every RPC.
RESET ROLE;
UPDATE private.owner_allowlist SET owner_user_id = 'c1111111-1111-4111-8111-111111111111' WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'd2222222-2222-4222-8222-222222222222';
SET LOCAL request.jwt.claims = '{"sub":"d2222222-2222-4222-8222-222222222222","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('USD', current_date)$$, '42501', NULL,
  'a non-owner cannot claim a provider refresh'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_fx_rate_observations('USD', '2026-12-11', '2026-12-18', now(), '[]'::jsonb)$$, '42501', NULL,
  'a non-owner cannot record observations'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.get_latest_reporting_fx_rates(ARRAY['USD'])$$, '42501', NULL,
  'a non-owner cannot read the latest rate'
);

-- Anonymous clients have no access at all.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT count(*) FROM public.fx_rate_cache$$, '42501', NULL, 'anonymous clients cannot read the rate cache'
);
SELECT extensions.throws_ok(
  $$SELECT public.claim_daily_fx_rate_refresh('USD', current_date)$$, '42501', NULL,
  'anonymous clients cannot claim a refresh'
);

SELECT * FROM extensions.finish();
ROLLBACK;
