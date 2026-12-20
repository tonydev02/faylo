// Pure rules for the Settings draft guard (#101 review): whether a form differs from its saved values, and which
// discard prompt names the form that is dirty. No DOM or React here.
export type DraftValue = { name: string; index: number; value: string | string[]; checked?: boolean };

function sameValue(a: string | string[], b: string | string[]): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, position) => item === b[position]);
  }
  return a === b;
}

// True when every control holds the value it had when the form was saved.
export function draftsMatch(current: readonly DraftValue[], saved: readonly DraftValue[]): boolean {
  return current.length === saved.length && current.every((value, position) => {
    const other = saved[position];
    return other !== undefined
      && value.name === other.name
      && value.index === other.index
      && value.checked === other.checked
      && sameValue(value.value, other.value);
  });
}

const GENERIC_DISCARD_MESSAGE = "Discard your unsaved changes and continue?";

// Names the form when exactly one draft is dirty; several dirty drafts get the generic prompt.
export function discardMessageFor(draftKeys: readonly string[]): string {
  if (draftKeys.length !== 1) return GENERIC_DISCARD_MESSAGE;
  const [key] = draftKeys;
  if (key.startsWith("reporting-period")) return "Discard your unsaved reporting period change and continue?";
  if (key === "create" || key.startsWith("rename:") || key.startsWith("archive:")) return "Discard your unsaved payment-method changes and continue?";
  return GENERIC_DISCARD_MESSAGE;
}
