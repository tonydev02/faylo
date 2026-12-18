"use client";

import { useActionState, useState } from "react";
import {
  archiveCategoryAction,
  createCategoryAction,
  renameCategoryAction,
} from "@/app/transactions/actions";
import type { TransactionCategory } from "@/lib/transactions/repository";
import type { CategoryFormState, TransactionKind } from "@/lib/transactions/validation";

const INITIAL_CATEGORY_STATE: CategoryFormState = {};
const DEFAULT_RETURN_TO = "/categories";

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
  const activeParents = categories.filter((category) => category.kind === kind && category.archivedAt === null);

  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="account-field-label" htmlFor="new-category-kind">Kind</label>
          <select className="account-field-control" id="new-category-kind" name="kind" onChange={(event) => { setKind(event.currentTarget.value as TransactionKind); setParentId(""); }} value={kind}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
        </div>
        <div>
          <label className="account-field-label" htmlFor="new-category-name">Category name</label>
          <input autoComplete="off" className="account-field-control" id="new-category-name" maxLength={120} name="name" placeholder="For example, Food" required />
        </div>
        <div className="sm:col-span-2">
          <label className="account-field-label" htmlFor="new-category-parent">Parent category <span className="font-normal text-muted">· optional</span></label>
          <select className="account-field-control" id="new-category-parent" name="parentId" onChange={(event) => setParentId(event.currentTarget.value)} value={parentId}>
            <option value="">No parent</option>
            {activeParents.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </div>
      </div>
      <p className="text-[11px] leading-4 text-muted">Income and expense categories stay separate. Archiving leaves transaction history unchanged.</p>
      <button className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border bg-raised px-4 text-[13px] font-semibold text-ink transition-colors hover:bg-raised-hover disabled:opacity-60 sm:w-auto" disabled={pending} type="submit">{pending ? "Saving category…" : "Add category"}</button>
    </form>
  );
}

export function CategoryRow({
  category,
  parentName,
  returnTo = DEFAULT_RETURN_TO,
}: {
  category: TransactionCategory;
  parentName: string | null;
  returnTo?: string;
}) {
  const [renameState, renameAction, renamePending] = useActionState(renameCategoryAction, INITIAL_CATEGORY_STATE);
  const [archiveState, archiveAction, archivePending] = useActionState(archiveCategoryAction, INITIAL_CATEGORY_STATE);

  return (
    <li className="rounded-2xl border border-border bg-canvas/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-medium text-ink">{parentName ? `${parentName} / ` : ""}{category.name}</p>
          <p className="mt-1 text-[12px] text-muted">{category.kind === "expense" ? "Expense" : "Income"} category{category.archivedAt ? " · archived" : ""}</p>
        </div>
        {category.archivedAt && <span className="rounded-full border border-border px-2.5 py-1 text-[11px] font-medium text-muted">Archived</span>}
      </div>
      {!category.archivedAt && (
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
          <form action={renameAction} className="flex flex-col gap-2 sm:flex-row" data-draft-guard="true" data-draft-submit="true">
            {renameState.message && <p className="account-form-message sm:basis-full" role="alert">{renameState.message}</p>}
            <input name="categoryId" type="hidden" value={category.id} />
            <input name="returnTo" type="hidden" value={returnTo} />
            <input name="returnScrollTop" type="hidden" value="0" />
            <label className="sr-only" htmlFor={`rename-category-${category.id}`}>Rename {category.name}</label>
            <input className="account-field-control min-h-11" defaultValue={category.name} id={`rename-category-${category.id}`} maxLength={120} name="name" required />
            <button className="min-h-11 shrink-0 rounded-xl border border-border bg-raised px-4 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-60" disabled={renamePending} type="submit">{renamePending ? "Saving…" : "Rename"}</button>
          </form>
          <form action={archiveAction} className="flex flex-col gap-2 sm:flex-row sm:items-center lg:justify-end" data-draft-guard="true" data-draft-submit="true">
            {archiveState.message && <p className="account-form-message sm:basis-full" role="alert">{archiveState.message}</p>}
            <input name="categoryId" type="hidden" value={category.id} />
            <input name="returnTo" type="hidden" value={returnTo} />
            <input name="returnScrollTop" type="hidden" value="0" />
            <label className="flex min-h-11 items-center gap-2 text-[12px] leading-5 text-muted">
              <input className="account-checkbox" name="confirmArchive" required type="checkbox" value="on" />
              Archive
            </label>
            <button className="min-h-11 shrink-0 rounded-xl border border-danger-line bg-danger-surface px-4 text-[12px] font-medium text-danger-ink hover:bg-danger-hover disabled:opacity-60" disabled={archivePending} type="submit">{archivePending ? "Archiving…" : "Archive"}</button>
          </form>
        </div>
      )}
    </li>
  );
}
