"use server";

import { revalidatePath } from "next/cache";
import { setAllowanceAccounts } from "@/lib/accounts/repository";
import { requireOwner } from "@/lib/auth/server";
import { parseAllowanceChoice, type AllowanceAccountsState } from "@/lib/dashboard/allowance-accounts";

const REFUSED: AllowanceAccountsState = { kind: "error", message: "Your choice was not saved. Nothing changed on the card. Try again." };

// Saves which accounts count in Available balance (#296). The whole choice is written in one database call, and the
// database checks that every account is the owner's active bank or cash account.
export async function saveAllowanceAccountsAction(_previous: AllowanceAccountsState, formData: FormData): Promise<AllowanceAccountsState> {
  const owner = await requireOwner();
  const choice = parseAllowanceChoice(formData);
  if (choice === undefined) return REFUSED;
  const result = await setAllowanceAccounts(owner.id, choice);
  if (!result.ok) {
    // A refused choice may name an account that changed meanwhile; the page then shows the current accounts.
    if (result.kind === "rejected") revalidatePath("/");
    return REFUSED;
  }
  revalidatePath("/");
  return { kind: "saved" };
}
