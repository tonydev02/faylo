import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { requireOwner } from "@/lib/auth/server";
import { FoundationCheck } from "@/app/test-foundation/foundation-check";

// Browser-test-only page (#127). The shared drawer and disclosure are not used by any page yet, so the browser
// spec mounts them here. The page exists only where the browser test server sets FAYLO_BROWSER_TEST=1, and it
// still requires the owner. #128 should move the spec onto the Categories page and delete this route.
export const dynamic = "force-dynamic";

export default async function TestFoundationPage() {
  if (process.env.FAYLO_BROWSER_TEST !== "1") notFound();
  await requireOwner();
  return (
    <AppShell activeSection="overview">
      <FoundationCheck />
    </AppShell>
  );
}
