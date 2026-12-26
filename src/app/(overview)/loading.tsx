import { AppShell } from "@/components/app-shell";

// The Dashboard shape: title and the card grid (#195, P-033). Radius 12px. The route group keeps the URL at "/" and stops
// this shape from showing for other root routes.
export default function DashboardLoading() {
  return (
    <AppShell loading>
      <div aria-busy="true" aria-live="polite" className="space-y-6">
        <p className="sr-only" role="status">Loading dashboard</p>
        <div aria-hidden="true" className="h-8 w-44 rounded-[12px] bg-surface motion-safe:animate-pulse" data-loading-shape="title" />
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((item) => <div aria-hidden="true" className="h-56 rounded-[12px] border border-border bg-surface motion-safe:animate-pulse" data-loading-shape="card" key={item} />)}
        </div>
      </div>
    </AppShell>
  );
}
