BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #107: investment valuations. Synthetic identities and amounts only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1070000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'valuation-owner@test.invalid', now(), now()),
  ('f1070000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'valuation-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1070000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets, status)
VALUES
  ('f1071000-0000-4000-8000-000000000001', 'f1070000-0000-4000-8000-000000000001', 'Valuation SBI', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000002', 'f1070000-0000-4000-8000-000000000001', 'Valuation bank', 'bank', 'JPY', 1000000, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000003', 'f1070000-0000-4000-8000-000000000001', 'Valuation brokerage', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000004', 'f1070000-0000-4000-8000-000000000001', 'Valuation archived', 'investment', 'JPY', 0, '2026-11-01', true, 'archived'),
  ('f1071000-0000-4000-8000-000000000005', 'f1070000-0000-4000-8000-000000000002', 'Other owner investment', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000006', 'f1070000-0000-4000-8000-000000000001', 'Valuation withdrawal', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000007', 'f1070000-0000-4000-8000-000000000001', 'Valuation Los Angeles', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000008', 'f1070000-0000-4000-8000-000000000001', 'Valuation invested same day', 'investment', 'JPY', 0, '2026-11-01', true, 'active'),
  ('f1071000-0000-4000-8000-000000000009', 'f1070000-0000-4000-8000-000000000001', 'Valuation invested other day', 'investment', 'JPY', 0, '2026-11-01', true, 'active');

-- Table and function shape: owner-scoped RLS, no direct writes, authenticated-only RPCs.
SELECT extensions.ok(
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.investment_valuations'::regclass),
  'investment_valuations has forced row-level security'
);
SELECT extensions.ok(
  NOT pg_catalog.has_table_privilege('authenticated', 'public.investment_valuations', 'INSERT')
  AND NOT pg_catalog.has_table_privilege('anon', 'public.investment_valuations', 'SELECT'),
  'clients cannot write investment_valuations directly and anon cannot read it'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.record_investment_valuation(uuid, date, text, text, date, text)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.record_investment_valuation(uuid, date, text, text, date, text)', 'EXECUTE'),
  'record_investment_valuation is executable by authenticated only'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.update_investment_valuation(uuid, date, text, text)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.update_investment_valuation(uuid, date, text, text)', 'EXECUTE'),
  'update_investment_valuation is executable by authenticated only'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.delete_investment_valuation(uuid)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.delete_investment_valuation(uuid)', 'EXECUTE'),
  'delete_investment_valuation is executable by authenticated only'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.investment_account_values(timestamptz)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.investment_account_values(timestamptz)', 'EXECUTE'),
  'investment_account_values is executable by authenticated only'
);

-- Act as the owner. Ledger movements are posted through the existing posting RPC.
SET LOCAL request.jwt.claim.sub = 'f1070000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1070000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');

SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000001', 'transfer', '2026-11-25', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-50000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000001', 'amount', '50000', 'currency_code', 'JPY')
  ), 'manual', 'Contribution before the first value'
);
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000002', 'transfer', '2026-12-15', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-5000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000001', 'amount', '5000', 'currency_code', 'JPY')
  ), 'manual', 'Transfer on the valuation date'
);
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000003', 'transfer', '2026-12-18', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-30000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000001', 'amount', '30000', 'currency_code', 'JPY')
  ), 'manual', 'Transfer after the valuation'
);
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000004', 'transfer', '2026-12-01', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-20000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000003', 'amount', '20000', 'currency_code', 'JPY')
  ), 'manual', 'Contribution to an account with no value'
);

-- Investment-only and status refusals.
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000002', '2026-12-15', '1182400')$$,
  '22023', 'valuations apply only to investment accounts',
  'a bank account cannot receive a valuation'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000004', '2026-12-15', '1182400')$$,
  '22023', 'archived accounts are read-only',
  'an archived investment account cannot receive a valuation'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2099-01-01', '1182400')$$,
  '22023', 'a valuation cannot be dated after today',
  'a future valuation date is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-10-01', '1182400')$$,
  '22023', 'a valuation cannot be dated before the account opening date',
  'a valuation before the account opening date is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-12-15', '1182400.5')$$,
  '23514', NULL,
  'a JPY valuation with fractional yen is refused by the currency scale check'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-12-15', '-1')$$,
  '23514', NULL,
  'a negative valuation is refused'
);

