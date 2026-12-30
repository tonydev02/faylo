// Pure rules for the draft guards (#154): whether a form differs from its saved values, and which discard prompt names
// the dirty draft. No DOM or React here.
// The prompt before a draft is discarded (every drawer and settings form uses this wording).
export const DISCARD_MESSAGE = "Discard your unsaved changes and continue?";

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

// The prompt's ending: "continue" for navigation and sign out, "close Settings" for the dialog's own close (#166).
export type DiscardAction = "continue" | "close";

function discardMessage(subject: string, action: DiscardAction): string {
  return `Discard your unsaved ${subject} ${action === "close" ? "and close Settings?" : "and continue?"}`;
}

// Names the draft when exactly one draft is dirty; several dirty drafts get the generic prompt.
export function discardMessageFor(draftKeys: readonly string[], action: DiscardAction = "continue"): string {
  if (draftKeys.length !== 1) return discardMessage("changes", action);
  const [key] = draftKeys;
  if (key.startsWith("reporting-period")) return discardMessage("reporting period change", action);
  if (key === "create" || key.startsWith("rename:") || key.startsWith("archive:")) return discardMessage("payment-method changes", action);
  return discardMessage("changes", action);
}

// The unsaved drafts found by several checks, each named once (#206).
export function mergeDraftKeys(...lists: readonly (readonly string[])[]): string[] {
  return Array.from(new Set(lists.flat()));
}

// The drafts a finished save ends: its own, or both of a payment method's when the method was deleted (#289).
export function draftKeysEndedBy(savedKey: string): string[] {
  if (!savedKey.startsWith("delete:")) return [savedKey];
  const methodId = savedKey.slice("delete:".length);
  return [`rename:${methodId}`, `archive:${methodId}`];
}
