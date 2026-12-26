"use client";

import Link from "next/link";
import { useActionState, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  archiveCategoryAction,
  createCategoryAction,
  moveSubcategoryAction,
  renameCategoryAction,
} from "@/app/transactions/actions";
import { CategoryColourPicker } from "@/components/categories/category-colour-picker";
import { useDrawerPreview } from "@/components/categories/drawer-preview";
import { CategoryIconPicker } from "@/components/categories/category-icon-picker";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { categoryIconFor, defaultCategoryIcon, type CategoryIconKey } from "@/lib/categories/icons";
import { categoryIconTint, categoryTintFor } from "@/lib/categories/tints";
import type { TransactionCategory } from "@/lib/transactions/repository";
import type { CategoryFormState, TransactionKind } from "@/lib/transactions/validation";

const INITIAL_CATEGORY_STATE: CategoryFormState = {};
const DEFAULT_RETURN_TO = "/categories";

// Add category (#200, mockup add-subcategory and add-parent). Subcategory is the default: it sits under an active parent of
// the same kind, with its own icon and a colour that is "Same as <parent>" unless the owner chooses one. Category adds a
// top-level category, created with its "Other <Name>" subcategory. A name that is already used under the same parent
// (ignoring capitals) is refused by the database and shown on the name field.
const ARROW_KEYS = new Set(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]);

