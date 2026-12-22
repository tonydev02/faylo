import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { FoundationCheck } from "@/app/test-foundation/foundation-check";

// Browser-test-only page (#127). The shared drawer and disclosure are not used by any page yet, so the browser
// spec mounts them here. The page exists only where the browser test server sets FAYLO_BROWSER_TEST=1.
// Checked per request, so a production build (which never sets the variable) serves 404 for this route.
export const dynamic = "force-dynamic";

export default function TestFoundationPage() {
  if (process.env.FAYLO_BROWSER_TEST !== "1") notFound();
  return (
    <AppShell activeSection="overview">
      <FoundationCheck />
    </AppShell>
  );
}
