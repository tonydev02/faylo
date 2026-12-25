"use client";

import { useActionState, useState } from "react";
import { archiveAccountAction, deleteAccountAction, updateAccountAction } from "@/app/accounts/actions";
import type { AccountFormState } from "@/lib/accounts/validation";

const INITIAL_STATE: AccountFormState = {};

export function AccountSettingsForm({
  accountId,
  name,
  includeInAssets,
}: {
  accountId: string;
  name: string;
  includeInAssets: boolean;
}) {
  const [state, formAction, pending] = useActionState(updateAccountAction, INITIAL_STATE);
  const [nameDraft, setNameDraft] = useState(name);
  const errors = state.errors;

  return (
    <form action={formAction} className="space-y-5" data-draft-guard="true" data-draft-submit="true">
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <input name="accountId" type="hidden" value={accountId} />

      <div>
        <label className="account-field-label" htmlFor="rename-account">Account name</label>
        <input
          aria-describedby={errors?.name ? "rename-account-error" : undefined}
          aria-invalid={Boolean(errors?.name)}
          className="account-field-control"
          id="rename-account"
          name="name"
          onChange={(event) => setNameDraft(event.currentTarget.value)}
          required
          value={nameDraft}
        />
        {errors?.name && <p className="account-field-error" id="rename-account-error">{errors.name}</p>}
      </div>

      {/* The net worth state is the switch at the top of the drawer (#136). The rename keeps it as it is: the flag is sent as
          it is stored, so a rename never includes or excludes the account. */}
      {includeInAssets && <input name="includeInAssets" type="hidden" value="on" />}

      <button className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-border bg-raised px-4 text-[14px] font-medium text-ink transition-colors hover:bg-raised-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto" disabled={pending} type="submit">
        {pending ? "Saving changes…" : "Save account changes"}
      </button>
    </form>
  );
}

export function ArchiveAccountForm({ accountId, accountName }: { accountId: string; accountName: string }) {
  const [state, formAction, pending] = useActionState(archiveAccountAction, INITIAL_STATE);

  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <input name="accountId" type="hidden" value={accountId} />
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[13px] leading-6 text-muted">
        <input className="account-checkbox mt-1" name="confirmArchive" required type="checkbox" value="on" />
        <span>I understand {accountName} will become read-only and cannot receive new account activity.</span>
      </label>
      <button className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto" disabled={pending} type="submit">
        {pending ? "Archiving account…" : "Archive account"}
      </button>
    </form>
  );
}

export function DeleteAccountForm({ accountId, accountName }: { accountId: string; accountName: string }) {
  const [state, formAction, pending] = useActionState(deleteAccountAction, INITIAL_STATE);

  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <input name="accountId" type="hidden" value={accountId} />
      <div>
        <label className="account-field-label" htmlFor="delete-account-confirmation">
          Type “{accountName}” to confirm permanent deletion
        </label>
        <input
          autoComplete="off"
          className="account-field-control"
          id="delete-account-confirmation"
          name="confirmationName"
          placeholder={accountName}
          required
        />
      </div>
      <button className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto" disabled={pending} type="submit">
        {pending ? "Deleting account…" : "Delete account permanently"}
      </button>
    </form>
  );
}
