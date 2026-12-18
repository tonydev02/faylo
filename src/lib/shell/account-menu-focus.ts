// Decides whether a focus-out should close the avatar menu. A focus-out with no target is kept open:
// Safari does not focus buttons on click, so a click on a menu item reports no target. Outside pointer
// clicks and Escape are handled separately.
export function shouldCloseAccountMenuOnFocusOut(relatedTarget: Node | null, containsNode: (node: Node) => boolean): boolean {
  if (relatedTarget === null) return false;
  return !containsNode(relatedTarget);
}