-- No value before the first valuation: contributions are never a placeholder.
SELECT extensions.ok(
  (SELECT value_amount IS NULL AND balance IS NULL AND valuation_id IS NULL
   FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000003'),
  'an investment account with contributions and no valuation has no value'
);

-- Record the first value, then check it is counted exactly once with the later transfer.
SELECT extensions.ok(
  public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-12-15', '1182400') IS NOT NULL,
  'the owner records a valuation on an investment account'
);
SELECT extensions.is(
  (SELECT valued_on::text || '|' || value_amount || '|' || transfers_since || '|' || balance
   FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000001'),
  '2026-12-15|1182400|30000|1212400',
  'a value of 1,182,400 on Dec 15 plus a 30,000 transfer on Dec 18 is 1,212,400, counted once'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_values('2026-12-17 23:59:59+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000001'),
  '1182400',
  'before the later transfer the balance is the valuation alone'
);
SELECT extensions.is(
  (SELECT transfers_since FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000001'),
  '30000',
  'a transfer dated on the valuation date is not added again'
);

-- Editing recomputes from the valuation date; deleting removes the value.
SELECT extensions.ok(
  public.update_investment_valuation(
    (SELECT id FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000001'),
    '2026-12-15', '1200000', 'Corrected from the broker statement'
  ) IS NOT NULL,
  'the owner edits a valuation'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000001'),
  '1230000',
  'an edited valuation recomputes the balance from its date'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-12-15', '1300000')$$,
  '23505', NULL,
  'a second valuation on the same local date is refused'
);

SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000003', '2026-12-20', '420000');
SELECT public.delete_investment_valuation(
  (SELECT id FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000003')
);
SELECT extensions.ok(
  (SELECT value_amount IS NULL AND balance IS NULL FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000003'),
  'deleting the only valuation leaves the account with no value'
);

-- Invested so far is set with the first value; its date defaults to the valuation date.
SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000003', '2026-12-20', '420000', '400000');
SELECT extensions.is(
  (SELECT invested_so_far || '|' || invested_so_far_on::text FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000003'),
  '400000|2026-12-20',
  'invested so far is stored on the account with the first value, dated to the valuation by default'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-12-16', '1190000', '-5')$$,
  '23514', NULL,
  'a negative invested-so-far amount is refused'
);

-- Owner-side behaviour added in review: a voided transfer and a withdrawal, the note on edit, the invested-so-far date
-- when the first valuation moves, and an owner whose timezone puts the local date away from the UTC date.
SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000006', '2026-12-10', '500000');
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000005', 'transfer', '2026-12-12', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-20000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000006', 'amount', '20000', 'currency_code', 'JPY')
  ), 'manual', 'Transfer in before the voided one'
);
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000006', 'transfer', '2026-12-13', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-7000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000006', 'amount', '7000', 'currency_code', 'JPY')
  ), 'manual', 'Transfer later voided'
);
SELECT public.void_transaction(
  (SELECT id FROM public.transactions WHERE idempotency_key = 'f1072000-0000-4000-8000-000000000006'),
  'Synthetic voided investment transfer'
);
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000007', 'transfer', '2026-12-14', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000006', 'amount', '-5000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '5000', 'currency_code', 'JPY')
  ), 'manual', 'Withdrawal from the investment account'
);
SELECT extensions.is(
  (SELECT balance || '|' || transfers_since FROM public.investment_account_values('2026-12-20 12:00+09') WHERE account_id = 'f1071000-0000-4000-8000-000000000006'),
  '515000|15000',
  'a voided transfer is left out and a withdrawal reduces the value, after the valuation date'
);

