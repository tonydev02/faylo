"use client";

import { useEffect, startTransition, type FormEvent, type RefObject } from "react";

// After a refused save (#133, P-002): focus moves to the first invalid field and scrolls it into view inside the drawer
// body. With no field error, the form's message takes focus instead. Every form in the drawer uses this one helper.
export function focusRefusal(form: HTMLFormElement | null): void {
  if (!form) return;
  const target = form.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form.querySelector<HTMLElement>("[data-refusal-message]");
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center", inline: "nearest" });
}

// Runs focusRefusal whenever the server returns a refused state (a new state object each time, so a repeated refusal counts).
export function useRefusalFocus(formRef: RefObject<HTMLFormElement | null>, state: { message?: string; errors?: object }): void {
  useEffect(() => {
    if (state.message || state.errors) focusRefusal(formRef.current);
  }, [formRef, state]);
}

// Submits a drawer form through its useActionState action without React's automatic form reset (#133). That reset returns
// a controlled select to its first option after a refusal (P-001), so the forms hand the FormData over themselves. The
// draft guards still see the submit event (they listen in the capture phase), and validation still runs before it.
export function drawerFormSubmit(action: (formData: FormData) => void): (event: FormEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => action(formData));
  };
}
