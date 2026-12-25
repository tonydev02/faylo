"use client";

import { useState } from "react";
import { InvestmentValueForm } from "@/components/accounts/investment-value-forms";

// The Update value action of an investment's value block (#136). The button is replaced by the value form when chosen,
// as in the approved mockup; Cancel brings the button back without saving.
// The key changes after each saved value (the page's notice and value), so a saved panel comes back closed.
export function UpdateValuePanel({ accountId, currencyCode, currentValue, defaultDate }: {
  accountId: string;
  currencyCode: string;
  currentValue: string | null;
  defaultDate: string;
}) {
  const [open, setOpen] = useState(false);

  if (open) {
    return (
      <div className="account-update-value">
        <InvestmentValueForm accountId={accountId} currencyCode={currencyCode} currentValue={currentValue} defaultDate={defaultDate} firstValue={false} onCancel={() => setOpen(false)} />
      </div>
    );
  }
  return (
    <div className="account-update-value">
      <button className="account-btn-secondary account-update-value-toggle" onClick={() => setOpen(true)} type="button">
        Update value
      </button>
    </div>
  );
}
