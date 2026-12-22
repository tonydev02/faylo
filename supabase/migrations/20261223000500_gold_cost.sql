BEGIN;

-- Issue #111: gold cost and gain with average cost. The cost of a gold account is the total paid on its starting holding
-- and its buys, and each sale removes grams sold times the average cost per gram at that point. Entries dated on or before
-- the owner's local day of the as-of instant are processed in date order; on one date the order is starting, then buys,
-- then sells, and sells on one date keep their recording order (created_at, then id). Price updates never change the cost.
-- Rounding: each sale removes round(cost_before x grams_sold / grams_held_before) whole yen, halves away from zero. Grams
-- are whole milligrams, so the arithmetic is exact integer math on numeric values (div, never float). A starting holding
-- or buy on or before the day with no total paid makes the cost unknown; the earliest such entry is returned so the app can
-- point at it. The app's pure rule (src/lib/gold/cost.ts) implements the same order and rounding.

CREATE FUNCTION private.gold_cost_base(
  p_user_id uuid,
  p_as_of timestamptz
)
RETURNS TABLE (
  account_id uuid,
  cost numeric,
  unknown_entry_id uuid,
  unknown_kind text,
  unknown_on date
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_as_of_date date;
  v_current_account uuid;
  v_entry record;
  v_cost numeric;
  v_held numeric;
  v_sold numeric;
  v_reduction numeric;
  v_unknown_id uuid;
  v_unknown_kind text;
  v_unknown_on date;
BEGIN
  SELECT (p_as_of AT TIME ZONE COALESCE(
    (SELECT preference.timezone FROM public.user_preferences AS preference WHERE preference.user_id = p_user_id),
    'Asia/Tokyo'
  ))::date
  INTO v_as_of_date;

  FOR v_current_account IN
    SELECT account.id
    FROM public.accounts AS account
    WHERE account.user_id = p_user_id
      AND account.account_kind = 'gold'
    ORDER BY account.id
  LOOP
    v_cost := 0;
    v_held := 0;
    v_unknown_id := NULL;
    v_unknown_kind := NULL;
    v_unknown_on := NULL;

    FOR v_entry IN
      SELECT entry.id, entry.kind, entry.occurred_on, entry.grams, entry.total_paid
      FROM public.gold_entries AS entry
      WHERE entry.user_id = p_user_id
        AND entry.account_id = v_current_account
        AND entry.kind IN ('starting', 'buy', 'sell')
        AND entry.occurred_on <= v_as_of_date
      ORDER BY entry.occurred_on,
               CASE entry.kind WHEN 'starting' THEN 0 WHEN 'buy' THEN 1 ELSE 2 END,
               entry.created_at,
               entry.id
    LOOP
      IF v_entry.kind = 'sell' THEN
        -- Grams in milligrams. Once the cost is unknown no reduction is worked out, but the grams still leave the holding.
        v_sold := v_entry.grams * 1000;
        IF v_unknown_id IS NULL THEN
          IF v_held <= 0 OR v_sold > v_held THEN
            RAISE EXCEPTION 'selling more grams than are held on that date' USING ERRCODE = '22023';
          END IF;
          v_reduction := pg_catalog.div(2 * v_cost * v_sold + v_held, 2 * v_held);
          v_cost := v_cost - v_reduction;
        END IF;
        v_held := v_held - v_sold;
      ELSE
        v_held := v_held + v_entry.grams * 1000;
        IF v_entry.total_paid IS NULL THEN
          IF v_unknown_id IS NULL THEN
            v_unknown_id := v_entry.id;
            v_unknown_kind := v_entry.kind;
            v_unknown_on := v_entry.occurred_on;
          END IF;
        ELSIF v_unknown_id IS NULL THEN
          v_cost := v_cost + v_entry.total_paid;
        END IF;
      END IF;
    END LOOP;

    account_id := v_current_account;
    cost := CASE WHEN v_unknown_id IS NULL THEN v_cost ELSE NULL END;
    unknown_entry_id := v_unknown_id;
    unknown_kind := v_unknown_kind;
    unknown_on := v_unknown_on;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- The read path for the gold cost: one row per gold account of the owner, the cost as text (NULL when unknown) and the
-- earliest unknown entry. The as-of instant is the one the caller passes, so the cost and the value it sits beside come from
-- the same moment. Invoker-rights: RLS limits every read to the owner; anyone else gets the owner error.
CREATE FUNCTION public.gold_account_costs(p_as_of timestamptz DEFAULT pg_catalog.statement_timestamp())
RETURNS TABLE (
  account_id uuid,
  cost text,
  unknown_entry_id uuid,
  unknown_kind text,
  unknown_on date,
  as_of timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  IF p_as_of IS NULL THEN
    RAISE EXCEPTION 'cost as-of instant is required' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT account.id,
         base.cost::text,
         base.unknown_entry_id,
         base.unknown_kind,
         base.unknown_on,
         p_as_of
  FROM public.accounts AS account
  LEFT JOIN private.gold_cost_base(v_user_id, p_as_of) AS base
    ON base.account_id = account.id
  WHERE account.user_id = v_user_id
    AND account.account_kind = 'gold'
  ORDER BY account.id;
END;
$$;

REVOKE ALL ON FUNCTION private.gold_cost_base(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.gold_cost_base(uuid, timestamptz) TO authenticated;

REVOKE ALL ON FUNCTION public.gold_account_costs(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gold_account_costs(timestamptz) TO authenticated;

COMMIT;
