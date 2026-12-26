"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { setUpCategoriesAction, type CategorySetupState } from "@/app/categories/setup/actions";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { destinationOptions, destinationValue, type SetupCategory, type SetupProposal } from "@/lib/categories/setup-mapping";

const INITIAL_STATE: CategorySetupState = {};

function joinNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// The owner's existing categories with a destination each (#202), and the button that applies the setup once.
export function CategorySetupForm({ categories, proposals }: { categories: SetupCategory[]; proposals: SetupProposal[] }) {
  const [state, formAction, pending] = useActionState(setUpCategoriesAction, INITIAL_STATE);
  const [choices, setChoices] = useState<Record<string, string>>(() => (
    Object.fromEntries(proposals.map((proposal) => [proposal.categoryId, destinationValue(proposal.destination)]))
  ));
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const proposalById = new Map(proposals.map((proposal) => [proposal.categoryId, proposal]));

  // One line under a name: what needs a look, or what the choice does. Nothing for a plain one-to-one move.
  function hintFor(category: SetupCategory): string | null {
    const value = choices[category.id];
    const proposal = proposalById.get(category.id);
    const keeps = value.startsWith("keep|");
    if (proposal?.match === "none" && value === destinationValue(proposal.destination)) {
      return keeps ? "No close match. It keeps its own name; choose another place if you like." : "No close match. Check this one.";
    }
    if (keeps) return "Keeps its own name.";
    const others = categories.filter((other) => other.id !== category.id && choices[other.id] === value).map((other) => other.name);
    return others.length > 0 ? `Combined with ${joinNames(others)}. Budgets for the same month are added together.` : null;
  }

  return (
    <form onSubmit={drawerFormSubmit(formAction)} ref={formRef}>
      <h2 className="cat-setup-heading">Your existing categories</h2>
      {categories.length === 0 ? <p className="cat-setup-intro">You have no categories yet. Setting up creates the set above.</p> : (
        <>
          <p className="cat-setup-intro">Each one moves to the subcategory shown, and the old category is archived. Change any of them before you set up.</p>
          <ul className="cat-list-card cat-setup-map">
            {categories.map((category) => {
              const hint = hintFor(category);
              const hintId = `setup-hint-${category.id}`;
              return (
                <li className="cat-setup-row" key={category.id}>
                  <div className="cat-setup-name">
                    {category.name}
                    {category.archived && <small>Archived</small>}
                    {hint && <small id={hintId}>{hint}</small>}
                  </div>
                  <span aria-hidden="true" className="cat-setup-arrow">→</span>
                  <select
                    aria-describedby={hint ? hintId : undefined}
                    aria-label={`Where ${category.name} goes`}
                    className="account-field-control"
                    name={`destination:${category.id}`}
                    onChange={(event) => { const { value } = event.currentTarget; setChoices((current) => ({ ...current, [category.id]: value })); }}
                    value={choices[category.id]}
                  >
                    {destinationOptions(category).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {state.message && (
        <div className="cat-budget-refusal cat-setup-refusal">
          <p className="cat-budget-message cat-budget-message-refusal" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>
          {state.next === "reload" && <button className="cat-link" onClick={() => window.location.reload()} type="button">Reload the page</button>}
          {state.next === "categories" && <Link className="cat-link" href="/categories">Go to Categories</Link>}
        </div>
      )}
      <div className="cat-setup-actions">
        <button className="cat-primary-button" disabled={pending} type="submit">{pending ? "Setting up…" : "Set up categories"}</button>
        <Link className="cat-secondary-button" href="/categories">Not now</Link>
      </div>
      <p className="cat-setup-note">You can set up once. Afterwards you can still add, rename, move and archive subcategories.</p>
    </form>
  );
}
