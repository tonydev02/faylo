import { addMoney, amountToMinorUnits, minorUnitsToAmount } from "../money.ts";
import { percentOf } from "../percent.ts";
import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import type { GoldUnknownEntry } from "../gold/cost.ts";

// Pure gain and loss rules for investment and gold accounts (#109, #111). Amounts are exact decimal strings. The cost is
// computed by the database: investment_account_costs (invested so far plus posted transfers after its date, up to the
// as-of instant) and gold_account_costs (total paid less the average cost of each sale, #111).
// Gain = value minus cost in the account currency. The percentage is the gain over the cost, truncated (percentOf).
// A foreign gain also has a JPY reference: its native gain times the account's rate, rounded to whole yen exactly as
// Estimated net worth converts a value (#108). The rate is the current one, so FX moves on the cost are not separated out.

export type GainAmount = {
  currencyCode: string;
  // Signed gain in the account currency, as an exact decimal ("-42600", "200.00").
  amount: string;
  // Unsigned magnitude over the cost, two decimals, truncated. The sign is carried by amount.
  percent: string;
  // Signed gain in whole yen, the JPY reference of a foreign gain. Null when there is no rate. Equal to amount for JPY.
  jpyAmount: string | null;
};

export type AccountGainInput = {
  currencyCode: string;
  // Null until the first valuation.
  value: string | null;
  // Null when invested so far is unknown. Otherwise the database cost, which may be zero or negative.
  cost: string | null;
  // JPY per one unit of the currency, from the same rate source as Estimated net worth. Null when there is no rate.
  // Ignored for JPY.
  rate: string | null;
  // Gold accounts (#111): the earliest starting holding or buy without a total paid, when the cost is unknown.
  unknownEntry?: GoldUnknownEntry | null;
};

export type AccountGain = {
  // The cost in the account currency, normalised to its precision; null when invested so far is unknown.
  cost: string | null;
  // The JPY rate the account's gain uses: "1" for JPY, the given rate for a foreign currency, null when there is none.
  rate: string | null;
  // Shown only with a value and a cost above zero.
  gain: GainAmount | null;
  // A value with no cost yet: the inspector links to add invested so far.
  needsInvestedSoFar: boolean;
  // A value with a cost of zero or less: no gain or percentage is shown, and the inspector says why.
  nonPositiveCost: boolean;
  // Gold accounts (#111): the entry that makes the cost unknown, so the link can point at it. Null otherwise.
  unknownEntry: GoldUnknownEntry | null;
};

const ZERO = BigInt(0);

// JPY is its own rate.
function rateFor(currencyCode: string, rate: string | null): string | null {
  return currencyCode === "JPY" ? "1" : rate;
}

// The percentage of a gain over a positive cost, both in minor units. Only called with a positive cost.
function percentFor(gainMinor: bigint, costMinor: bigint): string {
  const magnitude = gainMinor < ZERO ? -gainMinor : gainMinor;
  const percent = percentOf(magnitude, costMinor);
  if (percent === null) throw new RangeError("A gain needs a positive cost.");
  return percent;
}

function gainOfAccount(currencyCode: string, valueMinor: bigint, costMinor: bigint, rate: string | null): GainAmount {
  const gainMinor = valueMinor - costMinor;
  const amount = minorUnitsToAmount(gainMinor, currencyCode);
  return {
    currencyCode,
    amount,
    percent: percentFor(gainMinor, costMinor),
    jpyAmount: rate === null ? null : multiplyDecimalAndRoundToInteger(amount, rate),
  };
}

