import { notFound, redirect } from "next/navigation";
import { transactionWorkspaceHref } from "@/lib/transactions/workspace-url";
import { validateTransactionId } from "@/lib/transactions/validation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function TransactionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ transactionId: string }>;
  searchParams: SearchParams;
}) {
  const [{ transactionId }, query] = await Promise.all([params, searchParams]);
  if (!validateTransactionId(transactionId)) notFound();
  const notice = ["created", "settled", "transferred", "adjusted", "corrected", "voided"].find((key) => query[key] === "1");
  const fx = query.fx === "updated" || query.fx === "retry" ? query.fx : undefined;
  redirect(transactionWorkspaceHref(query, { selected: transactionId, notice, fx }));
}
