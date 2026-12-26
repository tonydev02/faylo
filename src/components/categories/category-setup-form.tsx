"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { setUpCategoriesAction, type CategorySetupState } from "@/app/categories/setup/actions";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { destinationOptions, destinationValue, setupFingerprint, type SetupCategory, type SetupProposal } from "@/lib/categories/setup-mapping";

const INITIAL_STATE: CategorySetupState = {};

function joinNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

const plural = (count: number) => `${count} ${count === 1 ? "category" : "categories"}`;

// What the button will do, in numbers.
function outcomeText(merged: number, kept: number): string {
  const parts: string[] = [];
  if (merged > 0) parts.push(`${plural(merged)} will move into a new subcategory, and the old ${merged === 1 ? "category stays" : "categories stay"} in Archived.`);
  if (kept > 0) parts.push(`${plural(kept)} will keep ${kept === 1 ? "its" : "their"} own name.`);
  return parts.join(" ");
}

// The owner's existing categories with a destination each (#202), and the button that applies the setup once.
export function CategorySetupForm({ categories, proposals }: { categories: SetupCategory[]; proposals: SetupProposal[] }) {
  const [state, formAction, pending] = useActionState(setUpCategoriesAction, INITIAL_STATE);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  // The proposal, unless the owner chose something else.
  const choices: Record<string, string> = Object.fromEntries(proposals.map((proposal) => (
    [proposal.categoryId, chosen[proposal.categoryId] ?? destinationValue(proposal.destination)]
  )));
  const [confirmed, setConfirmed] = useState(false);
  // Taken once, when the page opens: a refused page stays refused until it is reloaded.
  const [seenCategories] = useState(() => setupFingerprint(categories));
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const proposalById = new Map(proposals.map((proposal) => [proposal.categoryId, proposal]));

  // The lines under a name: what needs a look (amber), then what the choice does. None for a plain one-to-one move.
  function hintsFor(category: SetupCategory): Array<{ text: string; check: boolean }> {
    const value = choices[category.id];
    const proposal = proposalById.get(category.id);
    const unchanged = proposal !== undefined && value === destinationValue(proposal.destination);
    const keeps = value.startsWith("keep|");
    const others = categories.filter((other) => other.id !== category.id && choices[other.id] === value);
    const hints: Array<{ text: string; check: boolean }> = [];
    if (unchanged && proposal.match === "none") {
      hints.push({ text: keeps ? "No close match. It keeps its own name; choose another place if you like." : "No close match. Check this one.", check: true });
    } else if (unchanged && proposal.mixed.length > 1) {
      hints.push({ text: `Could be ${proposal.mixed.join(" or ")}. Check this one.`, check: true });
    } else if (unchanged && proposal.partial) {
      hints.push({ text: "Only part of this name was matched. Check this one.", check: true });
    } else if (keeps) {
      hints.push({ text: "Keeps its own name.", check: false });
    }
    if (keeps) {
      const name = category.name.trim().toLowerCase();
      if (others.some((other) => other.name.trim().toLowerCase() === name)) {
        hints.push({ text: "Another category kept here has the same name. Choose another place for one of them.", check: true });
      }
    } else if (others.length > 0) {
      const names = others.map((other) => other.name);
      const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
      hints.push({ text: `Combined with ${joinNames(shown)}.${category.kind === "expense" ? " Budgets for the same month are added together." : ""}`, check: false });
    }
    return hints;
  }

  const keptCount = categories.filter((category) => choices[category.id].startsWith("keep|")).length;
  const mergedCount = categories.length - keptCount;
  const checkCount = categories.filter((category) => hintsFor(category).some((hint) => hint.check)).length;

  return (
    <form autoComplete="off" onSubmit={drawerFormSubmit(formAction)} ref={formRef}>
      <input name="seenCategories" type="hidden" value={seenCategories} />
      <h2 className="cat-setup-heading">Your existing categories</h2>
      {categories.length === 0 ? <p className="cat-setup-intro">You have no categories yet. Setting up creates the set above.</p> : (
        <>
          <p className="cat-setup-intro">Each one goes to the subcategory shown, with its transactions and budgets, and the old category is archived. With “(keep name)” the category itself moves instead. Change any of them before you set up.</p>
          {checkCount > 0 && <p className="cat-setup-check" role="status">{checkCount === 1 ? "1 category needs a look. It is marked below." : `${checkCount} categories need a look. They are marked below.`}</p>}
          <ul className="cat-list-card cat-setup-map">
            {categories.map((category) => {
              const hints = hintsFor(category);
              const hintId = `setup-hint-${category.id}`;
              const described = category.archived || hints.length > 0;
              return (
                <li className="cat-setup-row" key={category.id}>
                  <div className="cat-setup-name">
                    {category.name}
                    {described && (
                      <div id={hintId}>
                        {category.archived && <small>Archived</small>}
                        {hints.map((hint) => <small data-check={hint.check || undefined} key={hint.text}>{hint.text}</small>)}
                      </div>
                    )}
                  </div>
                  <span aria-hidden="true" className="cat-setup-arrow">→</span>
                  <select
                    aria-describedby={described ? hintId : undefined}
                    aria-label={`Where ${category.name} goes`}
                    className="account-field-control"
                    disabled={pending}
                    name={`destination:${category.id}`}
                    onChange={(event) => {
                      const { value } = event.currentTarget;
                      setChosen((current) => ({ ...current, [category.id]: value }));
                      setConfirmed(false);
                    }}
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
      {categories.length > 0 && (
        <div className="cat-setup-confirm">
          <p className="cat-setup-note">{outcomeText(mergedCount, keptCount)} Amounts and budgets are not changed, but a budget now counts against all spending in its category, so usage can go up.</p>
          <label className="cat-settings-check">
            <input checked={confirmed} className="account-checkbox" disabled={pending} name="confirmSetup" onChange={(event) => setConfirmed(event.currentTarget.checked)} required type="checkbox" value="on" />
            <span>I have checked where each category goes. This cannot be undone.</span>
          </label>
        </div>
      )}
      <div className="cat-setup-actions">
        <button className="cat-primary-button" disabled={pending} type="submit">{pending ? "Setting up…" : "Set up categories"}</button>
        {pending
          ? <button className="cat-secondary-button" disabled type="button">Not now</button>
          : <Link className="cat-secondary-button" href="/categories">Not now</Link>}
      </div>
      <p className="cat-setup-note">You can set up once. Afterwards you can still add, rename, move and archive subcategories.</p>
    </form>
  );
}
