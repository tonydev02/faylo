"use client";

import { useAmountsHidden } from "@/components/dashboard/amount-visibility";

// Budget share bar. The fill is a shape; while amounts are hidden the share is not exposed to assistive technology.
export function BudgetBar({ label, fillPercent, toneClass }: { label: string; fillPercent: number; toneClass: string }) {
  const hidden = useAmountsHidden();
  const valueProps = hidden
    ? { "aria-valuetext": "Amount hidden" }
    : { "aria-valuenow": fillPercent };
  return (
    <div
      aria-label={`${label} budget progress`}
      aria-valuemax={100}
      aria-valuemin={0}
      className="mt-2 h-2 overflow-hidden rounded-full bg-meter-alt"
      role="progressbar"
      {...valueProps}
    >
      <div className={`h-full rounded-full ${toneClass}`} style={{ width: `${fillPercent}%` }} />
    </div>
  );
}
