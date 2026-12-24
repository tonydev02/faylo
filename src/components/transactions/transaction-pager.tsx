import Link from "next/link";

// The Transactions list pager (#161). Server-rendered: every href is built by the caller. Previous and Next stay in place
// as disabled spans on the first and last page. The page numbers show on desktop; phone shows "Page N of M" instead.
type PagerItem = { type: "page"; page: number; href: string } | { type: "gap" };

type Props = {
  current: number;
  // The page count, or null when it is unknown: then the pager shows Previous and Next only.
  count: number | null;
  items: PagerItem[] | null;
  previousHref: string | null;
  nextHref: string | null;
};

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg aria-hidden="true" className="tx-pager-chevron" fill="none" viewBox="0 0 24 24">
      <path d={direction === "left" ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}

export function TransactionPager({ current, count, items, previousHref, nextHref }: Props) {
  return (
    <nav aria-label="Transaction history pages" className="tx-pager">
      {previousHref
        ? <Link className="tx-pager-step" data-confirm-discard="true" href={previousHref} scroll={false}><Chevron direction="left" /><span className="tx-pager-label">Previous</span></Link>
        : <span aria-disabled="true" className="tx-pager-step is-disabled"><Chevron direction="left" /><span className="tx-pager-label">Previous</span></span>}
      {items !== null && (
        <span className="tx-pager-pages">
          {items.map((item, index) => {
            if (item.type === "gap") return <span aria-hidden="true" className="tx-pager-gap" key={`gap-${index}`}>…</span>;
            if (item.page === current) {
              return <span aria-current="page" className="tx-pager-number is-current" key={item.page}><span className="sr-only">Page </span>{item.page}</span>;
            }
            return <Link className="tx-pager-number" data-confirm-discard="true" href={item.href} key={item.page} scroll={false}><span className="sr-only">Page </span>{item.page}</Link>;
          })}
        </span>
      )}
      {count !== null && <span className="tx-pager-status">Page {current} of {count}</span>}
      {nextHref
        ? <Link className="tx-pager-step" data-confirm-discard="true" href={nextHref} scroll={false}><span className="tx-pager-label">Next</span><Chevron direction="right" /></Link>
        : <span aria-disabled="true" className="tx-pager-step is-disabled"><span className="tx-pager-label">Next</span><Chevron direction="right" /></span>}
    </nav>
  );
}
