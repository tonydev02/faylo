import { createElement, type ReactElement } from "react";
import type { IconNode } from "../categories/icon-nodes.ts";
import { categoryIconElement } from "../categories/icon-render.ts";
import { accountTile, type AccountTileSource, type AutomaticTileIcon } from "./tile.ts";

// Faylo's own drawings for the automatic tiles (#135). They are not in the icon set and cannot be picked.
const AUTOMATIC_NODES: Readonly<Record<AutomaticTileIcon, readonly IconNode[]>> = {
  bank: [["path", { d: "M3 10l9-6 9 6" }], ["path", { d: "M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" }]],
  cash: [["rect", { height: "11", rx: "2", width: "19", x: "2.5", y: "6.5" }], ["circle", { cx: "12", cy: "12", r: "2.5" }]],
  investment: [["path", { d: "M3 17l6-6 4 4 8-8" }], ["path", { d: "M15 7h6v6" }]],
  gold: [["path", { d: "M6 9l3-5h6l3 5-3 3H9z" }], ["path", { d: "M3 15l3 5h12l3-5-3-3H6z" }]],
  globe: [["circle", { cx: "12", cy: "12", r: "9" }], ["path", { d: "M3 12h18M12 3c2.5 2.7 3.5 5.7 3.5 9s-1 6.3-3.5 9c-2.5-2.7-3.5-5.7-3.5-9S9.5 5.7 12 3z" }]],
  archive: [["rect", { height: "5", rx: "1", width: "18", x: "3", y: "4" }], ["path", { d: "M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" }]],
};

function automaticIconElement(key: AutomaticTileIcon): ReactElement {
  return createElement(
    "svg",
    {
      className: "size-5",
      fill: "none",
      focusable: "false",
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      strokeWidth: 1.8,
      viewBox: "0 0 24 24",
    },
    ...AUTOMATIC_NODES[key].map(([tag, attrs], index) => createElement(tag, { key: index, ...attrs })),
  );
}

// The tile of an account: decorative, because the name beside it says which account it is.
export function accountTileElement(account: AccountTileSource): ReactElement {
  const tile = accountTile(account);
  return createElement(
    "span",
    { "aria-hidden": "true", className: "account-tile", "data-tint": tile.tint },
    tile.icon.source === "chosen" ? categoryIconElement(tile.icon.key, "size-5") : automaticIconElement(tile.icon.key),
  );
}
