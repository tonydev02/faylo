import { accountTileElement } from "@/lib/accounts/tile-render";
import type { AccountTileSource } from "@/lib/accounts/tile";

// The one account tile (#233): the Accounts list, the drawer header and the tile button. The account choosers of the
// money-entry forms (#234) use it too.
export function AccountTile({ account }: { account: AccountTileSource }) {
  return accountTileElement(account);
}
