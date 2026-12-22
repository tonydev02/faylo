import { addMoney } from "../money.ts";
import { percentOf } from "../percent.ts";
import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import { CALENDAR_DATE_PATTERN, CURRENCY_CODE_PATTERN } from "../validation-patterns.ts";

// Pure Estimated net worth conversion (R1.2, #68; investments from #108). Reused by the Accounts table (#69) and the line
// (#70). Balances and rates are exact decimal strings. Each account is rounded to whole yen (ties away from zero)
// and totals and groups are sums of those rounded account values, so every displayed figure adds up.

export const STALE_AFTER_DAYS = 7;
export const ALLOCATION_TOP_COUNT = 3;

export type TrackedAssetAccount = {
  id: string;
  name: string;
  accountKind: "bank" | "cash" | "investment";
  currencyCode: string;
  // The native amount that counts: a bank or cash balance, or an investment's current value (its latest typed value plus
  // later posted movements). Null when there is none: a bank balance before its opening date, or an investment with no
  // value yet. Contributions never stand in for an investment value.
  balance: string | null;
  // Investment only: the date of the latest typed value, and whether it is over 30 days old (computed by #107).
  valuedOn?: string | null;
  stale?: boolean;
  status: "active" | "archived";
  includeInAssets: boolean;
  // Gold only (#110): the account is valued as an investment, and says whether it has any entries yet for its note.
  isGold?: boolean;
  hasEntries?: boolean;
  // Gold only (#110 review item 5): the grams held today, as text, for the holdings cell.
  grams?: string | null;
};

