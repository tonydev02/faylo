import { CategoryIcon } from "@/components/categories/category-icon";
import { Icon } from "@/components/shell/icons";
import { categoryIconTint } from "@/lib/categories/tints";
import type { RowTile } from "@/lib/transactions/list-rows";

// The category or kind tile of a row (40px, 10px radius in .tx-tile). Transactions and the Dashboard's Recent activity
// draw it the same way; the drawer's header uses it too (#132).
export function TransactionTile({ tile }: { tile: RowTile }) {
  if (tile.kind === "category") {
    return <span aria-hidden="true" className="tx-tile" data-tint={categoryIconTint(tile.icon)}><CategoryIcon className="tx-tile-icon" icon={tile.icon} /></span>;
  }
  return (
    <span aria-hidden="true" className="tx-tile" data-tint="neutral">
      <Icon className="size-5" name={tile.name} />
    </span>
  );
}
