"use client";

import { useActionState, useRef, useState, type MouseEvent } from "react";
import { archiveAccountAction, deleteAccountAction, updateAccountAction } from "@/app/accounts/actions";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import type { AccountFormState } from "@/lib/accounts/validation";

const INITIAL_STATE: AccountFormState = {};

// Rename (#136, #137): the account's name and its net worth state, with the drawer's action row. The name is controlled, so a
// refused save keeps the typed name and focuses it (P-001, P-002). Cancel discards the typed name and clears the draft mark.
// The net worth state is the switch at the top of the drawer; the flag is sent as it is stored, so a rename never includes or
// excludes the account.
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
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);
  const errors = state.errors;

  function cancelEdit(event: MouseEvent<HTMLButtonElement>) {
    setNameDraft(name);
    // The draft guard keeps a form marked as changed until it is saved; a Cancel that restores the saved name clears the mark.
    event.currentTarget.form?.dispatchEvent(new Event("masterdetaildraftsaved", { bubbles: true }));
  }

  return (
    <form className="transaction-drawer-form account-settings-form" data-draft-guard="true" data-draft-submit="true" onSubmit={submit} ref={formRef}>
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      <input name="accountId" type="hidden" value={accountId} />
      {includeInAssets && <input name="includeInAssets" type="hidden" value="on" />}

      <div>
        <label className="account-field-label" htmlFor="rename-account">Account name</label>
        <input
          aria-describedby={errors?.name ? "rename-account-error" : undefined}
          aria-invalid={Boolean(errors?.name)}
          autoComplete="off"
          className="account-field-control"
          id="rename-account"
          name="name"
          onChange={(event) => setNameDraft(event.currentTarget.value)}
          required
          type="text"
          value={nameDraft}
        />
        {errors?.name && <p className="account-field-error" id="rename-account-error">{errors.name}</p>}
      </div>

      <DrawerActionRow>
        <button className="cat-secondary-button" onClick={cancelEdit} type="button">Cancel</button>
        <button className="cat-primary-button" disabled={pending} type="submit">
          {pending ? "Saving changes…" : "Save account changes"}
        </button>
      </DrawerActionRow>
    </form>
  );
}

export function ArchiveAccountForm({ accountId, accountName }: { accountId: string; accountName: string }) {
  const [state, formAction, pending] = useActionState(archiveAccountAction, INITIAL_STATE);
  const [confirmed, setConfirmed] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);

  return (
    <form className="space-y-4" data-draft-guard="true" data-draft-submit="true" onSubmit={submit} ref={formRef}>
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      <input name="accountId" type="hidden" value={accountId} />
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[13px] leading-6 text-muted">
        <input checked={confirmed} className="account-checkbox mt-1" name="confirmArchive" onChange={(event) => setConfirmed(event.currentTarget.checked)} required type="checkbox" value="on" />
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
  const [confirmation, setConfirmation] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);

  return (
    <form className="transaction-drawer-form" data-draft-guard="true" data-draft-submit="true" onSubmit={submit} ref={formRef}>
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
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
          onChange={(event) => setConfirmation(event.currentTarget.value)}
          placeholder={accountName}
          required
          type="text"
          value={confirmation}
        />
      </div>
      <button className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto" disabled={pending} type="submit">
        {pending ? "Deleting account…" : "Delete account permanently"}
      </button>
    </form>
  );
}
