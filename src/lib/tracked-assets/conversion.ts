import { addMoney } from "../money.ts";
import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import { CALENDAR_DATE_PATTERN, CURRENCY_CODE_PATTERN } from "../validation-patterns.ts";

// Pure Tracked Assets conversion (R1.2, #68). Reused by the Accounts table (#69) and the line (#70).
// Balances and rates are exact decimal strings. Each account is rounded to whole yen (ties away from zero)
// and totals and groups are sums of those rounded account values, so every displayed figure adds up.

export const STALE_AFTER_DAYS = 7;
export const ALLOCATION_TOP_COUNT = 3;

export type TrackedAssetAccount = {
  id: string;
  name: string;
  accountKind: "bank" | "cash" | "investment";
  currencyCode: string;
  balance: string | null;
  status: "active" | "archived";
  includeInAssets: boolean;
};

// The one rule for which accounts Tracked Assets counts: active bank or cash accounts marked for inclusion.
// Investments show as contributions and never count. The SQL account filter in
// supabase/migrations/20261218090000_tracked_asset_daily_balances.sql must stay in step with this predicate.
export function isTrackedAssetAccount(account: Pick<TrackedAssetAccount, "status" | "includeInAssets" | "accountKind">): boolean {
  return account.status === "active" && account.includeInAssets && account.accountKind !== "investment";
}

export type TrackedAssetRateInput = {
  currencyCode: string;
  // JPY per one unit of the currency, as an exact positive decimal string.
  rate: string;
  effectiveOn: string;
};

export type TrackedAssetRate = {
  currencyCode: string;
  rate: string;
  effectiveOn: string;
  stale: boolean;
};

export type TrackedAssetAccountStatus = "converted" | "rate-missing" | "balance-unavailable";

export type TrackedAssetAccountView = {
  id: string;
  name: string;
  kind: "bank" | "cash";
  currencyCode: string;
  nativeBalance: string | null;
  // Whole-yen value, null when the rate or the balance is missing. Never shown as zero.
  jpyValue: string | null;
  // One-decimal percent of the converted total, null when not converted.
  sharePercent: string | null;
  rate: TrackedAssetRate | null;
  status: TrackedAssetAccountStatus;
};

export type AllocationSegment =
  | { kind: "account"; id: string; name: string; jpyValue: string; sharePercent: string }
  | { kind: "other"; accountCount: number; jpyValue: string; sharePercent: string };

export type TrackedAssetsView = {
  accounts: TrackedAssetAccountView[];
  groups: { kind: "bank" | "cash"; accountCount: number; convertedCount: number; jpyValue: string | null }[];
  total: { jpyValue: string | null; convertedCount: number; includedCount: number };
  // Native balances left out of the total because no rate exists; one entry per currency.
  exclusions: { currencyCode: string; nativeAmount: string; accountCount: number }[];
  unavailableBalanceCount: number;
  isPartial: boolean;
  // Rates used by converted accounts, one per currency.
  rates: TrackedAssetRate[];
  allocation: AllocationSegment[];
};

type IncludedAccount = TrackedAssetAccount & { accountKind: "bank" | "cash" };
type Converted = { account: IncludedAccount; value: bigint; rate: TrackedAssetRate };

const JPY = "JPY";

