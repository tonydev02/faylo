import { redirect } from "next/navigation";

type SearchParams = Record<string, string | string[] | undefined>;
const FORWARDED_PARAMETERS = ["month", "selected", "categoryCreated", "categorySaved", "categoryArchived"] as const;

export default async function LegacyTransactionCategoriesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const parameters = new URLSearchParams();
  for (const key of FORWARDED_PARAMETERS) {
    const value = query[key];
    if (typeof value === "string" && (key === "month" || key === "selected" || value === "1")) {
      parameters.set(key, value);
    }
  }
  if (query.create === "category") parameters.set("create", "category");
  const suffix = parameters.size > 0 ? `?${parameters.toString()}` : "";
  redirect(`/categories${suffix}`);
}
