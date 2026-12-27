import type { CategoryTint } from "./tints.ts";

// #199: what a colour picker shows and what its form submits. The form's tint field is absent until the owner touches the
// colour or the category already stores one, so a form that never touches the colour writes no tint at all (the column
// is then not part of the request, which keeps existing edits working on a database without the tint column).
//
// A subcategory's picker has "Same as <parent>" (the default, stored as no tint) or "Choose a colour". A top-level
// category has only the swatches: until one is chosen, the swatch of its icon's fixed colour is the one shown.

export type ColourChoice = { mode: "same" } | { mode: "tint"; tint: CategoryTint } | null;

export type ColourDisplay = {
  // "same" only for a parent's subcategory; otherwise the swatch shown as selected.
  mode: "same" | "choose";
  selected: CategoryTint;
  // The tint field the form submits: absent (untouched), "" (same as the parent, stored as NULL) or a colour.
  submitted: CategoryTint | "" | null;
};

export function colourDisplay({
  choice,
  storedTint,
  fixedTint,
  parentTint,
}: {
  choice: ColourChoice;
  storedTint: CategoryTint | null;
  fixedTint: CategoryTint;
  parentTint: CategoryTint | null;
}): ColourDisplay {
  const untouched = choice === null && storedTint === null;
  if (parentTint !== null) {
    const same = choice === null ? storedTint === null : choice.mode === "same";
    const selected = same ? parentTint : choice?.mode === "tint" ? choice.tint : (storedTint ?? parentTint);
    return { mode: same ? "same" : "choose", selected, submitted: untouched ? null : same ? "" : selected };
  }
  const selected = choice?.mode === "tint" ? choice.tint : (storedTint ?? fixedTint);
  return { mode: "choose", selected, submitted: untouched ? null : selected };
}
