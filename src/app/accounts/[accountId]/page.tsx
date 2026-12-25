import { notFound, redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// The account page is now the account drawer over the Accounts list (#136). Old links (and the Dashboard card) land here
// and are sent to /accounts?selected=<id>, so the drawer opens, refresh and Back keep working, and the list stays behind it.
export default async function AccountDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ accountId: string }>;
  searchParams: SearchParams;
}) {
  await requireOwner();
  const [{ accountId }, query] = await Promise.all([params, searchParams]);
  if (!UUID_PATTERN.test(accountId)) notFound();
  const target = new URLSearchParams({ selected: accountId });
  // The legacy flags of the old page map to the notices the Accounts page shows.
  if (query.created === "1") target.set("notice", "created");
  else if (query.saved === "1") target.set("notice", "saved");
  redirect(`/accounts?${target.toString()}`);
}
