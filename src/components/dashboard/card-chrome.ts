// Shared card chrome from the mockup: 12px radius, 19px semibold titles.
export const CARD = "flex h-full min-w-0 flex-col rounded-[12px] border border-border bg-surface p-4 sm:p-6";
export const TITLE = "text-[19px] font-semibold leading-tight tracking-[-0.025em] text-ink";
export const LINK_ACTION = "inline-flex min-h-11 items-center text-[13px] font-medium text-mint underline underline-offset-4";
export const EMPTY_BOX = "rounded-[10px] border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted";

// Share of budget used: mint up to 80%, apricot up to 100%, rose above. One threshold feeds every tone.
const PERCENT_TONES = {
  ok: { bar: "bg-mint", text: "text-mint" },
  near: { bar: "bg-apricot", text: "text-apricot" },
  over: { bar: "bg-rose", text: "text-rose" },
} as const;

export function percentLevel(percent: number): keyof typeof PERCENT_TONES {
  if (percent > 100) return "over";
  if (percent > 80) return "near";
  return "ok";
}

// Bar colour for a share of budget used.
export function percentTone(percent: number): string {
  return PERCENT_TONES[percentLevel(percent)].bar;
}

export function percentTextTone(percent: number): string {
  return PERCENT_TONES[percentLevel(percent)].text;
}

// Period tag shown in a month card header, for example "Dec · JPY".
export function monthTag(monthStart: string): string {
  const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" })
    .format(new Date(`${monthStart}T00:00:00.000Z`));
  return `${month} · JPY`;
}
