BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #108: investment values in Estimated net worth. Synthetic identities and amounts only, inside a rolled-back
-- transaction. The daily line must use the same value formula as the current value (investment_account_values).
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1080000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'networth-owner@test.invalid', now(), now()),
  ('f1080000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'networth-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1080000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets, status)
VALUES
  ('f1081000-0000-4000-8000-000000000001', 'f1080000-0000-4000-8000-000000000001', 'Net SBI', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1081000-0000-4000-8000-000000000002', 'f1080000-0000-4000-8000-000000000001', 'Net bank', 'bank', 'JPY', 1000000, '2026-11-01', true, 'active'),
  ('f1081000-0000-4000-8000-000000000003', 'f1080000-0000-4000-8000-000000000001', 'Net brokerage', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1081000-0000-4000-8000-000000000004', 'f1080000-0000-4000-8000-000000000001', 'Net excluded', 'investment', 'JPY', 0, '2026-11-01', false, 'active'),
  ('f1081000-0000-4000-8000-000000000005', 'f1080000-0000-4000-8000-000000000001', 'Net archived', 'investment', 'JPY', 0, '2026-11-01', true, 'archived'),
  ('f1081000-0000-4000-8000-000000000006', 'f1080000-0000-4000-8000-000000000001', 'Net same day', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1081000-0000-4000-8000-000000000007', 'f1080000-0000-4000-8000-000000000001', 'Net edit', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1081000-0000-4000-8000-000000000008', 'f1080000-0000-4000-8000-000000000002', 'Net other owner', 'investment', 'JPY', 0, '2026-11-01', true, 'active');

-- Valuations are written directly here (as the migration owner, before the owner role is set) so the fixture ids are fixed.
-- The owner's own write paths are exercised later through the RPCs.
INSERT INTO public.investment_valuations (id, user_id, account_id, currency_code, valued_on, value_amount)
VALUES
  ('f1082000-0000-4000-8000-000000000001', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000001', 'JPY', '2026-12-10', 1000000),
  ('f1082000-0000-4000-8000-000000000002', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000001', 'JPY', '2026-12-16', 1100000),
  ('f1082000-0000-4000-8000-000000000003', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000003', 'JPY', '2026-12-19', 420000),
  ('f1082000-0000-4000-8000-000000000004', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000004', 'JPY', '2026-12-10', 500000),
  ('f1082000-0000-4000-8000-000000000005', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000005', 'JPY', '2026-12-10', 700000),
  ('f1082000-0000-4000-8000-000000000006', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000006', 'JPY', '2026-12-18', 300000),
  ('f1082000-0000-4000-8000-000000000007', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000007', 'JPY', '2026-12-01', 100000),
  ('f1082000-0000-4000-8000-000000000008', 'f1080000-0000-4000-8000-000000000001', 'f1081000-0000-4000-8000-000000000007', 'JPY', '2026-12-05', 200000),
  ('f1082000-0000-4000-8000-000000000009', 'f1080000-0000-4000-8000-000000000002', 'f1081000-0000-4000-8000-000000000008', 'JPY', '2026-12-10', 9999999);

-- Act as the owner. Ledger movements are posted through the existing posting RPC.
SET LOCAL request.jwt.claim.sub = 'f1080000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1080000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');

-- Contribution before the first value of Net SBI: it must never count as a value.
SELECT public.post_transaction(
  'f1083000-0000-4000-8000-000000000001', 'transfer', '2026-11-25', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000002', 'amount', '-50000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000001', 'amount', '50000', 'currency_code', 'JPY')
  ), 'manual', 'Contribution before the first value'
);
-- Later entry on a date after the 2026-12-10 valuation and before the 2026-12-16 one: superseded by the 16th.
SELECT public.post_transaction(
  'f1083000-0000-4000-8000-000000000002', 'transfer', '2026-12-12', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000002', 'amount', '-5000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000001', 'amount', '5000', 'currency_code', 'JPY')
  ), 'manual', 'Transfer before the second value'
);
-- Later entry after the 2026-12-16 valuation: a movement on top of it.
SELECT public.post_transaction(
  'f1083000-0000-4000-8000-000000000003', 'transfer', '2026-12-18', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000002', 'amount', '-30000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000001', 'amount', '30000', 'currency_code', 'JPY')
  ), 'manual', 'Transfer after the second value'
);
-- Contribution to Net brokerage before its first value.
SELECT public.post_transaction(
  'f1083000-0000-4000-8000-000000000004', 'transfer', '2026-12-02', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000002', 'amount', '-20000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000003', 'amount', '20000', 'currency_code', 'JPY')
  ), 'manual', 'Contribution before the first brokerage value'
);
-- Contribution to the excluded account, and a same-day entry on the same-day account's valuation date.
SELECT public.post_transaction(
  'f1083000-0000-4000-8000-000000000005', 'transfer', '2026-12-05', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000002', 'amount', '-7000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000004', 'amount', '7000', 'currency_code', 'JPY')
  ), 'manual', 'Contribution to the excluded account'
);
SELECT public.post_transaction(
  'f1083000-0000-4000-8000-000000000006', 'transfer', '2026-12-18', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000002', 'amount', '-30000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1081000-0000-4000-8000-000000000006', 'amount', '30000', 'currency_code', 'JPY')
  ), 'manual', 'Same-day entry on the valuation date'
);

-- Access: owner-only invoker functions. A signed-out caller cannot call the line or the helper.
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.investment_account_daily_balances(date, date)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.investment_account_daily_balances(date, date)', 'EXECUTE'),
  'investment_account_daily_balances is executable by authenticated only'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'private.investment_values_on(uuid, date, timestamptz)', 'EXECUTE'),
  'the shared value helper is not executable by anon'
);

