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

-- Access: a signed-out caller is refused before the owner check runs.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT public.set_investment_invested_so_far('f1091000-0000-4000-8000-000000000001', '1000000', '2026-10-01')$$,
  '42501',
  'permission denied for function set_investment_invested_so_far',
  'a signed-out caller cannot set invested so far'
);
RESET ROLE;

SELECT * FROM extensions.finish();
ROLLBACK;
