export const ACCOUNT_KINDS = ["bank", "cash", "investment", "gold"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

// Gold accounts are valued from grams and a price per gram (#110), so they join Estimated net worth like an investment.
export const VALUED_ACCOUNT_KINDS = ["investment", "gold"] as const;
export function isValuedAccountKind(kind: AccountKind): kind is "investment" | "gold" {
  return kind === "investment" || kind === "gold";
}
