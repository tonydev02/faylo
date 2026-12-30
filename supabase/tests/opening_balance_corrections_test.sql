BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #285: opening balance corrections. Synthetic identities and amounts only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f2850000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'opening-owner@test.invalid', now(), now()),
  ('f2850000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'opening-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f2850000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('f2850000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, status)
VALUES
  ('f2851000-0000-4000-8000-000000000001', 'f2850000-0000-4000-8000-000000000001', 'Opening bank', 'bank', 'JPY', 500000, '2026-11-01', 'active'),
  ('f2851000-0000-4000-8000-000000000002', 'f2850000-0000-4000-8000-000000000001', 'Opening dollars', 'cash', 'USD', 100.50, '2026-11-05', 'active'),
  ('f2851000-0000-4000-8000-000000000003', 'f2850000-0000-4000-8000-000000000001', 'Opening fund', 'investment', 'JPY', 1000000, '2026-11-05', 'active'),
  ('f2851000-0000-4000-8000-000000000004', 'f2850000-0000-4000-8000-000000000001', 'Opening gold', 'gold', 'JPY', 0, '2026-11-05', 'active'),
  ('f2851000-0000-4000-8000-000000000005', 'f2850000-0000-4000-8000-000000000001', 'Opening archived', 'bank', 'JPY', 1000, '2026-11-05', 'archived'),
  ('f2851000-0000-4000-8000-000000000006', 'f2850000-0000-4000-8000-000000000002', 'Opening of another user', 'bank', 'JPY', 1000, '2026-11-05', 'active');

-- Shape: forced row security, read-only for the owner, nothing for a stranger, a pinned search path.
SELECT extensions.ok(
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.account_opening_corrections'::regclass),
  'the history has forced row-level security');
SELECT extensions.ok(
  has_table_privilege('authenticated', 'public.account_opening_corrections', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.account_opening_corrections', 'INSERT, UPDATE, DELETE, TRUNCATE')
  AND NOT has_any_column_privilege('authenticated', 'public.account_opening_corrections', 'INSERT, UPDATE')
  AND NOT has_table_privilege('anon', 'public.account_opening_corrections', 'SELECT'),
  'a signed-in user can only read the history, a stranger cannot');
SELECT extensions.ok(
  NOT has_column_privilege('authenticated', 'public.accounts', 'opening_balance', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.accounts', 'opening_as_of', 'UPDATE'),
  'a signed-in user has no right to update the opening columns');
SELECT extensions.ok(
  has_function_privilege('authenticated', 'public.correct_account_opening(uuid, text, date, text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.correct_account_opening(uuid, text, date, text)', 'EXECUTE'),
  'only a signed-in user can call the function');
SELECT extensions.ok(
  (SELECT prosecdef AND proconfig = ARRAY['search_path=""'] FROM pg_catalog.pg_proc WHERE oid = 'public.correct_account_opening(uuid, text, date, text)'::regprocedure),
  'the function runs with its owner''s rights and an empty search path');

SET LOCAL request.jwt.claim.sub = 'f2850000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f2850000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'expense', 'Opening synthetic expense');
INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id)
VALUES (auth.uid(), 'Opening debit', 'debit_card', 'f2851000-0000-4000-8000-000000000001'),
       (auth.uid(), 'Opening card', 'credit_card', NULL);
-- Bank: an expense on 10 November, a transfer to the fund on 20 November, and a voided adjustment on 3 November.
SELECT public.post_transaction(
  'f2852000-0000-4000-8000-000000000001', 'expense', '2026-11-10', '7000', 'JPY',
  (SELECT id FROM public.categories WHERE name = 'Opening synthetic expense'),
  (SELECT id FROM public.payment_methods WHERE name = 'Opening debit'),
  '[{"account_id":"f2851000-0000-4000-8000-000000000001","amount":"-7000","currency_code":"JPY"}]'::jsonb);
SELECT public.post_transaction(
  'f2852000-0000-4000-8000-000000000002', 'transfer', '2026-11-20', NULL, NULL, NULL, NULL,
  '[{"account_id":"f2851000-0000-4000-8000-000000000001","amount":"-50000","currency_code":"JPY"},
    {"account_id":"f2851000-0000-4000-8000-000000000003","amount":"50000","currency_code":"JPY"}]'::jsonb);
SELECT public.post_transaction(
  p_idempotency_key => 'f2852000-0000-4000-8000-000000000003', p_transaction_kind => 'balance_adjustment', p_occurred_on => '2026-11-03',
  p_amount => '-900', p_currency_code => 'JPY',
  p_entries => '[{"account_id":"f2851000-0000-4000-8000-000000000001","amount":"-900","currency_code":"JPY"}]'::jsonb,
  p_adjustment_reason => 'Synthetic adjustment');
SELECT public.void_transaction((SELECT id FROM public.transactions WHERE adjustment_reason = 'Synthetic adjustment'), 'Synthetic void');
-- A credit card expense on 4 November has no account entry. Only the bank account is open on that day.
SELECT public.post_transaction(
  'f2852000-0000-4000-8000-000000000004', 'expense', '2026-11-04', '300', 'JPY',
  (SELECT id FROM public.categories WHERE name = 'Opening synthetic expense'),
  (SELECT id FROM public.payment_methods WHERE name = 'Opening card'), '[]'::jsonb);
SELECT public.record_investment_valuation('f2851000-0000-4000-8000-000000000003', '2026-11-15', '1100000');

CREATE TEMP TABLE before_correction AS
SELECT account_id, balance FROM public.account_balances_as_of();
CREATE TEMP TABLE totals_before AS
SELECT month_start, transaction_kind, currency_code, total_amount, resolved_total_jpy, included_transaction_count
FROM public.monthly_dashboard_totals('2026-11-01', 2);
CREATE TEMP TABLE value_before AS SELECT account_id, balance FROM public.investment_account_values();
SELECT extensions.is((SELECT balance FROM before_correction WHERE account_id = 'f2851000-0000-4000-8000-000000000001'), '443000', 'the bank balance before the correction');
SELECT extensions.ok((SELECT count(*) > 0 FROM totals_before WHERE transaction_kind = 'expense' AND total_amount = '7300'), 'November holds both expenses');

-- Every direct path to the opening columns stays closed.
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET opening_balance = 1 WHERE name = 'Opening bank'$$, '42501', NULL, 'the signed-in owner cannot update the opening balance');
SELECT extensions.throws_ok(
  $$UPDATE public.accounts SET opening_as_of = '2026-10-01' WHERE name = 'Opening bank'$$, '42501', NULL, 'the signed-in owner cannot update the opening date');
SELECT extensions.throws_ok(
  $$INSERT INTO public.account_opening_corrections (user_id, account_id, currency_code, old_opening_balance, new_opening_balance, old_opening_as_of, new_opening_as_of)
    VALUES (auth.uid(), 'f2851000-0000-4000-8000-000000000001', 'JPY', 500000, 1, '2026-11-01', '2026-11-01')$$,
  '42501', NULL, 'the signed-in owner cannot write a history row');

-- Refusals. None of them leaves a trace.
CREATE FUNCTION pg_temp.correct(p_account integer, p_amount text, p_on date, p_reason text DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.correct_account_opening(('f2851000-0000-4000-8000-00000000000' || p_account)::uuid, p_amount, p_on, p_reason);
$$;
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '500000', '2026-11-01')$$, '22023', 'the opening balance and date are unchanged', 'a correction that changes nothing is refused');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '500000.0', '2026-11-01', 'Only a reason')$$, '22023', 'the opening balance and date are unchanged', 'a reason alone is not a correction');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '480000.5', '2026-11-01')$$, '22023', 'the opening balance must use the currency precision', 'yen has no decimals');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(2, '100.505', '2026-11-05')$$, '22023', 'the opening balance must use the currency precision', 'dollars have two decimals');
SELECT extensions.throws_ok(format('SELECT pg_temp.correct(1, %L, %L)', amount, '2026-11-01'), '22023', 'the opening balance must be a decimal number', format('the amount %L is refused', amount))
FROM (VALUES (NULL), (''), ('NaN'), ('Infinity'), ('1e3'), ('1,000'), (repeat('9', 19))) AS bad(amount);
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '1', NULL)$$, '22023', 'an opening date is required', 'the date is required');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '1', '-infinity')$$, '22023', 'an opening date is required', 'the date must be a real day');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '1', '2999-01-01')$$, '22023', 'the opening date cannot be after today', 'a future date is refused');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(1, '1', '2026-11-01', repeat('r', 501))$$, '22023', 'the reason must have at most 500 characters', 'a long reason is refused');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(4, '1', '2026-11-05')$$, '22023', 'this account type has no opening balance to correct', 'a gold account is refused');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(5, '1', '2026-11-05')$$, '22023', 'archived accounts are read-only', 'an archived account is refused');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(6, '1', '2026-11-05')$$, 'P0002', 'account not found', 'the account of another user is not found');
SELECT extensions.throws_ok($$SELECT pg_temp.correct(9, '1', '2026-11-05')$$, 'P0002', 'account not found', 'an unknown account is not found');