// The one rule for which accounts Estimated net worth counts: active accounts marked Include in net worth. Investment
// accounts count only once they have a value (see the status of each account in the view). The SQL account filters in
// the daily balance migrations must stay in step with this predicate.
export function isNetWorthAccount(account: Pick<TrackedAssetAccount, "status" | "includeInAssets">): boolean {
  return account.status === "active" && account.includeInAssets;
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

// "no-value": an included investment account with no typed value yet. "value-unavailable": the investment values could
// not be read, so the account cannot be converted and the total is not shown.
export type TrackedAssetAccountStatus =
  | "converted"
  | "rate-missing"
  | "balance-unavailable"
  | "no-value"
  | "value-unavailable";

export type TrackedAssetAccountView = {
  id: string;
  name: string;
  kind: "bank" | "cash" | "investment";
  currencyCode: string;
  nativeBalance: string | null;
  // Whole-yen value, null when the rate or the balance is missing. Never shown as zero.
  jpyValue: string | null;
  // Two-decimal percent of the converted total (truncated), null when not converted.
  sharePercent: string | null;
  rate: TrackedAssetRate | null;
  status: TrackedAssetAccountStatus;
  // Investment only: the latest value's date, and whether that value is stale. A stale value still counts.
  valuedOn: string | null;
  stale: boolean;
  // Gold accounts are valued like investments and listed in the Investments group (#110).
  isGold: boolean;
  // Gold only: the grams held today, for the holdings cell (#110 review item 5).
  grams: string | null;
};

// One line of the notes box for a value: a stale value, or an included investment account with no value yet.
export type TrackedAssetNote = {
  accountId: string;
  kind: "stale-value" | "no-value";
  text: string;
};

// A note's React key. Built from the account id, so two accounts with the same name keep distinct keys.
export function netWorthNoteKey(note: TrackedAssetNote): string {
  return `${note.kind}:${note.accountId}`;
}

export type AllocationSegment =
  | { kind: "account"; id: string; name: string; jpyValue: string; sharePercent: string }
  | { kind: "other"; accountCount: number; jpyValue: string; sharePercent: string };

export type TrackedAssetsView = {
  accounts: TrackedAssetAccountView[];
  // One group per kind that has included accounts (bank and cash always, investment when it has any).
  groups: { kind: "bank" | "cash" | "investment"; accountCount: number; convertedCount: number; jpyValue: string | null }[];
  // Null when the total cannot be shown: no included account converts, or the investment values could not be read.
  total: { jpyValue: string | null; convertedCount: number; includedCount: number };
  // True when the investment values could not be read while an included investment account exists. No total is shown.
  investmentsUnavailable: boolean;
  notes: TrackedAssetNote[];
  // Native balances left out of the total because no rate exists; one entry per currency.
  exclusions: { currencyCode: string; nativeAmount: string; accountCount: number }[];
  unavailableBalanceCount: number;
  isPartial: boolean;
  // Rates used by converted accounts, one per currency.
  rates: TrackedAssetRate[];
  allocation: AllocationSegment[];
};

type IncludedAccount = TrackedAssetAccount;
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


// Dates in the notes read as "Nov 12", the way the line's axis does. Pure: the date is a calendar date, not an instant.
const NOTE_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function compareNotes(left: TrackedAssetNote, right: TrackedAssetNote, names: Map<string, string>): number {
  const leftName = names.get(left.accountId) ?? "";
  const rightName = names.get(right.accountId) ?? "";
  if (leftName !== rightName) return leftName.localeCompare(rightName);
  return left.accountId.localeCompare(right.accountId);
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
  // Set when the investment values could not be read: investment accounts are then not converted, and the total and
  // allocation are not shown, so no total silently leaves investments out.
  investmentsUnavailable?: boolean;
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

  const included = input.accounts.filter((account): account is IncludedAccount => isNetWorthAccount(account));
  const investmentsUnavailable = input.investmentsUnavailable === true
    && included.some((account) => account.accountKind === "investment");

  const converted: Converted[] = [];
  const unconverted: { account: IncludedAccount; status: TrackedAssetAccountStatus; rate: TrackedAssetRate | null }[] = [];
  for (const account of included) {
    const rate: TrackedAssetRate | null = account.currencyCode === JPY
      ? { currencyCode: JPY, rate: "1", effectiveOn: input.today, stale: false }
      : rateByCurrency.get(account.currencyCode) ?? null;
    if (account.accountKind === "investment" && investmentsUnavailable) {
      unconverted.push({ account, status: "value-unavailable", rate: null });
    } else if (account.balance === null) {
      unconverted.push({
        account,
        status: account.accountKind === "investment" ? "no-value" : "balance-unavailable",
        rate,
      });
    } else if (rate === null) {
      unconverted.push({ account, status: "rate-missing", rate: null });
    } else {
      converted.push({ account, value: BigInt(multiplyDecimalAndRoundToInteger(account.balance, rate.rate)), rate });
    }
  }

  const total = converted.reduce((sum, entry) => sum + entry.value, BigInt(0));
  const convertedById = new Map(converted.map((entry) => [entry.account.id, entry]));

  const accounts: TrackedAssetAccountView[] = included.map((account) => {
    const valuedOn = account.accountKind === "investment" ? account.valuedOn ?? null : null;
    const stale = account.accountKind === "investment" && account.stale === true;
    const entry = convertedById.get(account.id);
    if (entry) {
      return {
        id: account.id,
        name: account.name,
        kind: account.accountKind,
        currencyCode: account.currencyCode,
        nativeBalance: account.balance,
        jpyValue: entry.value.toString(),
        // Shares are over the total, so none is shown while the total is unavailable.
        sharePercent: investmentsUnavailable ? null : percentOf(entry.value, total),
        rate: entry.rate,
        status: "converted",
        valuedOn,
        stale,
        isGold: account.isGold === true,
        grams: account.grams ?? null,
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
      valuedOn,
      stale,
      isGold: account.isGold === true,
      grams: account.grams ?? null,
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

  const groups = (["bank", "cash", "investment"] as const)
    .filter((kind) => kind !== "investment" || included.some((account) => account.accountKind === "investment"))
    .map((kind) => {
      const members = included.filter((account) => account.accountKind === kind);
      const memberConverted = converted.filter((entry) => entry.account.accountKind === kind);
      const sum = memberConverted.reduce((accumulator, entry) => accumulator + entry.value, BigInt(0));
      return {
        kind,
        accountCount: members.length,
        convertedCount: memberConverted.length,
        jpyValue: investmentsUnavailable && kind === "investment"
          ? null
          : memberConverted.length === 0 ? (members.length === 0 ? "0" : null) : sum.toString(),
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
    sharePercent: percentOf(entry.value, total) ?? "0.00",
  }));
  if (rest.length > 0) {
    const restValue = rest.reduce((sum, entry) => sum + entry.value, BigInt(0));
    allocation.push({
      kind: "other",
      accountCount: rest.length,
      jpyValue: restValue.toString(),
      sharePercent: percentOf(restValue, total) ?? "0.00",
    });
  }

  // Notes for investment values: a stale value still counts, and an account with no value is left out and said so.
  // A failed read shows no notes, because the total itself is unavailable.
  const names = new Map(included.map((account) => [account.id, account.name]));
  const notes: TrackedAssetNote[] = [];
  if (!investmentsUnavailable) {
    for (const account of included) {
      if (account.accountKind !== "investment") continue;
      if (account.balance === null) {
        // A gold account says what is missing: its first entry, or the first price update (#110).
        const text = account.isGold === true
          ? (account.hasEntries === true ? `${account.name}: no price yet, not counted` : `${account.name}: no entries yet, not counted`)
          : `${account.name}: no value yet, not counted`;
        notes.push({ accountId: account.id, kind: "no-value", text });
      } else if (account.stale === true && account.valuedOn) {
        const date = NOTE_DATE.format(new Date(`${account.valuedOn}T00:00:00Z`));
        notes.push({
          accountId: account.id,
          kind: "stale-value",
          text: account.isGold === true
            ? `${account.name}: price last updated ${date} (stale)`
            : `${account.name}: value last updated ${date}`,
        });
      }
    }
    notes.sort((left, right) => compareNotes(left, right, names));
  }

  return {
    accounts,
    groups,
    total: {
      jpyValue: investmentsUnavailable
        ? null
        : converted.length > 0 ? total.toString() : included.length === 0 ? "0" : null,
      convertedCount: converted.length,
      includedCount: included.length,
    },
    investmentsUnavailable,
    notes,
    exclusions,
    unavailableBalanceCount: unconverted.filter((item) => item.status === "balance-unavailable").length,
    isPartial: exclusions.length > 0,
    rates,
    allocation: total === BigInt(0) || investmentsUnavailable ? [] : allocation,
  };
}

// Bar widths in percent, normalised over the segments shown. The table shares stay over the converted total.
// Allocation segments are positive by construction, so an overdraft never inflates the bar past 100%.
export function allocationBarWidths(segments: readonly AllocationSegment[]): number[] {
  const sum = segments.reduce((accumulator, segment) => accumulator + Number(segment.jpyValue), 0);
  if (sum <= 0) return segments.map(() => 0);
  return segments.map((segment) => (Number(segment.jpyValue) / sum) * 100);
}
