"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { saveReportingPeriodSettings } from "@/lib/dashboard/repository";
import { parsePeriodStartDay, parsePeriodStartShift } from "@/lib/dashboard/reporting-period";

export type ReportingPeriodFormState = { message?: string };

// Saves the owner's reporting period settings: start day (#101) and business-day shift (#102). Both values are
// validated here and again by the database.
export async function saveReportingPeriodAction(_previous: ReportingPeriodFormState, formData: FormData): Promise<ReportingPeriodFormState> {
  const owner = await requireOwner();
  const day = parsePeriodStartDay(formData.get("periodStartDay"));
  if (!day.ok) return { message: "Choose a start day from 1 to 28." };
  const shift = parsePeriodStartShift(formData.get("periodStartShift"));
  if (!shift.ok) return { message: "Choose how a non-business start day is handled." };
  const result = await saveReportingPeriodSettings(owner.id, { startDay: day.value, shift: shift.value });
  if (!result.ok) return { message: "The reporting period could not be saved. Try again." };
  revalidatePath("/");
  revalidatePath("/settings");
  redirect(`/settings?periodSaved=1&draftReset=${randomUUID()}`, "replace");
}
