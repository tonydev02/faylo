import { removeGroupingSeparators } from "../amount-input.ts";

// The budget form's amount (#152). The input shows thousands separators as the mockup does; the value it submits is the
// whole-yen digits that the budget actions accept. Anything that is not a whole yen is returned unchanged, so the
// server refuses it instead of the form guessing a different amount.

// The digits the form submits: spaces and the yen sign are dropped, and grouping commas only when they are correctly
// grouped (#195, P-003). Leading zeros are dropped. Anything else is returned as typed, so the server refuses it.
export function submittedBudgetInput(text: string): string {
  const stripped = removeGroupingSeparators(text.replace(/[\s¥]/g, ""));
  return /^\d+$/.test(stripped) ? stripped.replace(/^0+(?=\d)/, "") : stripped;
}

// The text the input shows: whole yen with thousands separators, otherwise the text as typed.
export function formatBudgetInput(text: string): string {
  const submitted = submittedBudgetInput(text);
  return /^\d+$/.test(submitted) ? submitted.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : text;
}

const GROUPED_YEN = /^[1-9]\d{0,2}(?:,\d{3})+$/;

// The input's next text while the owner edits it. The form inserts the grouping commas itself, so typing one digit into
// "1,200", or deleting from it, passes through "1,2000" or "1,20": those commas are the form's own and are regrouped.
// Any other change (a typed comma, pasted text) goes to the strict rule, so "1,5" stays as typed and is refused (#195, P-003).
export function nextBudgetInput(previous: string, next: string, digitTyped = false): string {
  if (GROUPED_YEN.test(previous)) {
    const shortest = Math.min(previous.length, next.length);
    let start = 0;
    while (start < shortest && previous[start] === next[start]) start += 1;
    let end = 0;
    while (end < shortest - start && previous[previous.length - 1 - end] === next[next.length - 1 - end]) end += 1;
    const inserted = next.slice(start, next.length - end);
    const oneDigitTyped = /^\d$/.test(inserted) && next.length === previous.length + 1;
    const onlyDeleted = inserted === "" && next.length < previous.length;
    // digitTyped (#219): the form saw one digit typed, perhaps over a selection, so the commas left are still the form's own.
    const digitOverSelection = digitTyped && /^[\d,]*$/.test(next);
    if (oneDigitTyped || onlyDeleted || digitOverSelection) return formatBudgetInput(next.replaceAll(",", ""));
  }
  return formatBudgetInput(next);
}

// Where the caret goes after the input is regrouped: after the same number of digits as before the edit, so typing or
// deleting in the middle of a grouped number keeps the caret at the owner's place (#195, P-003).
export function caretAfterDigits(text: string, digits: number): number {
  let seen = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (seen === digits) return index;
    if (/\d/.test(text[index])) seen += 1;
  }
  return text.length;
}
