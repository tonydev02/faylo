import { requireOwner } from "@/lib/auth/server";
import { getUserTimezone, listTransactionSetup, listUnusedPaymentMethodIds } from "@/lib/transactions/repository";
import { getHolidayDataMissingYears, getReportingPeriodSettings, listReportingPeriodCandidates } from "@/lib/dashboard/repository";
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

function methodNotice(query: SearchParams): "methodCreated" | "methodSaved" | "methodArchived" | "methodDeleted" | null {
  if (scalar(query, "methodCreated") === "1") return "methodCreated";
  if (scalar(query, "methodSaved") === "1") return "methodSaved";
  if (scalar(query, "methodArchived") === "1") return "methodArchived";
  if (scalar(query, "methodDeleted") === "1") return "methodDeleted";
  return null;
}

function methodDraftKey(query: SearchParams, token: string): string | null {
  if (scalar(query, "methodCreated") === "1") return `create|${token}`;
  const methodId = scalar(query, "methodId");
  if (!/^[0-9a-f-]{36}$/i.test(methodId)) return null;
  if (scalar(query, "methodSaved") === "1") return `rename:${methodId}|${token}`;
  if (scalar(query, "methodArchived") === "1") return `archive:${methodId}|${token}`;
  if (scalar(query, "methodDeleted") === "1") return `delete:${methodId}|${token}`;
  return null;
}

export async function SettingsPage({ presentation, searchParams }: { presentation: Presentation; searchParams?: Promise<SearchParams> }) {
  const owner = await requireOwner();
  const [setup, unused, timezone, settings, candidates, missingYears, query] = await Promise.all([
    listTransactionSetup(owner.id),
    listUnusedPaymentMethodIds(owner.id),
    getUserTimezone(owner.id),
    getReportingPeriodSettings(owner.id),
    listReportingPeriodCandidates(owner.id),
    getHolidayDataMissingYears(owner.id),
    searchParams ?? Promise.resolve({}),
  ]);
  const accounts = setup.ok ? setup.value.accounts : null;
  const paymentMethods = setup.ok ? setup.value.paymentMethods : null;
  const reportingPeriod = settings.ok && candidates.ok && missingYears.ok
    ? { settings: settings.value, candidates: candidates.value, missingHolidayYears: missingYears.value }
    : null;
  const content = {
    accounts,
    email: owner.email,
    notice: methodNotice(query),
    paymentMethods,
    // Delete is offered only for these (#289); when the read fails, for none.
    unusedPaymentMethodIds: unused.ok ? unused.value : [],
    periodSaved: scalar(query, "periodSaved") === "1",
    reportingPeriod,
    timezone,
  } as const;
  const draftResetKey = resetDraftKey(query);

  if (presentation === "dialog") {
    return <SettingsDialog resetDraftKey={draftResetKey}><SettingsContent {...content} resetDraftKey={draftResetKey} /></SettingsDialog>;
  }

  return <SettingsWorkspace {...content} resetDraftKey={draftResetKey} />;
}
