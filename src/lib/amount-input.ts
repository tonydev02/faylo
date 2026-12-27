// Thousands separators in typed amounts (#195, P-003). Pure: no I/O and no imports.
// Only correctly grouped text in western three-digit groups ("1,200", "1,200.50", "12,345,678") loses its commas.
// Anything else is returned unchanged, so the field's own validator refuses it. Nothing is guessed: "1,5" (a comma
// decimal), "1,20", "12,34,567" and "1,2,3.4.5" stay as typed.

const GROUPED_UNSIGNED = /^([1-9][0-9]{0,2}(?:,[0-9]{3})+)(\.[0-9]+)?$/;
const GROUPED_SIGNED = /^([+-]?)([1-9][0-9]{0,2}(?:,[0-9]{3})+)(\.[0-9]+)?$/;

export function removeGroupingSeparators(text: string, options: { signed?: boolean } = {}): string {
  if (options.signed) {
    const match = GROUPED_SIGNED.exec(text);
    if (!match) return text;
    return `${match[1]}${match[2].replaceAll(",", "")}${match[3] ?? ""}`;
  }
  const match = GROUPED_UNSIGNED.exec(text);
  if (!match) return text;
  return `${match[1].replaceAll(",", "")}${match[2] ?? ""}`;
}
