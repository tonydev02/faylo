// The heading element that wraps a Disclosure toggle. Levels outside 2 to 6 are clamped so the outline stays valid.
export type DisclosureHeadingTag = "h2" | "h3" | "h4" | "h5" | "h6";

export function disclosureHeadingTag(level: number): DisclosureHeadingTag {
  const clamped = Math.min(6, Math.max(2, Math.round(level)));
  return `h${clamped}` as DisclosureHeadingTag;
}
