"use client";

// Reporting period picker (#101; reused by Budgets and Transactions in #103). It is a plain GET form so it works
// without JavaScript; with JavaScript the change submits immediately and the button is not needed. Option values are
// the period key as "YYYY-MM"; labels come from periodLabel.

export type MonthOption = { value: string; label: string };

export type MonthSelectProps = {
  value: string;
  options: MonthOption[];
  // Form target, field name, element id and visible label. The Dashboard picker keeps its defaults.
  action?: string;
  name?: string;
  id?: string;
  label?: string;
  // Resets the picker to the period on screen when the owner keeps an unsaved draft (see master-detail-frame).
  resetOnCancel?: boolean;
  // An option shown first with no period (for example "Custom dates" on Transactions), selected when value is "".
  emptyOption?: string;
  // Other filters the picker keeps when it submits.
  hiddenFields?: Record<string, string>;
  // Stops the draft guard from prompting about unsaved inspector changes when the period changes.
  ignoreDraft?: boolean;
};

export function MonthSelect({
  value,
  options,
  action = "/",
  name = "month",
  id = "dashboard-month",
  label = "Reporting period",
  resetOnCancel = false,
  emptyOption,
  hiddenFields,
  ignoreDraft = false,
}: MonthSelectProps) {
  return (
    <form
      action={action}
      className="flex items-center gap-2"
      data-draft-guard={ignoreDraft ? "true" : undefined}
      data-draft-ignore={ignoreDraft ? "true" : undefined}
      data-draft-reset-on-cancel={resetOnCancel ? "true" : undefined}
      method="get"
    >
      {Object.entries(hiddenFields ?? {}).map(([key, fieldValue]) => <input key={key} name={key} type="hidden" value={fieldValue} />)}
      <label className="sr-only" htmlFor={id}>{label}</label>
      <span className="relative inline-flex">
        <select
          key={value}
          className="h-11 appearance-none rounded-[8px] border border-border bg-raised pl-3 pr-9 text-[14px] font-medium text-ink transition-colors hover:bg-border focus-visible:outline-2 focus-visible:outline-mint"
          defaultValue={value}
          id={id}
          name={name}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
        >
          {emptyOption !== undefined && <option value="">{emptyOption}</option>}
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <svg aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg>
      </span>
      <noscript>
        <button className="inline-flex h-11 items-center rounded-[8px] border border-border bg-raised px-3 text-[14px] font-medium text-ink" type="submit">View</button>
      </noscript>
    </form>
  );
}
