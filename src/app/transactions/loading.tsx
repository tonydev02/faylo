import { AppShell } from "@/components/app-shell";

// The Transactions shape: the title and the period control on one row, the toolbar, then three rows (#195, P-033). Radius 12px.
export default function TransactionsLoading() {
  return (
    <AppShell activeSection="transactions" loading wide>
      <div aria-busy="true" aria-label="Loading transactions" className="space-y-5" role="status">
        <span className="sr-only">Loading transactions</span>
        <div aria-hidden="true" className="flex flex-wrap items-center justify-between gap-3">
          <div className="h-8 w-44 rounded-[12px] bg-raised motion-safe:animate-pulse" data-loading-shape="title" />
          <div className="h-11 w-full rounded-[12px] bg-raised motion-safe:animate-pulse sm:w-[326px]" data-loading-shape="period" />
        </div>
        <div aria-hidden="true" className="h-11 w-24 rounded-[12px] bg-raised motion-safe:animate-pulse" data-loading-shape="toolbar" />
        <div aria-hidden="true" className="space-y-3">
          {[0, 1, 2].map((row) => <div className="h-14 rounded-[12px] bg-raised motion-safe:animate-pulse" data-loading-shape="row" key={row} />)}
        </div>
      </div>
    </AppShell>
  );
}
