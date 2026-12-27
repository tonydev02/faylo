"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { AccountTile } from "@/components/accounts/account-tile";
import { CategoryIconPicker } from "@/components/categories/category-icon-picker";
import { ColourSwatches } from "@/components/categories/colour-swatches";
import type { AccountKind } from "@/lib/accounts/account-kinds";
import { ACCOUNT_ICON_FIRST_GROUP, ACCOUNT_ICON_GROUPS } from "@/lib/accounts/icon-groups";
import { accountTile, type AccountAppearance } from "@/lib/accounts/tile";

// An account's name with its tile (#233), in Add account and Account settings. The tile is a button that opens the icon and
// colour picker inside the drawer, below the name. While nothing is chosen the tile is the automatic one, so in Add account
// it follows the type and the currency. The parent form owns the choice and writes the hidden fields.
export function AccountTileField({ inputId, kind, currencyCode, value, onChange, open, onOpenChange, error, children }: {
  inputId: string;
  kind: AccountKind;
  currencyCode: string;
  value: AccountAppearance;
  // Receives only the halves that changed.
  onChange: (change: Partial<AccountAppearance>) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  error?: ReactNode;
  // The name input.
  children: ReactNode;
}) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);

  // On a phone the panel would open below the fixed action row, so the field scrolls up to show it.
  useEffect(() => {
    if (open) fieldRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const account = { kind, currencyCode, archived: false, ...value };

  function closePanel() {
    onOpenChange(false);
    buttonRef.current?.focus({ preventScroll: true });
    buttonRef.current?.scrollIntoView({ block: "nearest" });
  }

  function applyDefault() {
    onChange({ icon: null, tint: null });
    // Tells the draft guard about the change, as a pick does.
    buttonRef.current?.form?.dispatchEvent(new Event("input", { bubbles: true }));
    closePanel();
  }

  // Escape closes the panel only: a prevented keydown does not reach the drawer's dialog.
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    closePanel();
  }

  return (
    <div className="account-tile-field" onKeyDown={handleKeyDown} ref={fieldRef}>
      <label className="account-field-label" htmlFor={inputId}>Account name</label>
      <div className="account-tile-row">
        <button
          aria-controls={open ? `${id}-panel` : undefined}
          aria-expanded={open}
          aria-label="Icon and colour"
          className="account-tile-button"
          onClick={() => onOpenChange(!open)}
          ref={buttonRef}
          type="button"
        >
          <AccountTile account={account} />
          <svg aria-hidden="true" className="account-tile-chevron" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {children}
      </div>
      {error}
      {open && (
        <div aria-label="Icon and colour" className="account-tile-panel" id={`${id}-panel`} role="group">
          <CategoryIconPicker
            groups={ACCOUNT_ICON_GROUPS}
            icon={value.icon}
            labelId={`${id}-icon`}
            onChange={(icon) => onChange({ icon })}
            openGroup={ACCOUNT_ICON_FIRST_GROUP}
            submitField={false}
          />
          <div className="colour-picker">
            <p className="cat-field-label" id={`${id}-colour`}>Colour</p>
            <ColourSwatches labelId={`${id}-colour`} onSelect={(tint) => onChange({ tint })} selected={accountTile(account).tint} />
          </div>
          <div className="account-tile-panel-actions">
            <button className="cat-secondary-button" disabled={value.icon === null && value.tint === null} onClick={applyDefault} type="button">Use default</button>
            <button className="cat-secondary-button" onClick={closePanel} type="button">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