-- Note: an edit without a note keeps the stored note; an edit with a note replaces it.
SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000008', '2026-12-02', '300000', '250000', NULL, 'Broker statement');
SELECT extensions.is(
  (SELECT invested_so_far_on::text FROM public.accounts WHERE id = 'f1071000-0000-4000-8000-000000000008'),
  '2026-12-02',
  'the invested-so-far date defaults to the first valuation date'
);
SELECT public.update_investment_valuation(
  (SELECT id FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000008'),
  '2026-12-03', '310000', NULL
);
SELECT extensions.is(
  (SELECT note || '|' || value_amount FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000008'),
  'Broker statement|310000',
  'editing a value without a note keeps the stored note'
);
SELECT public.update_investment_valuation(
  (SELECT id FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000008'),
  '2026-12-03', '310000', 'Corrected note'
);
SELECT extensions.is(
  (SELECT note FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000008'),
  'Corrected note',
  'editing a value with a note replaces the stored note'
);

-- Invested so far follows the first valuation when it has the same date, and stays put when the dates differ.
SELECT public.update_investment_valuation(
  (SELECT id FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000008'),
  '2026-12-04', '310000', 'Corrected note'
);
SELECT extensions.is(
  (SELECT invested_so_far_on::text FROM public.accounts WHERE id = 'f1071000-0000-4000-8000-000000000008'),
  '2026-12-04',
  'editing the first valuation date moves an invested-so-far date that matched it'
);
SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000009', '2026-12-02', '300000', '250000', '2026-11-20');
SELECT public.update_investment_valuation(
  (SELECT id FROM public.investment_valuations WHERE account_id = 'f1071000-0000-4000-8000-000000000009'),
  '2026-12-04', '300000', NULL
);
SELECT extensions.is(
  (SELECT invested_so_far_on::text FROM public.accounts WHERE id = 'f1071000-0000-4000-8000-000000000009'),
  '2026-11-20',
  'editing the first valuation date leaves an invested-so-far date that differs from it'
);

-- An owner in Los Angeles: the valuation and entry local dates are used, not the UTC dates.
UPDATE public.user_preferences SET timezone = 'America/Los_Angeles' WHERE user_id = auth.uid();
SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000007', '2026-12-15', '100000');
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000008', 'transfer', '2026-12-15', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-3000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000007', 'amount', '3000', 'currency_code', 'JPY')
  ), 'manual', 'Entry on the valuation day in Los Angeles', NULL, NULL, '2026-12-16 06:00+00'
);
SELECT public.post_transaction(
  'f1072000-0000-4000-8000-000000000009', 'transfer', '2026-12-16', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000002', 'amount', '-4000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1071000-0000-4000-8000-000000000007', 'amount', '4000', 'currency_code', 'JPY')
  ), 'manual', 'Entry on the next day in Los Angeles', NULL, NULL, '2026-12-16 10:00+00'
);
SELECT extensions.is(
  (SELECT local_today::text FROM public.investment_account_values('2026-12-16 12:00+00') WHERE account_id = 'f1071000-0000-4000-8000-000000000007'),
  (SELECT (pg_catalog.statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date::text),
  'the owner local date is read in the owner timezone, not UTC'
);
SELECT extensions.is(
  (SELECT balance || '|' || transfers_since FROM public.investment_account_values('2026-12-16 12:00+00') WHERE account_id = 'f1071000-0000-4000-8000-000000000007'),
  '104000|4000',
  'an entry on the valuation local date is not counted, even when its UTC date is later'
);
UPDATE public.user_preferences SET timezone = 'Asia/Tokyo' WHERE user_id = auth.uid();

-- Owner isolation and refusal for the other owner (authenticated but not the allowlisted owner).
RESET ROLE;
SET LOCAL request.jwt.claim.sub = 'f1070000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f1070000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT count(*)::int FROM public.investment_valuations),
  0,
  'a non-owner sees no investment valuations'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_investment_valuation('f1071000-0000-4000-8000-000000000001', '2026-12-16', '1190000')$$,
  '42501', 'database owner authorization required',
  'a non-owner cannot record a valuation'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_values('2026-12-20 12:00+09')$$,
  '42501', 'database owner authorization required',
  'a non-owner cannot read investment values'
);

-- Anonymous: no table access and no RPC execution.
RESET ROLE;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{"role":"anon"}';
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT count(*) FROM public.investment_valuations$$,
  '42501', NULL,
  'anonymous callers cannot read investment valuations'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_values('2026-12-20 12:00+09')$$,
  '42501', NULL,
  'anonymous callers cannot read investment values'
);

-- The table only accepts investment accounts even when written directly by a privileged path.
RESET ROLE;
SELECT extensions.throws_ok(
  $$INSERT INTO public.investment_valuations (user_id, account_id, currency_code, valued_on, value_amount)
    VALUES ('f1070000-0000-4000-8000-000000000001', 'f1071000-0000-4000-8000-000000000002', 'JPY', '2026-12-15', 1)$$,
  '22023', 'valuations apply only to investment accounts',
  'the table rejects a valuation on a bank account'
);

SELECT * FROM extensions.finish();
ROLLBACK;
