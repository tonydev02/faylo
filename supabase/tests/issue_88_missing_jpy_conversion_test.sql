BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

CREATE TEMP TABLE issue88_context AS
SELECT today,
       (pg_catalog.date_trunc('month', today::timestamp))::date AS current_month,
       (pg_catalog.date_trunc('month', today::timestamp) - INTERVAL '1 month')::date AS report_month,
       today + 1 AS future_date
FROM (SELECT (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today) AS clock;
CREATE TEMP TABLE issue88_transactions (label text PRIMARY KEY, transaction_id uuid NOT NULL);
GRANT SELECT, INSERT ON TABLE pg_temp.issue88_context, pg_temp.issue88_transactions TO authenticated;

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('88000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'issue88-owner@test.invalid', now(), now()),
  ('88000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'issue88-other@test.invalid', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, '88000000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('88000000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

SET LOCAL request.jwt.claim.sub = '88000000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"88000000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES
  (auth.uid(), 'Issue 88 synthetic account A', 'cash', 'JPY', 0, (SELECT (report_month - INTERVAL '1 month')::date FROM pg_temp.issue88_context)),
  (auth.uid(), 'Issue 88 synthetic account B', 'bank', 'JPY', 0, (SELECT (report_month - INTERVAL '1 month')::date FROM pg_temp.issue88_context));
INSERT INTO public.payment_methods (user_id, name, method_kind)
VALUES (auth.uid(), 'Issue 88 synthetic card', 'credit_card');
INSERT INTO public.categories (user_id, kind, name)
VALUES
  (auth.uid(), 'income', 'Issue 88 synthetic income'),
  (auth.uid(), 'expense', 'Issue 88 synthetic expense');

INSERT INTO pg_temp.issue88_transactions
SELECT 'no_snapshot_expense', public.post_transaction(
  '88000000-0000-4000-8000-000000000010', 'expense', report_month + 5, '12.34', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 no-snapshot expense', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'no_snapshot_income', public.post_transaction(
  '88000000-0000-4000-8000-000000000011', 'income', report_month + 6, '50000', 'VND',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'income'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 no-snapshot income', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'unavailable', public.post_transaction(
  '88000000-0000-4000-8000-000000000012', 'expense', report_month + 7, '20.00', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 unavailable quote', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'unresolved', public.post_transaction(
  '88000000-0000-4000-8000-000000000013', 'expense', report_month + 8, '30000', 'VND',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 unresolved lookup', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'resolved_manual', public.post_transaction(
  '88000000-0000-4000-8000-000000000014', 'expense', report_month + 9, '10.00', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 manually resolved', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'voided', public.post_transaction(
  '88000000-0000-4000-8000-000000000015', 'expense', report_month + 10, '11.00', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 voided expense', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'adjacent_month', public.post_transaction(
  '88000000-0000-4000-8000-000000000016', 'expense', (report_month - INTERVAL '1 month' + INTERVAL '10 days')::date, '12.00', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 adjacent-month expense', NULL, NULL
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'future_pending', public.post_transaction(
  '88000000-0000-4000-8000-000000000017', 'expense', future_date, '13.00', 'USD',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
  'manual', 'Issue 88 future-effective expense', NULL, NULL,
  (future_date::timestamp AT TIME ZONE 'Asia/Tokyo')
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'transfer', public.post_transaction(
  '88000000-0000-4000-8000-000000000018', 'transfer', report_month + 11, NULL, NULL, NULL, NULL,
  pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('account_id', (SELECT id::text FROM public.accounts WHERE name = 'Issue 88 synthetic account A'), 'amount', '-1', 'currency_code', 'JPY'),
    pg_catalog.jsonb_build_object('account_id', (SELECT id::text FROM public.accounts WHERE name = 'Issue 88 synthetic account B'), 'amount', '1', 'currency_code', 'JPY')
  )
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'card_settlement', public.post_transaction(
  '88000000-0000-4000-8000-000000000019', 'card_settlement', report_month + 12, '1', 'JPY', NULL,
  (SELECT id FROM public.payment_methods WHERE user_id = auth.uid() AND name = 'Issue 88 synthetic card'),
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', (SELECT id::text FROM public.accounts WHERE name = 'Issue 88 synthetic account A'), 'amount', '-1', 'currency_code', 'JPY'
  ))
) FROM pg_temp.issue88_context;
INSERT INTO pg_temp.issue88_transactions
SELECT 'balance_adjustment', public.post_transaction(
  '88000000-0000-4000-8000-000000000020', 'balance_adjustment', report_month + 13, '1', 'JPY', NULL, NULL,
  pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'account_id', (SELECT id::text FROM public.accounts WHERE name = 'Issue 88 synthetic account A'), 'amount', '1', 'currency_code', 'JPY'
  )), 'manual', NULL, NULL, 'Issue 88 synthetic reconciliation'
) FROM pg_temp.issue88_context;

SELECT public.void_transaction(
  (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'voided'),
  'Synthetic Issue 88 exclusion control'
);
SELECT public.record_transaction_reporting_fx_snapshot(
  (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'unavailable'),
  '88000000-0000-4000-8000-000000000030', 'unavailable', NULL, 'unresolved', 'frankfurter', NULL,
  pg_catalog.statement_timestamp(), '{"fixture":"no_quote"}'::jsonb,
  'No synthetic historical quote was provided.', '[]'::jsonb, NULL, NULL
);
SELECT public.record_transaction_reporting_fx_snapshot(
  (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'unresolved'),
  '88000000-0000-4000-8000-000000000031', 'unresolved', NULL, 'unresolved', NULL, NULL,
  NULL, '{"fixture":"lookup_failure"}'::jsonb,
  'Synthetic historical lookup or storage failure.', '[]'::jsonb, NULL, NULL
);
SELECT public.override_transaction_reporting_fx(
  (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'resolved_manual'),
  '88000000-0000-4000-8000-000000000032', 150.25,
  (SELECT report_month + 9 FROM pg_temp.issue88_context), 'Synthetic manual reporting rate.'
);
SELECT public.record_transaction_reporting_fx_snapshot(
  (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'future_pending'),
  '88000000-0000-4000-8000-000000000033', 'pending_future', NULL, 'unresolved', NULL, NULL,
  NULL, '{"fixture":"future_effective"}'::jsonb,
  'Future-effective transaction has not reached its economic time.', '[]'::jsonb, NULL, NULL
);

DO $$
DECLARE
  v_index integer;
BEGIN
  FOR v_index IN 1..51 LOOP
    INSERT INTO pg_temp.issue88_transactions(label, transaction_id)
    SELECT 'page_' || v_index,
           public.post_transaction(
             pg_catalog.gen_random_uuid(), 'expense', context.report_month + 14, '1.00', 'USD',
             (SELECT id FROM public.categories WHERE user_id = auth.uid() AND kind = 'expense'), NULL, '[]'::jsonb,
             'manual', 'Issue 88 pagination fixture ' || v_index, NULL, NULL
           )
    FROM pg_temp.issue88_context AS context;
  END LOOP;
END;
$$;

SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM public.list_transactions(
     p_missing_jpy_conversion => true,
     p_occurred_from => (SELECT report_month FROM pg_temp.issue88_context),
     p_occurred_through => ((SELECT report_month FROM pg_temp.issue88_context) + INTERVAL '1 month' - INTERVAL '1 day')::date,
     p_limit => 100
   )),
  55,
  'the selected month returns every posted income and expense with a missing, unavailable, or unresolved latest conversion'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM public.list_transactions(
     p_missing_jpy_conversion => true,
     p_occurred_from => (SELECT report_month FROM pg_temp.issue88_context),
     p_occurred_through => ((SELECT report_month FROM pg_temp.issue88_context) + INTERVAL '1 month' - INTERVAL '1 day')::date,
     p_limit => 100
   ) AS listing
   WHERE listing.transaction_id IN (
     SELECT transaction_id FROM pg_temp.issue88_transactions
     WHERE label IN ('no_snapshot_expense', 'no_snapshot_income', 'unavailable', 'unresolved')
   )),
  4,
  'missing snapshots and unavailable and unresolved statuses match across USD and VND income and expenses'
);
SELECT extensions.is(
  (SELECT reporting_fx->>'status'
   FROM public.list_transactions(
     p_missing_jpy_conversion => true,
     p_transaction_id => (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'unavailable'),
     p_limit => 1
   )),
  'unavailable',
  'the history result keeps the current unavailable conversion status visible'
);
SELECT extensions.is(
  (SELECT reporting_fx IS NULL
   FROM public.list_transactions(
     p_missing_jpy_conversion => true,
     p_transaction_id => (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'no_snapshot_expense'),
     p_limit => 1
   )),
  true,
  'a transaction counted without a snapshot remains findable without inventing a snapshot'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM public.list_transactions(
     p_missing_jpy_conversion => true,
     p_occurred_from => (SELECT report_month FROM pg_temp.issue88_context),
     p_occurred_through => ((SELECT report_month FROM pg_temp.issue88_context) + INTERVAL '1 month' - INTERVAL '1 day')::date,
     p_limit => 100
   ) AS listing
   WHERE listing.transaction_id IN (
     SELECT transaction_id FROM pg_temp.issue88_transactions
     WHERE label IN ('resolved_manual', 'voided', 'adjacent_month', 'future_pending', 'transfer', 'card_settlement', 'balance_adjustment')
   )),
  0,
  'manual-resolved, voided, adjacent-month, future-effective, and non-income/expense controls are excluded'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
     FROM public.list_transactions(
       p_missing_jpy_conversion => true,
       p_occurred_from => (SELECT report_month FROM pg_temp.issue88_context),
       p_occurred_through => ((SELECT report_month FROM pg_temp.issue88_context) + INTERVAL '1 month' - INTERVAL '1 day')::date,
       p_limit => 50,
       p_offset => 0
   )),
  50,
  'the first history page contains 50 matching transactions'
);
SELECT extensions.is(
  (SELECT max(total_count)::integer
     FROM public.list_transactions(
       p_missing_jpy_conversion => true,
       p_occurred_from => (SELECT report_month FROM pg_temp.issue88_context),
       p_occurred_through => ((SELECT report_month FROM pg_temp.issue88_context) + INTERVAL '1 month' - INTERVAL '1 day')::date,
       p_limit => 50,
       p_offset => 0
   )),
  55,
  'the result count is computed over matching rows before pagination'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
     FROM public.list_transactions(
       p_missing_jpy_conversion => true,
       p_occurred_from => (SELECT report_month FROM pg_temp.issue88_context),
       p_occurred_through => ((SELECT report_month FROM pg_temp.issue88_context) + INTERVAL '1 month' - INTERVAL '1 day')::date,
       p_limit => 50,
       p_offset => 50
   )),
  5,
  'the final history page contains the remaining five matching transactions'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer
   FROM public.list_transactions(p_missing_jpy_conversion => true) AS listing
   WHERE listing.transaction_id = (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'future_pending')),
  0,
  'the active-time filter excludes a still-pending transaction before its economic instant'
);
SELECT extensions.is(
  (SELECT transaction_id::text || ':' || fx_status
   FROM private.monthly_reporting_transactions(
     (SELECT future_date FROM pg_temp.issue88_context),
     (SELECT future_date + 1 FROM pg_temp.issue88_context),
     (SELECT occurred_at FROM public.transactions WHERE id = (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'future_pending'))
   ) AS report
   WHERE report.transaction_id = (SELECT transaction_id FROM pg_temp.issue88_transactions WHERE label = 'future_pending')),
  (SELECT transaction_id::text || ':pending_future'
   FROM pg_temp.issue88_transactions WHERE label = 'future_pending'),
  'a pending snapshot is reportable as unresolved once the economic as-of instant reaches occurred_at'
);

RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '88000000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"88000000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT extensions.throws_ok(
  $$SELECT * FROM public.list_transactions(p_missing_jpy_conversion => true)$$,
  '42501', NULL,
  'the missing-conversion history filter preserves owner authorization'
);

SELECT * FROM extensions.finish();
ROLLBACK;
