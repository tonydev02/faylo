"use client";

import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { colourDisplay, type ColourChoice } from "@/lib/categories/colour-choice";
import { CATEGORY_TINT_SWATCHES, type CategoryTint } from "@/lib/categories/tints";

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

  function pick(tint: CategoryTint, event: MouseEvent<HTMLButtonElement>) {
    setChoice({ mode: "tint", tint });
    onPick?.(tint);
    announce(event);
  }

  // The two options are one radio group: an arrow key selects and focuses the other one.
  function chooseOtherOption(event: KeyboardEvent<HTMLDivElement>) {
    if (!ARROW_KEYS.has(event.key)) return;
    event.preventDefault();
    const other = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((option) => option !== event.target);
    other?.focus();
    other?.click();
  }

  function moveSelection(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    const step = keys[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const at = CATEGORY_TINT_SWATCHES.findIndex((swatch) => swatch.tint === display.selected);
    const next = CATEGORY_TINT_SWATCHES[(at + step + CATEGORY_TINT_SWATCHES.length) % CATEGORY_TINT_SWATCHES.length];
    setChoice({ mode: "tint", tint: next.tint });
    onPick?.(next.tint);
    announce(event);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-swatch="${next.tint}"]`)?.focus();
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
        <div aria-labelledby={labelId} className="colour-swatches" onKeyDown={moveSelection} role="radiogroup">
          {CATEGORY_TINT_SWATCHES.map((swatch) => {
            const selected = display.selected === swatch.tint;
            return (
              <button
                aria-checked={selected}
                aria-label={swatch.label}
                className="colour-swatch"
                data-swatch={swatch.tint}
                key={swatch.tint}
                onClick={(event) => pick(swatch.tint, event)}
                role="radio"
                tabIndex={selected ? 0 : -1}
                type="button"
              >
                <span className="colour-dot" data-tint={swatch.tint}>
                  {selected && (
                    <svg aria-hidden="true" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" viewBox="0 0 24 24">
                      <path d="M20 6L9 17l-5-5" />
                    </svg>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {display.submitted !== null && <input name="tint" type="hidden" value={display.submitted} />}
    </div>
  );
}
