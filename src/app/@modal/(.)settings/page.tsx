import { SettingsPage } from "@/components/settings/settings-page";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function InterceptedSettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return <SettingsPage presentation="dialog" searchParams={searchParams} />;
}
