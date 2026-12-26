"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef } from "react";
import { copyMonthToDefaultsAction, saveDefaultBudgetAction } from "@/app/categories/defaults/actions";
import { BudgetAmountField } from "@/components/dashboard/budget-amount-field";
import { ActionMessage } from "@/components/dashboard/budget-forms";
import type { BudgetActionState } from "@/lib/dashboard/validation";

const INITIAL_STATE: BudgetActionState = {};

// One default (#193). budget is "monthly" or a category id. limitJpy is the budget's own default, "" when it has none.
export function DefaultBudgetForm({ budget, budgetName, cancelHref, limitJpy, open }: {
  budget: string;
  budgetName: string;
  cancelHref: string;
  limitJpy: string;
  open: string;
}) {
  const [state, formAction, pending] = useActionState(saveDefaultBudgetAction, INITIAL_STATE);
  const saveRef = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  const refused = state.kind === "error" && state.field === "limitJpy";
  // Any other error: the pressed button was disabled while the save ran, which drops its focus.
  useEffect(() => {
    if (state.kind === "error" && state.field === undefined) saveRef.current?.focus();
  }, [state]);
  return (
    <form action={formAction} className="cat-budget-form" data-draft-guard="true" data-draft-submit="true" onKeyDown={(event) => {
      // Enter saves. Remove comes before Save in the form, so an implicit submit would remove the default.
      if (event.key !== "Enter" || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
      event.preventDefault();
      if (saveRef.current && !saveRef.current.disabled) event.currentTarget.requestSubmit(saveRef.current);
    }}>
      <input name="budget" type="hidden" value={budget} />
      <input name="open" type="hidden" value={open} />
      <BudgetAmountField budgetName={budgetName} disabled={pending} inputId="default-budget-limit" limitJpy={limitJpy} messageId={messageId} refusedBy={refused ? state : null} />
      <ActionMessage id={messageId} state={state} />
      <p className="cat-apply-single">Applies to this month and later months without a custom value. Past months do not change.</p>
      <div className="cat-budget-actions">
        {limitJpy !== "" && <button className="cat-budget-remove" disabled={pending} formNoValidate name="intent" type="submit" value="remove">Remove default</button>}
        <Link className="cat-secondary-button" href={cancelHref} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending} name="intent" ref={saveRef} type="submit" value="save">{pending ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}

export function CopyMonthForm({ label, periodKey }: { label: string; periodKey: string }) {
  const [state, formAction, pending] = useActionState(copyMonthToDefaultsAction, INITIAL_STATE);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  // The button is disabled while the copy runs, which drops its focus.
  useEffect(() => {
    if (state.kind === "error") buttonRef.current?.focus();
  }, [state]);
  return (
    <form action={formAction} className="cat-default-copy">
      <input name="periodKey" type="hidden" value={periodKey} />
      <button aria-describedby={state.message ? messageId : undefined} className="cat-primary-button" disabled={pending} ref={buttonRef} type="submit">{pending ? "Copying…" : label}</button>
      <ActionMessage id={messageId} state={state} />
    </form>
  );
}

// The notice after a change. After a copy the button that had the focus is gone, so the notice takes it; after a save or a
// removal the drawer returns the focus to the row's button.
export function DefaultBudgetsNoticeLine({ takeFocus, text }: { takeFocus: boolean; text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (takeFocus) ref.current?.focus();
  }, [takeFocus]);
  return <p className="cat-notice" ref={ref} role="status" tabIndex={-1}>{text}</p>;
}
