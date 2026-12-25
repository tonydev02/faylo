"use client";

import { useState, type MouseEvent } from "react";
import { CATEGORY_ICON_LABELS, CategoryIcon, isDrawnCategoryIcon } from "@/components/categories/category-icon";
import { CATEGORY_ICON_KEYS, defaultCategoryIcon, type CategoryIconKey } from "@/lib/categories/icons";

// The icon picker of Add category and Category settings (#129). Until the owner picks an icon, the highlighted icon is
// the default for the current name, so it follows what is typed. The hidden field submits only an explicit pick; an
// empty value means "no icon saved", and the app derives one from the name when it renders.
export function CategoryIconPicker({
  name,
  initialIcon,
  labelId,
}: {
  name: string;
  initialIcon: CategoryIconKey | null;
  labelId: string;
}) {
  const [chosen, setChosen] = useState<CategoryIconKey | null>(initialIcon);
  const shown = chosen ?? defaultCategoryIcon(name);

  // Clicking a picker button fires no input event, so the form's draft guard would miss the change. Announce it to the
  // form the way a field edit does.
  function handlePick(icon: CategoryIconKey, event: MouseEvent<HTMLButtonElement>) {
    setChosen(icon);
    event.currentTarget.form?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  return (
    <>
      <p className="cat-field-label" id={labelId}>Icon</p>
      <div aria-labelledby={labelId} className="cat-icon-grid" role="group">
        {CATEGORY_ICON_KEYS.filter(isDrawnCategoryIcon).map((icon) => (
          <button
            aria-label={CATEGORY_ICON_LABELS[icon] ?? icon}
            aria-pressed={shown === icon}
            className="cat-icon-choice"
            data-icon-pick={icon}
            key={icon}
            onClick={(event) => handlePick(icon, event)}
            type="button"
          >
            <CategoryIcon icon={icon} />
          </button>
        ))}
      </div>
      <input name="icon" type="hidden" value={chosen ?? ""} />
    </>
  );
}
