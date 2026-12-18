// Per-device Dashboard amount visibility (R1.2, #68). The server reads this cookie so the first paint already shows
// amounts hidden. This is a privacy screen against shoulder-surfing, not confidentiality: values may still be
// present in the RSC page data. The client sets the cookie when the eye toggle changes.
export const AMOUNT_VISIBILITY_COOKIE = "faylo_hide_amounts";
const HIDDEN_VALUE = "1";
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function amountsHiddenFromCookie(value: string | undefined): boolean {
  return value === HIDDEN_VALUE;
}

export function amountVisibilityCookie(hidden: boolean, secure: boolean): string {
  return [
    `${AMOUNT_VISIBILITY_COOKIE}=${hidden ? HIDDEN_VALUE : "0"}`,
    "Path=/",
    `Max-Age=${ONE_YEAR_SECONDS}`,
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}
