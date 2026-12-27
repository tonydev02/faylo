"use client";

import type { KeyboardEvent } from "react";
import { CATEGORY_TINT_SWATCHES, type CategoryTint } from "@/lib/categories/tints";

// The ten colours as one radio group (#199), shared by the category and the account pickers (#233). The selected swatch
// carries a check mark and a ring, not only its colour. Arrow keys move the selection. The parent owns the value.
export function ColourSwatches({ labelId, selected, onSelect }: {
  labelId: string;
  selected: CategoryTint;
  onSelect: (tint: CategoryTint) => void;
}) {
  // Choosing announces the change to the form the way a field edit does (the draft guard, as the icon picker does).
  function select(tint: CategoryTint, element: HTMLElement) {
    onSelect(tint);
    element.closest("form")?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function moveSelection(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    const step = keys[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const at = CATEGORY_TINT_SWATCHES.findIndex((swatch) => swatch.tint === selected);
    const next = CATEGORY_TINT_SWATCHES[(at + step + CATEGORY_TINT_SWATCHES.length) % CATEGORY_TINT_SWATCHES.length];
    select(next.tint, event.currentTarget);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-swatch="${next.tint}"]`)?.focus();
  }

  return (
    <div aria-labelledby={labelId} className="colour-swatches" onKeyDown={moveSelection} role="radiogroup">
      {CATEGORY_TINT_SWATCHES.map((swatch) => {
        const isSelected = selected === swatch.tint;
        return (
          <button
            aria-checked={isSelected}
            aria-label={swatch.label}
            className="colour-swatch"
            data-swatch={swatch.tint}
            key={swatch.tint}
            onClick={(event) => select(swatch.tint, event.currentTarget)}
            role="radio"
            tabIndex={isSelected ? 0 : -1}
            type="button"
          >
            <span className="colour-dot" data-tint={swatch.tint}>
              {isSelected && (
                <svg aria-hidden="true" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" viewBox="0 0 24 24">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
