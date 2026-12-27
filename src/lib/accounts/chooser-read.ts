import "server-only";

import { listGoldAccountSummaries } from "@/lib/gold/repository";
import type { GoldAccountSummary } from "@/lib/gold/summary";
import { listInvestmentAccountStates, type InvestmentAccountState } from "@/lib/investments/repository";
import { dateInTimezone } from "@/lib/transactions/presentation";
import { listAccountAppearances } from "./repository";
import type { AccountAppearance } from "./tile";

export type AccountChooserValues = {
  appearances: ReadonlyMap<string, AccountAppearance> | null;
  investmentStates: InvestmentAccountState[] | null;
  goldSummaries: GoldAccountSummary[] | null;
};

// The reads the account choosers need beside the accounts themselves (#234): the ones the Accounts page makes, each scoped to
// the owner. A failed read is null: the rows then say so, and the account can still be chosen.
export async function readAccountChooserValues(ownerId: string, timezone: Promise<string | null>): Promise<AccountChooserValues> {
  const [investmentStates, goldSummaries, appearances] = await Promise.all([
    listInvestmentAccountStates(ownerId),
    timezone.then((zone) => listGoldAccountSummaries(ownerId, dateInTimezone(new Date(), zone ?? "Asia/Tokyo"))),
    listAccountAppearances(ownerId),
  ]);
  return {
    appearances,
    investmentStates: investmentStates.ok ? investmentStates.value : null,
    goldSummaries: goldSummaries.ok ? goldSummaries.value : null,
  };
}
