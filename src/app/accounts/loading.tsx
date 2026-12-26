import { AppShell } from "@/components/app-shell";

// Each view renders its own shell, so the fallback renders one too: the sidebar and top bar stay on screen while the route
// loads (#162, #173). The shapes follow the page: title, one figure card and one list card (#195, P-033). Radius 12px.
export default function AccountsLoading() {
  return (
    <AppShell activeSection="accounts" loading wide>
      <div aria-busy="true" aria-live="polite" className="space-y-6">
        <p className="sr-only" role="status">Loading accounts</p>
        <div aria-hidden="true" className="h-8 w-36 rounded-[12px] bg-raised motion-safe:animate-pulse" data-loading-shape="title" />
        <div aria-hidden="true" className="h-4 w-52 rounded-[12px] bg-raised motion-safe:animate-pulse" data-loading-shape="subtitle" />
        <div aria-hidden="true" className="h-40 rounded-[12px] border border-border bg-raised motion-safe:animate-pulse" data-loading-shape="figure" />
        <div aria-hidden="true" className="h-80 rounded-[12px] border border-border bg-raised motion-safe:animate-pulse" data-loading-shape="list" />
      </div>
    </AppShell>
  );
}
