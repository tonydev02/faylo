import { createElement, type ReactElement } from "react";
import { CATEGORY_ICON_NODES } from "./icon-nodes.ts";
import type { CategoryIconKey } from "./icons.ts";

// #199: the icon of a category as one SVG element. Every key renders its drawing from CATEGORY_ICON_NODES, with the same
// 24-unit viewBox, 1.8 stroke and round caps as the approved mockup (its .i class). The glyph is decorative: the caller
// labels the control, so the svg is always aria-hidden.
export function categoryIconElement(icon: CategoryIconKey, className: string): ReactElement {
  const children = CATEGORY_ICON_NODES[icon].map(([tag, attrs], index) => createElement(tag, { key: index, ...attrs }));
  return createElement(
    "svg",
    {
      "aria-hidden": "true",
      className,
      "data-icon": icon,
      fill: "none",
      focusable: "false",
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      strokeWidth: "1.8",
      viewBox: "0 0 24 24",
    },
    ...children,
  );
}
