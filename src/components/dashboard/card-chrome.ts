// Shared card chrome from the mockup: 12px radius, 19px semibold titles.
export const CARD = "flex h-full min-w-0 flex-col rounded-[12px] border border-border bg-surface p-4 sm:p-6";
export const TITLE = "text-[19px] font-semibold leading-tight tracking-[-0.025em] text-ink";
export const LINK_ACTION = "inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4";
export const EMPTY_BOX = "rounded-[10px] border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted";

// Bar colour for a share of budget used: mint up to 80%, amber up to 100%, coral above.
export function percentTone(percent: number): string {
  if (percent > 100) return "bg-[#df8580]";
  if (percent > 80) return "bg-[#dfaa71]";
  return "bg-mint";
}

export function percentTextTone(percent: number): string {
  if (percent > 100) return "text-[#df8580]";
  if (percent > 80) return "text-[#dfaa71]";
  return "text-mint";
}

// Period tag shown in a month card header, for example "Dec · JPY".
export function monthTag(monthStart: string): string {
  const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" })
    .format(new Date(`${monthStart}T00:00:00.000Z`));
  return `${month} · JPY`;
}
