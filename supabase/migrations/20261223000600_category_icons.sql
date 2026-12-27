BEGIN;

-- Issue #129: category icons. A category's saved icon is one key of the icon set (src/lib/categories/icons.ts). NULL
-- means no icon is saved, and the app picks one from the category's current name. Existing categories stay NULL, so
-- they need no backfill. The owner-only RLS policy on categories already covers the column; only the column grants
-- for insert and update are added, because the client role receives column-level privileges.

ALTER TABLE public.categories
  ADD COLUMN icon text,
  ADD CONSTRAINT categories_icon_known CHECK (
    icon IS NULL OR icon IN (
      'fork', 'cup', 'basket', 'gamepad', 'heart', 'train', 'bolt', 'bag', 'card', 'house',
      'pulse', 'gift', 'dumbbell', 'wallet', 'laptop', 'percent', 'refund', 'briefcase', 'tag'
    )
  );

GRANT INSERT (icon) ON public.categories TO authenticated;
GRANT UPDATE (icon) ON public.categories TO authenticated;

COMMIT;
