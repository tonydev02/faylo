"use client";

import { useState, type KeyboardEvent } from "react";
import { ColourSwatches } from "@/components/categories/colour-swatches";
import { colourDisplay, type ColourChoice } from "@/lib/categories/colour-choice";
import { type CategoryTint } from "@/lib/categories/tints";

const ARROW_KEYS = new Set(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]);

// The colour of a category (#199, mockup colour-picker). The swatches are the ten tints, one selected at a time: the
// selected swatch carries a check mark and a ring, not only its colour. A subcategory also has "Same as <parent>" (the
// default) or "Choose a colour". The hidden field follows colourDisplay: absent until the owner touches the colour or one is stored.
export function CategoryColourPicker({
  labelId,
  fixedTint,
  storedTint,
  parent = null,
  onPick,
}: {
  labelId: string;
  // Tells the drawer's header tile which colour the owner picked (#200 B3).
  onPick?: (tint: CategoryTint) => void;
  // The colour the icon has when no colour is chosen (categoryIconTint of the shown icon).
  fixedTint: CategoryTint;
  storedTint: CategoryTint | null;
  parent?: { name: string; tint: CategoryTint } | null;
}) {
  const [choice, setChoice] = useState<ColourChoice>(null);
  const display = colourDisplay({ choice, storedTint, fixedTint, parentTint: parent?.tint ?? null });

  // Choosing announces the change to the form the way a field edit does (the draft guard, as the icon picker does).
  function announce(event: { currentTarget: HTMLElement }) {
    event.currentTarget.closest("form")?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // The two options are one radio group: an arrow key selects and focuses the other one.
  function chooseOtherOption(event: KeyboardEvent<HTMLDivElement>) {
    if (!ARROW_KEYS.has(event.key)) return;
    event.preventDefault();
    const other = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((option) => option !== event.target);
    other?.focus();
    other?.click();
  }

  return (
    <div className="colour-picker">
      <p className="cat-field-label" id={labelId}>Colour</p>
      {parent && (
        <div aria-labelledby={labelId} className="seg colour-mode" onKeyDown={chooseOtherOption} role="radiogroup">
          <button
            aria-checked={display.mode === "same"}
            className="colour-mode-option"
            onClick={(event) => { setChoice({ mode: "same" }); onPick?.(parent.tint); announce(event); }}
            role="radio"
            tabIndex={display.mode === "same" ? 0 : -1}
            type="button"
          >
            Same as {parent.name}
          </button>
          <button
            aria-checked={display.mode === "choose"}
            className="colour-mode-option"
            onClick={(event) => { setChoice({ mode: "tint", tint: parent.tint }); onPick?.(parent.tint); announce(event); }}
            role="radio"
            tabIndex={display.mode === "choose" ? 0 : -1}
            type="button"
          >
            Choose a colour
          </button>
        </div>
      )}
      {display.mode === "choose" && (
        <ColourSwatches
          labelId={labelId}
          onSelect={(tint) => { setChoice({ mode: "tint", tint }); onPick?.(tint); }}
          selected={display.selected}
        />
      )}
      {display.submitted !== null && <input name="tint" type="hidden" value={display.submitted} />}
    </div>
  );
}
