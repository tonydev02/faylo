"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { createAccountAction } from "@/app/accounts/actions";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { amountInputRule } from "@/lib/accounts/currency-input";
import { ACCOUNT_KINDS, type AccountKind } from "@/lib/accounts/account-kinds";
import type { CurrencyOption } from "@/lib/accounts/money";
import { openingBalanceNote } from "@/lib/accounts/drawer-view";
import type { AccountFormState, AccountField } from "@/lib/accounts/validation";
import { FieldError } from "@/components/ui/field-error";
import { AccountTileField } from "@/components/accounts/account-tile-field";
import type { AccountAppearance } from "@/lib/accounts/tile";

const INITIAL_STATE: AccountFormState = {};
const KIND_LABELS: Record<AccountKind, string> = { bank: "Bank", cash: "Cash", investment: "Investment ledger", gold: "Gold" };
const DEFAULT_CURRENCY = "JPY";

// Add account (#136, #137): the drawer's form. Every value is controlled, so a refused save keeps what the owner typed
// (P-001), and focus moves to the first invalid field (P-002). The fields, their names and the server action are unchanged.
// A gold account is JPY only and starts with its holding (#110), so it has no opening balance or opening date to enter.
export function AccountForm({ currencies, defaultDate, cancelHref = "/accounts" }: {
  currencies: readonly CurrencyOption[];
  defaultDate: string;
  cancelHref?: string;
}) {
  const [state, formAction, pending] = useActionState(createAccountAction, INITIAL_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AccountKind>("bank");
  const [currencyCode, setCurrencyCode] = useState(DEFAULT_CURRENCY);
  const [openingBalance, setOpeningBalance] = useState("");
  const [openingAsOf, setOpeningAsOf] = useState(defaultDate);
  const [includeInAssets, setIncludeInAssets] = useState(true);
  const [appearance, setAppearance] = useState<AccountAppearance>({ icon: null, tint: null });
  const [tileOpen, setTileOpen] = useState(false);
  const isGold = kind === "gold";
  const fieldError = (field: AccountField) => state.errors?.[field];
  const rule = amountInputRule(currencyCode);
  const balanceNote = openingBalanceNote(kind);

  return (
    <form className="transaction-drawer-form account-create-form" data-draft-guard="true" data-draft-submit="true" onSubmit={submit} ref={formRef}>
      <input name="returnScrollTop" type="hidden" value="0" />
      {appearance.icon !== null && <input name="icon" type="hidden" value={appearance.icon} />}
      {appearance.tint !== null && <input name="tint" type="hidden" value={appearance.tint} />}
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}

      <AccountTileField
        currencyCode={isGold ? DEFAULT_CURRENCY : currencyCode}
        error={<FieldError id="account-name-error" message={fieldError("name")} />}
        inputId="account-name"
        kind={kind}
        onChange={(change) => setAppearance((current) => ({ ...current, ...change }))}
        onOpenChange={setTileOpen}
        open={tileOpen}
        value={appearance}
      >
        <input
          aria-describedby={fieldError("name") ? "account-name-error" : undefined}
          aria-invalid={Boolean(fieldError("name"))}
          autoComplete="off"
          className="account-field-control"
          id="account-name"
          maxLength={120}
          name="name"
          onChange={(event) => setName(event.currentTarget.value)}
          placeholder="For example, Everyday"
          required
          type="text"
          value={name}
        />
      </AccountTileField>

      <div>
        <label className="account-field-label" htmlFor="account-kind">Account type</label>
        <select
          aria-describedby={fieldError("accountKind") ? "account-kind-error" : undefined}
          aria-invalid={Boolean(fieldError("accountKind"))}
          className="account-field-control"
          id="account-kind"
          name="accountKind"
          onChange={(event) => setKind(event.currentTarget.value as AccountKind)}
          required
          value={kind}
        >
          {ACCOUNT_KINDS.map((option) => <option key={option} value={option}>{KIND_LABELS[option]}</option>)}
        </select>
        <FieldError id="account-kind-error" message={fieldError("accountKind")} />
      </div>

      <div>
        <label className="account-field-label" htmlFor="account-currency">Currency code</label>
        {isGold ? (
          <>
            <input name="currencyCode" type="hidden" value={DEFAULT_CURRENCY} />
            <p className="account-field-control account-field-fixed" id="account-currency">{DEFAULT_CURRENCY}</p>
            <p className="account-field-help">Gold accounts are JPY only.</p>
          </>
        ) : (
          <select
            aria-describedby={fieldError("currencyCode") ? "account-currency-error" : undefined}
            aria-invalid={Boolean(fieldError("currencyCode"))}
            className="account-field-control"
            id="account-currency"
            name="currencyCode"
            onChange={(event) => setCurrencyCode(event.currentTarget.value)}
            required
            value={currencyCode}
          >
            {currencies.map(({ code }) => <option key={code} value={code}>{code}</option>)}
          </select>
        )}
        <FieldError id="account-currency-error" message={fieldError("currencyCode")} />
      </div>

      {!isGold && rule && (
        <div>
          <label className="account-field-label" htmlFor="opening-balance">{rule.label}</label>
          <div className="account-amount-field">
            <span aria-hidden="true" className="account-amount-prefix">{rule.prefix}</span>
            <input
              aria-describedby={fieldError("openingBalance") ? "opening-balance-error" : "opening-balance-help"}
              aria-invalid={Boolean(fieldError("openingBalance"))}
              autoComplete="off"
              className="account-field-control account-amount-input tabular-nums"
              id="opening-balance"
              inputMode={rule.inputMode}
              name="openingBalance"
              onChange={(event) => setOpeningBalance(event.currentTarget.value)}
              placeholder="0"
              required
              type="text"
              value={openingBalance}
            />
          </div>
          <p className="account-field-help" id="opening-balance-help">
            {rule.help} {balanceNote}
          </p>
          <FieldError id="opening-balance-error" message={fieldError("openingBalance")} />
        </div>
      )}

      {!isGold && (
        <div>
          <label className="account-field-label" htmlFor="opening-as-of">Opening effective date</label>
          <input
            aria-describedby={fieldError("openingAsOf") ? "opening-as-of-error" : "opening-as-of-help"}
            aria-invalid={Boolean(fieldError("openingAsOf"))}
            className="account-field-control"
            id="opening-as-of"
            name="openingAsOf"
            onChange={(event) => setOpeningAsOf(event.currentTarget.value)}
            required
            type="date"
            value={openingAsOf}
          />
          <p className="account-field-help" id="opening-as-of-help">Date only. Tracking starts on this date; no time of day is stored.</p>
          <FieldError id="opening-as-of-error" message={fieldError("openingAsOf")} />
        </div>
      )}

      <div>
        <label className="account-drawer-check">
          <input
            checked={includeInAssets}
            className="account-checkbox"
            name="includeInAssets"
            onChange={(event) => setIncludeInAssets(event.currentTarget.checked)}
            type="checkbox"
            value="on"
          />
          <span>Include in net worth</span>
        </label>
        <p className="account-field-help">Use this account when showing estimated net worth. You can change this later.</p>
        <FieldError id="account-include-error" message={fieldError("includeInAssets")} />
      </div>

      <p className="transaction-drawer-note">
        {isGold
          ? "A gold account is valued from grams and a price you enter. Add its starting holding after you create it."
          : "This opening balance is a starting snapshot, not income or an expense. Faylo will not create historical transactions."}
      </p>
      <p aria-live="polite" className="transaction-drawer-note">
        {pending ? "Saving your account securely." : isGold ? "The account type cannot be changed later." : "The currency and account type cannot be changed later. The opening balance can be corrected in Account settings."}
      </p>

      <DrawerActionRow>
        <Link className="cat-secondary-button" data-confirm-discard="true" href={cancelHref} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending} type="submit">
          {pending ? "Saving account…" : "Create account"}
        </button>
      </DrawerActionRow>
    </form>
  );
}
