import { notFound } from "next/navigation";
import { AccountsWorkspace } from "@/components/accounts/accounts-workspace";
import { dateInTokyo } from "@/lib/accounts/validation";
import { listAccountMovements } from "@/lib/accounts/movement-history";
import { listAccounts } from "@/lib/accounts/repository";
import { requireOwner } from "@/lib/auth/server";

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
  const result = await listAccounts(owner.id);
  const account = result.ok ? result.value.find((item) => item.id === accountId) ?? null : null;
  if (result.ok && !account) notFound();
  const movements = account ? await listAccountMovements(owner.id, account.id) : null;
  const notice = query.created === "1" ? "created" : query.saved === "1" ? "saved" : null;

  return <AccountsWorkspace
    accounts={result.ok ? result.value : null}
    creating={false}
    defaultDate={dateInTokyo()}
    editing={false}
    email={owner.email}
    movements={movements}
    notice={notice}
    ownerId={owner.id}
    selectedId={accountId}
  />;
}