export function accountGain(input: AccountGainInput): AccountGain {
  const rate = rateFor(input.currencyCode, input.rate);
  const unknownEntry = input.unknownEntry ?? null;
  if (input.cost === null) {
    return { cost: null, rate, gain: null, needsInvestedSoFar: input.value !== null, nonPositiveCost: false, unknownEntry };
  }
  const cost = addMoney(input.cost, "0", input.currencyCode);
  const costMinor = amountToMinorUnits(cost, input.currencyCode);
  const positive = costMinor > ZERO;
  const gain = input.value !== null && positive
    ? gainOfAccount(input.currencyCode, amountToMinorUnits(input.value, input.currencyCode), costMinor, rate)
    : null;
  return {
    cost,
    rate,
    gain,
    needsInvestedSoFar: false,
    nonPositiveCost: input.value !== null && !positive,
    unknownEntry,
  };
}

// The Investments group gain (#109), in whole yen. Each valued account's gain and cost are converted at its rate and
// rounded; the group gain is the sum of the rounded gains and its percentage is that sum over the sum of the rounded costs.
// Hidden (null) when a valued account has no cost or no rate, or when the summed cost is zero or less. A valued account with
// a zero or negative cost still counts in both sums.
export function groupGain(members: readonly AccountGainInput[]): GainAmount | null {
  let gainSum = ZERO;
  let costSum = ZERO;
  let valuedCount = 0;
  for (const member of members) {
    if (member.value === null) continue;
    const rate = rateFor(member.currencyCode, member.rate);
    if (member.cost === null || rate === null) return null;
    const cost = addMoney(member.cost, "0", member.currencyCode);
    const nativeGain = minorUnitsToAmount(
      amountToMinorUnits(member.value, member.currencyCode) - amountToMinorUnits(cost, member.currencyCode),
      member.currencyCode,
    );
    gainSum += BigInt(multiplyDecimalAndRoundToInteger(nativeGain, rate));
    costSum += BigInt(multiplyDecimalAndRoundToInteger(cost, rate));
    valuedCount += 1;
  }
  if (valuedCount === 0 || costSum <= ZERO) return null;
  const amount = gainSum.toString();
  return { currencyCode: "JPY", amount, percent: percentFor(gainSum, costSum), jpyAmount: amount };
}

// The gain of each investment and gold account (#109, #111), keyed by account id. Pure: the costs, the unknown gold entries
// and the rates come in as arguments, so a render's value, net worth and gain all use the one rate read it was given (#109
// review M1). Null when an account has no cost row, so callers show no gain rather than a partial one.
export type GainAccountState = {
  accountId: string;
  currencyCode: string;
  hasValue: boolean;
  balance: string | null;
};

export function accountGainsForAccounts(
  states: readonly GainAccountState[],
  costs: ReadonlyMap<string, string | null>,
  rates: readonly { currencyCode: string; rate: string }[],
  unknownEntries: ReadonlyMap<string, GoldUnknownEntry> = new Map(),
): Map<string, AccountGain> | null {
  const gains = new Map<string, AccountGain>();
  for (const state of states) {
    if (!costs.has(state.accountId)) return null;
    gains.set(state.accountId, accountGain({
      currencyCode: state.currencyCode,
      value: state.hasValue ? state.balance : null,
      cost: costs.get(state.accountId) ?? null,
      rate: rates.find((rate) => rate.currencyCode === state.currencyCode)?.rate ?? null,
      unknownEntry: unknownEntries.get(state.accountId) ?? null,
    }));
  }
  return gains;
}

// The Investments group gain over the group's rows (#109, #110, #111). Every row counts, gold included: a valued gold account
// with an unknown cost hides the group gain, as "no partial gain" requires. A row with no value is left out. Null when the
// gains are unavailable.
export function investmentGroupGainFor(
  rows: readonly { id: string; currencyCode: string; nativeBalance: string | null }[],
  gains: ReadonlyMap<string, AccountGain> | null,
): GainAmount | null {
  if (gains === null) return null;
  return groupGain(rows.map((row) => ({
    currencyCode: row.currencyCode,
    value: row.nativeBalance,
    cost: gains.get(row.id)?.cost ?? null,
    rate: gains.get(row.id)?.rate ?? null,
  })));
}
