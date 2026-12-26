// "Transport’s", "Food & Drinks’": the approved refusal wording uses the bare apostrophe after a final s.
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}’` : `${name}’s`;
}
