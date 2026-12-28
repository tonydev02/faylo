// True for a popover that the browser opened itself, before React had attached its handlers (#215, #241).
export function isNativelyOpen<T extends HTMLElement>(element: T | null): element is T {
  return element !== null && typeof element.hidePopover === "function" && element.matches(":popover-open");
}
