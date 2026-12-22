BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

-- Issue #110: gold accounts. Synthetic identities and amounts only, inside a rolled-back transaction.
INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('f1100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'gold-owner@test.invalid', now(), now()),
  ('f1100000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'gold-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'f1100000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets, status)
VALUES
  ('f1101000-0000-4000-8000-000000000001', 'f1100000-0000-4000-8000-000000000001', 'Gold 24K', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1101000-0000-4000-8000-000000000002', 'f1100000-0000-4000-8000-000000000001', 'Gold 18K', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1101000-0000-4000-8000-000000000003', 'f1100000-0000-4000-8000-000000000001', 'Gold bank', 'bank', 'JPY', 1000000, '2026-09-01', true, 'active'),
  ('f1101000-0000-4000-8000-000000000004', 'f1100000-0000-4000-8000-000000000002', 'Other owner gold', 'gold', 'JPY', 0, '2026-09-01', true, 'active'),
  ('f1101000-0000-4000-8000-000000000005', 'f1100000-0000-4000-8000-000000000001', 'Gold archived', 'gold', 'JPY', 0, '2026-09-01', true, 'archived');

-- A gold entry of the other owner's account, inserted as the database owner: the owner's RPCs must never reach it (#110 item 13).
INSERT INTO public.gold_entries (id, user_id, account_id, kind, occurred_on, grams, total_paid)
VALUES ('f1102000-0000-4000-8000-000000000004', 'f1100000-0000-4000-8000-000000000002', 'f1101000-0000-4000-8000-000000000004', 'starting', '2026-09-01', 5, 10000);

-- JPY only, enforced by the table as well as the RPCs.
SELECT extensions.throws_ok(
  $$INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
    VALUES ('f1100000-0000-4000-8000-000000000001', 'Gold USD', 'gold', 'USD', 0, '2026-09-01')$$,
  '23514', NULL,
  'a gold account in a currency other than JPY is refused by the table'
);

-- Table and function shape: forced owner-only RLS, no direct writes, authenticated-only RPCs.
SELECT extensions.ok(
  (SELECT relrowsecurity AND relforcerowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.gold_entries'::regclass),
  'gold_entries has forced row-level security'
);
SELECT extensions.ok(
  NOT pg_catalog.has_table_privilege('authenticated', 'public.gold_entries', 'INSERT')
  AND NOT pg_catalog.has_table_privilege('anon', 'public.gold_entries', 'SELECT'),
  'clients cannot write gold_entries directly and anon cannot read it'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.record_gold_entry(uuid, text, date, text, text, text)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.record_gold_entry(uuid, text, date, text, text, text)', 'EXECUTE'),
  'record_gold_entry is executable by authenticated only'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.update_gold_entry(uuid, date, text, text, text)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.update_gold_entry(uuid, date, text, text, text)', 'EXECUTE'),
  'update_gold_entry is executable by authenticated only'
);
SELECT extensions.ok(
  NOT pg_catalog.has_function_privilege('anon', 'public.delete_gold_entry(uuid)', 'EXECUTE')
  AND pg_catalog.has_function_privilege('authenticated', 'public.delete_gold_entry(uuid)', 'EXECUTE'),
  'delete_gold_entry is executable by authenticated only'
);

-- Act as the owner.
SET LOCAL request.jwt.claim.sub = 'f1100000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"f1100000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');

-- Refusals before any holding exists.
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000003', 'buy', '2026-10-01', '1', NULL, '10000')$$,
  '22023', 'gold entries apply only to gold accounts',
  'a bank account cannot receive a gold entry'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000005', 'starting', '2026-09-01', '50', NULL, '550000')$$,
  '22023', 'archived accounts are read-only',
  'an archived gold account cannot receive a gold entry'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'buy', '2099-01-01', '1', NULL, '10000')$$,
  '22023', 'a gold entry cannot be dated after today',
  'a future gold entry is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'buy', '2026-10-01', '1.2345', NULL, '10000')$$,
  '22023', 'grams must be positive, with at most three decimal places',
  'grams with four decimal places are refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'buy', '2026-10-01', '1', NULL, '10000.5')$$,
  '22023', 'the total paid must be a whole yen amount',
  'a fractional yen total paid is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'price', '2026-10-01', NULL, '14850.5', NULL)$$,
  '22023', 'the price per gram must be a positive whole yen amount',
  'a fractional yen price per gram is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'sell', '2026-10-01', '1', NULL, '5000')$$,
  '22023', 'a sell has no total paid',
  'a sell with a total paid is refused'
);

-- The sample: 50 g starting, 20 g buy, 10 g sell at 14,850 per gram is 60 g, worth 891,000 yen.
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'starting', '2026-09-01', '50', NULL, '550000');
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'buy', '2026-10-20', '20', NULL, '290000');
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'sell', '2026-11-30', '10', NULL, NULL);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'starting', '2026-09-02', '1', NULL, '1000')$$,
  '22023', 'this gold account already has a starting holding',
  'a second starting holding is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'sell', '2026-11-29', '61', NULL, NULL)$$,
  '22023', 'selling more grams than are held on that date',
  'selling more grams than are held is refused'
);

