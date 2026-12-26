"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { readSetupChoices, setupFingerprint } from "@/lib/categories/setup-mapping";
import { CATEGORIES_CHANGED, setupFailureView, type SetupFailureView } from "@/lib/categories/setup-refusal";
import { isCategorySetUp, setUpCategories } from "@/lib/categories/structure-repository";
import { listTransactionSetup } from "@/lib/transactions/repository";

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
  // The choices were made for the categories the page showed. The database checks the ids; names and archived states are checked here.
  const current = await listTransactionSetup(owner.id);
  if (!current.ok) return { message: "Faylo could not load your categories. Nothing was changed. Try again.", next: null };
  const fingerprint = setupFingerprint(current.value.categories.map((category) => ({
    id: category.id, name: category.name, kind: category.kind, archived: category.archivedAt !== null,
  })));
  if (formData.get("seenCategories") !== fingerprint) {
    // After a setup in another tab the categories differ too; that case keeps its own message.
    return (await isCategorySetUp(owner.id)) === true
      ? setupFailureView({ ok: false, kind: "refused", refusal: { kind: "already_set_up" } })
      : CATEGORIES_CHANGED;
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