-- A later date is refused with the number of entries and the first of their dates.
CREATE FUNCTION pg_temp.refusal_detail(p_account integer, p_amount text, p_on date) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_message text; v_detail text;
BEGIN
  PERFORM pg_temp.correct(p_account, p_amount, p_on);
  RETURN 'accepted';
EXCEPTION WHEN SQLSTATE '22023' THEN
  GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
  RETURN v_message || ' | ' || v_detail;
END;
$$;
SELECT extensions.is(pg_temp.refusal_detail(1, '500000', '2026-11-21'), 'entries are dated before the new opening date | 3 2026-11-04',
  'two bank entries and the card expense that no open account would cover are counted; the voided entry is not');
SELECT extensions.is(pg_temp.refusal_detail(1, '500000', '2026-11-05'), 'entries are dated before the new opening date | 1 2026-11-04',
  'the card expense alone also blocks the date');
SELECT extensions.is(pg_temp.refusal_detail(3, '1000000', '2026-11-16'), 'entries are dated before the new opening date | 1 2026-11-15',
  'a typed value before the new date blocks it');
SELECT extensions.is((SELECT count(*)::integer FROM public.account_opening_corrections), 0, 'no refusal wrote a history row');
SELECT extensions.results_eq(
  'SELECT account_id, balance FROM public.account_balances_as_of() ORDER BY account_id', 'SELECT account_id, balance FROM before_correction ORDER BY account_id',
  'no refusal changed a balance');

