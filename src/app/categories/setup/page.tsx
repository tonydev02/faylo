import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { CategoryIcon } from "@/components/categories/category-icon";
import { CategorySetupForm } from "@/components/categories/category-setup-form";
import { requireOwner } from "@/lib/auth/server";
import { orderSetupCategories, proposeCategorySetup, type SetupCategory } from "@/lib/categories/setup-mapping";
import { STARTING_SET, type StartingParent } from "@/lib/categories/starting-set";
import { isCategorySetUp, listArchivedWithBudgets } from "@/lib/categories/structure-repository";
import { listTransactionSetup } from "@/lib/transactions/repository";

export const dynamic = "force-dynamic";

// The owner's categories as the mapping reads them. Null when a read failed: the screen then proposes nothing.
async function readSetupCategories(ownerId: string): Promise<SetupCategory[] | null> {
  const setup = await listTransactionSetup(ownerId);
  if (!setup.ok) return null;
  const { categories } = setup.value;
  const archivedIds = categories.filter((category) => category.archivedAt !== null).map((category) => category.id);
  const withBudgets = await listArchivedWithBudgets(ownerId, archivedIds);
  if (withBudgets === null) return null;
  const parentIds = new Set(categories.map((category) => category.parentId));
  return categories.map((category) => ({
    id: category.id,
    name: category.name,
    kind: category.kind,
    archived: category.archivedAt !== null,
    hasChildren: parentIds.has(category.id),
    archivedWithBudget: withBudgets.has(category.id),
  }));
}

function StartingList({ parents, title }: { parents: readonly StartingParent[]; title: string }) {
  return (
    <>
      <h2 className="cat-setup-heading">{title} · {parents.length}</h2>
      <ul className="cat-list-card cat-setup-set">
        {parents.map((parent) => (
          <li className="cat-setup-parent" key={parent.name}>
            <span aria-hidden="true" className="cat-tile" data-tint={parent.tint}><CategoryIcon icon={parent.icon} /></span>
            <div>
              <p className="cat-setup-name">{parent.name}</p>
              <p className="cat-setup-subs">{parent.subcategories.join(", ")}</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

// What happens to transactions (#202, decision 2 of the owner questions). One constant to change.
const TRANSACTIONS_SENTENCE = "Your transactions move with their category, and no transaction or amount is deleted.";

// The one-time setup (#202, decision 20 of #194). Nothing is written until the owner presses Set up categories.
export default async function CategorySetupPage() {
  const owner = await requireOwner();
  const [setUp, unordered] = await Promise.all([isCategorySetUp(owner.id), readSetupCategories(owner.id)]);
  if (setUp === true) redirect("/categories");
  const categories = unordered === null ? null : orderSetupCategories(unordered);

  return (
    <AppShell activeSection="categories" wide>
      <div className="cat-page">
        <header className="cat-header"><h1>Set up categories</h1></header>
        {setUp === null || categories === null ? (
          <div className="cat-empty-state" role="alert">
            <h2>Setup unavailable</h2>
            <p>Faylo could not load your categories. Nothing was changed.</p>
            <Link className="cat-link" href="/categories/setup">Try again</Link>
          </div>
        ) : (
          <>
            <p className="cat-setup-intro">Categories now have two levels: a category such as Food &amp; Drinks holds subcategories such as Lunch, and every transaction is filed under a subcategory. {TRANSACTIONS_SENTENCE} Review the set below, then set up.</p>
            <StartingList parents={STARTING_SET.filter((parent) => parent.kind === "expense")} title="Expense categories" />
            <StartingList parents={STARTING_SET.filter((parent) => parent.kind === "income")} title="Income categories" />
            <CategorySetupForm categories={categories} proposals={proposeCategorySetup(categories)} />
          </>
        )}
      </div>
    </AppShell>
  );
}
