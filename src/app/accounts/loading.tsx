import { AppShell } from "@/components/app-shell";

// Each view renders its own shell, so the fallback renders one too: the sidebar and top bar stay on screen while the route
// loads (#162, #173). The shapes follow the page: title, one figure card and one list card (#195, P-033). Radius 12px.
export default function AccountsLoading() {
  return (
    <AppShell activeSection="accounts" loading wide>
      {/* The offsets follow the page: its header starts 20px lower on desktop and 12px higher on phone. */}
      <div aria-busy="true" aria-live="polite" className="-mt-3 md:mt-0 md:pt-5">
        <p className="sr-only" role="status">Loading accounts</p>
        <div aria-hidden="true" className="h-7 w-36 rounded-[12px] bg-raised motion-safe:animate-pulse md:h-8" data-loading-shape="title" />
        <div aria-hidden="true" className="mt-2 h-3 w-52 rounded-[12px] bg-raised motion-safe:animate-pulse" data-loading-shape="subtitle" />
        <div aria-hidden="true" className="mt-5 h-[146px] rounded-[12px] border border-border bg-raised motion-safe:animate-pulse md:h-[170px]" data-loading-shape="figure" />
        <div aria-hidden="true" className="mt-3 h-80 rounded-[12px] border border-border bg-raised motion-safe:animate-pulse md:mt-4" data-loading-shape="list" />
      </div>
    </AppShell>
  );
}
