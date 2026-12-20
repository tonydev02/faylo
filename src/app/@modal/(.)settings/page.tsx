import { SettingsPage } from "@/components/settings/settings-page";

// Owner-gated (requireOwner): never prerender (see accounts/page.tsx).
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function InterceptedSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return <SettingsPage presentation="dialog" searchParams={searchParams} />;
}
