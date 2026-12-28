"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { caretAfterDigits, formatBudgetInput, nextBudgetInput, submittedBudgetInput } from "@/lib/categories/budget-amount";

// The amount of a budget form (#152, shared since #193): thousands separators while typing, whole-yen digits submitted as
// limitJpy. refusedBy is the action state of a refused amount, or null; each new refusal puts the focus back in the field.
export function BudgetAmountField({ budgetName, disabled, inputId, limitJpy, messageId, refusedBy }: {
  budgetName: string;
  disabled: boolean;
  inputId: string;
  limitJpy: string;
  messageId: string;
  refusedBy: object | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<number | null>(null);
  // The typed text is kept only for the saved amount it was typed against: after a save or a removal the prop changes and
  // the input shows the saved amount again, without an effect.
  const [draft, setDraft] = useState<{ base: string; text: string } | null>(null);
  const limit = draft !== null && draft.base === limitJpy ? draft.text : formatBudgetInput(limitJpy);
  // The accessible name is the visible label followed by the budget's name (WCAG 2.5.3), e.g. "Monthly limit · JPY Groceries".
  const labelId = useId();
  const titleId = useId();
  useEffect(() => {
    if (refusedBy !== null) inputRef.current?.focus();
  }, [refusedBy]);
  // The caret goes back to the owner's place after the input is regrouped (see caretAfterDigits).
  useLayoutEffect(() => {
    if (caretRef.current !== null && inputRef.current) {
      inputRef.current.setSelectionRange(caretRef.current, caretRef.current);
      caretRef.current = null;
    }
  });
  return (
    <>
      <input name="limitJpy" type="hidden" value={submittedBudgetInput(limit)} />
      <label className="cat-budget-label" htmlFor={inputId} id={labelId}>Monthly limit · JPY</label>
      <div className="cat-budget-yen">
        <span aria-hidden="true">¥</span>
        <input aria-describedby={refusedBy ? messageId : undefined} aria-invalid={refusedBy ? true : undefined} aria-labelledby={`${labelId} ${titleId}`} autoComplete="off" disabled={disabled} id={inputId} inputMode="numeric" onChange={(event) => {
          const target = event.target;
          const digitsBeforeCaret = target.value.slice(0, target.selectionStart ?? target.value.length).replace(/\D/g, "").length;
          const native = event.nativeEvent;
          const digitTyped = native instanceof InputEvent && native.inputType === "insertText" && /^\d$/.test(native.data ?? "");
          const text = nextBudgetInput(limit, target.value, digitTyped);
          caretRef.current = caretAfterDigits(text, digitsBeforeCaret);
          setDraft({ base: limitJpy, text });
        }} ref={inputRef} type="text" value={limit} />
      </div>
      <span className="sr-only" id={titleId}>{budgetName}</span>
    </>
  );
}
