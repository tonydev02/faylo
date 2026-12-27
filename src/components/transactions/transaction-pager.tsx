import { formatCount } from "@/lib/accounts/money";
import { pageStatusLabel } from "@/lib/transactions/pager";
import { PagerLink } from "./pager-link";

// The Transactions list pager (#161). Server-rendered: every href is built by the caller. Previous and Next stay in place
// as plain spans on the first and last page, with the reason in hidden text. The page numbers show on desktop; phone shows
// "Page N of M" instead.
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
        ? (
          <PagerLink className="tx-pager-step" href={previousHref} rel="prev">
            <Chevron direction="left" /><span className="tx-pager-label">Previous</span><span className="sr-only"> page</span>
          </PagerLink>
        )
        : (
          <span className="tx-pager-step is-disabled">
            <Chevron direction="left" /><span className="tx-pager-label">Previous</span><span className="sr-only"> page, unavailable: this is the first page</span>
          </span>
        )}
      {items !== null && (
        <ul className="tx-pager-pages">
          {items.map((item, index) => {
            if (item.type === "gap") {
              return (
                <li className="tx-pager-item" key={`gap-${index}`}>
                  <span aria-hidden="true" className="tx-pager-gap">⋯</span>
                  <span className="sr-only">pages skipped</span>
                </li>
              );
            }
            if (item.page === current) {
              return (
                <li className="tx-pager-item" key={item.page}>
                  <span aria-current="page" className="tx-pager-number is-current"><span className="sr-only">Page </span>{item.page}</span>
                </li>
              );
            }
            return (
              <li className="tx-pager-item" key={item.page}>
                <PagerLink className="tx-pager-number" href={item.href}><span className="sr-only">Page </span>{item.page}</PagerLink>
              </li>
            );
          })}
        </ul>
      )}
      {count !== null && <span className="tx-pager-status">{pageStatusLabel(current, count, formatCount)}</span>}
      {nextHref
        ? (
          <PagerLink className="tx-pager-step" href={nextHref} rel="next">
            <span className="tx-pager-label">Next</span><span className="sr-only"> page</span><Chevron direction="right" />
          </PagerLink>
        )
        : (
          <span className="tx-pager-step is-disabled">
            <span className="tx-pager-label">Next</span><span className="sr-only"> page, unavailable: this is the last page</span><Chevron direction="right" />
          </span>
        )}
    </nav>
  );
}
