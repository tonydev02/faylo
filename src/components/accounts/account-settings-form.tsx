"use client";

import { useActionState, useRef, useState, type MouseEvent } from "react";
import { archiveAccountAction, deleteAccountAction, updateAccountAction } from "@/app/accounts/actions";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import type { AccountFormState } from "@/lib/accounts/validation";
import { AccountTileField } from "@/components/accounts/account-tile-field";
import type { AccountKind } from "@/lib/accounts/account-kinds";
import type { AccountAppearance } from "@/lib/accounts/tile";
import type { CategoryIconKey } from "@/lib/categories/icons";
import type { CategoryTint } from "@/lib/categories/tints";

const INITIAL_STATE: AccountFormState = {};

// Rename (#136, #137): the account's name and its net worth state, with the drawer's action row. The name is controlled, so a
// refused save keeps the typed name and focuses it (P-001, P-002). Cancel discards the typed name and clears the draft mark.
// The net worth state is the switch at the top of the drawer; the flag is sent as it is stored, so a rename never includes or
// excludes the account.
export function AccountSettingsForm({
  accountId,
  name,
  includeInAssets,
  kind,
  currencyCode,
  icon,
  tint,
}: {
  accountId: string;
  name: string;
  includeInAssets: boolean;
  kind: AccountKind;
  currencyCode: string;
  icon: CategoryIconKey | null;
  tint: CategoryTint | null;
}) {
  const [state, formAction, pending] = useActionState(updateAccountAction, INITIAL_STATE);
  const [nameDraft, setNameDraft] = useState(name);
  // Only the halves the owner picked here. An untouched half follows the stored value, so a refresh never turns it into a change.
  const [picked, setPicked] = useState<Partial<AccountAppearance>>({});
  const appearance: AccountAppearance = { icon, tint, ...picked };
  const [tileOpen, setTileOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);
  const errors = state.errors;

  function cancelEdit(event: MouseEvent<HTMLButtonElement>) {
    setNameDraft(name);
    setPicked({});
    setTileOpen(false);
    // The draft guard keeps a form marked as changed until it is saved; a Cancel that restores the saved name clears the mark.
    event.currentTarget.form?.dispatchEvent(new Event("masterdetaildraftsaved", { bubbles: true }));
  }

  return (
    <form className="transaction-drawer-form account-settings-form" data-draft-guard="true" data-draft-submit="true" onSubmit={(event) => { setTileOpen(false); submit(event); }} ref={formRef}>
      <input name="returnScrollTop" type="hidden" value="0" />
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      <input name="accountId" type="hidden" value={accountId} />
      {includeInAssets && <input name="includeInAssets" type="hidden" value="on" />}
      {/* Sent only when changed: an unchanged tile writes nothing. */}
      {appearance.icon !== icon && <input name="icon" type="hidden" value={appearance.icon ?? ""} />}
      {appearance.tint !== tint && <input name="tint" type="hidden" value={appearance.tint ?? ""} />}

      <AccountTileField
        currencyCode={currencyCode}
        error={errors?.name && <p className="account-field-error" id="rename-account-error">{errors.name}</p>}
        inputId="rename-account"
        kind={kind}
        onChange={(change) => setPicked((current) => ({ ...current, ...change }))}
        onOpenChange={setTileOpen}
        open={tileOpen}
        value={appearance}
      >
        <input
          aria-describedby={errors?.name ? "rename-account-error" : undefined}
          aria-invalid={Boolean(errors?.name)}
          autoComplete="off"
          className="account-field-control"
          id="rename-account"
          maxLength={120}
          name="name"
          onChange={(event) => setNameDraft(event.currentTarget.value)}
          required
          type="text"
          value={nameDraft}
        />
      </AccountTileField>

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
      <div className="account-form-actions">
        <button className="transaction-danger-button" disabled={pending} type="submit">
          {pending ? "Archiving account…" : "Archive account"}
        </button>
      </div>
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
      <div className="account-form-actions">
        <button className="transaction-danger-button" disabled={pending} type="submit">
          {pending ? "Deleting account…" : "Delete account permanently"}
        </button>
      </div>
    </form>
  );
}
