import { redirect } from "next/navigation";
import { transactionWorkspaceHref } from "@/lib/transactions/workspace-url";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function NewTransactionPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const create = query.kind === "income" ? "income" : "expense";
  const preserved = { ...query };
  delete preserved.kind;
  redirect(transactionWorkspaceHref(preserved, { create }));
}
