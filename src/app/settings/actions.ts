"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { saveReportingPeriodStartDay } from "@/lib/dashboard/repository";
import { parsePeriodStartDay } from "@/lib/dashboard/reporting-period";

export type ReportingPeriodFormState = { message?: string };

// Saves the owner's reporting period start day (#101). The value is validated here and by the database check constraint.
export async function saveReportingPeriodAction(_previous: ReportingPeriodFormState, formData: FormData): Promise<ReportingPeriodFormState> {
  const owner = await requireOwner();
  const parsed = parsePeriodStartDay(formData.get("periodStartDay"));
  if (!parsed.ok) return { message: "Choose a start day from 1 to 28." };
  const result = await saveReportingPeriodStartDay(owner.id, parsed.value);
  if (!result.ok) return { message: "The reporting period could not be saved. Try again." };
  revalidatePath("/");
  revalidatePath("/settings");
  redirect(`/settings?periodSaved=1&draftReset=${randomUUID()}`, "replace");
}
