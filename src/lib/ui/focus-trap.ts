// Pure decisions for a modal's Tab trap. The Drawer component reads the focusable elements and calls these.
// Returns the index to focus, or null when the browser's own Tab order is correct.
export function nextTrappedFocusIndex(count: number, activeIndex: number, backwards: boolean): number | null {
  if (count <= 0) return null;
  // Focus outside the dialog (or on something that is not focusable inside it) is pulled back in.
  if (activeIndex < 0) return backwards ? count - 1 : 0;
  if (backwards && activeIndex === 0) return count - 1;
  if (!backwards && activeIndex === count - 1) return 0;
  return null;
}

export type ClientRectLike = { left: number; top: number; right: number; bottom: number };

// A pointer event outside the dialog's box is a click on the scrim.
export function isPointOutsideRect(rect: ClientRectLike, x: number, y: number): boolean {
  return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom;
}
