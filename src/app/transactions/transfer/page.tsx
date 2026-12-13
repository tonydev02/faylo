import { redirect } from "next/navigation";
import { transactionWorkspaceHref } from "@/lib/transactions/workspace-url";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function TransferPage({ searchParams }: { searchParams: SearchParams }) {
  redirect(transactionWorkspaceHref(await searchParams, { create: "transfer" }));
}
