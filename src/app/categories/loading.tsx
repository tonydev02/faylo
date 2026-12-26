import { AppShell } from "@/components/app-shell";

// The Categories shape: title, three summary cards and the list card (#195, P-033). Radius 12px.
export default function CategoriesLoading() {
  return (
    <AppShell activeSection="categories" loading wide>
      <div aria-busy="true" aria-live="polite" className="space-y-6">
        <p className="sr-only" role="status">Loading categories</p>
        <div aria-hidden="true" className="h-8 w-40 rounded-[12px] bg-surface motion-safe:animate-pulse" data-loading-shape="title" />
        <div className="grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((item) => <div aria-hidden="true" className="h-28 rounded-[12px] border border-border bg-surface motion-safe:animate-pulse" data-loading-shape="summary" key={item} />)}
        </div>
        <div aria-hidden="true" className="h-96 rounded-[12px] border border-border bg-surface motion-safe:animate-pulse" data-loading-shape="list" />
      </div>
    </AppShell>
  );
}
