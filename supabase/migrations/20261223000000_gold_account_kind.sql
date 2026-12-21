-- Issue #110: the gold account type. Added in its own migration: PostgreSQL cannot use a new enum value in the same
-- transaction that adds it, and the next migration (gold_entries) relies on it.
ALTER TYPE public.account_kind ADD VALUE IF NOT EXISTS 'gold';
