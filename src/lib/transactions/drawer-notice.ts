// The notice shown at the top of the transaction drawer after a save or a lookup (#132). Pure: no database and no
// provider calls. The workspace reads the notice from the URL and passes the value here.

const SAVE_NOTICES = ["created", "settled", "transferred", "adjusted", "corrected", "voided"];
export const FX_NOTICE_VALUES = ["updated", "retry", "suggested", "changed", "unconfirmed", "already", "not-applicable", "save-failed"];

// Notices where the rate was not saved are warnings. A saved rate, a lookup-only retry and other notices stay success-toned.
const NOTHING_SAVED_NOTICES = new Set(["fx-changed", "fx-unconfirmed", "fx-already", "fx-not-applicable", "fx-save-failed"]);

// `notice` carries a save result and `fx` a rate result. A rate result is returned as "fx-<value>".
export function parseSuccessNotice(notice: string, fx: string): string | null {
  if (SAVE_NOTICES.includes(notice)) return notice;
  return FX_NOTICE_VALUES.includes(fx) ? `fx-${fx}` : null;
}

export function isWarningNotice(success: string | null): boolean {
  return success !== null && NOTHING_SAVED_NOTICES.has(success);
}

export function successMessage(success: string | null): string | null {
  switch (success) {
    case "created": return "Transaction posted. The native amount and economic date are unchanged.";
    case "settled": return "Card settlement recorded. The selected account balance reflects it from the payment date; spending totals are unchanged.";
    case "transferred": return "Transfer posted. Both actual account movements are recorded; income and spending totals are unchanged.";
    case "adjusted": return "Balance adjustment posted with its explanation. The opening balance remains unchanged.";
    case "corrected": return "Correction saved. The original remains in history as a voided event.";
    case "voided": return "Transaction voided. Its audit details remain in history.";
    case "fx-updated": return "Manual reporting rate saved as a new immutable FX revision. The native transaction is unchanged.";
    case "fx-retry": return "Historical lookup retried. Nothing was saved; the native amount remains unchanged.";
    case "fx-suggested": return "Suggested rate saved as an automatic Frankfurter reporting rate. The native transaction is unchanged.";
    case "fx-changed": return "Frankfurter's rate changed before you confirmed, so nothing was saved. Review the new suggested rate below.";
    case "fx-unconfirmed": return "Couldn't confirm the rate with Frankfurter. Nothing was saved.";
    case "fx-already": return "This transaction already has a rate. Nothing was saved.";
    case "fx-not-applicable": return "This transaction no longer needs a suggested rate. Nothing was saved.";
    case "fx-save-failed": return "Couldn't save the rate. Nothing was saved.";
    default: return null;
  }
}
