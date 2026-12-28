// Upper limits of what the owner can enter (#246, owner decision D3 of 2026-12-28). Pure: no I/O and no imports.
export const MAX_MERCHANT_LENGTH = 200;
export const MAX_NOTE_LENGTH = 4000;
export const MAX_NAME_LENGTH = 120;
export const MAX_REASON_LENGTH = 500;
export const MAX_AMOUNT_WHOLE_DIGITS = 18;

export const NAME_TOO_LONG = "Keep the name to 120 characters or fewer.";
export const AMOUNT_TOO_LARGE = "This amount is too large. Enter a smaller amount.";

// A form sends each line break as CR LF, but the field's maxLength counts it as one character.
export function longerThan(value: string, limit: number): boolean {
  return value.replaceAll("\r\n", "\n").length > limit;
}

// value is an amount that already has the right shape: an optional sign, digits, and an optional fraction.
export function amountTooLarge(value: string): boolean {
  return (value.replace(/^[+-]/, "").split(".", 1)[0] ?? "").length > MAX_AMOUNT_WHOLE_DIGITS;
}
