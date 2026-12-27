// The three labels for a foreign amount that has no JPY reference yet (#195, P-029). Every surface that shows one of
// these states imports them, so the wording and the amber colour are the same on Dashboard, Transactions and Accounts.
// Rate missing: a lookup is possible. Rate pending: the economic date is in the future. No rate available: the provider has none.
export const RATE_MISSING = "Rate missing";
export const RATE_PENDING = "Rate pending";
export const NO_RATE_AVAILABLE = "No rate available";
