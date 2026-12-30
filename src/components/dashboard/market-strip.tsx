import { Suspense } from "react";
import { marketCredits } from "@/lib/market/sources.ts";
import { MARKET_LABELS, type MarketCell, type MarketStripView } from "@/lib/market/strip-view.ts";

// The market strip (#272): three cells, display only. globals.css (.market-strip) lays them out by the strip's own width.
const SECTION = "market-strip rounded-[12px] border border-border bg-surface";

function Meta({ parts, stale }: { parts: readonly string[]; stale: string | null }) {
  return (
    <>
      <span className="market-meta">
        {parts.map((part, index) => <span className="whitespace-nowrap" key={part}>{index > 0 ? ` ·\u00a0${part}` : part}</span>)}
      </span>
      {stale !== null && <span className="market-meta text-amber">{stale}</span>}
    </>
  );
}

const CHANGE_TONES = { up: "text-mint", down: "text-clay", none: "text-muted" } as const;

function Cell({ cell }: { cell: MarketCell }) {
  const change = cell.price?.change ?? null;
  return (
    <div className="market-cell" data-market={cell.key}>
      <dt>
        <span className="market-label">{cell.label}</span>
        <Meta parts={cell.meta} stale={cell.stale} />
      </dt>
      <dd>
        {cell.price === null ? <span className="market-missing">{cell.missing}</span> : (
          <span className="market-value">
            {cell.price.text}
            {change !== null && (
              <span className={`market-change ${CHANGE_TONES[change.direction]}`}>
                <span aria-hidden="true">{change.text}</span>
                <span className="sr-only">{change.spoken}</span>
              </span>
            )}
          </span>
        )}
        {cell.detail !== null && <span className="market-detail">{cell.detail}</span>}
      </dd>
    </div>
  );
}

function MarketStrip({ view }: { view: MarketStripView }) {
  const credits = marketCredits();
  return (
    <section aria-label="Market prices" className={SECTION}>
      {view.kind === "unavailable"
        ? <p className="market-line">Market prices are unavailable. Try reloading the Dashboard.</p>
        : (
          <>
            <dl className="market-cells">{view.cells.map((cell) => <Cell cell={cell} key={cell.key} />)}</dl>
            {credits.length > 0 && <p className="market-credit">{credits.join(" · ")}</p>}
          </>
        )}
    </section>
  );
}

// The same size as the finished strip, so nothing moves when the prices arrive. Without scripts they cannot arrive:
// a line that says so then takes the place of the cells (globals.css).
function MarketStripLoading() {
  return (
    <section aria-busy="true" aria-label="Market prices" className={SECTION}>
      <p className="market-line market-no-script">Market prices need JavaScript, which is off in this browser.</p>
      <dl className="market-cells">
        {MARKET_LABELS.map(({ key, label, source }) => (
          <div className="market-cell is-loading" data-market={key} key={key}>
            <dt>
              <span className="market-label">{label}</span>
              <Meta parts={[source]} stale={null} />
            </dt>
            <dd>
              <span aria-hidden="true" className="market-wait" />
              <span aria-hidden="true" className="market-wait is-short" />
              <span className="sr-only">Loading</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

async function ArrivingMarketStrip({ strip }: { strip: Promise<MarketStripView> }) {
  return <MarketStrip view={await strip} />;
}

// Prices that are ready are part of the page, also without scripts. Prices still on their way stream in later, so the
// Dashboard never waits for them.
export function MarketStripSlot({ strip }: { strip: MarketStripView | Promise<MarketStripView> }) {
  if (!(strip instanceof Promise)) return <MarketStrip view={strip} />;
  return <Suspense fallback={<MarketStripLoading />}><ArrivingMarketStrip strip={strip} /></Suspense>;
}
