BEGIN;

-- Issue #110: gold accounts. A gold account is JPY only and holds grams of one purity (the purity is in the account name,
-- not stored). gold_entries are not account entries: a buy or sell moves no money, and the ledger stays in
-- account_entries. Kinds: starting (one per account: date, grams, optional total paid), buy (date, grams, optional total
-- paid), sell (date, grams), price (date, whole-yen price per gram). Grams are exact decimals with at most three places.
-- Money is whole yen. Writes go through the owner-checked RPCs below; clients only read their own rows.

ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_gold_is_jpy CHECK (account_kind <> 'gold' OR currency_code = 'JPY');

CREATE TABLE public.gold_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('starting', 'buy', 'sell', 'price')),
  occurred_on date NOT NULL,
  grams numeric,
  price_per_gram numeric,
  total_paid numeric,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CONSTRAINT gold_entries_user_id_id_key UNIQUE (user_id, id),
  CONSTRAINT gold_entries_account_fk FOREIGN KEY (user_id, account_id)
    REFERENCES public.accounts(user_id, id) ON DELETE RESTRICT,
  CONSTRAINT gold_entries_shape CHECK (
    CASE kind
      WHEN 'price' THEN grams IS NULL AND total_paid IS NULL
        AND price_per_gram IS NOT NULL AND price_per_gram > 0 AND price_per_gram = trunc(price_per_gram)
      WHEN 'sell' THEN grams IS NOT NULL AND grams > 0 AND price_per_gram IS NULL AND total_paid IS NULL
      ELSE grams IS NOT NULL AND grams > 0 AND price_per_gram IS NULL
        AND (total_paid IS NULL OR (total_paid >= 0 AND total_paid = trunc(total_paid)))
    END
  ),
  CONSTRAINT gold_entries_grams_scale CHECK (grams IS NULL OR grams = round(grams, 3))
);

CREATE UNIQUE INDEX gold_entries_one_starting_per_account
  ON public.gold_entries(user_id, account_id) WHERE kind = 'starting';
CREATE UNIQUE INDEX gold_entries_one_price_per_account_day
  ON public.gold_entries(user_id, account_id, occurred_on) WHERE kind = 'price';
CREATE INDEX gold_entries_account_date_idx
  ON public.gold_entries(user_id, account_id, occurred_on);

-- Gold accounts only, and the account's identity is immutable.
CREATE FUNCTION private.guard_gold_entry()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(NEW.id, NEW.user_id, NEW.account_id, NEW.kind, NEW.created_at)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.user_id, OLD.account_id, OLD.kind, OLD.created_at) THEN
    RAISE EXCEPTION 'gold entry account, kind and identity are immutable' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.accounts AS account
    WHERE account.user_id = NEW.user_id
      AND account.id = NEW.account_id
      AND account.account_kind = 'gold'
  ) THEN
    RAISE EXCEPTION 'gold entries apply only to gold accounts' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER gold_entries_guard
BEFORE INSERT OR UPDATE ON public.gold_entries
FOR EACH ROW EXECUTE FUNCTION private.guard_gold_entry();

CREATE TRIGGER gold_entries_touch_updated_at
BEFORE UPDATE ON public.gold_entries
FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