-- Joining and stepping: no value before the first valuation, the first valuation's value on its date, and each later
-- valuation replacing the earlier value from its own date while later entries are added on top.
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001' AND balance_date < '2026-12-10'),
  0,
  'Net SBI has no value before its first valuation, even though contributions were posted'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001' AND balance_date = '2026-12-10'),
  '1000000',
  'the first valuation day shows the valuation alone, without the earlier contribution'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001' AND balance_date = '2026-12-12'),
  '1005000',
  'a posted entry on a later date adds to the valuation from that date'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001' AND balance_date = '2026-12-16'),
  '1100000',
  'a later valuation replaces the earlier value and its entries on the valuation day'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001' AND balance_date = '2026-12-20'),
  '1130000',
  'entries after the latest valuation are added on each later day'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001'),
  11,
  'Net SBI has one row per day from its first valuation (10 to 20 December)'
);

-- Joining values: the first valuation's own value is what joins; the row carries the date and the value.
SELECT extensions.ok(
  (SELECT bool_and(joined_on = '2026-12-10' AND joining_balance = '1000000')
   FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000001'),
  'the joining value is the first valuation and its date, not the contributions'
);
SELECT extensions.is(
  (SELECT min(balance_date)::text FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000003'),
  '2026-12-19',
  'Net brokerage with contributions and no value has no row before its first valuation'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000003'),
  2,
  'Net brokerage has values only on 19 and 20 December'
);

-- Same-day entries are already inside the value: the valuation on the entry's date is not added to again.
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000006' AND balance_date = '2026-12-18'),
  '300000',
  'an entry dated on the valuation date is already part of the valuation'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000006' AND balance_date = '2026-12-20'),
  '300000',
  'a valuation with a same-day entry keeps its value on later days with no further entries'
);

-- Excluded, archived, other owner and bank accounts never appear in the investment line.
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id IN (
     'f1081000-0000-4000-8000-000000000002',
     'f1081000-0000-4000-8000-000000000004',
     'f1081000-0000-4000-8000-000000000005',
     'f1081000-0000-4000-8000-000000000008'
   )),
  0,
  'bank, excluded, archived and other owners accounts have no investment rows'
);

-- The last day is the card's value: the same helper drives both, so the totals agree account by account.
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_daily_balances('2026-12-20', '2026-12-20')),
  4,
  'the last day has one row for each included, active, valued investment account'
);
SELECT extensions.is(
  (SELECT count(*)::integer
   FROM public.investment_account_daily_balances('2026-12-20', '2026-12-20') AS line
   JOIN public.investment_account_values('2026-12-20 12:00+09') AS current_value
     ON current_value.account_id = line.account_id AND current_value.balance = line.balance),
  4,
  'the last day matches investment_account_values for every account it lists'
);

-- Owner-scoped invisibility and window refusals.
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_daily_balances('2026-12-21', '2026-12-19')$$,
  '22023', 'a start date and an end date on or after it are required',
  'a window that ends before it starts is refused'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_daily_balances('2099-01-01', '2099-01-02')$$,
  '22023', 'the daily balance window cannot end after the owner''s local today',
  'a window after the owner''s local today is refused'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_daily_balances('2026-01-01', '2026-12-20')$$,
  '22023', 'the daily balance window is at most 90 days',
  'a window longer than 90 days is refused'
);

-- Edit and delete recompute the line from the changed date (the valuation history is the only input).
SELECT public.update_investment_valuation('f1082000-0000-4000-8000-000000000008', '2026-12-03', '210000', NULL);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000007' AND balance_date = '2026-12-04'),
  '210000',
  'an edited valuation date moves its value to that date'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000007' AND balance_date = '2026-12-02'),
  '100000',
  'the value before the edited date is the earlier valuation'
);
SELECT public.delete_investment_valuation('f1082000-0000-4000-8000-000000000007');
SELECT extensions.is(
  (SELECT joined_on::text || '|' || joining_balance
   FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000007' AND balance_date = '2026-12-20'),
  '2026-12-03|210000',
  'deleting the first valuation moves the joining date and value to the next valuation'
);
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_daily_balances('2026-12-01', '2026-12-20')
   WHERE account_id = 'f1081000-0000-4000-8000-000000000007' AND balance_date < '2026-12-03'),
  0,
  'after deleting the first valuation there is no value before the next one'
);

-- Another owner's data is invisible even when its account id is known.
SELECT extensions.is(
  (SELECT count(*)::integer FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1081000-0000-4000-8000-000000000008'),
  0,
  'another owner''s investment account is not visible to the owner'
);

RESET ROLE;
SELECT extensions.finish();
ROLLBACK;
