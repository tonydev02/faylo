"use client";

import Link from "next/link";
import { useActionState, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { archivePaymentMethodAction, createPaymentMethodAction, deletePaymentMethodAction, renamePaymentMethodAction } from "@/app/transactions/actions";
import { archivedMethodsLine, paymentMethodKindLabel, paymentMethodMetaLine } from "@/components/settings/payment-method-presentation";
import { discardSettingsDraft, registerSettingsDraft, settingsDraftKeys } from "@/components/settings/settings-draft-guard";
import { discardMessageFor } from "@/lib/forms/draft-rules";
import { Disclosure, DisclosureCloseContext } from "@/components/ui/disclosure";
import { Drawer } from "@/components/ui/drawer";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { TransactionPaymentMethod } from "@/lib/transactions/repository";
import type { PaymentMethodFormState } from "@/lib/transactions/validation";
import { FieldError } from "@/components/ui/field-error";

// The Payment methods section (#165). The list is a set of rows; add, rename, archive and delete open in the shared drawer
// (a bottom sheet on phone). Each form keeps the values the user typed after a failed save (B1), shows each field's
// error under the field (B2), and shows a failure with no field in one box above the buttons. The draft guard keeps
// its rules: a dirty drawer asks before it closes.
const INITIAL_METHOD_STATE: PaymentMethodFormState = {};
const METHOD_KINDS = [
  ["cash", "Cash"],
  ["debit_card", "Debit card"],
  ["credit_card", "Credit card"],
  ["bank_transfer", "Bank transfer"],
  ["other", "Other funded method"],
] as const;
const CREDIT_HELP = "Credit cards have no linked account or tracked liability in Faylo. Purchases count as expenses, but outstanding balances and statement reconciliation are not tracked.";
const NO_ACCOUNT_HELP = "Create an active bank or cash account before adding a funded payment method.";
const LINKED_HELP = "The linked account determines the original transaction currency and receives or funds the account entry.";
const ARCHIVE_HELP = "Past transactions keep this method. It is no longer offered for new transactions, and this cannot be undone from Settings.";
const ARCHIVED_NOTE = "This payment method is archived. It cannot be used for new transactions. Past transactions are unchanged.";

type DrawerState = { kind: "add" } | { kind: "rename"; methodId: string } | { kind: "archived"; methodId: string } | null;

// Pending labels share one grid cell, so the button keeps its width while the text changes (the mockup's .swap).
// The hidden label is visibility:hidden, so it is not part of the button's accessible name.
function SwapLabel({ pending, idle, busy }: { pending: boolean; idle: string; busy: string }) {
  return (
    <span className="settings-swap">
      <span className={pending ? "is-off" : undefined}>{idle}</span>
      <span className={pending ? undefined : "is-off"}>{busy}</span>
    </span>
  );
}

// React 19 resets a form's fields when its action completes. The fields are controlled, but that reset is not always
// written back to the controls (a select, a checkbox), so the values in state are put back after each result (B1).
function restoreFormValues(form: HTMLFormElement | null, values: Record<string, string | boolean>) {
  if (!form) return;
  for (const [name, value] of Object.entries(values)) {
    const control = form.elements.namedItem(name);
    if (control instanceof HTMLInputElement && typeof value === "boolean") control.checked = value;
    else if ((control instanceof HTMLInputElement || control instanceof HTMLSelectElement) && typeof value === "string") control.value = value;
  }
}

function RequiredLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label className="account-field-label settings-field-label" htmlFor={htmlFor}>
      <span>{children}</span>
      <span className="settings-required">Required</span>
    </label>
  );
}

