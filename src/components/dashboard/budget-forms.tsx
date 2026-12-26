"use client";

import Link from "next/link";
import { useActionState, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { saveCategoryBudgetAction, saveMonthlyBudgetAction } from "@/app/budgets/actions";
import { BudgetCloseContext } from "@/components/categories/budget-toggle";
import { caretAfterDigits, formatBudgetInput, nextBudgetInput, submittedBudgetInput } from "@/lib/categories/budget-amount";
import type { BudgetActionState } from "@/lib/dashboard/validation";

const INITIAL_STATE: BudgetActionState = {};

// A refusal can carry one follow-up link (#145): "Raise the monthly budget first." opens the monthly budget drawer.
// The message sits under the input, above the action row (#152).
function ActionMessage({ state }: { state: BudgetActionState }) {
  if (!state.message) return null;
  return (
    <p className={state.kind === "success" ? "cat-budget-message cat-budget-message-success" : "cat-budget-message"} role={state.kind === "success" ? "status" : "alert"}>
      {state.message}
      {state.action && <>{" "}<Link className="cat-link" data-confirm-discard="true" href={state.action.href} scroll={false}>{state.action.label}</Link></>}
    </p>
  );
}

function useDraftSaveSignal(state: BudgetActionState) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.kind === "success") {
      formRef.current?.dispatchEvent(new Event("masterdetaildraftsaved", { bubbles: true }));
    }
  }, [state]);
  return formRef;
}

// The budget form of the Categories drawers (#152, the mockup's edit-budget state), for one category or for the period's
// monthly budget (#145, monthly = true, no categoryId). The input shows thousands separators; the submitted limitJpy is
// the whole-yen digits (see src/lib/categories/budget-amount.ts). An empty limitJpy means no budget is set yet: the form
// saves a first budget and offers no removal. Cancel is shown only inside the drawer's toggle, which closes the form (not
// for archived rows, which have no toggle).
export function BudgetEditor({
  categoryId,
  categoryName,
  monthStart,
  limitJpy,
  editable,
  monthly = false,
}: {
  categoryId?: string;
  categoryName: string;
  monthStart: string;
  limitJpy: string;
  editable: boolean;
  monthly?: boolean;
}) {
  const closeForm = useContext(BudgetCloseContext);
  const [state, formAction, pending] = useActionState(monthly ? saveMonthlyBudgetAction : saveCategoryBudgetAction, INITIAL_STATE);
  const formRef = useDraftSaveSignal(state);
  // The typed text is kept only for the saved amount it was typed against: after a save or a removal the prop changes and
  // the input shows the saved amount again, without an effect.
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null);
  const limit = draft !== null && draft.base === limitJpy ? draft.text : formatBudgetInput(limitJpy);
  // The caret goes back to the owner's place after the input is regrouped (see caretAfterDigits).
  const amountRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caretRef.current !== null && amountRef.current) {
      amountRef.current.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  });
  const inputId = monthly ? "monthly-budget-limit" : `budget-limit-${categoryId}`;
  // The accessible name is the visible label followed by the drawer's title (WCAG 2.5.3), e.g. "Monthly limit · JPY Groceries".
  const labelId = useId();
  const titleId = useId();
  return (
    <form action={formAction} className="cat-budget-form" data-draft-guard="true" data-draft-submit="true" ref={formRef}>
      {categoryId && <input name="categoryId" type="hidden" value={categoryId} />}
      <input name="monthStart" type="hidden" value={monthStart} />
      <input name="limitJpy" type="hidden" value={submittedBudgetInput(limit)} />
      <label className="cat-budget-label" htmlFor={inputId} id={labelId}>Monthly limit · JPY</label>
      <div className="cat-budget-yen">
        <span aria-hidden="true">¥</span>
        <input aria-labelledby={`${labelId} ${titleId}`} autoComplete="off" disabled={!editable || pending} id={inputId} inputMode="numeric" onChange={(event) => {
          const target = event.target;
          const digitsBeforeCaret = target.value.slice(0, target.selectionStart ?? target.value.length).replace(/\D/g, "").length;
          const text = nextBudgetInput(limit, target.value);
          caretRef.current = caretAfterDigits(text, digitsBeforeCaret);
          setDraft({ base: limitJpy, text });
        }} ref={amountRef} type="text" value={limit} />
      </div>
      <span className="sr-only" id={titleId}>{categoryName}</span>
      <ActionMessage state={state} />
      <div className="cat-budget-actions">
        {limitJpy !== "" && <button className="cat-budget-remove" disabled={pending} formNoValidate name="intent" type="submit" value="remove">Remove budget</button>}
        {closeForm && <button className="cat-secondary-button" onClick={closeForm} type="button">Cancel</button>}
        <button className="cat-primary-button" disabled={!editable || pending} name="intent" type="submit" value="save">{pending ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