export function CategoryCreateForm({
  categories,
  kind,
  returnTo = DEFAULT_RETURN_TO,
  subcategories = true,
}: {
  categories: TransactionCategory[];
  // The type comes from the active tab (#200, mockup): Expense or Income, shown in the drawer's subtitle.
  kind: TransactionKind;
  returnTo?: string;
  // False before the one-time setup (#198): only a top-level category can be added then.
  subcategories?: boolean;
}) {
  const [state, formAction, pending] = useActionState(createCategoryAction, INITIAL_CATEGORY_STATE);
  const [mode, setMode] = useState<"subcategory" | "category">(subcategories ? "subcategory" : "category");
  const activeParents = categories.filter((category) => category.kind === kind && category.parentId === null && category.archivedAt === null);
  const [parentId, setParentId] = useState("");
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<CategoryIconKey | null>(null);
  const nameErrorId = useId();
  const parent = mode === "subcategory" ? activeParents.find((category) => category.id === parentId) ?? activeParents[0] ?? null : null;
  // A subcategory starts with its parent's icon selected (#200, mockup); a top-level category starts with the name's icon.
  const iconValue = icon ?? (mode === "subcategory" && parent ? categoryIconFor(parent) : null);
  const shownIcon = iconValue ?? defaultCategoryIcon(name);
  const nameError = state.errors?.name;
  // A refused save returns the focus to the first invalid field, and the selects keep the chosen values (#200 W4, P-001).
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  // The two options are one radio group: an arrow key selects and focuses the other one.
  function chooseOtherOption(event: KeyboardEvent<HTMLDivElement>) {
    if (!ARROW_KEYS.has(event.key)) return;
    event.preventDefault();
    const other = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find((option) => option !== event.target);
    other?.focus();
    other?.click();
  }

  return (
    <form className="transaction-drawer-form" data-draft-guard="true" data-draft-submit="true" onSubmit={drawerFormSubmit(formAction)} ref={formRef}>
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="kind" type="hidden" value={kind} />
      <input name="parentId" type="hidden" value={mode === "subcategory" && parent ? parent.id : ""} />
      {state.message && !nameError && <p className="cat-budget-message cat-budget-message-refusal" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      {subcategories && (
        <div aria-label="What to add" className="cat-kind-seg" onKeyDown={chooseOtherOption} role="radiogroup">
          <button aria-checked={mode === "subcategory"} className="cat-kind-option" onClick={() => setMode("subcategory")} role="radio" tabIndex={mode === "subcategory" ? 0 : -1} type="button">Subcategory</button>
          <button aria-checked={mode === "category"} className="cat-kind-option" onClick={() => setMode("category")} role="radio" tabIndex={mode === "category" ? 0 : -1} type="button">Category</button>
        </div>
      )}
      {mode === "subcategory" && (
        <div>
          <label className="cat-field-label" htmlFor="new-category-parent">Under</label>
          <select className="account-field-control" disabled={activeParents.length === 0} id="new-category-parent" onChange={(event) => setParentId(event.currentTarget.value)} value={parent?.id ?? ""}>
            {activeParents.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          {activeParents.length === 0 && <p className="cat-settings-note">Add a {kind === "expense" ? "expense" : "income"} category first.</p>}
        </div>
      )}
      <div>
        <label className="cat-field-label" htmlFor="new-category-name">Name</label>
        <input
          aria-describedby={nameError ? nameErrorId : undefined}
          aria-invalid={nameError ? true : undefined}
          autoComplete="off"
          className="account-field-control"
          id="new-category-name"
          maxLength={120}
          name="name"
          onChange={(event) => setName(event.currentTarget.value)}
          placeholder={mode === "subcategory" ? "For example, Coffee" : "For example, Food"}
          required
          value={name}
        />
        {nameError && <p className="cat-field-error" id={nameErrorId} role="alert">{nameError}</p>}
      </div>
      <div>
        <CategoryIconPicker icon={iconValue} labelId="new-category-icon-label" name={name} onChange={setIcon} />
      </div>
      <div>
        <CategoryColourPicker
          fixedTint={categoryIconTint(shownIcon)}
          labelId="new-category-colour-label"
          parent={mode === "subcategory" && parent ? { name: parent.name, tint: categoryTintFor(parent) } : null}
          storedTint={null}
        />
        {mode === "category" && subcategories && <p className="cat-settings-note cat-colour-note">Subcategories use this colour unless you choose another.</p>}
      </div>
      {mode === "subcategory" && <p className="cat-settings-note">It starts with no budget. Set one later from the subcategory.</p>}
      {mode === "category" && subcategories && name.trim() !== "" && <p className="cat-settings-note">{`An ‘Other ${name.trim()}’ subcategory is created with it.`}</p>}
      <DrawerActionRow>
        <Link className="cat-secondary-button" data-confirm-discard="true" href={returnTo} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending || (mode === "subcategory" && activeParents.length === 0)} type="submit">
          {pending ? "Saving…" : "Save"}
        </button>
      </DrawerActionRow>
    </form>
  );
}

// Category settings (#129, #200, mockup settings states): the name, icon and colour save together. A subcategory also moves
// to another parent (#200), and its colour is "Same as <parent>" or a chosen colour. Archive sits apart below, with its
// confirmation and the mockup's note on what it does to the parent. An archived category keeps its name and icon.
export function CategoryRow({
  category,
  returnTo = DEFAULT_RETURN_TO,
  parent = null,
  subcategoryCount = 0,
  moveTargets = [],
}: {
  category: TransactionCategory;
  returnTo?: string;
  // The parent of a subcategory, for its colour choice and its archive note.
  parent?: TransactionCategory | null;
  // A parent's active subcategories, for its archive note.
  subcategoryCount?: number;
  // The active parents of the same kind this subcategory can move under.
  moveTargets?: TransactionCategory[];
}) {
  const [renameState, renameAction, renamePending] = useActionState(renameCategoryAction, INITIAL_CATEGORY_STATE);
  const [moveState, moveAction, movePending] = useActionState(moveSubcategoryAction, INITIAL_CATEGORY_STATE);
  const [archiveState, archiveAction, archivePending] = useActionState(archiveCategoryAction, INITIAL_CATEGORY_STATE);
  const [name, setName] = useState(category.name);
  const [icon, setIcon] = useState<CategoryIconKey | null>(category.icon);
  // The select starts on the current parent, so the owner sees where the subcategory is now (#200 B2).
  const [moveTo, setMoveTo] = useState(category.parentId ?? "");
  const preview = useDrawerPreview();
  const renameRef = useRef<HTMLFormElement>(null);
  const moveRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(renameRef, renameState);
  useRefusalFocus(moveRef, moveState);

  if (category.archivedAt) {
    return <li className="cat-settings"><p className="cat-settings-note">Archived. Its name and icon are fixed.</p></li>;
  }

  const isSubcategory = category.parentId !== null;
  const nameError = renameState.errors?.name;
  return (
    <li className="cat-settings">
      <form className="cat-settings-form" data-draft-guard="true" data-draft-submit="true" onSubmit={drawerFormSubmit(renameAction)} ref={renameRef}>
        <input name="categoryId" type="hidden" value={category.id} />
        <input name="returnTo" type="hidden" value={returnTo} />
        <input name="returnScrollTop" type="hidden" value="0" />
        {renameState.message && !nameError && <p className="cat-budget-message cat-budget-message-refusal" data-refusal-message role="alert" tabIndex={-1}>{renameState.message}</p>}
        <div>
          <label className="cat-field-label" htmlFor={`category-name-${category.id}`}>Name</label>
          <input
            aria-describedby={nameError ? `category-name-error-${category.id}` : undefined}
            aria-invalid={nameError ? true : undefined}
            autoComplete="off"
            className="account-field-control cat-settings-input"
            id={`category-name-${category.id}`}
            maxLength={120}
            name="name"
            onChange={(event) => {
              const next = event.currentTarget.value;
              setName(next);
              // Without a chosen icon the header shows the icon the name gives (#200 B3).
              if (icon === null) preview?.setPreview({ icon: categoryIconFor({ name: next, icon: null }) });
            }}
            required
            value={name}
          />
          {nameError && <p className="cat-field-error" id={`category-name-error-${category.id}`} role="alert">{nameError}</p>}
        </div>
        <CategoryIconPicker
          icon={icon}
          labelId={`category-icon-label-${category.id}`}
          name={name}
          onChange={(next) => { setIcon(next); preview?.setPreview({ icon: next }); }}
        />
        <div>
          <CategoryColourPicker
            fixedTint={categoryIconTint(categoryIconFor({ name, icon }))}
            labelId={`category-colour-label-${category.id}`}
            onPick={(tint) => preview?.setPreview({ tint })}
            parent={isSubcategory && parent ? { name: parent.name, tint: categoryTintFor(parent) } : null}
            storedTint={category.tint}
          />
          {!isSubcategory && subcategoryCount > 0 && <p className="cat-settings-note cat-colour-note">Subcategories use this colour unless you choose another.</p>}
        </div>
        <div className="cat-settings-actions">
          <button className="cat-primary-button" disabled={renamePending} type="submit">{renamePending ? "Saving…" : "Save"}</button>
        </div>
      </form>
      {isSubcategory && moveTargets.length > 1 && (
        <form className="cat-settings-move" data-draft-guard="true" data-draft-submit="true" onSubmit={drawerFormSubmit(moveAction)} ref={moveRef}>
          <input name="categoryId" type="hidden" value={category.id} />
          <input name="returnTo" type="hidden" value={returnTo} />
          <input name="returnScrollTop" type="hidden" value="0" />
          <label className="cat-field-label" htmlFor={`category-move-${category.id}`}>Move to another category</label>
          <div className="cat-settings-move-row">
            <select
              aria-describedby={moveState.message ? `category-move-error-${category.id}` : undefined}
              aria-invalid={moveState.message ? true : undefined}
              className="account-field-control"
              id={`category-move-${category.id}`}
              name="newParentId"
              onChange={(event) => setMoveTo(event.currentTarget.value)}
              value={moveTo}
            >
              {moveTargets.map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
            </select>
            <button className="cat-secondary-button" disabled={movePending || moveTo === "" || moveTo === category.parentId} type="submit">{movePending ? "Moving…" : "Move"}</button>
          </div>
          {moveState.message && <p className="cat-budget-message cat-budget-message-refusal" data-refusal-message id={`category-move-error-${category.id}`} role="alert" tabIndex={-1}>{moveState.message}</p>}
          <p className="cat-settings-note">Its whole history moves with it. Past months’ totals for both categories change.</p>

        </form>
      )}
      <form action={archiveAction} className="cat-settings-archive" data-draft-guard="true" data-draft-submit="true">
        <input name="categoryId" type="hidden" value={category.id} />
        <input name="returnTo" type="hidden" value={returnTo} />
        <input name="returnScrollTop" type="hidden" value="0" />
        <label className="cat-settings-check">
          <input className="account-checkbox" name="confirmArchive" required type="checkbox" value="on" />
          {isSubcategory ? "Archive this subcategory" : "Archive this category"}
        </label>
        <p className="cat-settings-note">
          {isSubcategory
            ? `Archiving leaves ${parent?.name ?? "its category"} and its other subcategories in place.`
            : subcategoryCount > 0 && `Archiving this also archives its ${subcategoryCount} ${subcategoryCount === 1 ? "subcategory" : "subcategories"}.`}
          {" "}Its spending and budget stay in this month’s totals.
        </p>
        {archiveState.message && <p className="cat-budget-message cat-budget-message-refusal" role="alert">{archiveState.message}</p>}
        <div className="cat-settings-actions">
          <button className="cat-archive-button" disabled={archivePending} type="submit">{archivePending ? "Archiving…" : isSubcategory ? "Archive subcategory" : "Archive category"}</button>
        </div>
      </form>
    </li>
  );
}
