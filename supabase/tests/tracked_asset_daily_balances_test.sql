BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Synthetic owners and fixed past dates, so the balance assertions do not depend on the clock. The last-day
-- assertions compare against the current projection at the database statement time.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f7110000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'daily-owner@test.invalid', now(), now()),
  ('f7110000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'daily-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f7110000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets)
VALUES
  ('f7220000-0000-4000-8000-000000000001', 'f7110000-0000-4000-8000-000000000001', 'Daily JPY bank', 'bank', 'JPY', 1000, '2026-11-01', true),
  ('f7220000-0000-4000-8000-000000000002', 'f7110000-0000-4000-8000-000000000001', 'Daily USD cash added late', 'cash', 'USD', 0, '2026-11-08', true),
  ('f7220000-0000-4000-8000-000000000003', 'f7110000-0000-4000-8000-000000000001', 'Daily archived bank', 'bank', 'JPY', 300, '2026-11-01', true),
  ('f7220000-0000-4000-8000-000000000004', 'f7110000-0000-4000-8000-000000000001', 'Daily excluded bank', 'bank', 'JPY', 999, '2026-11-01', false),
  ('f7220000-0000-4000-8000-000000000005', 'f7110000-0000-4000-8000-000000000001', 'Daily investment', 'investment', 'JPY', 50000, '2026-11-01', true),
  ('f7220000-0000-4000-8000-000000000006', 'f7110000-0000-4000-8000-000000000002', 'Other owner bank', 'bank', 'JPY', 77777, '2026-11-01', true);

SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.tracked_asset_daily_balances(date, date)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.tracked_asset_daily_balances(date, date)', 'EXECUTE'),
  'the daily balance function is executable by authenticated only'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'f7110000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f7110000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'income', 'Daily income'), (auth.uid(), 'expense', 'Daily expense');
INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id)
VALUES
  (auth.uid(), 'Daily JPY method', 'bank_transfer', 'f7220000-0000-4000-8000-000000000001'),
  (auth.uid(), 'Daily USD method', 'cash', 'f7220000-0000-4000-8000-000000000002');

SELECT public.post_transaction(
  'f7330000-0000-4000-8000-000000000001', 'income', '2026-11-05', '500', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Daily income'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Daily JPY method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'f7220000-0000-4000-8000-000000000001', 'amount', '500', 'currency_code', 'JPY'
  )), 'manual', 'Daily JPY income'
);
SELECT public.post_transaction(
  'f7330000-0000-4000-8000-000000000002', 'expense', '2026-11-10', '200', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Daily expense'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Daily JPY method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'f7220000-0000-4000-8000-000000000001', 'amount', '-200', 'currency_code', 'JPY'
  )), 'manual', 'Daily JPY expense'
);
SELECT public.post_transaction(
  'f7330000-0000-4000-8000-000000000003', 'expense', '2026-11-15', '50', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Daily expense'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Daily JPY method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'f7220000-0000-4000-8000-000000000001', 'amount', '-50', 'currency_code', 'JPY'
  )), 'manual', 'Voided daily expense'
);
SELECT public.void_transaction(
  (SELECT id FROM public.transactions WHERE idempotency_key = 'f7330000-0000-4000-8000-000000000003'),
  'Synthetic daily balance void'
);
SELECT public.post_transaction(
  'f7330000-0000-4000-8000-000000000004', 'income', '2026-11-12', '10.50', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Daily income'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Daily USD method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'f7220000-0000-4000-8000-000000000002', 'amount', '10.50', 'currency_code', 'USD'
  )), 'manual', 'Daily USD income'
);
-- Cutoff: one posted movement dated today (included in today's balance) and one dated two days ahead (excluded).
SELECT public.post_transaction(
  'f7330000-0000-4000-8000-000000000005', 'income', CURRENT_DATE, '25', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Daily income'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Daily JPY method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'f7220000-0000-4000-8000-000000000001', 'amount', '25', 'currency_code', 'JPY'
  )), 'manual', 'Daily income dated today'
);
SELECT public.post_transaction(
  'f7330000-0000-4000-8000-000000000006', 'expense', CURRENT_DATE + 2, '100', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Daily expense'),
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Daily JPY method'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', 'f7220000-0000-4000-8000-000000000001', 'amount', '-100', 'currency_code', 'JPY'
  )), 'manual', 'Daily expense dated ahead'
);

