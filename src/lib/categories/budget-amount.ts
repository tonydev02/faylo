// The budget form's amount (#152). The input shows thousands separators as the mockup does; the value it submits is the
// whole-yen digits that the budget actions accept. Anything that is not a whole yen is returned unchanged, so the
// server refuses it instead of the form guessing a different amount.

// The digits the form submits: grouping separators, spaces and the yen sign are dropped; leading zeros are dropped.
export function submittedBudgetInput(text: string): string {
  const stripped = text.replace(/[,\s¥]/g, "");
  return /^\d+$/.test(stripped) ? stripped.replace(/^0+(?=\d)/, "") : stripped;
}

// The text the input shows: whole yen with thousands separators, otherwise the text as typed.
export function formatBudgetInput(text: string): string {
  const submitted = submittedBudgetInput(text);
  return /^\d+$/.test(submitted) ? submitted.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : text;
}
