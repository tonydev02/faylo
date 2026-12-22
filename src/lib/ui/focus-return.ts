// Chooses where focus goes when a drawer closes. Safari does not focus a button on click, so when nothing is
// focused (the body), the control that was last pressed is used. A target that has left the page is skipped.
export type FocusTarget = { isConnected: boolean };

export function pickFocusReturnTarget<T extends FocusTarget>(active: T | null, body: T | null, lastPressed: T | null): T | null {
  const candidate = active !== null && active !== body ? active : lastPressed;
  if (candidate === null || candidate === body || !candidate.isConnected) return null;
  return candidate;
}
