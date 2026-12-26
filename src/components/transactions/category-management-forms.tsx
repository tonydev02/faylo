"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useRef, useState } from "react";
import {
  archiveCategoryAction,
  createCategoryAction,
  moveSubcategoryAction,
  renameCategoryAction,
} from "@/app/transactions/actions";
import { CategoryColourPicker } from "@/components/categories/category-colour-picker";
import { CategoryIconPicker } from "@/components/categories/category-icon-picker";
import { categoryIconFor, defaultCategoryIcon, type CategoryIconKey } from "@/lib/categories/icons";
import { categoryIconTint, categoryTintFor } from "@/lib/categories/tints";
import type { TransactionCategory } from "@/lib/transactions/repository";
import type { CategoryFormState, TransactionKind } from "@/lib/transactions/validation";

const INITIAL_CATEGORY_STATE: CategoryFormState = {};
const DEFAULT_RETURN_TO = "/categories";
const KIND_OPTIONS: ReadonlyArray<{ value: TransactionKind; label: string }> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
];

// Add category (#200, mockup add-subcategory and add-parent). Subcategory is the default: it sits under an active parent of
// the same kind, with its own icon and a colour that is "Same as <parent>" unless the owner chooses one. Category adds a
// top-level category (the existing path, kept; see the report of #200 on the "Other" catch-all). A name that is already used
// under the same parent (ignoring capitals) is refused by the database and shown on the name field.
export function CategoryCreateForm({
  categories,
  returnTo = DEFAULT_RETURN_TO,
  subcategories = true,
}: {
  categories: TransactionCategory[];
  returnTo?: string;
  // False before the one-time setup (#198): only a top-level category can be added then.
  subcategories?: boolean;
}) {
  const [state, formAction, pending] = useActionState(createCategoryAction, INITIAL_CATEGORY_STATE);
  const [kind, setKind] = useState<TransactionKind>("expense");
  const [mode, setMode] = useState<"subcategory" | "category">(subcategories ? "subcategory" : "category");
  const activeParents = categories.filter((category) => category.kind === kind && category.parentId === null && category.archivedAt === null);
  const [parentId, setParentId] = useState("");
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<CategoryIconKey | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const nameErrorId = useId();
  const parent = mode === "subcategory" ? activeParents.find((category) => category.id === parentId) ?? activeParents[0] ?? null : null;
  const shownIcon = icon ?? defaultCategoryIcon(name);
  const nameError = state.errors?.name;

  useEffect(() => {
    if (nameError) nameRef.current?.focus();
  }, [state, nameError]);

  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="kind" type="hidden" value={kind} />
      <input name="parentId" type="hidden" value={mode === "subcategory" && parent ? parent.id : ""} />
      {state.message && !nameError && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {subcategories && <div className="sm:col-span-2">
          <p className="cat-field-label" id="new-category-what-label">What to add</p>
          <div aria-labelledby="new-category-what-label" className="cat-kind-seg" role="radiogroup">
            <button aria-checked={mode === "subcategory"} className="cat-kind-option" onClick={() => setMode("subcategory")} role="radio" type="button">Subcategory</button>
            <button aria-checked={mode === "category"} className="cat-kind-option" onClick={() => setMode("category")} role="radio" type="button">Category</button>
          </div>
        </div>}
        <div className="sm:col-span-2">
          <p className="cat-field-label" id="new-category-kind-label">Type</p>
          <div aria-labelledby="new-category-kind-label" className="cat-kind-seg" role="radiogroup">
            {KIND_OPTIONS.map((option) => (
              <button
                aria-checked={kind === option.value}
                className="cat-kind-option"
                key={option.value}
                onClick={() => { setKind(option.value); setParentId(""); }}
                role="radio"
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {mode === "subcategory" && (
          <div className="sm:col-span-2">
            <label className="cat-field-label" htmlFor="new-category-parent">Under</label>
            <select className="account-field-control" disabled={activeParents.length === 0} id="new-category-parent" onChange={(event) => setParentId(event.currentTarget.value)} value={parent?.id ?? ""}>
              {activeParents.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
            {activeParents.length === 0 && <p className="text-[11px] leading-4 text-muted">Add a {kind === "expense" ? "expense" : "income"} category first.</p>}
          </div>
        )}
        <div className="sm:col-span-2">
          <label className="cat-field-label" htmlFor="new-category-name">{mode === "subcategory" ? "Name" : "Category name"}</label>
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
            ref={nameRef}
            required
            value={name}
          />
          {nameError && <p className="account-form-message" id={nameErrorId} role="alert">{nameError}</p>}
        </div>
        <div className="sm:col-span-2">
          <CategoryIconPicker icon={icon} labelId="new-category-icon-label" name={name} onChange={setIcon} />
        </div>
        <div className="sm:col-span-2">
          <CategoryColourPicker
            fixedTint={categoryIconTint(shownIcon)}
            labelId="new-category-colour-label"
            parent={mode === "subcategory" && parent ? { name: parent.name, tint: categoryTintFor(parent) } : null}
            storedTint={null}
          />
        </div>
      </div>
      <p className="text-[11px] leading-4 text-muted">
        {mode === "subcategory" ? "It starts with no budget. Set one later from the subcategory." : "Income and expense categories stay separate. Archiving leaves transaction history unchanged."}
      </p>
      <div className="cat-settings-actions">
        <Link className="cat-secondary-button" data-confirm-discard="true" href={returnTo} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending || (mode === "subcategory" && activeParents.length === 0)} type="submit">
          {pending ? "Saving category…" : mode === "subcategory" ? "Add subcategory" : "Add category"}
        </button>
      </div>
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
  const [moveTo, setMoveTo] = useState(moveTargets[0]?.id ?? "");

  if (category.archivedAt) {
    return <li className="cat-settings"><p className="cat-settings-note">Archived. Its name and icon are fixed.</p></li>;
  }

  const isSubcategory = category.parentId !== null;
  const nameError = renameState.errors?.name;
  return (
    <li className="cat-settings">
      <form action={renameAction} className="cat-settings-form" data-draft-guard="true" data-draft-submit="true">
        {renameState.message && <p className="account-form-message" role="alert">{renameState.message}</p>}
        <input name="categoryId" type="hidden" value={category.id} />
        <input name="returnTo" type="hidden" value={returnTo} />
        <input name="returnScrollTop" type="hidden" value="0" />
        <label className="cat-field-label" htmlFor={`category-name-${category.id}`}>{isSubcategory ? "Name" : "Category name"}</label>
        <input
          aria-invalid={nameError ? true : undefined}
          autoComplete="off"
          className="account-field-control cat-settings-input"
          id={`category-name-${category.id}`}
          maxLength={120}
          name="name"
          onChange={(event) => setName(event.currentTarget.value)}
          required
          value={name}
        />
        {nameError && <p className="account-form-message" role="alert">{nameError}</p>}
        <CategoryIconPicker icon={icon} labelId={`category-icon-label-${category.id}`} name={name} onChange={setIcon} />
        <CategoryColourPicker
          fixedTint={categoryIconTint(categoryIconFor({ name, icon }))}
          labelId={`category-colour-label-${category.id}`}
          parent={isSubcategory && parent ? { name: parent.name, tint: categoryTintFor(parent) } : null}
          storedTint={category.tint}
        />
        <div className="cat-settings-actions">
          <button className="cat-primary-button" disabled={renamePending} type="submit">{renamePending ? "Saving…" : "Save"}</button>
        </div>
      </form>
      {isSubcategory && moveTargets.length > 0 && (
        <form action={moveAction} className="cat-settings-move" data-draft-guard="true" data-draft-submit="true">
          <input name="categoryId" type="hidden" value={category.id} />
          <input name="returnTo" type="hidden" value={returnTo} />
          <input name="returnScrollTop" type="hidden" value="0" />
          <label className="cat-field-label" htmlFor={`category-move-${category.id}`}>Move to another category</label>
          <div className="cat-settings-move-row">
            <select className="account-field-control" id={`category-move-${category.id}`} name="newParentId" onChange={(event) => setMoveTo(event.currentTarget.value)} value={moveTo}>
              {moveTargets.map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
            </select>
            <button className="cat-secondary-button" disabled={movePending || moveTo === ""} type="submit">{movePending ? "Moving…" : "Move"}</button>
          </div>
          <p className="cat-settings-note">Its whole history moves with it. Past months’ totals for both categories change.</p>
          {moveState.message && <p className="account-form-message" role="alert">{moveState.message}</p>}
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
            : `Archiving this also archives its ${subcategoryCount} ${subcategoryCount === 1 ? "subcategory" : "subcategories"}.`}
          {" "}Its spending and budget stay in this month’s totals.
        </p>
        {archiveState.message && <p className="account-form-message" role="alert">{archiveState.message}</p>}
        <div className="cat-settings-actions">
          <button className="cat-archive-button" disabled={archivePending} type="submit">{archivePending ? "Archiving…" : isSubcategory ? "Archive subcategory" : "Archive category"}</button>
        </div>
      </form>
    </li>
  );
}
