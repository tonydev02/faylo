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
  ('f1111000-0000-4000-8000-000000000006', 'f1110000-0000-4000-8000-000000000001', 'Bank account', 'bank', 'JPY', 1000000, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000007', 'f1110000-0000-4000-8000-000000000001', 'Gold rounding third', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000008', 'f1110000-0000-4000-8000-000000000001', 'Gold rounding tie', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-000000000009', 'f1110000-0000-4000-8000-000000000001', 'Gold same day', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-00000000000a', 'f1110000-0000-4000-8000-000000000001', 'Gold two sales same day', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1111000-0000-4000-8000-00000000000b', 'f1110000-0000-4000-8000-000000000001', 'Gold edit buy', 'gold', 'JPY', 0, '2026-09-01', true, 'active');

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

-- Rounding and order cases, one account each. The expected results are worked out in tests/gold-cost.test.mjs.
-- Rounding: 1,000 yen for 3 g and 1 g sold removes round(333.33) = 333; 5 yen for 2 g and 1 g sold removes round(2.5) = 3.
INSERT INTO public.gold_entries (id, user_id, account_id, kind, occurred_on, grams, price_per_gram, total_paid, created_at)
VALUES
  ('f1112000-0000-4000-8000-000000000020', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000007', 'starting', '2026-09-01', 3, NULL, 1000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000021', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000007', 'sell', '2026-10-01', 1, NULL, NULL, '2026-10-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000022', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000008', 'starting', '2026-09-01', 2, NULL, 5, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000023', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000008', 'sell', '2026-10-01', 1, NULL, NULL, '2026-10-01 10:00+09');

-- Same day: the sale is inserted first and recorded first, so the order must come from the kind (starting, buy, sell).
INSERT INTO public.gold_entries (id, user_id, account_id, kind, occurred_on, grams, price_per_gram, total_paid, created_at)
VALUES
  ('f1112000-0000-4000-8000-000000000024', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000009', 'sell', '2026-09-01', 10, NULL, NULL, '2026-09-01 09:00+09'),
  ('f1112000-0000-4000-8000-000000000025', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000009', 'starting', '2026-09-01', 50, NULL, 550000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000026', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-000000000009', 'buy', '2026-09-01', 20, NULL, 290000, '2026-09-01 10:30+09');

-- Two sales on one day: 6 g for 100,000 yen, then 1 g and 4 g sold. Recorded 1 g first, the cost is 16,667; 4 g first, 16,666.
-- The 4 g sale is inserted first, so the recording time (created_at) must decide the order.
INSERT INTO public.gold_entries (id, user_id, account_id, kind, occurred_on, grams, price_per_gram, total_paid, created_at)
VALUES
  ('f1112000-0000-4000-8000-000000000027', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-00000000000a', 'starting', '2026-09-01', 6, NULL, 100000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-000000000028', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-00000000000a', 'sell', '2026-10-01', 4, NULL, NULL, '2026-10-01 11:00+09'),
  ('f1112000-0000-4000-8000-000000000029', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-00000000000a', 'sell', '2026-10-01', 1, NULL, NULL, '2026-10-01 10:00+09');

-- The sample, for editing: 50 g for 550,000, a buy of 20 g for 290,000 (edited below), and a sale of 10 g on Nov 30.
INSERT INTO public.gold_entries (id, user_id, account_id, kind, occurred_on, grams, price_per_gram, total_paid, created_at)
VALUES
  ('f1112000-0000-4000-8000-00000000002a', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-00000000000b', 'starting', '2026-09-01', 50, NULL, 550000, '2026-09-01 10:00+09'),
  ('f1112000-0000-4000-8000-00000000002b', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-00000000000b', 'buy', '2026-10-20', 20, NULL, 290000, '2026-10-20 10:00+09'),
  ('f1112000-0000-4000-8000-00000000002c', 'f1110000-0000-4000-8000-000000000001', 'f1111000-0000-4000-8000-00000000000b', 'sell', '2026-11-30', 10, NULL, NULL, '2026-11-30 10:00+09');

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

-- The value read beside the cost: 60 g at the 14,850 price of Nov 12 is 891,000 (the cost is 720,000, so the gain is 171,000).
SELECT extensions.is(
  (SELECT balance::numeric FROM public.investment_account_values('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000001'),
  891000::numeric,
  'the sample value on the same as-of instant is 891,000 at 14,850 per gram for 60 g'
);

-- Rounding: a non-integer average rounds each sale to whole yen, halves away from zero (see tests/gold-cost.test.mjs).
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000007'),
  '667',
  'selling 1 g of 3 g held for 1,000 yen removes round(333.33) = 333 and leaves 667'
);
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000008'),
  '2',
  'a tie: selling 1 g of 2 g held for 5 yen removes round(2.5) = 3, halves away from zero, and leaves 2'
);

-- Same day: starting, then buys, then sells, whatever the insertion and recording order. Reversing the kind order would give 730,000.
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-000000000009'),
  '720000',
  'a starting holding, a buy and a sale on one day give 720,000 whatever order they were inserted in'
);

-- Two sales on one day: the one recorded first is processed first (created_at decides between them).
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-00000000000a'),
  '16667',
  'two sales on one day: the 1 g sale recorded first leaves 16,667; the other order would leave 16,666'
);

-- An edit recomputes the cost: the buy goes from 290,000 to 300,000, so 850,000 less round(850,000 x 10 / 70) = 121,429 leaves 728,571.
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-00000000000b'),
  '720000',
  'before the edit the sample account costs 720,000'
);
SELECT extensions.lives_ok(
  $$SELECT public.update_gold_entry('f1112000-0000-4000-8000-00000000002b'::uuid, '2026-10-20'::date, '20', NULL, '300000')$$,
  'the owner edits the buy to 300,000 total paid'
);
SELECT extensions.is(
  (SELECT cost FROM public.gold_account_costs('2026-12-22 12:00+09') WHERE account_id = 'f1111000-0000-4000-8000-00000000000b'),
  '728571',
  'after the edit the cost recomputes to 728,571 with the non-integer average rounded at the sale'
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
