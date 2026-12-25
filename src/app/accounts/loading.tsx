import { AppShell } from "@/components/app-shell";

// Each view renders its own shell, so the fallback renders one too: the sidebar stays on screen while the route loads (#162).
export default function AccountsLoading() {
  return (
    <AppShell activeSection="accounts" loading wide>
      <div aria-busy="true" aria-live="polite" className="space-y-6">
        <p className="sr-only" role="status">Loading accounts</p>
        <div className="h-8 w-36 rounded-lg bg-surface motion-safe:animate-pulse" />
        <div className="h-5 max-w-xl rounded-lg bg-surface motion-safe:animate-pulse" />
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          {[0, 1].map((item) => <div aria-hidden="true" className="h-56 rounded-3xl border border-border bg-surface motion-safe:animate-pulse" key={item} />)}
        </div>
      </div>
    </AppShell>
  );
}
