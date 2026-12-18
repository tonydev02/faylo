import Link from "next/link";
import { formatMoney } from "@/lib/accounts/money";
import { buildSpendingBreakdown, type SpendingBreakdown, type SpendingSlice } from "@/lib/dashboard/month-cards";
import type { MonthlyCategorySpending } from "@/lib/dashboard/repository";
import { CARD, EMPTY_BOX, TITLE, monthTag } from "@/components/dashboard/card-chrome";

const SLICE_COLORS = ["#80c7a2", "#418469", "#dfb49f", "#b4c7bb", "#e2d2a3"];
const OTHER_COLOR = "#68746e";
const TRACK_COLOR = "#262826";

function sliceColor(index: number, slice: SpendingSlice): string {
  return slice.key === "other" ? OTHER_COLOR : SLICE_COLORS[index] ?? OTHER_COLOR;
}

// Compact centre total, for example "¥563k" or "¥1.2M".
function compactYen(amount: string): string {
  const value = Number(amount);
  if (value < 1000) return formatMoney(amount, "JPY");
  if (value < 1_000_000) return `¥${Math.round(value / 1000)}k`;
  return `¥${(value / 1_000_000).toFixed(1)}M`;
}

function percentText(percent: number): string {
  return `${percent.toFixed(1)}%`;
}

function Donut({ breakdown }: { breakdown: SpendingBreakdown }) {
  const total = Number(breakdown.totalJpy);
  const arcs: { color: string; start: number; size: number }[] = [];
  let offset = 0;
  breakdown.slices.forEach((slice, index) => {
    const value = Number(slice.jpy);
    if (value <= 0 || total <= 0) return;
    const size = (100 * value) / total;
    arcs.push({ color: sliceColor(index, slice), start: offset, size });
    offset += size;
  });
  const description = [
    `Spending by category, total ${formatMoney(breakdown.totalJpy, "JPY")}.`,
    ...breakdown.slices.map((slice) => `${slice.label} ${formatMoney(slice.jpy, "JPY")}${slice.incomplete ? ", incomplete" : ""}.`),
  ].join(" ");

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[200px]">
      <svg aria-labelledby="spending-donut-title" className="absolute inset-0 size-full" role="img" viewBox="0 0 100 100">
        <title id="spending-donut-title">{description}</title>
        <g transform="rotate(-90 50 50)">
          <circle cx="50" cy="50" fill="none" pathLength="100" r="43.5" stroke={TRACK_COLOR} strokeWidth="10" />
          {arcs.map((arc) => {
            const dash = Math.max(0, arc.size - 0.45);
            return <circle cx="50" cy="50" strokeDashoffset={-arc.start} fill="none" key={`${arc.color}-${arc.start}`} pathLength="100" r="43.5" stroke={arc.color} strokeDasharray={`${dash} ${100 - dash}`} strokeWidth="10" />;
          })}
        </g>
      </svg>
      <div aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
        <span className="text-[13px] text-muted">Spent</span>
        <span className="text-[clamp(16px,4.2vw,24px)] font-semibold leading-none tracking-[-0.03em] tabular-nums text-ink">
          {total > 0 ? compactYen(breakdown.totalJpy) : "—"}
        </span>
      </div>
    </div>
  );
}

export function SpendingByCategoryCard({
  categoryRows,
  monthStart,
}: {
  categoryRows: MonthlyCategorySpending[] | null;
  monthStart: string;
}) {
  const breakdown = categoryRows === null ? null : buildSpendingBreakdown(categoryRows);
  return (
    <section aria-labelledby="category-spending-title" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 className={TITLE} id="category-spending-title">Spending by category</h2>
        <p className="text-[13px] text-muted">{monthTag(monthStart)}</p>
      </div>
      {breakdown === null ? (
        <p className="account-form-message mt-5" role="alert">Category spending is unavailable. Check the dashboard reporting migration.</p>
      ) : breakdown.slices.length === 0 ? (
        <div className={`mt-4 ${EMPTY_BOX}`}>
          No category spending this month. <Link className="font-medium text-mint underline underline-offset-4" href="/transactions/new">Add transaction</Link>
        </div>
      ) : (
        <>
          <div className="my-auto grid grid-cols-[minmax(0,40%)_minmax(0,1fr)] items-center gap-4 py-5">
            <Donut breakdown={breakdown} />
            <ul className="grid min-w-0 gap-3 text-[14px]">
              {breakdown.slices.map((slice, index) => (
                <li className="flex min-w-0 items-center justify-between gap-3" key={slice.key}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="size-[9px] shrink-0 rounded-[3px]" style={{ backgroundColor: sliceColor(index, slice) }} />
                    <span className="min-w-0">
                      <span className="block break-words text-ink">{slice.label}</span>
                      {slice.incomplete && <span className="block text-[11px] text-[#e6b6a1]">Incomplete · rate missing</span>}
                      {slice.categoryCount > 1 && <span className="block text-[11px] text-muted">{slice.categoryCount} categories</span>}
                    </span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-right font-medium tabular-nums text-ink">{formatMoney(slice.jpy, "JPY")}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-3 text-[13px] text-muted">
            <span>Largest category</span>
            <span className="text-right font-medium text-ink">
              {breakdown.largest === null
                ? "—"
                : `${breakdown.largest.label} · ${percentText(breakdown.largest.percent)}${breakdown.incomplete ? " · incomplete" : ""}`}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
