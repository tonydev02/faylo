import { notFound, redirect } from "next/navigation";
import { transactionWorkspaceHref } from "@/lib/transactions/workspace-url";
import { validateTransactionId } from "@/lib/transactions/validation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function EditTransactionPage({
  params,
  searchParams,
}: {
  params: Promise<{ transactionId: string }>;
  searchParams: SearchParams;
}) {
  const [{ transactionId }, query] = await Promise.all([params, searchParams]);
  if (!validateTransactionId(transactionId)) notFound();
  redirect(transactionWorkspaceHref(query, { selected: transactionId, editing: true }));
}