export function daysBetween(earlier: string, later: string): number {
  const start = Date.parse(`${earlier}T00:00:00Z`);
  const end = Date.parse(`${later}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

// A rate is stale when its effective date is more than 7 calendar days before today (owner-local).
// Exactly 7 days is still fresh. A stale rate is still used; only a missing rate excludes an amount.
export function isRateStale(effectiveOn: string, today: string): boolean {
  return daysBetween(effectiveOn, today) > STALE_AFTER_DAYS;
}

// Percent of total with the given decimals, rounded half away from zero. Null when the total is zero.
export function sharePercent(value: bigint, total: bigint, decimals = 1): string | null {
  if (total === BigInt(0)) return null;
  const negative = (value < BigInt(0)) !== (total < BigInt(0));
  const numerator = (value < BigInt(0) ? -value : value) * BigInt(100) * BigInt(10) ** BigInt(decimals);
  const denominator = total < BigInt(0) ? -total : total;
  let scaled = numerator / denominator;
  if ((numerator % denominator) * BigInt(2) >= denominator) scaled += BigInt(1);
  const digits = scaled.toString().padStart(decimals + 1, "0");
  const label = decimals === 0 ? digits : `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
  return negative && scaled !== BigInt(0) ? `-${label}` : label;
}

function compareConverted(left: Converted, right: Converted): number {
  if (left.value !== right.value) return left.value > right.value ? -1 : 1;
  if (left.account.name !== right.account.name) return left.account.name.localeCompare(right.account.name);
  return left.account.id.localeCompare(right.account.id);
}

export function convertTrackedAssets(input: {
  accounts: readonly TrackedAssetAccount[];
  rates: readonly TrackedAssetRateInput[];
  today: string;
}): TrackedAssetsView {
  if (!CALENDAR_DATE_PATTERN.test(input.today)) throw new RangeError("Tracked Assets need an owner-local date.");

  const rateByCurrency = new Map<string, TrackedAssetRate>();
  for (const rate of input.rates) {
    if (!CURRENCY_CODE_PATTERN.test(rate.currencyCode) || rate.currencyCode === JPY) continue;
    rateByCurrency.set(rate.currencyCode, {
      currencyCode: rate.currencyCode,
      rate: rate.rate,
      effectiveOn: rate.effectiveOn,
      stale: isRateStale(rate.effectiveOn, input.today),
    });
  }

  const included = input.accounts.filter(
    (account): account is IncludedAccount => isTrackedAssetAccount(account),
  );

  const converted: Converted[] = [];
  const unconverted: { account: IncludedAccount; status: TrackedAssetAccountStatus; rate: TrackedAssetRate | null }[] = [];
  for (const account of included) {
    const rate: TrackedAssetRate | null = account.currencyCode === JPY
      ? { currencyCode: JPY, rate: "1", effectiveOn: input.today, stale: false }
      : rateByCurrency.get(account.currencyCode) ?? null;
    if (account.balance === null) {
      unconverted.push({ account, status: "balance-unavailable", rate });
    } else if (rate === null) {
      unconverted.push({ account, status: "rate-missing", rate: null });
    } else {
      converted.push({ account, value: BigInt(multiplyDecimalAndRoundToInteger(account.balance, rate.rate)), rate });
    }
  }

  const total = converted.reduce((sum, entry) => sum + entry.value, BigInt(0));
  const convertedById = new Map(converted.map((entry) => [entry.account.id, entry]));

  const accounts: TrackedAssetAccountView[] = included.map((account) => {
    const entry = convertedById.get(account.id);
    if (entry) {
      return {
        id: account.id,
        name: account.name,
        kind: account.accountKind,
        currencyCode: account.currencyCode,
        nativeBalance: account.balance,
        jpyValue: entry.value.toString(),
        sharePercent: sharePercent(entry.value, total),
        rate: entry.rate,
        status: "converted",
      };
    }
    const pending = unconverted.find((item) => item.account.id === account.id);
    return {
      id: account.id,
      name: account.name,
      kind: account.accountKind,
      currencyCode: account.currencyCode,
      nativeBalance: account.balance,
      jpyValue: null,
      sharePercent: null,
      rate: pending?.rate ?? null,
      status: pending?.status ?? "rate-missing",
    };
  });

  const exclusionByCurrency = new Map<string, { nativeAmount: string; accountCount: number }>();
  for (const item of unconverted) {
    if (item.status !== "rate-missing" || item.account.balance === null) continue;
    const current = exclusionByCurrency.get(item.account.currencyCode) ?? { nativeAmount: "0", accountCount: 0 };
    exclusionByCurrency.set(item.account.currencyCode, {
      nativeAmount: addMoney(current.nativeAmount, item.account.balance, item.account.currencyCode),
      accountCount: current.accountCount + 1,
    });
  }
  const exclusions = [...exclusionByCurrency]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currencyCode, value]) => ({ currencyCode, ...value }));

  const groups = (["bank", "cash"] as const).map((kind) => {
    const members = included.filter((account) => account.accountKind === kind);
    const memberConverted = converted.filter((entry) => entry.account.accountKind === kind);
    const sum = memberConverted.reduce((accumulator, entry) => accumulator + entry.value, BigInt(0));
    return {
      kind,
      accountCount: members.length,
      convertedCount: memberConverted.length,
      jpyValue: memberConverted.length === 0 ? (members.length === 0 ? "0" : null) : sum.toString(),
    };
  });

  // Foreign-currency rates that converted at least one included account, keyed by currency, for the rate footer.
  const usedForeignRates = new Map<string, TrackedAssetRate>();
  // JPY accounts use an identity rate, which is not a foreign rate to show in the footer.
  for (const entry of converted) if (entry.rate.currencyCode !== JPY) usedForeignRates.set(entry.rate.currencyCode, entry.rate);
  const rates = [...usedForeignRates.values()].sort((left, right) => left.currencyCode.localeCompare(right.currencyCode));

  const positive = converted.filter((entry) => entry.value > BigInt(0)).sort(compareConverted);
  const top = positive.slice(0, ALLOCATION_TOP_COUNT);
  const rest = positive.slice(ALLOCATION_TOP_COUNT);
  const allocation: AllocationSegment[] = top.map((entry) => ({
    kind: "account",
    id: entry.account.id,
    name: entry.account.name,
    jpyValue: entry.value.toString(),
    sharePercent: sharePercent(entry.value, total) ?? "0.0",
  }));
  if (rest.length > 0) {
    const restValue = rest.reduce((sum, entry) => sum + entry.value, BigInt(0));
    allocation.push({
      kind: "other",
      accountCount: rest.length,
      jpyValue: restValue.toString(),
      sharePercent: sharePercent(restValue, total) ?? "0.0",
    });
  }

  return {
    accounts,
    groups,
    total: {
      jpyValue: converted.length > 0 ? total.toString() : included.length === 0 ? "0" : null,
      convertedCount: converted.length,
      includedCount: included.length,
    },
    exclusions,
    unavailableBalanceCount: unconverted.filter((item) => item.status === "balance-unavailable").length,
    isPartial: exclusions.length > 0,
    rates,
    allocation: total === BigInt(0) ? [] : allocation,
  };
}

// Bar widths in percent, normalised over the segments shown. The table shares stay over the converted total.
// Allocation segments are positive by construction, so an overdraft never inflates the bar past 100%.
export function allocationBarWidths(segments: readonly AllocationSegment[]): number[] {
  const sum = segments.reduce((accumulator, segment) => accumulator + Number(segment.jpyValue), 0);
  if (sum <= 0) return segments.map(() => 0);
  return segments.map((segment) => (Number(segment.jpyValue) / sum) * 100);
}
