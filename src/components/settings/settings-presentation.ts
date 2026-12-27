// Presentation helpers for the Settings page frame, General and Owner account (#164). No DOM or React here.
import type { PeriodStartShift } from "@/lib/dashboard/reporting-period";

// The business-day choices. The radio labels and the General summary share this copy.
export const SHIFT_LABELS: Record<PeriodStartShift, string> = {
  none: "Keep the start day",
  previous_business_day: "Move to the previous business day",
};

// The owner's email, or "Owner account" when no email is available (F43).
export function ownerAccountLabel(email: string | null): string {
  return email ?? "Owner account";
}

// One line for the reporting period row: the saved start day and business-day choice.
export function reportingPeriodSummary(settings: { startDay: number; shift: PeriodStartShift }): string {
  return `Starts on day ${settings.startDay} · ${SHIFT_LABELS[settings.shift]}`;
}
