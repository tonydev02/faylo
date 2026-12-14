import { requireOwner } from "@/lib/auth/server";
import { listTransactionSetup } from "@/lib/transactions/repository";
import { SettingsDialog } from "@/components/settings/settings-dialog";
import { SettingsContent, SettingsWorkspace } from "@/components/settings/settings-workspace";

type SearchParams = Record<string, string | string[] | undefined>;
type Presentation = "page" | "dialog";

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] as string : "";
}

function methodNotice(query: SearchParams): "methodCreated" | "methodSaved" | "methodArchived" | null {
  if (scalar(query, "methodCreated") === "1") return "methodCreated";
  if (scalar(query, "methodSaved") === "1") return "methodSaved";
  if (scalar(query, "methodArchived") === "1") return "methodArchived";
  return null;
}

export async function SettingsPage({ presentation, searchParams }: { presentation: Presentation; searchParams?: Promise<SearchParams> }) {
  const owner = await requireOwner();
  const [setup, query] = await Promise.all([
    listTransactionSetup(owner.id),
    searchParams ?? Promise.resolve({}),
  ]);
  const accounts = setup.ok ? setup.value.accounts : null;
  const paymentMethods = setup.ok ? setup.value.paymentMethods : null;
  const content = {
    accounts,
    email: owner.email,
    notice: methodNotice(query),
    paymentMethods,
  } as const;

  if (presentation === "dialog") {
    return <SettingsDialog><SettingsContent {...content} /></SettingsDialog>;
  }

  return <SettingsWorkspace {...content} ownerId={owner.id} />;
}
