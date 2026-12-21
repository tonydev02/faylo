BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #109: the owner sets invested so far after the first valuation. Synthetic identities and amounts only, inside a
-- rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1090000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'gain-owner@test.invalid', now(), now()),
  ('f1090000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'gain-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1090000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets, status)
VALUES
  ('f1091000-0000-4000-8000-000000000001', 'f1090000-0000-4000-8000-000000000001', 'Gain SBI', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1091000-0000-4000-8000-000000000002', 'f1090000-0000-4000-8000-000000000001', 'Gain bank', 'bank', 'JPY', 1000000, '2026-11-01', true, 'active'),
  ('f1091000-0000-4000-8000-000000000003', 'f1090000-0000-4000-8000-000000000001', 'Gain archived', 'investment', 'JPY', 0, '2026-11-01', true, 'archived'),
  ('f1091000-0000-4000-8000-000000000004', 'f1090000-0000-4000-8000-000000000002', 'Gain other owner', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1091000-0000-4000-8000-000000000005', 'f1090000-0000-4000-8000-000000000001', 'Gain USD', 'investment', 'USD', 0, '2026-11-01', true, 'active');

-- Access: authenticated owners only. A signed-out caller cannot call the setter.
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.set_investment_invested_so_far(uuid, text, date)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.set_investment_invested_so_far(uuid, text, date)', 'EXECUTE'),
  'set_investment_invested_so_far is executable by authenticated only'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'f1090000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1090000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');

SELECT extensions.lives_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1000000', '2026-10-01')$$,
  'the owner sets invested so far on an active investment account'
);
SELECT extensions.is(
  (SELECT invested_so_far::text FROM public.investment_account_values('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000001'),
  '1000000',
  'the saved invested-so-far amount is read back by the account values read'
);
SELECT extensions.is(
  (SELECT invested_so_far_on FROM public.investment_account_values('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000001'),
  '2026-10-01'::date,
  'the saved invested-so-far date is read back'
);
SELECT extensions.lives_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1100000', '2026-10-05')$$,
  'a later correction replaces the invested-so-far amount and date'
);
SELECT extensions.is(
  (SELECT invested_so_far::text FROM public.investment_account_values('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000001'),
  '1100000',
  'the corrected amount is the one stored'
);
SELECT extensions.lives_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '0', CURRENT_DATE)$$,
  'zero invested so far is a valid amount, dated today'
);

SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000004', '1000000', '2026-10-01')$$,
  'P0002', 'investment account not found',
  'another owner''s account is not found'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1000000', NULL)$$,
  '22023', 'an invested-so-far date is required',
  'a missing date is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', NULL, '2026-10-01')$$,
  '22023', 'an invested-so-far amount is required',
  'a missing amount is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1000000', '2099-01-01')$$,
  '22023', 'the invested-so-far date cannot be after today',
  'a future date is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '-1', '2026-10-01')$$,
  '22023', 'the invested-so-far amount must be non-negative and use the currency precision',
  'a negative amount is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1000.5', '2026-10-01')$$,
  '22023', 'the invested-so-far amount must be non-negative and use the currency precision',
  'a JPY amount with fractional yen is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000002', '1000000', '2026-10-01')$$,
  '22023', 'invested so far applies only to investment accounts',
  'a bank account cannot take invested so far'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000003', '1000000', '2026-10-01')$$,
  '22023', 'archived accounts are read-only',
  'an archived investment account is read-only'
);
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000005', '1000.505', '2026-10-01')$$,
  '22023', 'the invested-so-far amount must be non-negative and use the currency precision',
  'a USD amount with a third fraction digit is refused'
);
SELECT extensions.lives_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000005', '1000.50', '2026-10-01')$$,
  'a USD amount at two fraction digits is accepted'
);

-- Cost read (#109): the cost is invested so far plus posted transfers dated after its date, up to the as-of instant.
-- The fixtures below are inserted as the table owner, so the table constraints still apply but the posting function does
-- not. Synthetic amounts and identities only.
RESET ROLE;
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets, status, invested_so_far, invested_so_far_on)
VALUES
  ('f1091000-0000-4000-8000-000000000006', 'f1090000-0000-4000-8000-000000000001', 'Cost SBI', 'investment', 'JPY', 0, '2026-09-01', true, 'active', 1000000, '2026-10-01'),
  ('f1091000-0000-4000-8000-000000000007', 'f1090000-0000-4000-8000-000000000001', 'Cost unknown', 'investment', 'JPY', 0, '2026-09-01', true, 'active', NULL, NULL),
  ('f1091000-0000-4000-8000-000000000008', 'f1090000-0000-4000-8000-000000000001', 'Cost bank', 'bank', 'JPY', 0, '2026-09-01', true, 'active', NULL, NULL),
  -- Another user's investment account with a cost, so the owner's cross-user check below cannot pass only because it is empty.
  ('f1091000-0000-4000-8000-000000000009', 'f1090000-0000-4000-8000-000000000002', 'Cost other user', 'investment', 'JPY', 0, '2026-09-01', true, 'active', 500000, '2026-10-01');

