import { AppShell } from "@/components/app-shell";

// The Transactions shape: title, the toolbar and the list (#195, P-033). Full width, like the page; radius 12px.
export default function TransactionsLoading() {
  return (
    <AppShell activeSection="transactions" loading wide>
      <div aria-busy="true" aria-label="Loading transactions" className="space-y-5" role="status">
        <span className="sr-only">Loading transactions</span>
        <div aria-hidden="true" className="h-9 w-56 rounded-[12px] bg-surface motion-safe:animate-pulse" data-loading-shape="title" />
        <div aria-hidden="true" className="h-11 rounded-[12px] bg-surface motion-safe:animate-pulse" data-loading-shape="toolbar" />
        <div aria-hidden="true" className="h-96 rounded-[12px] border border-border bg-surface motion-safe:animate-pulse" data-loading-shape="list" />
      </div>
    </AppShell>
  );
}