-- The correction itself.
SELECT extensions.lives_ok($$SELECT pg_temp.correct(1, '480000', '2026-11-01', '  Counted the late money twice  ')$$, 'the owner corrects the amount');
SELECT extensions.results_eq(
  $$SELECT old_opening_balance::text, new_opening_balance::text, old_opening_as_of, new_opening_as_of, reason, currency_code FROM public.account_opening_corrections$$,
  $$VALUES ('500000', '480000', '2026-11-01'::date, '2026-11-01'::date, 'Counted the late money twice', 'JPY')$$,
  'the history keeps the old and the new values and the trimmed reason');
SELECT extensions.is((SELECT balance FROM public.account_balances_as_of() WHERE account_id = 'f2851000-0000-4000-8000-000000000001'), '423000', 'the balance moves by the difference');
SELECT extensions.results_eq(
  $$SELECT balance_date, balance FROM public.tracked_asset_daily_balances('2026-11-01', '2026-11-10') WHERE account_id = 'f2851000-0000-4000-8000-000000000001' AND balance_date IN ('2026-11-01', '2026-11-10') ORDER BY 1$$,
  $$VALUES ('2026-11-01'::date, '480000'), ('2026-11-10'::date, '473000')$$, 'every day of the net worth line moves with it');
SELECT extensions.lives_ok($$SELECT pg_temp.correct(1, '480000', '2026-11-04')$$, 'the date can move up to the first entry');
SELECT extensions.lives_ok($$SELECT pg_temp.correct(1, '-1200', '2026-10-15', '   ')$$, 'amount and date can change together, back in time and below zero');
SELECT extensions.is((SELECT count(*)::integer FROM public.account_opening_corrections WHERE reason IS NULL), 2, 'an empty reason is stored as none');
SELECT extensions.lives_ok($$SELECT pg_temp.correct(2, '99.05', '2026-11-05')$$, 'a foreign currency keeps its decimals');
SELECT extensions.is((SELECT balance::numeric FROM public.account_balances_as_of() WHERE account_id = 'f2851000-0000-4000-8000-000000000002'), 99.05, 'the dollar balance is exact');
SELECT extensions.lives_ok($$SELECT pg_temp.correct(3, '900000', '2026-11-15')$$, 'an investment is corrected up to the day of its first value');
SELECT extensions.results_eq('SELECT account_id, balance FROM public.investment_account_values() ORDER BY 1', 'SELECT account_id, balance FROM value_before ORDER BY 1',
  'the value of an investment does not move');
SELECT extensions.results_eq(
  $$SELECT month_start, transaction_kind, currency_code, total_amount, resolved_total_jpy, included_transaction_count FROM public.monthly_dashboard_totals('2026-11-01', 2)$$,
  'SELECT * FROM totals_before', 'income and expense totals do not move');

-- Another open account covers the card expense of 4 November; the last account that covers it cannot leave.
SELECT extensions.lives_ok($$SELECT pg_temp.correct(2, '99.05', '2026-11-02')$$, 'the dollar account now covers 4 November too');
SELECT extensions.lives_ok($$SELECT pg_temp.correct(1, '-1200', '2026-11-05')$$, 'the bank account may leave a card expense that another account covers');
SELECT extensions.is(pg_temp.refusal_detail(2, '99.05', '2026-11-05'), 'entries are dated before the new opening date | 1 2026-11-04',
  'the last account that covers it may not');
SELECT extensions.lives_ok($$SELECT pg_temp.correct(1, '-1200', '2026-10-15')$$, 'the bank account goes back, for the checks below');

