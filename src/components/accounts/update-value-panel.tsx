"use client";

import { useId, useState } from "react";
import { InvestmentValueForm } from "@/components/accounts/investment-value-forms";

// The Update value action of an investment's value block (#136). Collapsed until chosen; Cancel closes it without saving.
// The key changes after each saved value (the page's notice and value), so a saved panel comes back closed.
export function UpdateValuePanel({ accountId, currencyCode, defaultDate }: {
  accountId: string;
  currencyCode: string;
  defaultDate: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className="account-update-value">
      <button aria-controls={panelId} aria-expanded={open} className="account-update-value-toggle" onClick={() => setOpen((value) => !value)} type="button">
        Update value
      </button>
      <div hidden={!open} id={panelId}>
        {open ? <InvestmentValueForm accountId={accountId} currencyCode={currencyCode} defaultDate={defaultDate} firstValue={false} onCancel={() => setOpen(false)} /> : null}
      </div>
    </div>
  );
}