UPDATE public.accounts SET status = 'archived' WHERE id = 'f7220000-0000-4000-8000-000000000003';

SELECT extensions.is(
  (SELECT opening_balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = '2026-11-20'),
  '1000', 'each row carries the immutable opening snapshot the line uses for the joining value'
);
-- Balances on each day equal the opening snapshot plus posted movements dated on or before that day.
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = '2026-11-04'),
  '1000', 'before the first movement the balance is the opening snapshot'
);
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = '2026-11-05'),
  '1500', 'the income posts on its occurred date'
);
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = '2026-11-09'),
  '1500', 'the day before the expense still shows the earlier balance'
);
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = '2026-11-20'),
  '1300', 'a voided expense does not reduce the daily balance'
);

-- Opening date: the account is absent before it joins and its first day is the opening snapshot.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-07')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000002'),
  0, 'an account is left out before its opening date'
);
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000002' AND balance_date = '2026-11-08'),
  '0', 'the account joins on its opening date at its opening snapshot'
);
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000002' AND balance_date = '2026-11-12'),
  '10.50', 'exact decimal USD movement from its opening date onward'
);

-- Archived, excluded and investment accounts never appear, as in the current total.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id IN (
     'f7220000-0000-4000-8000-000000000003', 'f7220000-0000-4000-8000-000000000004', 'f7220000-0000-4000-8000-000000000005'
   )),
  0, 'archived, excluded-from-assets and investment accounts have no daily rows'
);

-- The last day matches the current balance from the account projection, for every included account.
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances(CURRENT_DATE - 30, CURRENT_DATE)
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = CURRENT_DATE),
  (SELECT balance FROM public.account_balances_as_of() WHERE account_id = 'f7220000-0000-4000-8000-000000000001'),
  'the last day of the line equals the current projection for the JPY account'
);
SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances(CURRENT_DATE - 30, CURRENT_DATE)
   WHERE account_id = 'f7220000-0000-4000-8000-000000000002' AND balance_date = CURRENT_DATE),
  (SELECT balance FROM public.account_balances_as_of() WHERE account_id = 'f7220000-0000-4000-8000-000000000002'),
  'the last day of the line equals the current projection for the USD account'
);

SELECT extensions.is(
  (SELECT balance FROM public.tracked_asset_daily_balances(CURRENT_DATE - 30, CURRENT_DATE)
   WHERE account_id = 'f7220000-0000-4000-8000-000000000001' AND balance_date = CURRENT_DATE),
  '1325', 'a movement dated today is in today''s balance, and the one dated two days ahead is not'
);

-- Input validation: reversed, over-long and null windows are refused.
SELECT extensions.throws_ok(
  $$SELECT * FROM public.tracked_asset_daily_balances('2026-11-30', '2026-11-01')$$, '22023', NULL,
  'a window that ends before it starts is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.tracked_asset_daily_balances('2026-01-01', '2026-06-01')$$, '22023', NULL,
  'a window longer than 90 days is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.tracked_asset_daily_balances(NULL, '2026-11-30')$$, '22023', NULL,
  'a missing start date is rejected'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.tracked_asset_daily_balances(CURRENT_DATE - 30, CURRENT_DATE + 2)$$, '22023', NULL,
  'a window cannot end after the owner''s local today'
);

-- Owner isolation: another owner's account never appears for the owner.
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')
   WHERE account_id = 'f7220000-0000-4000-8000-000000000006'),
  0, 'another owner''s account is never returned to the owner'
);

-- A non-owner authenticated session is refused by the owner check, even with a valid window.
SET LOCAL request.jwt.claim.sub = 'f7110000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f7110000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.throws_ok(
  $$SELECT * FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-30')$$, '42501', NULL,
  'a non-owner authenticated session is refused'
);

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