-- Oversell (AFTER, per row, so it sees the whole account after the statement). Grams held at the end of each local date
-- must never be negative. Entries dated the same day are judged together, so a buy and a sell on one date are fine in
-- either order. Editing or deleting an earlier entry is re-checked from that date on, because the check reads every entry.
CREATE FUNCTION private.assert_gold_holdings()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_account_id uuid;
  v_lowest numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_user_id := OLD.user_id;
    v_account_id := OLD.account_id;
  ELSE
    v_user_id := NEW.user_id;
    v_account_id := NEW.account_id;
  END IF;

  SELECT pg_catalog.min(running.held) INTO v_lowest
  FROM (
    SELECT pg_catalog.sum(daily.delta) OVER (ORDER BY daily.occurred_on ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS held
    FROM (
      SELECT entry.occurred_on,
             pg_catalog.sum(CASE WHEN entry.kind = 'sell' THEN -entry.grams ELSE entry.grams END) AS delta
      FROM public.gold_entries AS entry
      WHERE entry.user_id = v_user_id
        AND entry.account_id = v_account_id
        AND entry.kind IN ('starting', 'buy', 'sell')
      GROUP BY entry.occurred_on
    ) AS daily
  ) AS running;

  IF v_lowest IS NOT NULL AND v_lowest < 0 THEN
    RAISE EXCEPTION 'selling more grams than are held on that date' USING ERRCODE = '22023';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER gold_entries_holdings_check
AFTER INSERT OR UPDATE OR DELETE ON public.gold_entries
FOR EACH ROW EXECUTE FUNCTION private.assert_gold_holdings();

-- Shared input rules for the RPCs: the shape each kind needs, exact decimal text, and no future dates.
CREATE FUNCTION private.assert_gold_entry_input(
  p_user_id uuid,
  p_kind text,
  p_occurred_on date,
  p_grams text,
  p_price_per_gram text,
  p_total_paid text
)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('starting', 'buy', 'sell', 'price') THEN
    RAISE EXCEPTION 'an unknown gold entry kind' USING ERRCODE = '22023';
  END IF;
  IF p_occurred_on IS NULL THEN
    RAISE EXCEPTION 'a gold entry date is required' USING ERRCODE = '22023';
  END IF;
  IF p_occurred_on > private.owner_local_date(p_user_id) THEN
    RAISE EXCEPTION 'a gold entry cannot be dated after today' USING ERRCODE = '22023';
  END IF;

  IF p_kind = 'price' THEN
    IF p_grams IS NOT NULL OR p_total_paid IS NOT NULL THEN
      RAISE EXCEPTION 'a price update has only a price per gram' USING ERRCODE = '22023';
    END IF;
    IF p_price_per_gram IS NULL OR p_price_per_gram !~ '^[0-9]+$' OR p_price_per_gram::numeric <= 0 THEN
      RAISE EXCEPTION 'the price per gram must be a positive whole yen amount' USING ERRCODE = '22023';
    END IF;
    RETURN;
  END IF;

  IF p_price_per_gram IS NOT NULL THEN
    RAISE EXCEPTION 'only a price update has a price per gram' USING ERRCODE = '22023';
  END IF;
  IF p_grams IS NULL OR p_grams !~ '^[0-9]+(\.[0-9]+)?$' THEN
    RAISE EXCEPTION 'grams must be a decimal number' USING ERRCODE = '22023';
  END IF;
  IF p_grams::numeric <= 0 OR p_grams::numeric <> round(p_grams::numeric, 3) THEN
    RAISE EXCEPTION 'grams must be positive, with at most three decimal places' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'sell' AND p_total_paid IS NOT NULL THEN
    RAISE EXCEPTION 'a sell has no total paid' USING ERRCODE = '22023';
  END IF;
  IF p_total_paid IS NOT NULL AND p_total_paid !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'the total paid must be a whole yen amount' USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE FUNCTION public.record_gold_entry(
  p_account_id uuid,
  p_kind text,
  p_occurred_on date,
  p_grams text DEFAULT NULL,
  p_price_per_gram text DEFAULT NULL,
  p_total_paid text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account public.accounts%ROWTYPE;
  v_entry_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT account.* INTO v_account
  FROM public.accounts AS account
  WHERE account.user_id = v_user_id AND account.id = p_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'gold account not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_account.account_kind <> 'gold' THEN
    RAISE EXCEPTION 'gold entries apply only to gold accounts' USING ERRCODE = '22023';
  END IF;
  IF v_account.status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  PERFORM private.assert_gold_entry_input(v_user_id, p_kind, p_occurred_on, p_grams, p_price_per_gram, p_total_paid);

  IF p_kind = 'starting' AND EXISTS (
    SELECT 1 FROM public.gold_entries AS entry
    WHERE entry.user_id = v_user_id AND entry.account_id = p_account_id AND entry.kind = 'starting'
  ) THEN
    RAISE EXCEPTION 'this gold account already has a starting holding' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'price' AND EXISTS (
    SELECT 1 FROM public.gold_entries AS entry
    WHERE entry.user_id = v_user_id AND entry.account_id = p_account_id
      AND entry.kind = 'price' AND entry.occurred_on = p_occurred_on
  ) THEN
    RAISE EXCEPTION 'a price update already exists for that date; edit it instead' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.gold_entries (user_id, account_id, kind, occurred_on, grams, price_per_gram, total_paid)
  VALUES (
    v_user_id,
    p_account_id,
    p_kind,
    p_occurred_on,
    CASE WHEN p_kind = 'price' THEN NULL ELSE p_grams::numeric END,
    CASE WHEN p_kind = 'price' THEN p_price_per_gram::numeric ELSE NULL END,
    CASE WHEN p_kind = 'price' THEN NULL ELSE p_total_paid::numeric END
  )
  RETURNING id INTO v_entry_id;
  RETURN v_entry_id;
END;
$$;

-- The kind and the account stay as they were; the date, grams, price and total paid may change. A blank total paid
-- clears it. The oversell check then re-reads the whole account.
CREATE FUNCTION public.update_gold_entry(
  p_entry_id uuid,
  p_occurred_on date,
  p_grams text DEFAULT NULL,
  p_price_per_gram text DEFAULT NULL,
  p_total_paid text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_entry public.gold_entries%ROWTYPE;
  v_account public.accounts%ROWTYPE;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT entry.* INTO v_entry
  FROM public.gold_entries AS entry
  WHERE entry.user_id = v_user_id AND entry.id = p_entry_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'gold entry not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT account.* INTO v_account
  FROM public.accounts AS account
  WHERE account.user_id = v_user_id AND account.id = v_entry.account_id
  FOR UPDATE;
  IF v_account.status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  PERFORM private.assert_gold_entry_input(v_user_id, v_entry.kind, p_occurred_on, p_grams, p_price_per_gram, p_total_paid);

  IF v_entry.kind = 'price' AND EXISTS (
    SELECT 1 FROM public.gold_entries AS entry
    WHERE entry.user_id = v_user_id AND entry.account_id = v_entry.account_id
      AND entry.kind = 'price' AND entry.occurred_on = p_occurred_on AND entry.id <> p_entry_id
  ) THEN
    RAISE EXCEPTION 'a price update already exists for that date; edit it instead' USING ERRCODE = '22023';
  END IF;

  UPDATE public.gold_entries
  SET occurred_on = p_occurred_on,
      grams = CASE WHEN v_entry.kind = 'price' THEN NULL ELSE p_grams::numeric END,
      price_per_gram = CASE WHEN v_entry.kind = 'price' THEN p_price_per_gram::numeric ELSE NULL END,
      total_paid = CASE WHEN v_entry.kind = 'price' OR v_entry.kind = 'sell' THEN NULL ELSE p_total_paid::numeric END
  WHERE user_id = v_user_id AND id = p_entry_id;
  RETURN p_entry_id;
END;
$$;

CREATE FUNCTION public.delete_gold_entry(p_entry_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_account_status public.account_status;
BEGIN
  IF v_user_id IS NULL OR NOT private.is_faylo_owner() THEN
    RAISE EXCEPTION 'database owner authorization required' USING ERRCODE = '42501';
  END IF;
  SELECT account.status INTO v_account_status
  FROM public.gold_entries AS entry
  JOIN public.accounts AS account
    ON account.user_id = entry.user_id AND account.id = entry.account_id
  WHERE entry.user_id = v_user_id AND entry.id = p_entry_id
  FOR UPDATE OF account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'gold entry not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_account_status <> 'active' THEN
    RAISE EXCEPTION 'archived accounts are read-only' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.gold_entries
  WHERE user_id = v_user_id AND id = p_entry_id;
END;
$$;

ALTER TABLE public.gold_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gold_entries FORCE ROW LEVEL SECURITY;

CREATE POLICY gold_entries_owner_only ON public.gold_entries
  FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT private.is_faylo_owner()));

REVOKE ALL ON TABLE public.gold_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.gold_entries TO authenticated;

REVOKE ALL ON FUNCTION private.guard_gold_entry() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.assert_gold_holdings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.assert_gold_entry_input(uuid, text, date, text, text, text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.record_gold_entry(uuid, text, date, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.update_gold_entry(uuid, date, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_gold_entry(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_gold_entry(uuid, text, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_gold_entry(uuid, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_gold_entry(uuid) TO authenticated;

COMMIT;
