"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { CategoryIcon } from "@/components/categories/category-icon";
import type { CategoryIconKey } from "@/lib/categories/icons";
import type { CategoryTint } from "@/lib/categories/tints";

// The icon and colour the owner has picked in a settings form but not saved (#200 B3). The drawer's header tile shows
// them, as the mockup does. The preview belongs to one drawer URL: a change of URL (a save, Cancel, close or another
// category) drops it, so the header shows the saved look again.
export type DrawerPreview = { icon?: CategoryIconKey; tint?: CategoryTint };

type Store = { key: string; value: DrawerPreview };

const DrawerPreviewContext = createContext<{ preview: DrawerPreview; setPreview: (patch: DrawerPreview) => void } | null>(null);

export function DrawerPreviewProvider({ queryKey, children }: { queryKey: string; children: ReactNode }) {
  const [store, setStore] = useState<Store>({ key: queryKey, value: {} });
  const preview = store.key === queryKey ? store.value : {};
  function setPreview(patch: DrawerPreview) {
    setStore((current) => ({ key: queryKey, value: { ...(current.key === queryKey ? current.value : {}), ...patch } }));
  }
  return <DrawerPreviewContext.Provider value={{ preview, setPreview }}>{children}</DrawerPreviewContext.Provider>;
}

// Null outside a drawer (the add form), where nothing previews.
export function useDrawerPreview() {
  return useContext(DrawerPreviewContext);
}

// The header tile of a selected category: the saved look, or the preview while a settings form has an unsaved pick.
export function DrawerLeadingTile({ kind, icon, tint }: { kind: string; icon: CategoryIconKey; tint: CategoryTint }) {
  const context = useDrawerPreview();
  const shownIcon = context?.preview.icon ?? icon;
  const shownTint = context?.preview.tint ?? tint;
  return (
    <span className="cat-tile cat-tile-lg" data-kind={kind} data-tint={shownTint}>
      <CategoryIcon className="cat-tile-icon" icon={shownIcon} />
    </span>
  );
}
