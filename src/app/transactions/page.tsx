import { TransactionWorkspace } from "@/components/transactions/transaction-workspace";
import { requireOwner } from "@/lib/auth/server";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function TransactionsPage({ searchParams }: { searchParams: SearchParams }) {
  const [owner, query] = await Promise.all([requireOwner(), searchParams]);
  return <TransactionWorkspace owner={owner} query={query} />;
}
