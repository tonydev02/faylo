"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { readSetupChoices } from "@/lib/categories/setup-mapping";
import { setupFailureView, type SetupFailureView } from "@/lib/categories/setup-refusal";
import { setUpCategories } from "@/lib/categories/structure-repository";

export type CategorySetupState = Partial<SetupFailureView>;

// Applies the one-time setup (#202). The database checks the owner, that every category is mapped once and every budget rule,
// and does it all in one transaction, so a refusal changes nothing.
export async function setUpCategoriesAction(_previous: CategorySetupState, formData: FormData): Promise<CategorySetupState> {
  const owner = await requireOwner();
  const entries = readSetupChoices(formData.entries());
  if (entries === null) return setupFailureView({ ok: false, kind: "rejected" });
  // The setup cannot be undone, so the owner's confirmation is checked here too. With no categories there is nothing to confirm.
  if (entries.length > 0 && formData.get("confirmSetup") !== "on") {
    return { message: "Tick the box to confirm, then set up. Nothing was changed.", next: null };
  }
  const result = await setUpCategories(owner.id, entries);
  if (!result.ok) return setupFailureView(result);
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/categories");
  revalidatePath("/categories/setup");
  redirect("/categories?categoriesSetUp=1");
}
