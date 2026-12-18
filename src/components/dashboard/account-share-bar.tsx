"use client";

import { useAmountsHidden } from "@/components/dashboard/amount-visibility";

// Asset share bar for the Accounts table. The fill is a shape, so it is emptied while amounts are hidden.
export function AccountShareBar({ percent }: { percent: string | null }) {
  const hidden = useAmountsHidden();
  const width = hidden || percent === null ? 0 : Math.min(100, Math.max(0, Number(percent)));
  return (
    <span aria-hidden="true" className="block h-[7px] min-w-0 flex-1 overflow-hidden rounded-full bg-[#303230]">
      <span className="block h-full rounded-full bg-mint" style={{ width: `${width}%` }} />
    </span>
  );
}