function PaymentMethodCreateForm({ accounts, onCancel }: { accounts: TrackedAccount[]; onCancel: () => void }) {
  const [state, formAction, pending] = useActionState(createPaymentMethodAction, INITIAL_METHOD_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const ids = useId();
  const [methodKind, setMethodKind] = useState("cash");
  const [name, setName] = useState("");
  const [accountId, setAccountId] = useState("");
  // A field's error goes once the user edits the form; the result it came from is kept until the next submit.
  const [editedSince, setEditedSince] = useState<PaymentMethodFormState | null>(null);
  const activeAccounts = accounts.filter((account) => account.status === "active" && (account.accountKind === "bank" || account.accountKind === "cash"));
  const creditCard = methodKind === "credit_card";
  const errors = editedSince === state ? {} : state.errors ?? {};
  const hasFieldError = Object.keys(errors).length > 0;

  useEffect(() => {
    if (formRef.current) registerSettingsDraft(formRef.current);
  }, []);

  useEffect(() => {
    if (state.message || state.errors) restoreFormValues(formRef.current, { methodKind, name, linkedAccountId: accountId });
  }, [state, methodKind, name, accountId]);

  return (
    <form action={formAction} className="settings-drawer-form" data-draft-guard="true" data-draft-key="create" noValidate ref={formRef}>
      <div className="settings-field">
        <label className="account-field-label" htmlFor={`${ids}-kind`}>Method type</label>
        <select className="account-field-control" id={`${ids}-kind`} name="methodKind" onChange={(event) => { setMethodKind(event.currentTarget.value); setEditedSince(state); }} value={methodKind}>
          {METHOD_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="settings-field">
        <RequiredLabel htmlFor={`${ids}-name`}>Method name</RequiredLabel>
        <input
          aria-describedby={errors.name ? `${ids}-name-error` : undefined}
          aria-invalid={errors.name ? true : undefined}
          autoComplete="off"
          className="account-field-control"
          id={`${ids}-name`}
          maxLength={120}
          name="name"
          onChange={(event) => { setName(event.currentTarget.value); setEditedSince(state); }}
          placeholder="For example, Wallet…"
          required
          value={name}
        />
        <FieldError alert id={`${ids}-name-error`} message={errors.name} />
      </div>
      <div className="settings-field">
        <RequiredLabel htmlFor={`${ids}-account`}>Linked bank or cash account</RequiredLabel>
        <select
          aria-describedby={errors.linkedAccountId ? `${ids}-account-error` : undefined}
          aria-invalid={errors.linkedAccountId ? true : undefined}
          className="account-field-control"
          disabled={creditCard}
          id={`${ids}-account`}
          name="linkedAccountId"
          onChange={(event) => { setAccountId(event.currentTarget.value); setEditedSince(state); }}
          required={!creditCard}
          value={creditCard ? "" : accountId}
        >
          {creditCard ? <option value="">No account link</option> : <option value="">Choose an active account</option>}
          {!creditCard && activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currencyCode}</option>)}
        </select>
        <FieldError alert id={`${ids}-account-error`} message={errors.linkedAccountId} />
      </div>
      <div className="settings-hints">
        {accounts.length === 0 && <p className="settings-hint">A bank or cash account is needed for funded methods. <Link className="settings-inline-link" data-confirm-discard="true" href="/accounts/new">Add an account</Link></p>}
        {creditCard
          ? <p className="settings-hint">{CREDIT_HELP}</p>
          : activeAccounts.length === 0
            ? <p className="settings-hint">{NO_ACCOUNT_HELP}</p>
            : <p className="settings-hint">{LINKED_HELP}</p>}
      </div>
      {state.message && !hasFieldError && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="settings-drawer-actions">
        <button className="cat-secondary-button" disabled={pending} onClick={onCancel} type="button">Cancel</button>
        <button className="cat-primary-button settings-primary" disabled={pending || (!creditCard && activeAccounts.length === 0)} type="submit">
          <SwapLabel busy="Saving method…" idle="Add payment method" pending={pending} />
        </button>
      </div>
    </form>
  );
}

function PaymentMethodRenameForm({ method, onCancel }: { method: TransactionPaymentMethod; onCancel: () => void }) {
  const [state, formAction, pending] = useActionState(renamePaymentMethodAction, INITIAL_METHOD_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const ids = useId();
  const [name, setName] = useState(method.name);
  const [editedSince, setEditedSince] = useState<PaymentMethodFormState | null>(null);
  const errors = editedSince === state ? {} : state.errors ?? {};

  useEffect(() => {
    if (formRef.current) registerSettingsDraft(formRef.current);
  }, []);

  useEffect(() => {
    if (state.message || state.errors) restoreFormValues(formRef.current, { name });
  }, [state, name]);

  return (
    <form action={formAction} className="settings-drawer-form" data-draft-guard="true" data-draft-key={`rename:${method.id}`} noValidate ref={formRef}>
      <input name="methodId" type="hidden" value={method.id} />
      <div className="settings-field">
        <RequiredLabel htmlFor={`${ids}-name`}>Method name</RequiredLabel>
        <input
          aria-describedby={errors.name ? `${ids}-name-error` : undefined}
          aria-invalid={errors.name ? true : undefined}
          autoComplete="off"
          className="account-field-control"
          id={`${ids}-name`}
          maxLength={120}
          name="name"
          onChange={(event) => { setName(event.currentTarget.value); setEditedSince(state); }}
          required
          value={name}
        />
        <FieldError alert id={`${ids}-name-error`} message={errors.name} />
      </div>
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="settings-drawer-actions">
        <button className="cat-secondary-button" disabled={pending} onClick={onCancel} type="button">Cancel</button>
        <button className="cat-primary-button settings-primary" disabled={pending} type="submit">
          <SwapLabel busy="Saving…" idle="Rename" pending={pending} />
        </button>
      </div>
    </form>
  );
}

function PaymentMethodArchiveForm({ method }: { method: TransactionPaymentMethod }) {
  const [state, formAction, pending] = useActionState(archivePaymentMethodAction, INITIAL_METHOD_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const ids = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [editedSince, setEditedSince] = useState<PaymentMethodFormState | null>(null);
  const errors = editedSince === state ? {} : state.errors ?? {};

  useEffect(() => {
    if (formRef.current) registerSettingsDraft(formRef.current);
  }, []);

  useEffect(() => {
    if (state.message || state.errors) restoreFormValues(formRef.current, { confirmArchive: confirmed });
  }, [state, confirmed]);

  return (
    <form action={formAction} className="settings-archive-form" data-draft-guard="true" data-draft-key={`archive:${method.id}`} noValidate ref={formRef}>
      <input name="methodId" type="hidden" value={method.id} />
      <p className="settings-hint">{ARCHIVE_HELP}</p>
      <div className="settings-field">
        <label className="settings-check">
          <input
            aria-describedby={errors.confirmArchive ? `${ids}-confirm-error` : undefined}
            aria-invalid={errors.confirmArchive ? true : undefined}
            checked={confirmed}
            className="account-checkbox"
            name="confirmArchive"
            onChange={(event) => { setConfirmed(event.currentTarget.checked); setEditedSince(state); }}
            required
            type="checkbox"
            value="on"
          />
          <span>Stop offering this method for new transactions</span>
        </label>
        <FieldError alert id={`${ids}-confirm-error`} message={errors.confirmArchive} />
      </div>
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="settings-drawer-actions">
        <button className="settings-danger-button settings-primary" disabled={pending} type="submit">
          <SwapLabel busy="Archiving…" idle="Archive payment method" pending={pending} />
        </button>
      </div>
    </form>
  );
}

// Delete (#289): offered only while no transaction uses the method. The database checks again and refuses a used one.
function PaymentMethodDeleteForm({ method }: { method: TransactionPaymentMethod }) {
  const close = useContext(DisclosureCloseContext);
  const [state, formAction, pending] = useActionState(deletePaymentMethodAction, INITIAL_METHOD_STATE);

  return (
    <form action={formAction} className="settings-archive-form">
      <input name="methodId" type="hidden" value={method.id} />
      {state.message
        ? <p className="account-form-message" role="alert">{state.message}</p>
        : <p className="settings-drawer-note">Delete {method.name}? It has no transactions.</p>}
      <div className="settings-drawer-actions">
        <button className="cat-secondary-button" disabled={pending} onClick={close} type="button">Cancel</button>
        <button className="settings-danger-button settings-primary" disabled={pending} type="submit">
          <SwapLabel busy="Deleting…" idle="Delete payment method" pending={pending} />
        </button>
      </div>
    </form>
  );
}

function PaymentMethodRow({ method, accountName, onOpen }: { method: TransactionPaymentMethod; accountName: string | null; onOpen: () => void }) {
  const archived = method.archivedAt !== null;
  return (
    <li>
      <button className={archived ? "settings-method-row is-archived" : "settings-method-row"} onClick={onOpen} type="button">
        <span className="settings-method-text">
          <span className="settings-method-name">{method.name}</span>
          <span className="settings-method-meta">{paymentMethodMetaLine({ methodKind: method.methodKind, accountName })}</span>
        </span>
        {archived && <span className="settings-chip">Archived</span>}
        <svg aria-hidden="true" className="settings-method-chevron" fill="none" focusable="false" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>
    </li>
  );
}

function AddIcon() {
  return <svg aria-hidden="true" fill="none" focusable="false" height="16" stroke="currentColor" strokeLinecap="round" strokeWidth="2" viewBox="0 0 24 24" width="16"><path d="M12 5v14M5 12h14" /></svg>;
}

export function PaymentMethodManager({
  accounts,
  paymentMethods,
  resetDraftKey,
  unusedMethodIds,
}: {
  accounts: TrackedAccount[];
  paymentMethods: TransactionPaymentMethod[];
  // Changes after every successful save (the redirect carries a new draftReset token); the drawer that saved is done.
  resetDraftKey: string | null;
  // The methods no transaction uses (#289): only these get Delete.
  unusedMethodIds: string[];
}) {
  const [drawer, setDrawer] = useState<DrawerState>(null);
  // Closed at each visit; kept across a save, because the redirect keeps this component mounted (#290).
  const [archivedShown, setArchivedShown] = useState(false);
  const archivedLineId = useId();
  const activeMethods = paymentMethods.filter((method) => method.archivedAt === null);
  const archivedMethods = paymentMethods.filter((method) => method.archivedAt !== null);
  const archivedLine = archivedMethodsLine(archivedMethods.length, archivedShown);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const accountNameOf = (method: TransactionPaymentMethod) => (method.linkedAccountId ? accountById.get(method.linkedAccountId)?.name ?? null : null);
  const renderRow = (method: TransactionPaymentMethod) => (
    <PaymentMethodRow
      accountName={accountNameOf(method)}
      key={method.id}
      method={method}
      onOpen={() => setDrawer(method.archivedAt ? { kind: "archived", methodId: method.id } : { kind: "rename", methodId: method.id })}
    />
  );
  const drawerMethod = drawer && drawer.kind !== "add" ? paymentMethods.find((method) => method.id === drawer.methodId) ?? null : null;
  const drawerKeys = drawer?.kind === "add" ? ["create"] : drawerMethod ? [`rename:${drawerMethod.id}`, `archive:${drawerMethod.id}`] : [];

  // A save redirects with a new token: the drawer that saved closes. Compared during render, not in an effect.
  const [seenResetKey, setSeenResetKey] = useState(resetDraftKey);
  if (seenResetKey !== resetDraftKey) {
    setSeenResetKey(resetDraftKey);
    setDrawer(null);
  }

  // A deleted or archived method leaves the active list, so its row cannot take focus: it goes to Add payment method
  // (#289, #290). Not on a page load.
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const handledResetKey = useRef(resetDraftKey);
  useEffect(() => {
    if (handledResetKey.current === resetDraftKey) return;
    handledResetKey.current = resetDraftKey;
    if (resetDraftKey?.startsWith("delete:") || resetDraftKey?.startsWith("archive:")) addButtonRef.current?.focus();
  }, [resetDraftKey]);

  const deleteSection = drawerMethod && unusedMethodIds.includes(drawerMethod.id) && (
    <Disclosure className="settings-delete" headingLevel={3} title="Delete this payment method">
      <PaymentMethodDeleteForm method={drawerMethod} />
    </Disclosure>
  );

  // Closing a drawer with an unsaved change asks first. The prompt names the draft, or the generic wording when another
  // draft (the reporting period) is unsaved too (F41, mockup state discard-generic). Accepting discards this drawer's draft only.
  function requestClose(): boolean | void {
    const dirty = settingsDraftKeys();
    const own = dirty.filter((key) => drawerKeys.includes(key));
    if (own.length > 0) {
      if (!window.confirm(discardMessageFor(dirty))) return false;
      for (const key of own) discardSettingsDraft(key);
    }
    setDrawer(null);
  }

  const title = drawer?.kind === "add" ? "Add payment method" : drawerMethod?.name ?? "";
  // The archived view's subtitle is the kind only (mockup); the open forms show the meta line.
  const subtitle = drawerMethod
    ? drawerMethod.archivedAt
      ? paymentMethodKindLabel(drawerMethod.methodKind)
      : paymentMethodMetaLine({ methodKind: drawerMethod.methodKind, accountName: accountNameOf(drawerMethod) })
    : undefined;

  return (
    <div className="settings-methods">
      <div className="settings-method-toolbar">
        <button className="page-add-button page-add-button--filled" onClick={() => setDrawer({ kind: "add" })} ref={addButtonRef} type="button">
          <AddIcon />
          Add payment method
        </button>
      </div>

      {activeMethods.length === 0
        ? (
          <div className="settings-card settings-empty">
            <h3>{paymentMethods.length === 0 ? "No payment methods yet" : "No active payment methods"}</h3>
            <p>Create a cash or debit method for tracked balance movements, or a credit card for expense-only purchases.</p>
            <button className="page-add-button page-add-button--filled" onClick={() => setDrawer({ kind: "add" })} type="button">
              <AddIcon />
              Add payment method
            </button>
          </div>
        )
        : (
          <ul className="settings-card settings-method-list">
            {activeMethods.map(renderRow)}
          </ul>
        )}

      {archivedLine !== null && (
        <div className="settings-archived">
          <p className="settings-archived-line">
            <span id={archivedLineId}>{archivedLine}</span>
            <span aria-hidden="true">·</span>
            <button aria-describedby={archivedLineId} onClick={() => setArchivedShown(!archivedShown)} type="button">
              {archivedShown ? "Hide" : "Show"}
              <span className="sr-only"> archived payment method{archivedMethods.length === 1 ? "" : "s"}</span>
            </button>
          </p>
          {archivedShown && (
            <ul aria-label="Archived payment methods" className="settings-card settings-method-list">
              {archivedMethods.map(renderRow)}
            </ul>
          )}
        </div>
      )}

      <Drawer onClose={requestClose} open={drawer !== null} size={drawer?.kind === "archived" ? "default" : "form"} subtitle={subtitle} title={title}>
        {drawer?.kind === "add" && <PaymentMethodCreateForm accounts={accounts} onCancel={() => requestClose()} />}
        {drawer?.kind === "rename" && drawerMethod && (
          <>
            <PaymentMethodRenameForm method={drawerMethod} onCancel={() => requestClose()} />
            <Disclosure className="settings-archive" headingLevel={3} title="Archive this payment method">
              <PaymentMethodArchiveForm method={drawerMethod} />
            </Disclosure>
            {deleteSection}
          </>
        )}
        {drawer?.kind === "archived" && drawerMethod && (
          <>
            <div className="settings-drawer-readonly">
              <p className="settings-drawer-note">{ARCHIVED_NOTE}</p>
              <p className="settings-drawer-note">Linked account: {accountNameOf(drawerMethod) ?? "None"}</p>
            </div>
            {deleteSection}
          </>
        )}
      </Drawer>
    </div>
  );
}
