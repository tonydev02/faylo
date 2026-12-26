"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { saveCategoryBudgetAction, saveMonthlyBudgetAction } from "@/app/budgets/actions";
import { BudgetCloseContext } from "@/components/categories/budget-toggle";
import { caretAfterDigits, formatBudgetInput, nextBudgetInput, submittedBudgetInput } from "@/lib/categories/budget-amount";
import type { ApplyMode } from "@/lib/categories/budget-controls";
import { mergeOpenParents, parseOpenParents } from "@/lib/categories/open-parents";
import { monthYearName } from "@/lib/dashboard/period-navigation";
import type { BudgetActionState } from "@/lib/dashboard/validation";

const INITIAL_STATE: BudgetActionState = {};

// A refusal can carry one follow-up link (#145): "Raise the monthly budget first." opens the monthly budget drawer.
// The message sits under the input, above the action row (#152).
// The link keeps the parents the owner has open (#200 W14), and when it does not select a drawer, focus moves to the
// expander of the parent it names once the drawer closes.
function ActionMessage({ state, id }: { state: BudgetActionState; id: string }) {
  const searchParams = useSearchParams();
  if (!state.message) return null;
  const action = state.action;
  const href = action ? mergeOpenParents(action.href, searchParams.get("open") ?? "") : null;
  const named = action ? parseOpenParents(new URL(action.href, "https://faylo.invalid").searchParams.get("open") ?? "")[0] : undefined;
  const focusAfterClose = action && !new URL(action.href, "https://faylo.invalid").searchParams.has("selected") && named ? `cat-expander-${named}` : undefined;
  return (
    <div className="cat-budget-refusal">
      <p className={state.kind === "success" ? "cat-budget-message cat-budget-message-success" : "cat-budget-message cat-budget-message-refusal"} id={id} role={state.kind === "success" ? "status" : "alert"}>
        {state.message}
      </p>
      {action && href && <Link className="cat-link" data-confirm-discard="true" data-focus-after-close={focusAfterClose} href={href} scroll={false}>{action.label}</Link>}
    </div>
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
  removable = true,
  apply,
  custom = false,
}: {
  categoryId?: string;
  categoryName: string;
  monthStart: string;
  limitJpy: string;
  editable: boolean;
  monthly?: boolean;
  // False for a budget with no row of its own to remove: a parent's subcategory sum (#200 W6), a default (#191), or a
  // custom value that a default takes over (#192, Reset to default instead).
  removable?: boolean;
  // What a save applies to (#192). Absent for the archived form, which saves nothing.
  apply?: ApplyMode;
  // The month has its own value (#192): the later-months note says it is replaced.
  custom?: boolean;
}) {
  const closeForm = useContext(BudgetCloseContext);
  const [state, formAction, pending] = useActionState(monthly ? saveMonthlyBudgetAction : saveCategoryBudgetAction, INITIAL_STATE);
  const formRef = useDraftSaveSignal(state);
  const saveRef = useRef<HTMLButtonElement>(null);
  const radioName = useId();
  const noteId = useId();
  // The Apply to choice (#192). A save returns it to this month; a refusal keeps it.
  const [choice, setChoice] = useState<{ after: BudgetActionState; value: "month" | "later" } | null>(null);
  const applyTo = apply === "choice" && choice !== null && (state.kind !== "success" || choice.after === state) ? choice.value : "month";
  const monthRef = useRef<HTMLInputElement>(null);
  const laterRef = useRef<HTMLInputElement>(null);
  // React resets a form after its action, which puts the radios back to their first state; the choice above is the truth.
  useLayoutEffect(() => {
    if (monthRef.current) monthRef.current.checked = applyTo === "month";
    if (laterRef.current) laterRef.current.checked = applyTo === "later";
  });
  // A refused amount (#200) puts the focus back on the field, with its typed text kept (the draft below is not reset).
  const inputRef = useRef<HTMLInputElement>(null);
  const messageId = useId();
  const refused = state.kind !== "success" && state.field === "limitJpy" && Boolean(state.message);
  useEffect(() => {
    if (refused) inputRef.current?.focus();
  }, [state, refused]);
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
    <form action={formAction} className="cat-budget-form" data-draft-guard="true" data-draft-submit="true" onKeyDown={(event) => {
      // Enter saves. Remove comes before Save in the form, so an implicit submit would remove the budget (#192).
      if (event.key !== "Enter" || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
      event.preventDefault();
      if (saveRef.current && !saveRef.current.disabled) event.currentTarget.requestSubmit(saveRef.current);
    }} ref={formRef}>
      {categoryId && <input name="categoryId" type="hidden" value={categoryId} />}
      <input name="monthStart" type="hidden" value={monthStart} />
      <input name="limitJpy" type="hidden" value={submittedBudgetInput(limit)} />
      <input name="applyTo" type="hidden" value={applyTo} />
      <label className="cat-budget-label" htmlFor={inputId} id={labelId}>Monthly limit · JPY</label>
      <div className="cat-budget-yen">
        <span aria-hidden="true">¥</span>
        <input aria-describedby={refused ? messageId : undefined} aria-invalid={refused ? true : undefined} aria-labelledby={`${labelId} ${titleId}`} autoComplete="off" disabled={!editable || pending} id={inputId} inputMode="numeric" onChange={(event) => {
          const target = event.target;
          const digitsBeforeCaret = target.value.slice(0, target.selectionStart ?? target.value.length).replace(/\D/g, "").length;
          const text = nextBudgetInput(limit, target.value);
          caretRef.current = caretAfterDigits(text, digitsBeforeCaret);
          setDraft({ base: limitJpy, text });
        }} ref={(node) => { inputRef.current = node; amountRef.current = node; }} type="text" value={limit} />
      </div>
      <span className="sr-only" id={titleId}>{categoryName}</span>
      <ActionMessage id={messageId} state={state} />
      {apply === "choice" && (
        <fieldset className="cat-apply-to">
          <legend className="cat-budget-label">Apply to</legend>
          <label className="cat-apply-option"><input checked={applyTo === "month"} disabled={pending} name={radioName} onChange={() => setChoice({ after: state, value: "month" })} ref={monthRef} type="radio" value="month" /><span>This month only</span></label>
          <label className="cat-apply-option"><input aria-describedby={applyTo === "later" ? noteId : undefined} checked={applyTo === "later"} disabled={pending} name={radioName} onChange={() => setChoice({ after: state, value: "later" })} ref={laterRef} type="radio" value="later" /><span>This month and later months (changes the default)</span></label>
          <p className="cat-apply-note" hidden={applyTo !== "later"} id={noteId}>Later months with a custom value keep it. Past months do not change.{custom && " This month’s custom value is replaced by the new default."}</p>
        </fieldset>
      )}
      {apply === "past" && <p className="cat-apply-single">Applies to {monthYearName(monthStart)} only.</p>}
      {apply === "not-set-up" && <p className="cat-apply-single">Applies to this month only. Defaults for categories are available once your categories are set up.</p>}
      <div className="cat-budget-actions">
        {removable && limitJpy !== "" && <button className="cat-budget-remove" disabled={pending} formNoValidate name="intent" type="submit" value="remove">Remove budget</button>}
        {closeForm && <button className="cat-secondary-button" onClick={closeForm} type="button">Cancel</button>}
        <button className="cat-primary-button" disabled={!editable || pending} name="intent" ref={saveRef} type="submit" value="save">{pending ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}

// "Reset to default" (#192): removes the month's own value, so the default takes its place. Shown while viewing, not while
// editing. It stays mounted after a reset so that its message is read; the focus then goes to the budget button.
export function BudgetReset({ available, categoryId, categoryName, monthStart, monthly = false }: {
  available: boolean; categoryId?: string; categoryName: string; monthStart: string; monthly?: boolean;
}) {
  const [state, formAction, pending] = useActionState(monthly ? saveMonthlyBudgetAction : saveCategoryBudgetAction, INITIAL_STATE);
  const formRef = useDraftSaveSignal(state);
  const messageId = useId();
  useEffect(() => {
    const form = formRef.current;
    if (state.kind === "success") {
      // An archived category has no budget button; the drawer's Close takes the focus instead.
      const target = form?.closest(".cat-drawer-item")?.querySelector<HTMLElement>(".cat-budget-toggle-button")
        ?? form?.closest("dialog")?.querySelector<HTMLElement>(".app-drawer-close");
      target?.focus();
    } else if (state.kind === "error") {
      // The button was disabled while the reset ran, which drops its focus.
      form?.querySelector<HTMLElement>("button[name=intent]")?.focus();
    }
  }, [state, formRef]);
  const showMessage = Boolean(state.message) && (available ? state.kind === "error" : state.kind === "success");
  if (!available && !showMessage) return null;
  return (
    <form action={formAction} className="cat-budget-reset" data-draft-guard="true" data-draft-submit="true" ref={formRef}>
      {categoryId && <input name="categoryId" type="hidden" value={categoryId} />}
      <input name="monthStart" type="hidden" value={monthStart} />
      {available && <button aria-describedby={showMessage ? messageId : undefined} aria-label={`Reset to default: ${categoryName}`} className="cat-text-button" disabled={pending} name="intent" type="submit" value="reset">{pending ? "Resetting…" : "Reset to default"}</button>}
      {showMessage && <ActionMessage id={messageId} state={state} />}
    </form>
  );
}
