import { cookies } from "next/headers";
import { AccountsWorkspace } from "@/components/accounts/accounts-workspace";
import { readAccountsListModel } from "@/lib/accounts/list-read";
import { dateInTokyo } from "@/lib/accounts/validation";
import { AMOUNT_VISIBILITY_COOKIE, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";
import { listAccountMovements } from "@/lib/accounts/movement-history";
import { listOpeningCorrections } from "@/lib/accounts/opening-corrections-repository";
import { listAccountAppearances, listAccounts } from "@/lib/accounts/repository";
import { withAppearance } from "@/lib/accounts/tile";
import { getUserTimezone } from "@/lib/transactions/repository";
import { requireOwner } from "@/lib/auth/server";
import { listInvestmentAccountStates, listInvestmentValuations } from "@/lib/investments/repository";
import { readInspectorGain } from "@/lib/investments/gain-read";
import { listGoldAccountSummaries, listGoldEntries } from "@/lib/gold/repository";
import { dateInTimezone } from "@/lib/transactions/presentation";

// Owner-gated: never prerender. A static build would bake in the redirect taken when config is missing at build time.
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type Notice = "created" | "saved" | "archived" | "deleted" | "value-saved" | "value-deleted" | "invested-saved" | "gold-saved" | "gold-deleted" | "included" | "include-failed" | "excluded" | "exclude-failed" | "opening-corrected";
const NOTICES: string[] = ["created", "saved", "archived", "deleted", "value-saved", "value-deleted", "invested-saved", "gold-saved", "gold-deleted", "included", "include-failed", "excluded", "exclude-failed", "opening-corrected"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  // The gold summaries (#110 review item 4) run beside the main reads, once the owner's timezone is known: no extra round trip.
  const timezonePromise = getUserTimezone(owner.id);
  const [result, query, investmentStates, timezone, goldSummaries, appearances] = await Promise.all([
    listAccounts(owner.id),
    searchParams,
    listInvestmentAccountStates(owner.id),
    timezonePromise,
    timezonePromise.then((tz) => listGoldAccountSummaries(owner.id, dateInTimezone(new Date(), tz))),
    listAccountAppearances(owner.id),
  ]);
  // The owner's icon and colour per account (#233); a failed read leaves every tile automatic.
  const accounts = result.ok ? withAppearance(result.value, appearances) : null;
  // The Estimated net worth and the list rows (#135): the Dashboard's rules, from the same reads.
  const today = dateInTimezone(new Date(), timezone);
  const investmentRows = investmentStates.ok ? investmentStates.value : null;
  const goldRows = goldSummaries.ok ? goldSummaries.value : null;
  const listModel = accounts ? await readAccountsListModel({ accounts, investmentStates: investmentRows, goldSummaries: goldRows, timezone, today }) : null;
  const cookieStore = await cookies();
  const amountsHidden = amountsHiddenFromCookie(cookieStore.get(AMOUNT_VISIBILITY_COOKIE)?.value);

  const requestedId = scalar(query, "selected");
  const selectedId = requestedId && UUID_PATTERN.test(requestedId) ? requestedId : null;
  const creating = scalar(query, "create") === "account";
  const editing = scalar(query, "edit") === "1" && selectedId !== null;
  const account = result.ok ? result.value.find((item) => item.id === selectedId) ?? null : null;
  // Gold accounts show no movements: their inspector lists its entries instead, so no movement read runs for them (#110 review item 11).
  // The movements and the opening corrections (#285) of the selected account are read together.
  const [movements, openingCorrections] = await Promise.all([
    account && account.accountKind !== "gold" ? listAccountMovements(owner.id, account.id) : null,
    account && account.accountKind !== "gold" ? listOpeningCorrections(owner.id, account.id) : [],
  ]);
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
  // The correction note's link opens one typed value's edit form (#285): only a valid valuation id is passed on.
  const requestedValue = scalar(query, "value");
  const openValuationId = requestedValue && UUID_PATTERN.test(requestedValue) ? requestedValue : null;

  return <AccountsWorkspace
    accounts={accounts}
    correcting={scalar(query, "correct") === "1" && selectedId !== null}
    creating={creating}
    defaultDate={dateInTokyo()}
    editing={editing}
    email={owner.email}
    movements={movements}
    investmentGain={investmentGain}
    investing={scalar(query, "invested") === "1" && selectedId !== null}
    goldEntries={goldEntries?.ok ? goldEntries.value : null}
    openGoldEntryId={openGoldEntryId}
    openValuationId={openValuationId}
    goldSummaries={goldSummaries.ok ? goldSummaries.value : null}
    amountsHidden={amountsHidden}
    listModel={listModel}
    investments={investmentStates.ok ? investmentStates.value : null}
    notice={NOTICES.includes(scalar(query, "notice")) ? scalar(query, "notice") as Notice : null}
    openingCorrections={openingCorrections}
    today={today}
    timezone={timezone}
    ownerId={owner.id}
    selectedId={selectedId}
    valuations={valuations?.ok ? valuations.value : null}
  />;
}