INSERT INTO public.transactions (id, user_id, idempotency_key, transaction_kind, occurred_at, occurred_on, status, voided_at, voided_by, void_reason)
VALUES
  -- Posted transfer after the invested date: counts, into the investment account.
  ('f1092000-0000-4000-8000-000000000001', 'f1090000-0000-4000-8000-000000000001', 'f1093000-0000-4000-8000-000000000001', 'transfer', '2026-11-01 10:00+09', '2026-11-01', 'posted', NULL, NULL, NULL),
  -- Posted transfer after the invested date: counts, out of the investment account.
  ('f1092000-0000-4000-8000-000000000002', 'f1090000-0000-4000-8000-000000000001', 'f1093000-0000-4000-8000-000000000002', 'transfer', '2026-11-05 10:00+09', '2026-11-05', 'posted', NULL, NULL, NULL),
  -- Dated on the invested-so-far date: already inside the invested amount, not counted again.
  ('f1092000-0000-4000-8000-000000000003', 'f1090000-0000-4000-8000-000000000001', 'f1093000-0000-4000-8000-000000000003', 'transfer', '2026-10-01 09:00+09', '2026-10-01', 'posted', NULL, NULL, NULL),
  -- Voided: not counted.
  ('f1092000-0000-4000-8000-000000000004', 'f1090000-0000-4000-8000-000000000001', 'f1093000-0000-4000-8000-000000000004', 'transfer', '2026-11-10 10:00+09', '2026-11-10', 'voided', '2026-11-11 10:00+09', 'f1090000-0000-4000-8000-000000000001', 'synthetic void for the cost read'),
  -- Posted, but after the as-of instant of the read below: not counted.
  ('f1092000-0000-4000-8000-000000000005', 'f1090000-0000-4000-8000-000000000001', 'f1093000-0000-4000-8000-000000000005', 'transfer', '2026-12-23 09:00+09', '2026-12-23', 'posted', NULL, NULL, NULL);

-- A balance adjustment is not a transfer: it can sit on an investment account, and the cost read ignores it.
INSERT INTO public.transactions (id, user_id, idempotency_key, transaction_kind, occurred_at, occurred_on, amount, currency_code, adjustment_reason, status)
VALUES
  ('f1092000-0000-4000-8000-000000000006', 'f1090000-0000-4000-8000-000000000001', 'f1093000-0000-4000-8000-000000000006', 'balance_adjustment', '2026-11-20 10:00+09', '2026-11-20', 5000, 'JPY', 'synthetic adjustment', 'posted');

INSERT INTO public.account_entries (user_id, transaction_id, account_id, amount, currency_code)
VALUES
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000001', 'f1091000-0000-4000-8000-000000000006', 100000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000001', 'f1091000-0000-4000-8000-000000000008', -100000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000002', 'f1091000-0000-4000-8000-000000000006', -30000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000002', 'f1091000-0000-4000-8000-000000000008', 30000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000003', 'f1091000-0000-4000-8000-000000000006', 50000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000003', 'f1091000-0000-4000-8000-000000000008', -50000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000004', 'f1091000-0000-4000-8000-000000000006', 9999, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000004', 'f1091000-0000-4000-8000-000000000008', -9999, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000005', 'f1091000-0000-4000-8000-000000000006', 70000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000005', 'f1091000-0000-4000-8000-000000000008', -70000, 'JPY'),
  ('f1090000-0000-4000-8000-000000000001', 'f1092000-0000-4000-8000-000000000006', 'f1091000-0000-4000-8000-000000000006', 5000, 'JPY');

SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.investment_account_costs(timestamptz)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.investment_account_costs(timestamptz)', 'EXECUTE'),
  'investment_account_costs is executable by authenticated only'
);

SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT cost::numeric FROM public.investment_account_costs('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000006'),
  1070000::numeric,
  'the cost is invested so far plus the posted transfer in and out after its date, and nothing else'
);
SELECT extensions.is(
  (SELECT cost::numeric FROM public.investment_account_costs('2026-11-02 00:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000006'),
  1100000::numeric,
  'a transfer occurring after the as-of instant is not counted'
);
SELECT extensions.is(
  (SELECT invested_so_far FROM public.investment_account_costs('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000006'),
  '1000000',
  'the cost read returns the invested-so-far amount as stored'
);
SELECT extensions.is(
  (SELECT as_of FROM public.investment_account_costs('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000006'),
  '2026-12-22 12:00+09'::timestamptz,
  'the cost read reports the as-of instant it was given'
);
SELECT extensions.is(
  (SELECT cost FROM public.investment_account_costs('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000007'),
  NULL::text,
  'an investment account with no invested so far has no cost'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_costs('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000004'),
  0,
  'the other owner''s account has no cost row for this owner'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_costs('2026-12-22 12:00+09')
   WHERE account_id = 'f1091000-0000-4000-8000-000000000008'),
  0,
  'a bank account has no cost row'
);

-- The owner reads none of another user's cost rows through the cost base, even for an account that has a cost.
SELECT extensions.is(
  (SELECT count(*)::integer FROM private.investment_cost_base('f1090000-0000-4000-8000-000000000002', '2026-12-22 12:00+09')),
  0,
  'the owner reads none of another user''s cost rows through the cost base'
);

-- Another signed-in user is not the owner: refused, and the cost base returns none of the owner's rows.
RESET ROLE;
SET LOCAL request.jwt.claim.sub = 'f1090000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f1090000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_costs('2026-12-22 12:00+09')$$,
  '42501',
  'database owner authorization required',
  'a signed-in user who is not the owner cannot read investment costs'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM private.investment_cost_base('f1090000-0000-4000-8000-000000000001', '2026-12-22 12:00+09')),
  0,
  'another user reads none of the owner''s cost rows through the cost base'
);

-- Access: a signed-out caller is refused before the owner check runs.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1000000', '2026-10-01')$$,
  '42501',
  'permission denied for function set_investment_invested_so_far',
  'a signed-out caller cannot set invested so far'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_costs('2026-12-22 12:00+09')$$,
  '42501',
  'permission denied for function investment_account_costs',
  'a signed-out caller cannot read investment costs'
);
RESET ROLE;

SELECT * FROM extensions.finish();
ROLLBACK;
