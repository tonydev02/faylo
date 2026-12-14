import { SettingsPage } from "@/components/settings/settings-page";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function Page({ searchParams }: { searchParams: SearchParams }) {
  return <SettingsPage presentation="page" searchParams={searchParams} />;
}
