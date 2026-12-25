"use client";

import { Fragment, useState, type ReactNode } from "react";
import { limitedRows } from "@/lib/accounts/drawer-view";

// The rows of a drawer disclosure (#136): the latest 3 while closed to "See all", which then shows every row. Without a
// "See all" label the rest is reached another way (Actual movements ends with See all in Transactions).
export function LimitedRows({ rows, limit = 3, showAllLabel, initialShowAll = false }: {
  rows: { key: string; node: ReactNode }[];
  limit?: number;
  showAllLabel?: string;
  // A row the page must show (a gold entry opened from its link, #111) starts with every row shown.
  initialShowAll?: boolean;
}) {
  const [showAll, setShowAll] = useState(initialShowAll);
  const { shown, hiddenCount } = limitedRows(rows, limit, showAll);
  return (
    <>
      <ol className="account-movement-list">
        {shown.map((row) => <Fragment key={row.key}>{row.node}</Fragment>)}
      </ol>
      {showAllLabel && hiddenCount > 0 && (
        <button className="account-drawer-see-all" onClick={() => setShowAll(true)} type="button">{showAllLabel}</button>
      )}
    </>
  );
}
