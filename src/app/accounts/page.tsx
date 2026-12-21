import { AccountsWorkspace } from "@/components/accounts/accounts-workspace";
import { dateInTokyo } from "@/lib/accounts/validation";
import { listAccountMovements } from "@/lib/accounts/movement-history";
import { listAccounts } from "@/lib/accounts/repository";
import { getUserTimezone } from "@/lib/transactions/repository";
import { requireOwner } from "@/lib/auth/server";
import { listInvestmentAccountStates, listInvestmentValuations } from "@/lib/investments/repository";
import { readInspectorGain } from "@/lib/investments/gain-read";

// Owner-gated: never prerender. A static build would bake in the redirect taken when config is missing at build time.
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type Notice = "created" | "saved" | "archived" | "deleted" | "value-saved" | "value-deleted" | "invested-saved";
const NOTICES: string[] = ["created", "saved", "archived", "deleted", "value-saved", "value-deleted", "invested-saved"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  const [result, query, investmentStates, timezone] = await Promise.all([listAccounts(owner.id), searchParams, listInvestmentAccountStates(owner.id), getUserTimezone(owner.id)]);
  const requestedId = scalar(query, "selected");
  const selectedId = requestedId && UUID_PATTERN.test(requestedId) ? requestedId : null;
  const creating = scalar(query, "create") === "account";
  const editing = scalar(query, "edit") === "1" && selectedId !== null;
  const account = result.ok ? result.value.find((item) => item.id === selectedId) ?? null : null;
  const movements = account ? await listAccountMovements(owner.id, account.id) : null;
  const valuations = account?.accountKind === "investment" ? await listInvestmentValuations(owner.id, account.id) : null;
  // The inspector's gain (#109) covers the selected investment account only.
  const selectedState = investmentStates.ok ? investmentStates.value.find((state) => state.accountId === selectedId) ?? null : null;
  const selectedGains = selectedState ? await readInspectorGain(owner.id, selectedState, timezone) : null;
  const investmentGain = selectedState === null ? null : selectedGains?.get(selectedState.accountId) ?? "unavailable";

  return <AccountsWorkspace
    accounts={result.ok ? result.value : null}
    creating={creating}
    defaultDate={dateInTokyo()}
    editing={editing}
    email={owner.email}
    movements={movements}
    investmentGain={investmentGain}
    investing={scalar(query, "invested") === "1" && selectedId !== null}
    investments={investmentStates.ok ? investmentStates.value : null}
    notice={NOTICES.includes(scalar(query, "notice")) ? scalar(query, "notice") as Notice : null}
    ownerId={owner.id}
    selectedId={selectedId}
    valuations={valuations?.ok ? valuations.value : null}
  />;
}
