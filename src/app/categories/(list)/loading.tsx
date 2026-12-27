import { AppShell } from "@/components/app-shell";

const SHAPE = "rounded-[12px] bg-raised motion-safe:animate-pulse";

// The Categories shape (#228): the title with the period control and the add button, the three cards (one on phone), the tabs
// and search, then five rows. The heights are those of the Expenses tab. Radius 12px.
export default function CategoriesLoading() {
  return (
    <AppShell activeSection="categories" loading wide>
      <div aria-busy="true" aria-label="Loading categories" role="status">
        <span className="sr-only">Loading categories</span>
        <div aria-hidden="true" className="flex flex-wrap items-center justify-between gap-4">
          <div className={`h-[29px] w-36 min-[701px]:h-[31px] ${SHAPE}`} data-loading-shape="title" />
          <div className="flex w-full flex-wrap gap-3 min-[701px]:w-auto">
            <div className={`h-11 w-full min-[701px]:w-[326px] ${SHAPE}`} data-loading-shape="period" />
            <div className={`h-11 w-full min-[701px]:w-[149px] ${SHAPE}`} data-loading-shape="add" />
          </div>
        </div>
        <div aria-hidden="true" className="mt-4 grid gap-4 min-[701px]:mt-6 min-[701px]:grid-cols-3">
          <div className={`h-[283px] min-[701px]:h-[191px] ${SHAPE}`} data-loading-shape="figure" />
          <div className={`hidden min-[701px]:block min-[701px]:h-[191px] ${SHAPE}`} data-loading-shape="figure" />
          <div className={`hidden min-[701px]:block min-[701px]:h-[191px] ${SHAPE}`} data-loading-shape="figure" />
        </div>
        <div aria-hidden="true" className={`mt-5 h-24 min-[701px]:mt-8 min-[701px]:h-11 ${SHAPE}`} data-loading-shape="toolbar" />
        <div aria-hidden="true" className="mt-3 space-y-3 min-[701px]:mt-4">
          {[0, 1, 2, 3, 4].map((row) => <div className={`h-[53px] ${SHAPE}`} data-loading-shape="row" key={row} />)}
        </div>
      </div>
    </AppShell>
  );
}
