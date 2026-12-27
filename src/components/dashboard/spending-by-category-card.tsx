import Link from "next/link";
import { formatMoney } from "@/lib/accounts/money";
import { RATE_MISSING } from "@/lib/missing-rate-labels";
import { Amount } from "@/components/dashboard/amount-visibility";
import { CategoryIcon } from "@/components/categories/category-icon";
import { CategoryCardHeader, CategoryRowLink, MoreLink } from "@/components/dashboard/category-card-parts";
import { PARENT_ROW_LIMIT, buildSpendingBreakdown, categoriesHref, sliceShare, type SpendingBreakdown, type SpendingSlice } from "@/lib/dashboard/month-cards";
import { compactJpy } from "@/lib/dashboard/presentation";
import type { MonthlyCategoryRollupRow } from "@/lib/categories/rollup";
import { categoryAppearance, type ListCategory } from "@/lib/transactions/list-rows";
import type { CategoryTint } from "@/lib/categories/tints";
import { CARD, EMPTY_BOX } from "@/components/dashboard/card-chrome";

const SLICE_COLORS = ["var(--color-mint)", "var(--color-moss)", "var(--color-peach)", "var(--color-sage)", "var(--color-amber)"];
const OTHER_COLOR = "var(--color-stone)";
const TRACK_COLOR = "var(--color-track)";

function sliceColor(index: number, slice: SpendingSlice): string {
  return slice.key === "other" ? OTHER_COLOR : SLICE_COLORS[index] ?? OTHER_COLOR;
}

function percentText(percent: string): string {
  return `${percent}%`;
}

const FLAT_GAP = 0.45;
// Two parents can share a tint, so the segments stand further apart after the setup.
const PARENT_GAP = 1;

function tintColor(tint: CategoryTint): string {
  return tint === "neutral" ? "var(--color-chip-neutral-ink)" : `var(--color-tint-${tint})`;
}

function Donut({ breakdown, colorOf, gap }: { breakdown: SpendingBreakdown; colorOf: (slice: SpendingSlice, index: number) => string; gap: number }) {
  const total = Number(breakdown.totalJpy);
  const arcs: { color: string; start: number; size: number }[] = [];
  let offset = 0;
  breakdown.slices.forEach((slice, index) => {
    if (slice.jpy === null || total <= 0) return;
    const value = Number(slice.jpy);
    if (value <= 0) return;
    const size = (100 * value) / total;
    arcs.push({ color: colorOf(slice, index), start: offset, size });
    offset += size;
  });
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[200px]">
      <svg aria-hidden="true" className="absolute inset-0 size-full" focusable="false" viewBox="0 0 100 100">
        <g transform="rotate(-90 50 50)">
          <circle cx="50" cy="50" fill="none" pathLength="100" r="43.5" stroke={TRACK_COLOR} strokeWidth="10" />
          {arcs.map((arc) => {
            const dash = Math.max(Math.min(arc.size, gap === FLAT_GAP ? 0 : 0.4), arc.size - gap);
            return <circle cx="50" cy="50" strokeDashoffset={-arc.start} fill="none" key={`${arc.color}-${arc.start}`} pathLength="100" r="43.5" stroke={arc.color} strokeDasharray={`${dash} ${100 - dash}`} strokeWidth="10" />;
          })}
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
        <span className="text-[13px] text-muted">Spent</span>
        <Amount className="text-[clamp(16px,4.2vw,24px)] font-semibold leading-none tracking-[-0.03em] tabular-nums text-ink">
          {total > 0 ? compactJpy(breakdown.totalJpy) : "—"}
        </Amount>
      </div>
    </div>
  );
}

function LargestCategory({ breakdown }: { breakdown: SpendingBreakdown }) {
  return (
    <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-[13px] text-muted">
      <span>Largest category</span>
      <span className="text-right font-medium text-ink">
        {breakdown.largest === null
          ? "—"
          : <>{`${breakdown.largest.label} · `}<Amount>{percentText(breakdown.largest.percent)}</Amount>{breakdown.incomplete ? " · incomplete" : ""}</>}
      </span>
    </div>
  );
}

