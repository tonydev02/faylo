"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  archiveCategoryAction,
  createCategoryAction,
  renameCategoryAction,
} from "@/app/transactions/actions";
import { CategoryColourPicker } from "@/components/categories/category-colour-picker";
import { CategoryIconPicker } from "@/components/categories/category-icon-picker";
import { categoryIconFor, defaultCategoryIcon, type CategoryIconKey } from "@/lib/categories/icons";
import { categoryIconTint } from "@/lib/categories/tints";
import type { TransactionCategory } from "@/lib/transactions/repository";
import type { CategoryFormState, TransactionKind } from "@/lib/transactions/validation";

const INITIAL_CATEGORY_STATE: CategoryFormState = {};
const DEFAULT_RETURN_TO = "/categories";
const KIND_OPTIONS: ReadonlyArray<{ value: TransactionKind; label: string }> = [
  { value: "expense", label: "Expense" },
  { value: "income", label: "Income" },
];

export function CategoryCreateForm({
  categories,
  returnTo = DEFAULT_RETURN_TO,
}: {
  categories: TransactionCategory[];
  returnTo?: string;
}) {
  const [state, formAction, pending] = useActionState(createCategoryAction, INITIAL_CATEGORY_STATE);
  const [kind, setKind] = useState<TransactionKind>("expense");
  const [parentId, setParentId] = useState("");
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<CategoryIconKey | null>(null);
  const activeParents = categories.filter((category) => category.kind === kind && category.archivedAt === null);
  const shownIcon = icon ?? defaultCategoryIcon(name);

  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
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
          <input name="kind" type="hidden" value={kind} />
        </div>
        <div className="sm:col-span-2">
          <label className="cat-field-label" htmlFor="new-category-name">Category name</label>
          <input autoComplete="off" className="account-field-control" id="new-category-name" maxLength={120} name="name" onChange={(event) => setName(event.currentTarget.value)} placeholder="For example, Food" required value={name} />
        </div>
        <div className="sm:col-span-2">
          <label className="cat-field-label" htmlFor="new-category-parent">Parent category <span>· optional</span></label>
          <select className="account-field-control" id="new-category-parent" name="parentId" onChange={(event) => setParentId(event.currentTarget.value)} value={parentId}>
            <option value="">No parent</option>
            {activeParents.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <CategoryIconPicker icon={icon} labelId="new-category-icon-label" name={name} onChange={setIcon} />
        </div>
        <div className="sm:col-span-2">
          <CategoryColourPicker fixedTint={categoryIconTint(shownIcon)} labelId="new-category-colour-label" storedTint={null} />
        </div>
      </div>
      <p className="text-[11px] leading-4 text-muted">Income and expense categories stay separate. Archiving leaves transaction history unchanged.</p>
      <div className="cat-settings-actions">
        <Link className="cat-secondary-button" data-confirm-discard="true" href={returnTo} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending} type="submit">{pending ? "Saving category…" : "Add category"}</button>
      </div>
    </form>
  );
}

// Category settings (#129, mockup settings state): the name and icon save together; Archive sits apart below, with its
// confirmation. An archived category keeps its name and icon, so it shows no editing forms.
export function CategoryRow({
  category,
  returnTo = DEFAULT_RETURN_TO,
}: {
  category: TransactionCategory;
  returnTo?: string;
}) {
  const [renameState, renameAction, renamePending] = useActionState(renameCategoryAction, INITIAL_CATEGORY_STATE);
  const [archiveState, archiveAction, archivePending] = useActionState(archiveCategoryAction, INITIAL_CATEGORY_STATE);
  const [name, setName] = useState(category.name);
  const [icon, setIcon] = useState<CategoryIconKey | null>(category.icon);

  if (category.archivedAt) {
    return <li className="cat-settings"><p className="cat-settings-note">Archived. Its name and icon are fixed.</p></li>;
  }

  return (
    <li className="cat-settings">
      <form action={renameAction} className="cat-settings-form" data-draft-guard="true" data-draft-submit="true">
        {renameState.message && <p className="account-form-message" role="alert">{renameState.message}</p>}
        <input name="categoryId" type="hidden" value={category.id} />
        <input name="returnTo" type="hidden" value={returnTo} />
        <input name="returnScrollTop" type="hidden" value="0" />
        <label className="cat-field-label" htmlFor={`category-name-${category.id}`}>Category name</label>
        <input autoComplete="off" className="account-field-control cat-settings-input" id={`category-name-${category.id}`} maxLength={120} name="name" onChange={(event) => setName(event.currentTarget.value)} required value={name} />
        <CategoryIconPicker icon={icon} labelId={`category-icon-label-${category.id}`} name={name} onChange={setIcon} />
        <CategoryColourPicker
          fixedTint={categoryIconTint(categoryIconFor({ name, icon }))}
          labelId={`category-colour-label-${category.id}`}
          storedTint={category.tint}
        />
        <div className="cat-settings-actions">
          <button className="cat-primary-button" disabled={renamePending} type="submit">{renamePending ? "Saving…" : "Save"}</button>
        </div>
      </form>
      <form action={archiveAction} className="cat-settings-archive" data-draft-guard="true" data-draft-submit="true">
        <input name="categoryId" type="hidden" value={category.id} />
        <input name="returnTo" type="hidden" value={returnTo} />
        <input name="returnScrollTop" type="hidden" value="0" />
        <label className="cat-settings-check">
          <input className="account-checkbox" name="confirmArchive" required type="checkbox" value="on" />
          Archive this category
        </label>
        <p className="cat-settings-note">Archiving hides it from the list. Its spending and budget stay in this month’s totals.</p>
        {archiveState.message && <p className="account-form-message" role="alert">{archiveState.message}</p>}
        <div className="cat-settings-actions">
          <button className="cat-archive-button" disabled={archivePending} type="submit">{archivePending ? "Archiving…" : "Archive"}</button>
        </div>
      </form>
    </li>
  );
}
