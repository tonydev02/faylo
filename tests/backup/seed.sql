-- Synthetic owner and entries for the backup round trip (#247). Neutral names and amounts only.
-- Every table in `public` and `private` gets a row, so a table that a restore loses is noticed. As in the pgTAP fixtures,
-- `postgres` writes the sign-in rows, the allowlist and the accounts: the owner's role may insert an account, but not choose
-- its id. Everything else is written as the signed-in owner, through the grants and functions the app uses.
INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('b2470000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'backup-owner@local.test', now(),
        '{"provider":"google","providers":["google"]}', '{"name":"Synthetic owner"}', now(), now());
INSERT INTO auth.identities (id, user_id, provider, provider_id, identity_data, created_at, updated_at)
VALUES ('b2470000-0000-4000-8000-000000000002', 'b2470000-0000-4000-8000-000000000001', 'google', 'synthetic-google-subject',
        '{"sub":"synthetic-google-subject","email":"backup-owner@local.test"}', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id) VALUES (true, 'b2470000-0000-4000-8000-000000000001');
INSERT INTO public.accounts (id, user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES ('b2471000-0000-4000-8000-000000000001', 'b2470000-0000-4000-8000-000000000001', 'Backup dollars', 'bank', 'USD', 0, '2020-01-01'),
       ('b2471000-0000-4000-8000-000000000002', 'b2470000-0000-4000-8000-000000000001', 'Backup yen', 'bank', 'JPY', 5000, '2020-01-01'),
       ('b2471000-0000-4000-8000-000000000003', 'b2470000-0000-4000-8000-000000000001', 'Backup fund', 'investment', 'JPY', 0, '2020-01-01'),
       ('b2471000-0000-4000-8000-000000000004', 'b2470000-0000-4000-8000-000000000001', 'Backup gold', 'gold', 'JPY', 0, '2020-01-01');

BEGIN;
SET LOCAL request.jwt.claim.sub = 'b2470000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"b2470000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.user_preferences (user_id, base_currency, timezone) VALUES (auth.uid(), 'JPY', 'Asia/Tokyo');
INSERT INTO public.categories (user_id, kind, name) VALUES (auth.uid(), 'income', 'Backup income'), (auth.uid(), 'expense', 'Backup expense');
INSERT INTO public.payment_methods (user_id, name, method_kind, linked_account_id)
VALUES (auth.uid(), 'Backup cash', 'cash', 'b2471000-0000-4000-8000-000000000001');
SELECT public.post_transaction(
  'b2472000-0000-4000-8000-000000000001', 'income', '2026-01-02', '250.00', 'USD',
  (SELECT id FROM public.categories WHERE name = 'Backup income'), (SELECT id FROM public.payment_methods WHERE name = 'Backup cash'),
  '[{"account_id":"b2471000-0000-4000-8000-000000000001","amount":"250.00","currency_code":"USD"}]'::jsonb,
  'manual', E'Caf\u00e9 "quoted" \\. tab\there');
SELECT public.post_transaction(
  'b2472000-0000-4000-8000-000000000002', 'expense', '2026-01-03', '12.34', 'USD',
  (SELECT id FROM public.categories WHERE name = 'Backup expense'), (SELECT id FROM public.payment_methods WHERE name = 'Backup cash'),
  '[{"account_id":"b2471000-0000-4000-8000-000000000001","amount":"-12.34","currency_code":"USD"}]'::jsonb,
  'manual', E'\u5bb6\u8a08\u7c3f');
SELECT public.post_transaction(
  'b2472000-0000-4000-8000-000000000003', 'transfer', '2026-01-04', NULL, NULL, NULL, NULL,
  '[{"account_id":"b2471000-0000-4000-8000-000000000001","amount":"-12.34","currency_code":"USD"},{"account_id":"b2471000-0000-4000-8000-000000000002","amount":"1234","currency_code":"JPY"}]'::jsonb,
  'manual', 'Synthetic transfer');
-- Voids the expense above and links its replacement.
SELECT public.correct_transaction(
  (SELECT id FROM public.transactions WHERE idempotency_key = 'b2472000-0000-4000-8000-000000000002'),
  'b2472000-0000-4000-8000-000000000005', 'expense', '2026-01-03', '12.50', 'USD',
  (SELECT id FROM public.categories WHERE name = 'Backup expense'), (SELECT id FROM public.payment_methods WHERE name = 'Backup cash'),
  '[{"account_id":"b2471000-0000-4000-8000-000000000001","amount":"-12.50","currency_code":"USD"}]'::jsonb,
  'Synthetic correction', E'\u5bb6\u8a08\u7c3f');
-- One call fills the rate cache and the append-only snapshot of the posted income.
SELECT public.record_transaction_reporting_fx_snapshot(
  (SELECT id FROM public.transactions WHERE idempotency_key = 'b2472000-0000-4000-8000-000000000001'),
  'b2472000-0000-4000-8000-000000000006', 'resolved', 156.5, 'frankfurter_blended', 'frankfurter', '2026-01-02',
  '2026-01-02T12:00:00Z', '{"providers":["synthetic"]}'::jsonb, NULL,
  '[{"effective_on":"2026-01-02","rate":"156.5","providers":["synthetic"]}]'::jsonb, '2025-12-26', '2026-01-02');
SELECT public.claim_daily_fx_rate_refresh('USD', current_date);
SELECT public.record_investment_valuation('b2471000-0000-4000-8000-000000000003', '2026-01-05', '120000', '100000', '2026-01-05', 'Synthetic valuation');
SELECT public.record_gold_entry('b2471000-0000-4000-8000-000000000004', 'starting', '2026-01-05', '12.345', NULL, '250000');
SELECT public.record_gold_entry('b2471000-0000-4000-8000-000000000004', 'price', '2026-01-06', NULL, '21000', NULL);
-- The rehearsal's backup is one migration behind, so this function may not exist there yet. The last block still finds an empty table.
DO $$
BEGIN
  IF to_regprocedure('public.correct_account_opening(uuid,text,date,text)') IS NOT NULL THEN
    PERFORM public.correct_account_opening('b2471000-0000-4000-8000-000000000003', '100000', '2020-01-01', 'Synthetic opening correction');
  END IF;
END;
$$;
COMMIT;

-- The one-time category setup, in its own transaction as in the app. Both categories become subcategories and keep their
-- entries. It must come before the default budgets: the database refuses it while a category default exists.
BEGIN;
SET LOCAL request.jwt.claim.sub = 'b2470000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"b2470000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT public.set_up_categories((
  SELECT jsonb_agg(jsonb_build_object('category_id', id, 'action', 'move', 'parent', CASE kind WHEN 'income' THEN 'Other Income' ELSE 'Lifestyle' END))
  FROM public.categories));
COMMIT;

-- Budgets: the overall amount first, because category amounts must fit inside it.
BEGIN;
SET LOCAL request.jwt.claim.sub = 'b2470000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"b2470000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT public.set_budget_override(NULL, '2026-01-01', 90000);
SELECT public.set_budget_override((SELECT id FROM public.categories WHERE name = 'Backup expense'), '2026-01-01', 15000);
SELECT public.set_default_budget(NULL, 100000);
SELECT public.set_default_budget((SELECT id FROM public.categories WHERE name = 'Backup expense'), 20000);
COMMIT;

-- A new table must get a row here too, or the round trip could not tell whether its rows come back.
DO $$
DECLARE
  target record;
  filled boolean;
BEGIN
  FOR target IN SELECT schemaname, tablename FROM pg_catalog.pg_tables WHERE schemaname IN ('public', 'private') LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I.%I)', target.schemaname, target.tablename) INTO filled;
    IF NOT filled THEN
      RAISE EXCEPTION 'the backup seed leaves %.% empty', target.schemaname, target.tablename;
    END IF;
  END LOOP;
END;
$$;
