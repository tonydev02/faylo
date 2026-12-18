BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT extensions.no_plan();

CREATE TEMP TABLE cash_flow_test_context AS
SELECT base.today,
       base.current_month,
       (base.current_month - INTERVAL '1 month')::date AS previous_month,
       (base.current_month - INTERVAL '1 day')::date AS previous_last_day,
       (base.today + INTERVAL '1 day')::date AS tomorrow,
       (base.current_month - INTERVAL '2 months')::date AS first_account_opening
FROM (
  SELECT (pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS today,
         pg_catalog.date_trunc('month', pg_catalog.statement_timestamp() AT TIME ZONE 'Asia/Tokyo')::date AS current_month
) AS base;
GRANT SELECT ON TABLE pg_temp.cash_flow_test_context TO authenticated;

INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
VALUES
  ('c6600000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'cash-flow-owner@local.test', now(), now()),
  ('c6600000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'cash-flow-other@local.test', now(), now());
INSERT INTO private.owner_allowlist (singleton, owner_user_id)
VALUES (true, 'c6600000-0000-4000-8000-000000000001')
ON CONFLICT (singleton) DO UPDATE SET owner_user_id = EXCLUDED.owner_user_id;
INSERT INTO public.user_preferences (user_id, base_currency, timezone)
VALUES ('c6600000-0000-4000-8000-000000000001', 'JPY', 'Asia/Tokyo');

SET LOCAL request.jwt.claim.sub = 'c6600000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"c6600000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;

INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic cash flow account', 'bank', 'JPY', '0', (SELECT first_account_opening FROM pg_temp.cash_flow_test_context));
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic cash flow expense'), (auth.uid(), 'income', 'Synthetic cash flow income');

-- Previous month: last day expense (boundary), first day income, and a VND expense with no snapshot (unresolved).
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000010', 'expense',
  (SELECT previous_last_day FROM pg_temp.cash_flow_test_context), '100', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow expense'),
  NULL, '[]'::jsonb
);
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000011', 'income',
  (SELECT previous_month FROM pg_temp.cash_flow_test_context), '500', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow income'),
  NULL, '[]'::jsonb
);
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000012', 'expense',
  ((SELECT previous_month FROM pg_temp.cash_flow_test_context) + 14), '2000', 'VND',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow expense'),
  NULL, '[]'::jsonb
);

-- Current month: today's income and expense, a voided expense today, and a future-dated expense.
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000013', 'income',
  (SELECT today FROM pg_temp.cash_flow_test_context), '60', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow income'),
  NULL, '[]'::jsonb
);
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000014', 'expense',
  (SELECT today FROM pg_temp.cash_flow_test_context), '30', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow expense'),
  NULL, '[]'::jsonb
);
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000015', 'expense',
  (SELECT today FROM pg_temp.cash_flow_test_context), '16', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow expense'),
  NULL, '[]'::jsonb
);
SELECT public.void_transaction(
  (SELECT id FROM public.transactions WHERE idempotency_key = 'c6600000-0000-4000-8000-000000000015'),
  'Synthetic cash flow void regression'
);
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000016', 'expense',
  (SELECT tomorrow FROM pg_temp.cash_flow_test_context), '999', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow expense'),
  NULL, '[]'::jsonb
);

-- Identity snapshots for every posted JPY income/expense that has already reached its economic date.
DO $$
DECLARE
  v_transaction record;
BEGIN
  FOR v_transaction IN
    SELECT transaction_row.id, transaction_row.occurred_on
    FROM public.transactions AS transaction_row
    WHERE transaction_row.user_id = auth.uid()
      AND transaction_row.transaction_kind IN ('income', 'expense')
      AND transaction_row.currency_code = 'JPY'
      AND transaction_row.status = 'posted'
      AND transaction_row.occurred_on <= (SELECT today FROM pg_temp.cash_flow_test_context)
  LOOP
    PERFORM public.record_transaction_reporting_fx_snapshot(
      v_transaction.id,
      pg_catalog.gen_random_uuid(),
      'resolved', 1, 'identity', NULL, v_transaction.occurred_on, NULL, '{}'::jsonb,
      NULL, '[]'::jsonb, NULL, NULL
    );
  END LOOP;
END;
$$;

SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_last_day FROM pg_temp.cash_flow_test_context) AND transaction_kind = 'expense'),
  '100',
  'the last calendar day of the previous month is reported on that day, not rolled into the next month'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_month FROM pg_temp.cash_flow_test_context) AND transaction_kind = 'income'),
  '500',
  'the first calendar day of a month is included in that month'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on < (SELECT previous_month FROM pg_temp.cash_flow_test_context)
      OR occurred_on >= (SELECT current_month FROM pg_temp.cash_flow_test_context)),
  0,
  'a completed month returns only its own owner-local days'
);
SELECT extensions.is(
  (SELECT unresolved_transaction_count FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_month FROM pg_temp.cash_flow_test_context) + 14 AND transaction_kind = 'expense'),
  1::bigint,
  'a day with an unresolved conversion is reported as unresolved'
);
SELECT extensions.ok(
  (SELECT resolved_total_jpy IS NULL FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_month FROM pg_temp.cash_flow_test_context) + 14 AND transaction_kind = 'expense'),
  'a day whose only conversion is unresolved has no resolved JPY total, so it cannot read as zero'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_daily_cash_flow((SELECT current_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT today FROM pg_temp.cash_flow_test_context) AND transaction_kind = 'income'),
  '60',
  'the current day is reported with its resolved income'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_daily_cash_flow((SELECT current_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT today FROM pg_temp.cash_flow_test_context) AND transaction_kind = 'expense'),
  '30',
  'a voided expense is excluded from the daily total'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_daily_cash_flow((SELECT current_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on > (SELECT today FROM pg_temp.cash_flow_test_context)),
  0,
  'the current month stops at today: nothing after the economic cutoff is reported'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_daily_cash_flow((SELECT current_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT tomorrow FROM pg_temp.cash_flow_test_context)),
  0,
  'a future-dated expense is pending and absent from the running totals'
);
SELECT extensions.is(
  (SELECT pg_catalog.sum(resolved_total_jpy::numeric) FROM public.monthly_daily_cash_flow((SELECT current_month FROM pg_temp.cash_flow_test_context))
   WHERE transaction_kind = 'expense'),
  (SELECT max(resolved_total_jpy::numeric) FROM public.monthly_dashboard_totals((SELECT current_month FROM pg_temp.cash_flow_test_context), 1)
   WHERE transaction_kind = 'expense'),
  'the daily expense values add up to the monthly expense total on the same snapshots'
);
SELECT extensions.is(
  (SELECT pg_catalog.sum(resolved_total_jpy::numeric) FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE transaction_kind = 'expense'),
  (SELECT max(resolved_total_jpy::numeric) FROM public.monthly_dashboard_totals((SELECT previous_month FROM pg_temp.cash_flow_test_context), 1)
   WHERE transaction_kind = 'expense'),
  'resolved daily expenses exclude the unresolved conversion exactly as the monthly total does'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_daily_cash_flow((SELECT previous_month + 3 FROM pg_temp.cash_flow_test_context))$$,
  '22023', NULL,
  'the daily aggregate requires the first calendar day of a month'
);
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_daily_cash_flow((SELECT current_month + INTERVAL '1 month' FROM pg_temp.cash_flow_test_context)::date)$$,
  '22023', NULL,
  'future months are not available in the daily aggregate'
);

-- Owner isolation: a second user posts on the same day; the owner must never see it.
RESET ROLE;
UPDATE private.owner_allowlist
SET owner_user_id = 'c6600000-0000-4000-8000-000000000002'
WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'c6600000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"c6600000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of)
VALUES (auth.uid(), 'Synthetic cash flow other account', 'bank', 'JPY', '0', (SELECT first_account_opening FROM pg_temp.cash_flow_test_context));
INSERT INTO public.categories (user_id, kind, name)
VALUES (auth.uid(), 'expense', 'Synthetic cash flow other expense');
SELECT public.post_transaction(
  'c6600000-0000-4000-8000-000000000020', 'expense',
  (SELECT previous_month FROM pg_temp.cash_flow_test_context), '7777', 'JPY',
  (SELECT id FROM public.categories WHERE user_id = auth.uid() AND name = 'Synthetic cash flow other expense'),
  NULL, '[]'::jsonb
);
DO $$
DECLARE
  v_transaction record;
BEGIN
  FOR v_transaction IN
    SELECT transaction_row.id, transaction_row.occurred_on
    FROM public.transactions AS transaction_row
    WHERE transaction_row.user_id = auth.uid()
      AND transaction_row.status = 'posted'
      AND transaction_row.currency_code = 'JPY'
  LOOP
    PERFORM public.record_transaction_reporting_fx_snapshot(
      v_transaction.id,
      pg_catalog.gen_random_uuid(),
      'resolved', 1, 'identity', NULL, v_transaction.occurred_on, NULL, '{}'::jsonb,
      NULL, '[]'::jsonb, NULL, NULL
    );
  END LOOP;
END;
$$;
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_month FROM pg_temp.cash_flow_test_context) AND transaction_kind = 'expense'),
  '7777',
  'the other user sees only their own posted expense on that day'
);
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_last_day FROM pg_temp.cash_flow_test_context)),
  0,
  'the other user does not see the owner rows on the same month'
);

RESET ROLE;
UPDATE private.owner_allowlist
SET owner_user_id = 'c6600000-0000-4000-8000-000000000001'
WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'c6600000-0000-4000-8000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"c6600000-0000-4000-8000-000000000001","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.is(
  (SELECT pg_catalog.count(*)::integer FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE resolved_total_jpy = '7777'),
  0,
  'the owner never sees the other user''s expense'
);
SELECT extensions.is(
  (SELECT resolved_total_jpy FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))
   WHERE occurred_on = (SELECT previous_last_day FROM pg_temp.cash_flow_test_context) AND transaction_kind = 'expense'),
  '100',
  'the owner totals are unchanged after the other user posted'
);

RESET ROLE;
UPDATE private.owner_allowlist
SET owner_user_id = 'c6600000-0000-4000-8000-000000000001'
WHERE singleton;
SET LOCAL request.jwt.claim.sub = 'c6600000-0000-4000-8000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"c6600000-0000-4000-8000-000000000002","role":"authenticated"}';
SET LOCAL ROLE authenticated;
SELECT extensions.throws_ok(
  $$SELECT * FROM public.monthly_daily_cash_flow((SELECT previous_month FROM pg_temp.cash_flow_test_context))$$,
  '42501', NULL,
  'a non-owner cannot call the daily cash flow aggregate'
);

RESET ROLE;
SELECT * FROM extensions.finish();
ROLLBACK;