-- Today is the owner's own day. Kiritimati is always at least one day ahead of Pago Pago.
UPDATE public.user_preferences SET timezone = 'Pacific/Pago_Pago' WHERE user_id = auth.uid();
SELECT extensions.throws_ok($$SELECT pg_temp.correct(2, '1', (now() AT TIME ZONE 'Pacific/Kiritimati')::date)$$, '22023', 'the opening date cannot be after today', 'tomorrow in the owner''s timezone is refused');
UPDATE public.user_preferences SET timezone = 'Pacific/Kiritimati' WHERE user_id = auth.uid();
SELECT extensions.lives_ok($$SELECT pg_temp.correct(2, '1', (now() AT TIME ZONE 'Pacific/Kiritimati')::date)$$, 'the same day is accepted where it is today');

-- A referenced account stays: the history is never deleted with it.
SELECT extensions.throws_ok($$DELETE FROM public.accounts WHERE name = 'Opening dollars'$$, '23503', NULL, 'an account with a correction cannot be deleted');

-- Another signed-in user reaches nothing.
SET LOCAL request.jwt.claim.sub = 'f2850000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f2850000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.throws_ok($$SELECT pg_temp.correct(6, '1', '2026-11-05')$$, '42501', 'database owner authorization required', 'a user who is not the approved owner is refused, even for their own account');
SELECT extensions.is((SELECT count(*)::integer FROM public.account_opening_corrections), 0, 'and sees no history');
RESET ROLE;

-- The trigger itself, tried with the rights of the database's main user: only an exact history row of this transaction opens it.
SELECT extensions.throws_ok($$UPDATE public.accounts SET opening_balance = 1 WHERE id = 'f2851000-0000-4000-8000-000000000001'$$,
  'P0001', 'account identity, currency, type, and opening baseline are immutable', 'even the main user cannot change an opening balance directly');
SELECT extensions.throws_ok($$UPDATE public.accounts SET opening_as_of = '2026-10-01' WHERE id = 'f2851000-0000-4000-8000-000000000001'$$,
  'P0001', 'account identity, currency, type, and opening baseline are immutable', 'nor an opening date');
SELECT extensions.throws_ok($$UPDATE public.accounts SET opening_balance = 500000 WHERE id = 'f2851000-0000-4000-8000-000000000001'$$,
  'P0001', 'account identity, currency, type, and opening baseline are immutable', 'a used history row does not open the way back');

CREATE FUNCTION pg_temp.with_history(p_written_in xid8, p_change text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.account_opening_corrections (user_id, account_id, currency_code, old_opening_balance, new_opening_balance, old_opening_as_of, new_opening_as_of, written_in)
  SELECT user_id, id, currency_code, opening_balance, 777, opening_as_of, opening_as_of, p_written_in FROM public.accounts WHERE id = 'f2851000-0000-4000-8000-000000000001';
  EXECUTE 'UPDATE public.accounts SET ' || p_change || ' WHERE id = ''f2851000-0000-4000-8000-000000000001''';
END;
$$;
SELECT extensions.throws_ok($$SELECT pg_temp.with_history('3'::xid8, 'opening_balance = 777')$$,
  'P0001', 'account identity, currency, type, and opening baseline are immutable', 'a history row of an earlier transaction does not open the trigger');
SELECT extensions.throws_ok($$SELECT pg_temp.with_history(pg_current_xact_id(), 'opening_balance = 778')$$,
  'P0001', 'account identity, currency, type, and opening baseline are immutable', 'another amount than the history row''s is refused');
SELECT extensions.throws_ok(format('SELECT pg_temp.with_history(pg_current_xact_id(), %L)', 'opening_balance = 777, ' || change),
  'P0001', 'account identity, currency, type, and opening baseline are immutable', format('a correction cannot carry %s along', change))
FROM (VALUES ('currency_code = ''USD'''), ('account_kind = ''cash'''), ('id = gen_random_uuid()'), ('created_at = now() - interval ''1 day'''),
  ('user_id = ''f2850000-0000-4000-8000-000000000002''')) AS extra(change);
SELECT extensions.lives_ok($$SELECT pg_temp.with_history(pg_current_xact_id(), 'opening_balance = 777')$$, 'the exact row opens it, so the refusals above are the trigger''s');

SELECT extensions.throws_ok('UPDATE public.account_opening_corrections SET reason = ''Changed''', 'P0001', 'opening balance corrections are append-only', 'history cannot be changed');
SELECT extensions.throws_ok('DELETE FROM public.account_opening_corrections', 'P0001', 'opening balance corrections are append-only', 'history cannot be deleted');

SELECT * FROM extensions.finish();
ROLLBACK;