-- No price yet means no value, and the sample value once the price is recorded.
SELECT extensions.ok(
  (SELECT value_amount IS NULL AND balance IS NULL AND valuation_id IS NULL
   FROM public.investment_account_values('2026-11-30 12:00+09') WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  'a gold account with grams and no price has no value'
);
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'price', '2026-12-01', NULL, '14850', NULL);
SELECT extensions.is(
  (SELECT valued_on::text || '|' || value_amount || '|' || transfers_since || '|' || balance || '|' || account_kind
   FROM public.investment_account_values('2026-12-02 12:00+09') WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  '2026-12-01|891000|0|891000|gold',
  'the sample 50 g + 20 g - 10 g at 14,850 per gram is worth 891,000 yen'
);
SELECT extensions.ok(
  (SELECT value_amount IS NULL FROM public.investment_account_values('2026-12-02 12:00+09') WHERE account_id = 'f1101000-0000-4000-8000-000000000002'),
  'a gold account with no entries has no value'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'price', '2026-12-01', NULL, '15000', NULL)$$,
  '22023', 'a price update already exists for that date; edit it instead',
  'a second price update on the same date is refused'
);

-- A transfer into the gold account moves money but never changes its value.
SELECT public.post_transaction(
  'f1102000-0000-4000-8000-000000000001', 'transfer', '2026-12-05', NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', 'f1101000-0000-4000-8000-000000000003', 'amount', '-100000', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', 'f1101000-0000-4000-8000-000000000001', 'amount', '100000', 'currency_code', 'JPY')
  ), 'manual', 'Cash into gold'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_values('2026-12-06 12:00+09') WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  '891000',
  'a transfer into a gold account leaves its value unchanged'
);

-- Price updates step the daily line; the transfer on 2026-12-05 does not.
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'price', '2026-12-06', NULL, '15000', NULL);
SELECT extensions.is(
  (SELECT string_agg(balance_date::text || '=' || balance, ',' ORDER BY balance_date)
   FROM public.investment_account_daily_balances('2026-11-30', '2026-12-06')
   WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  '2026-12-01=891000,2026-12-02=891000,2026-12-03=891000,2026-12-04=891000,2026-12-05=891000,2026-12-06=900000',
  'the gold line starts on the first price day and steps on price days, not on transfers'
);
SELECT extensions.is(
  (SELECT joined_on::text || '|' || joining_balance FROM public.investment_account_daily_balances('2026-11-30', '2026-12-06')
   WHERE account_id = 'f1101000-0000-4000-8000-000000000001' LIMIT 1),
  '2026-12-01|891000',
  'the gold account joins the line on its first price day with its value that day'
);
SELECT extensions.ok(
  NOT EXISTS (SELECT 1 FROM public.investment_account_daily_balances('2026-11-30', '2026-12-06')
              WHERE account_id = 'f1101000-0000-4000-8000-000000000002'),
  'a gold account with no price is left out of the line'
);

-- Oversell after the price days: a sell of the whole holding is allowed, then earlier edits and deletes are re-checked.
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'sell', '2026-12-03', '60', NULL, NULL);
-- A sell inside the window steps the line on its day: 60 g x 14,850 before it, nothing held after it.
SELECT extensions.is(
  (SELECT string_agg(balance_date::text || '=' || balance, ',' ORDER BY balance_date)
   FROM public.investment_account_daily_balances('2026-12-01', '2026-12-06')
   WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  '2026-12-01=891000,2026-12-02=891000,2026-12-03=0,2026-12-04=0,2026-12-05=0,2026-12-06=0',
  'the gold line steps on a sell day'
);
SELECT extensions.is(
  (SELECT balance FROM public.investment_account_values('2026-12-04 12:00+09') WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  '0',
  'selling every gram leaves a zero value on the price date'
);
SELECT extensions.throws_ok(
  $$SELECT public.delete_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000001' AND kind = 'buy'))$$,
  '22023', 'selling more grams than are held on that date',
  'deleting a buy that a later sell depends on is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.update_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000001' AND kind = 'starting'), '2026-09-01', '40', NULL, '550000')$$,
  '22023', 'selling more grams than are held on that date',
  'editing the starting holding below a later sell is refused'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000001'),
  '6',
  'a refused edit or delete changes nothing'
);
SELECT extensions.is(
  (SELECT string_agg(account_id::text || '=' || grams_held || '|' || entry_count::text, ',' ORDER BY account_id)
   FROM public.gold_account_summaries('2026-12-06')),
  'f1101000-0000-4000-8000-000000000001=0|6,f1101000-0000-4000-8000-000000000002=0|0,f1101000-0000-4000-8000-000000000005=0|0',
  'the summary gives grams held and the entry count of each of the owner''s gold accounts only'
);

