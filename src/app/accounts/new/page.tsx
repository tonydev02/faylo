import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";

// Owner-gated: never prerender (see accounts/page.tsx).
export const dynamic = "force-dynamic";

// The full-page Add account form is gone (#137): Add account opens in the account drawer over the list. Old links (the
// Dashboard's Add account, bookmarks) land on the same drawer.
export default async function NewAccountPage() {
  await requireOwner();
  redirect("/accounts?create=account");
}
