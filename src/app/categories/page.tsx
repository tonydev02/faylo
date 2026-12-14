import { notFound } from "next/navigation";
import { CategoriesWorkspace } from "@/components/categories/categories-workspace";
import { monthStartForTimezone, parseMonthParameter } from "@/lib/dashboard/presentation";
import { listMonthlyCategorySpending, listMonthlyDashboardTotals } from "@/lib/dashboard/repository";
import { requireOwner } from "@/lib/auth/server";
import { getUserTimezone, listTransactionSetup } from "@/lib/transactions/repository";
import { validateTransactionId } from "@/lib/transactions/validation";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function scalar(query: Record<string, string | string[] | undefined>, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

function categoryNotice(query: Record<string, string | string[] | undefined>): "categoryCreated" | "categorySaved" | "categoryArchived" | null {
  const notice = scalar(query, "categoryCreated") === "1" ? "categoryCreated"
    : scalar(query, "categorySaved") === "1" ? "categorySaved"
      : scalar(query, "categoryArchived") === "1" ? "categoryArchived" : null;
  return notice;
}

export default async function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  const [owner, query] = await Promise.all([requireOwner(), searchParams]);
  const [timezone, setupResult] = await Promise.all([
    getUserTimezone(owner.id),
    listTransactionSetup(owner.id),
  ]);
  const currentMonthStart = monthStartForTimezone(new Date(), timezone);
  const monthStart = parseMonthParameter(scalar(query, "month"), currentMonthStart);
  const selectedId = scalar(query, "selected") || null;
  const creating = scalar(query, "create") === "category";
  if (selectedId && (!validateTransactionId(selectedId) || creating)) notFound();

  const [categoryRowsResult, monthlyTotalsResult] = await Promise.all([
    listMonthlyCategorySpending(owner.id, monthStart),
    listMonthlyDashboardTotals(owner.id, monthStart, 1),
  ]);
  if (selectedId && setupResult.ok && !setupResult.value.categories.some((category) => category.id === selectedId)) notFound();

  return <CategoriesWorkspace
    accounts={setupResult.ok ? setupResult.value.accounts : null}
    categories={setupResult.ok ? setupResult.value.categories : null}
    categoryRows={categoryRowsResult.ok ? categoryRowsResult.value : null}
    creating={creating}
    currentMonthStart={currentMonthStart}
    email={owner.email}
    monthStart={monthStart}
    monthlyTotals={monthlyTotalsResult.ok ? monthlyTotalsResult.value : null}
    notice={categoryNotice(query)}
    ownerId={owner.id}
    selectedId={selectedId}
  />;
}
