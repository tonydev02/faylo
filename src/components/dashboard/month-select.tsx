"use client";

// Month picker for the Monthly summary card. It is a plain GET form (?month=YYYY-MM) so it works without JavaScript;
// with JavaScript the change submits immediately and the button is not needed.

export type MonthOption = { value: string; label: string };

export function MonthSelect({ value, options }: { value: string; options: MonthOption[] }) {
  return (
    <form action="/" className="flex items-center gap-2" method="get">
      <label className="sr-only" htmlFor="dashboard-month">Reporting month</label>
      <span className="relative inline-flex">
        <select
          className="h-11 appearance-none rounded-[8px] border border-border bg-raised pl-3 pr-9 text-[14px] font-medium text-ink transition-colors hover:bg-[#292929] focus-visible:outline-2 focus-visible:outline-mint"
          defaultValue={value}
          id="dashboard-month"
          name="month"
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
        >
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
