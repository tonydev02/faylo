import { AccountsWorkspace } from "@/components/accounts/accounts-workspace";
import { dateInTokyo } from "@/lib/accounts/validation";
import { listAccountMovements } from "@/lib/accounts/movement-history";
import { listAccounts } from "@/lib/accounts/repository";
import { requireOwner } from "@/lib/auth/server";

// Owner-gated: never prerender. A static build would bake in the redirect taken when config is missing at build time.
export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

export default async function AccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  const [result, query] = await Promise.all([listAccounts(owner.id), searchParams]);
  const requestedId = scalar(query, "selected");
  const selectedId = requestedId && UUID_PATTERN.test(requestedId) ? requestedId : null;
  const creating = scalar(query, "create") === "account";
  const editing = scalar(query, "edit") === "1" && selectedId !== null;
  const account = result.ok ? result.value.find((item) => item.id === selectedId) ?? null : null;
  const movements = account ? await listAccountMovements(owner.id, account.id) : null;

  return <AccountsWorkspace
    accounts={result.ok ? result.value : null}
    creating={creating}
    defaultDate={dateInTokyo()}
    editing={editing}
    email={owner.email}
    movements={movements}
    notice={["created", "saved", "archived", "deleted"].includes(scalar(query, "notice")) ? scalar(query, "notice") as "created" | "saved" | "archived" | "deleted" : null}
    ownerId={owner.id}
    selectedId={selectedId}
  />;
}
