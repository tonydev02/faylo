import { dateInTimezone } from "@/lib/transactions/presentation";
import { requireOwner } from "@/lib/auth/server";
import { getUserTimezone, listTransactionSetup } from "@/lib/transactions/repository";
import { getReportingPeriodStartDay } from "@/lib/dashboard/repository";
import { SettingsDialog } from "@/components/settings/settings-dialog";
import { SettingsContent, SettingsWorkspace } from "@/components/settings/settings-workspace";

type SearchParams = Record<string, string | string[] | undefined>;
type Presentation = "page" | "dialog";

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] as string : "";
}

function resetDraftKey(query: SearchParams): string | null {
  const token = scalar(query, "draftReset");
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  if (scalar(query, "periodSaved") === "1") return `reporting-period|${token}`;
  return methodDraftKey(query, token);
}

function methodNotice(query: SearchParams): "methodCreated" | "methodSaved" | "methodArchived" | null {
  if (scalar(query, "methodCreated") === "1") return "methodCreated";
  if (scalar(query, "methodSaved") === "1") return "methodSaved";
  if (scalar(query, "methodArchived") === "1") return "methodArchived";
  return null;
}

function methodDraftKey(query: SearchParams, token: string): string | null {
  if (scalar(query, "methodCreated") === "1") return `create|${token}`;
  const methodId = scalar(query, "methodId");
  if (!/^[0-9a-f-]{36}$/i.test(methodId)) return null;
  if (scalar(query, "methodSaved") === "1") return `rename:${methodId}|${token}`;
  if (scalar(query, "methodArchived") === "1") return `archive:${methodId}|${token}`;
  return null;
}

export async function SettingsPage({ presentation, searchParams }: { presentation: Presentation; searchParams?: Promise<SearchParams> }) {
  const owner = await requireOwner();
  const [setup, timezone, periodStart, query] = await Promise.all([
    listTransactionSetup(owner.id),
    getUserTimezone(owner.id),
    getReportingPeriodStartDay(owner.id),
    searchParams ?? Promise.resolve({}),
  ]);
  const accounts = setup.ok ? setup.value.accounts : null;
  const paymentMethods = setup.ok ? setup.value.paymentMethods : null;
  const content = {
    accounts,
    email: owner.email,
    notice: methodNotice(query),
    paymentMethods,
    periodSaved: scalar(query, "periodSaved") === "1",
    periodStartDay: periodStart.ok ? periodStart.value : null,
    periodToday: dateInTimezone(new Date(), timezone),
    timezone,
  } as const;
  const draftResetKey = resetDraftKey(query);

  if (presentation === "dialog") {
    return <SettingsDialog resetDraftKey={draftResetKey}><SettingsContent {...content} /></SettingsDialog>;
  }

  return <SettingsWorkspace {...content} resetDraftKey={draftResetKey} />;
}
