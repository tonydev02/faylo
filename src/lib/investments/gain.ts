import { addMoney, subtractMoney } from "../money.ts";
import { percentOf } from "../percent.ts";

// Pure gain and loss rules for investment accounts (#109). Amounts are exact decimal strings in the account currency;
// dates are owner-local YYYY-MM-DD strings and instants are ISO strings. Gain is shown in JPY only.

// One account entry on a transaction, as read for the cost. Only the fields the cost rule uses.
export type CostEntry = {
  amount: string;
  transactionKind: string;
  status: string;
  occurredOn: string;
  occurredAt: string;
};

export type AccountCostInput = {
  currencyCode: string;
  investedSoFar: string | null;
  investedSoFarOn: string | null;
};

export type GainAmount = { amount: string; percent: string };

export type AccountGain = {
  // Null when invested so far is unknown.
  cost: string | null;
  // Null whenever the gain must not be shown: no value, unknown or non-positive cost, or a currency other than JPY.
  gain: GainAmount | null;
  // True when the only thing missing for a gain is the invested-so-far amount (JPY account with a value).
  needsInvestedSoFar: boolean;
};

// Cost = invested so far + posted transfers after its date, up to the as-of instant. A transfer dated on the invested
// date is already inside the invested amount, so it is not counted again. Entries are signed: in positive, out negative.
export function investmentCost(account: AccountCostInput, entries: readonly CostEntry[], asOf: string): string | null {
  if (account.investedSoFar === null || account.investedSoFarOn === null) return null;
  const asOfMs = Date.parse(asOf);
  let cost = account.investedSoFar;
  for (const entry of entries) {
    const counts = entry.status === "posted"
      && entry.transactionKind === "transfer"
      && entry.occurredOn > account.investedSoFarOn
      && Date.parse(entry.occurredAt) <= asOfMs;
    if (counts) cost = addMoney(cost, entry.amount, account.currencyCode);
  }
  return cost;
}

export type AccountGainInput = AccountCostInput & {
  value: string | null;
  entries: readonly CostEntry[];
  asOf: string;
};

export function accountGain(input: AccountGainInput): AccountGain {
  const cost = investmentCost(input, input.entries, input.asOf);
  const needsInvestedSoFar = input.investedSoFar === null && input.value !== null && input.currencyCode === "JPY";
  return { cost, gain: gainOf(input.currencyCode, input.value, cost), needsInvestedSoFar };
}

// The gain of one value over one cost. Shown only for JPY, with a value and a cost above zero.
function gainOf(currencyCode: string, value: string | null, cost: string | null): GainAmount | null {
  if (currencyCode !== "JPY" || value === null || cost === null) return null;
  if (BigInt(cost) <= BigInt(0)) return null;
  const amount = subtractMoney(value, cost, currencyCode);
  const percent = percentOf(BigInt(amount), BigInt(cost));
  return percent === null ? null : { amount, percent };
}

export type GroupMember = {
  currencyCode: string;
  // Null for an account with no value; such an account is left out of the group.
  value: string | null;
  // Null when the cost is unknown.
  cost: string | null;
};

// The Investments group gain over the valued members. Hidden (null) when any valued member has an unknown cost, a
// non-positive cost or a currency other than JPY, so the group never shows a figure that leaves one account out.
export function groupGain(members: readonly GroupMember[]): GainAmount | null {
  let value: string | null = null;
  let cost: string | null = null;
  for (const member of members) {
    if (member.value === null) continue;
    if (member.currencyCode !== "JPY" || member.cost === null || BigInt(member.cost) <= BigInt(0)) return null;
    value = value === null ? member.value : addMoney(value, member.value, "JPY");
    cost = cost === null ? member.cost : addMoney(cost, member.cost, "JPY");
  }
  return gainOf("JPY", value, cost);
}

export type InvestmentGainState = AccountCostInput & { accountId: string; value: string | null };

// The gain of every investment account, keyed by account id. Each account reads only its own entries.
export function accountGainsById(
  states: readonly InvestmentGainState[],
  entries: readonly (CostEntry & { accountId: string })[],
  asOf: string,
): Map<string, AccountGain> {
  return new Map(states.map((state) => [
    state.accountId,
    accountGain({
      currencyCode: state.currencyCode,
      investedSoFar: state.investedSoFar,
      investedSoFarOn: state.investedSoFarOn,
      value: state.value,
      entries: entries.filter((entry) => entry.accountId === state.accountId),
      asOf,
    }),
  ]));
}
