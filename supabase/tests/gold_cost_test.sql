BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #111: gold cost with average cost. Synthetic identities and amounts only, inside a rolled-back transaction. The
-- sample is the issue's: 50 g for 550,000 (Sep 1), 20 g for 290,000 (Oct 20), sell 10 g (Nov 30) at an average of 12,000,
-- so the cost is 720,000.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1110000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'gold-cost-owner@test.invalid', now(), now()),
  ('f1110000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'gold-cost-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1110000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets, status)
VALUES
  ('f1111000-0000-4000-8000-000000000001', 'f1110000-0000-4000-8000-000000000001', 'Gold sample', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000002', 'f1110000-0000-4000-8000-000000000001', 'Gold no starting price', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000003', 'f1110000-0000-4000-8000-000000000001', 'Gold buy without price', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000004', 'f1110000-0000-4000-8000-000000000001', 'Gold later buy', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000005', 'f1110000-0000-4000-8000-000000000002', 'Gold other owner', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000006', 'f1110000-0000-4000-8000-000000000001', 'Bank account', 'bank', 'JPY', 1000000, '2026-09-01', true, 'active');

-- Entries are inserted as the database owner, so the owner's RPCs and triggers are not involved in the fixture.
INSERT INTO public.gold_entries (id, user_id, account_id, kind, occurred_on, grams, price_per_gram, total_paid, created_at)
VALUES
  ('f1112000-0000-4000-8000-000000000001', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000001', 'starting', '2026-09-01', 50, NULL, 550000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000002', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000001', 'buy', '2026-10-20', 20, NULL, 290000, '2026-10-20 10:00+09'),
  ('f1112000-0000-4000-8000-000000000003', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000001', 'sell', '2026-11-30', 10, NULL, NULL, '2026-11-30 10:00+09'),
  ('f1112000-0000-4000-8000-000000000004', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000001', 'price', '2026-11-12', NULL, 14850, NULL, '2026-11-12 10:00+09'),
  ('f1112000-0000-4000-8000-000000000005', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000002', 'starting', '2026-09-01', 5, NULL, NULL, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000006', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000002', 'buy', '2026-10-20', 5, NULL, 100000, '2026-10-20 10:00+09'),
  ('f1112000-0000-4000-8000-000000000007', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000003', 'starting', '2026-09-01', 10, NULL, 100000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000008', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000003', 'buy', '2026-10-20', 5, NULL, NULL, '2026-10-20 10:00+09'),
  ('f1112000-0000-4000-8000-000000000009', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000004', 'starting', '2026-09-01', 10, NULL, 100000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-00000000000a', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000004', 'buy', '2026-12-30', 5, NULL, NULL, '2026-12-30 10:00+09'),
  ('f1112000-0000-4000-8000-00000000000b', 'f1110000-0000-4000-8000-000000000002', 'f1111000-0000-4000-8000-000000000005', 'starting', '2026-09-01', 5, NULL, 10000, '2026-09-01 10:00+09');

-- Grants: the public read is executable by authenticated only; the private helper is not reachable from anon or PUBLIC.
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.gold_account_costs(timestamptz)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.gold_account_costs(timestamptz)', 'EXECUTE'),
  'gold_account_costs is executable by authenticated and not by anon'
);
SELECT extensions.ok(
  NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS proc, pg_catalog.aclexplode(proc.proacl) AS acl
    WHERE proc.oid = 'public.gold_account_costs(timestamptz)'::regprocedure
      AND acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ),
  'gold_account_costs is not executable by PUBLIC'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'private.gold_cost_base(uuid, timestamptz)', 'EXECUTE')
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS proc, pg_catalog.aclexplode(proc.proacl) AS acl
    WHERE proc.oid = 'private.gold_cost_base(uuid, timestamptz)'::regprocedure
      AND acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ),
  'the private gold cost helper is not executable by anon or PUBLIC'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'f1110000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1110000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');

-- The sample: the cost is 720,000 after the November sale, and it is the only gold row with that cost.
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000001'),
  '720000',
  'the issue sample costs 720,000 after selling 10 g at an average of 12,000'
);
SELECT extensions.ok(
  (SELECT unknown_entry_id IS NULL AND unknown_kind IS NULL AND unknown_on IS NULL
   FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000001'),
  'a known cost names no unknown entry'
);

-- Missing total paid: the cost is NULL and the earliest such entry is named.
SELECT extensions.ok(
  (SELECT cost IS NULL
     AND unknown_entry_id = 'f1112000-0000-4000-8000-000000000005'
     AND unknown_kind = 'starting'
     AND unknown_on = '2026-09-01'
   FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000002'),
  'a starting holding without total paid makes the cost unknown and is named'
);
SELECT extensions.ok(
  (SELECT cost IS NULL
     AND unknown_entry_id = 'f1112000-0000-4000-8000-000000000008'
     AND unknown_kind = 'buy'
     AND unknown_on = '2026-10-20'
   FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000003'),
  'a buy without total paid makes the cost unknown and is named'
);

-- The as-of cut: entries dated after the owner's local day of the as-of instant do not count.
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-10-19 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000001'),
  '550000',
  'a buy dated after the as-of day is ignored, so the cost is the starting holding alone'
);
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-10-19 23:30+00') WHERE account_id = 'f1111000-0000-4000-8000-000000000001'),
  '840000',
  'the as-of day is the owner''s local day: 23:30 UTC on Oct 19 is Oct 20 in Tokyo, so the Oct 20 buy counts'
);
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000004'),
  '100000',
  'a buy dated after today with no total paid does not make the cost unknown'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000006'),
  0,
  'a bank account has no gold cost row'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000005'),
  0,
  'the owner reads no gold cost row of another owner''s account'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.gold_account_costs(NULL)$$,
  '22023',
  'cost as-of instant is required',
  'a null as-of instant is refused'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM private.gold_cost_base('f1110000-0000-4000-8000-000000000002', '2026-12-22 12:00+09')),
  0,
  'the owner reads none of another user''s rows through the cost helper'
);

-- Another signed-in user is not the owner: refused, and the helper returns none of the owner's rows.
RESET ROLE;
SET LOCAL request.jwt.claim.sub = 'f1110000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f1110000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.gold_account_costs('2026-12-22 12:00+09')$$,
  '42501',
  'database owner authorization required',
  'a signed-in user who is not the owner cannot read gold costs'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM private.gold_cost_base('f1110000-0000-4000-8000-000000000001', '2026-12-22 12:00+09')),
  0,
  'another user reads none of the owner''s rows through the cost helper'
);

-- A signed-out caller is refused before the owner check runs.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.gold_account_costs('2026-12-22 12:00+09')$$,
  '42501',
  'permission denied for function gold_account_costs',
  'a signed-out caller cannot read gold costs'
);

SELECT * FROM extensions.finish();
ROLLBACK;
