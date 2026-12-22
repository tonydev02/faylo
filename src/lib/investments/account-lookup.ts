// Pure lookup for the investment valuation and invested-so-far actions (#110 review item 12). Only an investment account is
// found here: a gold account id is refused, because gold has its own guard in the gold actions.
export function findInvestmentState<T extends { accountId: string; accountKind: string }>(states: readonly T[], accountId: string): T | null {
  return states.find((state) => state.accountId === accountId && state.accountKind === "investment") ?? null;
}