-- Decision B (#110): the starting holding is the earliest entry. Gold 18K (account 2) has no entries until here.
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'buy', '2026-09-05', '1', NULL, '10000')$$,
  '22023', 'entries need a starting holding first',
  'a buy with no starting holding is refused'
);
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'starting', '2026-09-10', '10', NULL, '100000');
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'buy', '2026-09-10', '1', NULL, '10000');
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'buy', '2026-09-09', '1', NULL, '10000')$$,
  '22023', 'entries cannot be dated before the starting holding',
  'a buy dated before the starting holding is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'price', '2026-09-09', NULL, '15000', NULL)$$,
  '22023', 'entries cannot be dated before the starting holding',
  'a price update dated before the starting holding is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.update_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002' AND kind = 'starting'), '2026-09-20', '10', NULL, '100000')$$,
  '22023', 'entries cannot be dated before the starting holding',
  'moving the starting holding after an existing entry is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.update_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002' AND kind = 'buy' AND occurred_on = '2026-09-10'), '2026-09-09', '1', NULL, '10000')$$,
  '22023', 'entries cannot be dated before the starting holding',
  'editing an entry to before the starting holding is refused'
);
SELECT extensions.throws_ok(
  $$SELECT public.delete_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002' AND kind = 'starting'))$$,
  '22023', 'the starting holding cannot be deleted while other entries exist',
  'deleting the starting holding while other entries exist is refused'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002'),
  '2',
  'refused starting-holding and entry dates change nothing'
);
SELECT public.update_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002' AND kind = 'buy'), '2026-09-12', '1', NULL, '10000');
SELECT public.delete_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002' AND kind = 'buy'));
SELECT public.delete_gold_entry((SELECT id FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002' AND kind = 'starting'));
SELECT extensions.is(
  (SELECT count(*)::text FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002'),
  '0',
  'a starting holding with no other entries can be deleted'
);

-- Gold 18K (account 2) is empty again. S2 (#110): a buy inside the daily-balance window steps the line up on its day.
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'starting', '2026-12-01', '10', NULL, '100000');
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'price', '2026-12-01', NULL, '14850', NULL);
SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'buy', '2026-12-04', '5', NULL, '75000');
-- 10 g x 14,850 = 148,500 from the price day; 15 g x 14,850 = 222,750 from the buy on 2026-12-04.
SELECT extensions.is(
  (SELECT string_agg(balance_date::text || '=' || balance, ',' ORDER BY balance_date)
   FROM public.investment_account_daily_balances('2026-12-01', '2026-12-06')
   WHERE account_id = 'f1101000-0000-4000-8000-000000000002'),
  '2026-12-01=148500,2026-12-02=148500,2026-12-03=148500,2026-12-04=222750,2026-12-05=222750,2026-12-06=222750',
  'the gold line steps up on a buy day'
);
-- A sell dated before the starting holding gets the starting-holding message, not the oversell message (the
-- starting-holding trigger fires before gold_entries_holdings_check, alphabetically).
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000002', 'sell', '2026-11-30', '1', NULL, NULL)$$,
  '22023', 'entries cannot be dated before the starting holding',
  'a sell dated before the starting holding gets the starting-holding message'
);
SELECT extensions.is(
  (SELECT count(*)::text FROM public.gold_entries WHERE account_id = 'f1101000-0000-4000-8000-000000000002'),
  '3',
  'the refused sell before the starting holding changes nothing'
);

-- An entry id of another owner's account is not found by the owner's update or delete (#110 item 13).
SELECT extensions.throws_ok(
  $$SELECT public.update_gold_entry('f1102000-0000-4000-8000-000000000004', '2026-09-01', '40', NULL, '550000')$$,
  'P0002', NULL,
  'the owner cannot update an entry of another owner''s gold account'
);
SELECT extensions.throws_ok(
  $$SELECT public.delete_gold_entry('f1102000-0000-4000-8000-000000000004')$$,
  'P0002', NULL,
  'the owner cannot delete an entry of another owner''s gold account'
);

-- Other owners and anonymous callers get no rows and no writes.
SET LOCAL request.jwt.claim.sub = 'f1100000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"f1100000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.is(
  (SELECT count(*)::text FROM public.gold_entries),
  '0',
  'a non-owner reads no gold entries'
);
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'buy', '2026-10-01', '1', NULL, '10000')$$,
  '42501', NULL,
  'a non-owner cannot record a gold entry'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.investment_account_values('2026-12-02 12:00+09')$$,
  '42501', NULL,
  'a non-owner cannot read gold values'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.gold_account_summaries('2026-12-02')$$,
  '42501', NULL,
  'a non-owner cannot read gold account summaries'
);
SELECT extensions.throws_ok(
  $$SELECT public.update_gold_entry('f1102000-0000-4000-8000-000000000004', '2026-09-01', '40', NULL, '550000')$$,
  '42501', NULL,
  'a non-owner cannot update a gold entry'
);
SELECT extensions.throws_ok(
  $$SELECT public.delete_gold_entry('f1102000-0000-4000-8000-000000000004')$$,
  '42501', NULL,
  'a non-owner cannot delete a gold entry'
);
RESET ROLE;
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$SELECT public.record_gold_entry('f1101000-0000-4000-8000-000000000001', 'buy', '2026-10-01', '1', NULL, '10000')$$,
  '42501', NULL,
  'an anonymous caller cannot record a gold entry'
);

SELECT * FROM extensions.finish();
ROLLBACK;