// Before the category setup: the flat card.
function FlatSpending({ breakdown }: { breakdown: SpendingBreakdown }) {
  return (
    <>
      <div className="my-auto grid grid-cols-[minmax(0,34%)_minmax(0,1fr)] items-center gap-4 py-5 sm:grid-cols-[minmax(0,40%)_minmax(0,1fr)]">
        <Donut breakdown={breakdown} colorOf={(slice, index) => sliceColor(index, slice)} gap={FLAT_GAP} />
        <ul className="grid min-w-0 gap-3 text-[14px]">
          {breakdown.slices.map((slice, index) => (
            <li className="flex min-w-0 items-center justify-between gap-3" key={slice.key}>
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="size-[9px] shrink-0 rounded-[3px]" style={{ backgroundColor: sliceColor(index, slice) }} />
                <span className="min-w-0">
                  <span className="block break-words text-ink">{slice.label}</span>
                  {slice.incomplete && <span className="block text-[11px] text-amber">{RATE_MISSING}</span>}
                  {slice.categoryCount > 1 && <span className="block text-[11px] text-muted">{slice.categoryCount} categories</span>}
                </span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-right font-medium tabular-nums text-ink">{slice.jpy === null ? "—" : <Amount>{formatMoney(slice.jpy, "JPY")}</Amount>}</span>
            </li>
          ))}
        </ul>
      </div>
      <LargestCategory breakdown={breakdown} />
    </>
  );
}

// After the setup (#201): parents with their subcategories rolled up. Each row's tile is the key to its donut segment.
function ParentSpending({ breakdown, categories, periodKey }: { breakdown: SpendingBreakdown; categories: Map<string, ListCategory>; periodKey: string | null }) {
  const appearance = (slice: SpendingSlice) => categoryAppearance(slice.label, categories.get(slice.key) ?? null);
  const moreCount = breakdown.slices.find((slice) => slice.key === "other")?.categoryCount ?? 0;
  return (
    <>
      <div className="mx-auto w-full max-w-[160px] pt-5">
        <Donut breakdown={breakdown} colorOf={(slice) => (slice.key === "other" ? OTHER_COLOR : tintColor(appearance(slice).tint))} gap={PARENT_GAP} />
      </div>
      <ul className="my-3 divide-y divide-border">
        {breakdown.slices.map((slice) => {
          const other = slice.key === "other";
          const { icon, tint } = appearance(slice);
          const share = sliceShare(slice, breakdown);
          return (
            <li className="relative flex min-h-[52px] items-center gap-3 py-2" key={slice.key}>
              {other
                ? <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center"><span className="size-[9px] rounded-[3px]" style={{ backgroundColor: OTHER_COLOR }} /></span>
                : <span aria-hidden="true" className="tx-tile dash-tile" data-tint={tint}><CategoryIcon icon={icon} /></span>}
              <span className="min-w-0 flex-1">
                {other ? <span className="text-[15px] font-medium text-ink">{slice.label}</span> : <CategoryRowLink href={categoriesHref(periodKey, slice.key)} name={slice.label} />}
                {slice.incomplete && <span className="block text-[12px] text-amber">{RATE_MISSING}</span>}
                {slice.categoryCount > 1 && <span className="block text-[12px] text-muted">{`${slice.categoryCount} categories`}</span>}
              </span>
              <span className="shrink-0 whitespace-nowrap text-right text-[14px] tabular-nums text-muted">
                {slice.jpy === null ? "—" : <Amount className="font-medium text-ink">{formatMoney(slice.jpy, "JPY")}</Amount>}
                {share !== null && <>{" · "}<Amount>{percentText(share)}</Amount></>}
              </span>
            </li>
          );
        })}
      </ul>
      <LargestCategory breakdown={breakdown} />
      <div className="pt-1"><MoreLink count={moreCount} href={categoriesHref(periodKey)} noun="categories" /></div>
    </>
  );
}

export function SpendingByCategoryCard({
  categories,
  categoryRows,
  periodKey,
  periodName,
  twoLayer,
}: {
  categories: Map<string, ListCategory>;
  categoryRows: MonthlyCategoryRollupRow[] | null;
  periodKey: string | null;
  periodName: string | null;
  twoLayer: boolean;
}) {
  const breakdown = categoryRows === null ? null : buildSpendingBreakdown(categoryRows, twoLayer ? PARENT_ROW_LIMIT : undefined);
  return (
    <section aria-labelledby="category-spending-title" className={CARD}>
      <CategoryCardHeader id="category-spending-title" periodName={twoLayer ? periodName : null} title="Spending by category" />
      {breakdown === null ? (
        <p className="account-form-message mt-5" role="alert">Category spending is unavailable. Try reloading the Dashboard.</p>
      ) : breakdown.slices.length === 0 ? (
        <div className={`mt-4 ${EMPTY_BOX}`}>
          No category spending this period. <Link className="font-medium text-mint underline underline-offset-4" href="/transactions/new">Add transaction</Link>
        </div>
      ) : twoLayer ? (
        <ParentSpending breakdown={breakdown} categories={categories} periodKey={periodKey} />
      ) : (
        <FlatSpending breakdown={breakdown} />
      )}
    </section>
  );
}
