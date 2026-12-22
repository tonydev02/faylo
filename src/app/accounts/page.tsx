import { AccountsWorkspace } from "@/components/accounts/accounts-workspace";
import { dateInTokyo } from "@/lib/accounts/validation";
import { listAccountMovements } from "@/lib/accounts/movement-history";
import { listAccounts } from "@/lib/accounts/repository";
import { getUserTimezone } from "@/lib/transactions/repository";
import { requireOwner } from "@/lib/auth/server";
import { listInvestmentAccountStates, listInvestmentValuations } from "@/lib/investments/repository";
import { readInspectorGain } from "@/lib/investments/gain-read";
import { listGoldAccountSummaries, listGoldEntries } from "@/lib/gold/repository";
import { dateInTimezone } from "@/lib/transactions/presentation";

// Owner-gated: never prerender. A static build would bake in the redirect taken when config is missing at build time.
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type Notice = "created" | "saved" | "archived" | "deleted" | "value-saved" | "value-deleted" | "invested-saved" | "gold-saved" | "gold-deleted";
const NOTICES: string[] = ["created", "saved", "archived", "deleted", "value-saved", "value-deleted", "invested-saved", "gold-saved", "gold-deleted"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  // The gold summaries (#110 review item 4) run beside the main reads, once the owner's timezone is known: no extra round trip.
  const timezonePromise = getUserTimezone(owner.id);
  const [result, query, investmentStates, timezone, goldSummaries] = await Promise.all([
    listAccounts(owner.id),
    searchParams,
    listInvestmentAccountStates(owner.id),
    timezonePromise,
    timezonePromise.then((tz) => listGoldAccountSummaries(owner.id, dateInTimezone(new Date(), tz))),
  ]);
  const requestedId = scalar(query, "selected");
  const selectedId = requestedId && UUID_PATTERN.test(requestedId) ? requestedId : null;
  const creating = scalar(query, "create") === "account";
  const editing = scalar(query, "edit") === "1" && selectedId !== null;
  const account = result.ok ? result.value.find((item) => item.id === selectedId) ?? null : null;
  // Gold accounts show no movements: their inspector lists its entries instead, so no movement read runs for them (#110 review item 11).
  const movements = account && account.accountKind !== "gold" ? await listAccountMovements(owner.id, account.id) : null;
  const valuations = account?.accountKind === "investment" ? await listInvestmentValuations(owner.id, account.id) : null;
  // Gold entries (#110) of the selected gold account only.
  const goldEntries = account?.accountKind === "gold" ? await listGoldEntries(owner.id, account.id) : null;
  // The inspector's gain (#109, #111) covers the selected investment or gold account.
  const selectedState = investmentStates.ok ? investmentStates.value.find((state) => state.accountId === selectedId) ?? null : null;
  const selectedGains = selectedState === null ? null : await readInspectorGain(owner.id, selectedState, timezone);
  const investmentGain = selectedState === null ? null : selectedGains?.get(selectedState.accountId) ?? "unavailable";
  // The gold gain's link opens one entry's edit form (#111): only a valid entry id of this page is passed on.
  const requestedEntry = scalar(query, "entry");
  const openGoldEntryId = requestedEntry && UUID_PATTERN.test(requestedEntry) ? requestedEntry : null;

  return <AccountsWorkspace
    accounts={result.ok ? result.value : null}
    creating={creating}
    defaultDate={dateInTokyo()}
    editing={editing}
    email={owner.email}
    movements={movements}
    investmentGain={investmentGain}
    investing={scalar(query, "invested") === "1" && selectedId !== null}
    goldEntries={goldEntries?.ok ? goldEntries.value : null}
    openGoldEntryId={openGoldEntryId}
    goldSummaries={goldSummaries.ok ? goldSummaries.value : null}
    investments={investmentStates.ok ? investmentStates.value : null}
    notice={NOTICES.includes(scalar(query, "notice")) ? scalar(query, "notice") as Notice : null}
    ownerId={owner.id}
    selectedId={selectedId}
    valuations={valuations?.ok ? valuations.value : null}
  />;
}
