import { AppShell } from "@/components/app-shell";

// Each view renders its own shell, so the fallback renders one too: the sidebar stays on screen while the route loads (#162).
export default function TransactionsLoading() {
  return (
    <AppShell activeSection="transactions" loading wide>
      <div aria-busy="true" aria-label="Loading transactions" className="mx-auto max-w-[1200px] animate-pulse space-y-5" role="status">
        <div className="h-9 w-56 rounded-lg bg-surface" />
        <div className="h-32 rounded-3xl bg-surface" />
        <div className="h-64 rounded-3xl bg-surface" />
        <span className="sr-only">Loading transactions</span>
      </div>
    </AppShell>
  );
}
