import { DefaultBudgetsView, type DefaultBudgetsData } from "@/components/categories/default-budgets-view";
import { requireOwner } from "@/lib/auth/server";
import { listDefaultBudgetRows } from "@/lib/categories/default-budget-repository";
import { buildDefaultBudgets } from "@/lib/categories/default-budgets";
import { parseDefaultBudgetsNotice } from "@/lib/categories/default-budgets-link";
import { parseOpenParents } from "@/lib/categories/open-parents";
import { isCategorySetUp } from "@/lib/categories/structure-repository";
import { listReportingPeriods } from "@/lib/dashboard/repository";
import { listTransactionSetup } from "@/lib/transactions/repository";

export const dynamic = "force-dynamic";

// Everything the page shows, or null when any read failed: a missing answer is never shown as "No default" or "set up".
async function readDefaultBudgets(ownerId: string): Promise<DefaultBudgetsData | null> {
  const [setUp, setup, periods] = await Promise.all([isCategorySetUp(ownerId), listTransactionSetup(ownerId), listReportingPeriods(ownerId, 1)]);
  const currentPeriodKey = periods.ok ? periods.value[0]?.periodKey : undefined;
  if (setUp === null || !setup.ok || !currentPeriodKey) return null;
  const rows = await listDefaultBudgetRows(ownerId, currentPeriodKey);
  if (rows === null) return null;
  const active = setup.value.categories.filter((category) => category.kind === "expense" && category.archivedAt === null);
  return { model: buildDefaultBudgets(active, rows), categories: setup.value.categories, currentPeriodKey, setUp };
}

// The Default budgets page (#193).
export default async function DefaultBudgetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [owner, query] = await Promise.all([requireOwner(), searchParams]);
  const text = (key: string) => (typeof query[key] === "string" ? query[key] : "");
  return (
    <DefaultBudgetsView
      data={await readDefaultBudgets(owner.id)}
      notice={parseDefaultBudgetsNotice(text("notice"))}
      open={parseOpenParents(text("open"))}
      selectedId={text("selected") || null}
    />
  );
}
