import { cookies } from "next/headers";
import { notFound } from "next/navigation";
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
import { readAccountsListModel } from "@/lib/accounts/list-read";
import { AMOUNT_VISIBILITY_COOKIE, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function AccountDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ accountId: string }>;
  searchParams: SearchParams;
}) {
  const owner = await requireOwner();
  const [{ accountId }, query] = await Promise.all([params, searchParams]);
  if (!UUID_PATTERN.test(accountId)) notFound();
  // The gold summaries (#110 review item 4) run beside the main reads, once the owner's timezone is known: no extra round trip.
  const timezonePromise = getUserTimezone(owner.id);
  const [result, investmentStates, timezone, goldSummaries] = await Promise.all([
    listAccounts(owner.id),
    listInvestmentAccountStates(owner.id),
    timezonePromise,
    timezonePromise.then((tz) => listGoldAccountSummaries(owner.id, dateInTimezone(new Date(), tz))),
  ]);
  const account = result.ok ? result.value.find((item) => item.id === accountId) ?? null : null;
  if (result.ok && !account) notFound();
  // Gold accounts show no movements: their inspector lists its entries instead (#110 review item 11).
  const movements = account && account.accountKind !== "gold" ? await listAccountMovements(owner.id, account.id) : null;
  const valuations = account?.accountKind === "investment" ? await listInvestmentValuations(owner.id, account.id) : null;
  // Gold entries (#110) of the selected gold account only.
  const goldEntries = account?.accountKind === "gold" ? await listGoldEntries(owner.id, account.id) : null;
  // The inspector's gain (#109, #111) covers this investment or gold account.
  const selectedState = investmentStates.ok ? investmentStates.value.find((state) => state.accountId === accountId) ?? null : null;
  const selectedGains = selectedState === null ? null : await readInspectorGain(owner.id, selectedState, timezone);
  const investmentGain = selectedState === null ? null : selectedGains?.get(accountId) ?? "unavailable";
  const requestedEntry = query.entry;
  const openGoldEntryId = typeof requestedEntry === "string" && UUID_PATTERN.test(requestedEntry) ? requestedEntry : null;
  // The Accounts list (#135) renders beside the inspector here too, from the same rules as /accounts.
  const today = dateInTimezone(new Date(), timezone);
  const investmentRows = investmentStates.ok ? investmentStates.value : null;
  const goldRows = goldSummaries.ok ? goldSummaries.value : null;
  const listModel = result.ok ? await readAccountsListModel({ accounts: result.value, investmentStates: investmentRows, goldSummaries: goldRows, timezone, today }) : null;
  const cookieStore = await cookies();
  const amountsHidden = amountsHiddenFromCookie(cookieStore.get(AMOUNT_VISIBILITY_COOKIE)?.value);
  const notice = query.created === "1" ? "created" : query.saved === "1" ? "saved" : null;

  return <AccountsWorkspace
    accounts={result.ok ? result.value : null}
    creating={false}
    defaultDate={dateInTokyo()}
    editing={false}
    email={owner.email}
    movements={movements}
    investmentGain={investmentGain}
    investing={query.invested === "1"}
    goldEntries={goldEntries?.ok ? goldEntries.value : null}
    openGoldEntryId={openGoldEntryId}
    goldSummaries={goldSummaries.ok ? goldSummaries.value : null}
    investments={investmentStates.ok ? investmentStates.value : null}
    notice={notice}
    ownerId={owner.id}
    selectedId={accountId}
    valuations={valuations?.ok ? valuations.value : null}
    amountsHidden={amountsHidden}
    listModel={listModel}
  />;
}
