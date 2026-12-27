import { AppShell } from "@/components/app-shell";

const SHAPE = "rounded-[12px] bg-raised motion-safe:animate-pulse";

// The Default budgets shape (#228): the back link, the title and its two-line intro, the Overall card, then the category rows.
export default function DefaultBudgetsLoading() {
  return (
    <AppShell activeSection="categories" loading wide>
      <div aria-busy="true" aria-label="Loading default budgets" role="status">
        <span className="sr-only">Loading default budgets</span>
        <div aria-hidden="true">
          <div className="flex h-11 items-center"><div className={`h-4 w-24 ${SHAPE}`} data-loading-shape="back" /></div>
          <div className={`h-[29px] w-48 min-[701px]:h-[31px] ${SHAPE}`} data-loading-shape="title" />
          <div className={`mt-2 h-[42px] w-full max-w-[640px] ${SHAPE}`} data-loading-shape="subtitle" />
          <div className={`mt-7 h-5 w-16 ${SHAPE}`} data-loading-shape="heading" />
          <div className={`mt-2 h-[173px] ${SHAPE}`} data-loading-shape="figure" />
          <div className={`mt-7 h-5 w-36 ${SHAPE}`} data-loading-shape="heading" />
          <div className="mt-2 space-y-3">
            {[0, 1, 2, 3, 4].map((row) => <div className={`h-[53px] ${SHAPE}`} data-loading-shape="row" key={row} />)}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
