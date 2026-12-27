"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { AccountTile } from "@/components/accounts/account-tile";
import { CategoryIcon } from "@/components/categories/category-icon";
import { useAmountsHidden } from "@/components/dashboard/amount-visibility";
import { FieldError } from "@/components/ui/field-error";
import { chooserGroups, chosenOption, movedRow, typedRow, type ChooserOption } from "@/lib/transactions/account-chooser";

// Letters typed within this time belong to one word.
const TYPING_PAUSE_MS = 500;
const OPENING_KEYS = ["ArrowDown", "ArrowUp", "Enter", " "];

function OptionTile({ option }: { option: ChooserOption }) {
  if (option.tile.type === "account") return <AccountTile account={option.tile.account} />;
  return <span aria-hidden="true" className="account-tile"><CategoryIcon className="size-5" icon={option.tile.icon} /></span>;
}

// The account and payment method fields of the money-entry forms (#234): a select-only combobox. A button that looks like the
// other fields opens a listbox in the flow, grouped by account type. Focus stays on the button and the marked row is its
// active descendant. The chosen id is submitted by a hidden field under the name the native select had. A choice fires no
// input event, so it is announced to the form for the draft guard, as in the category picker.
export function AccountChooser({
  id,
  name,
  label,
  placeholder,
  options,
  value,
  onChange,
  required = false,
  error,
  otherErrorId,
}: {
  id: string;
  name: string;
  label: string;
  placeholder: string;
  options: readonly ChooserOption[];
  value: string;
  onChange: (id: string) => void;
  required?: boolean;
  error?: string;
  // Another error shown by the form that belongs to this field too (the settlement's currency).
  otherErrorId?: string;
}) {
  const amountsHidden = useAmountsHidden();
  const [open, setOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef({ text: "", at: 0 });
  // True from a press outside the chooser until the next key press. See the effect below.
  const pressedOutsideRef = useRef(false);

  const listId = `${id}-list`;
  const optionId = (key: string) => `${id}-option-${key === "" ? "none" : key}`;
  const groups = chooserGroups(options);
  const rows = groups.flatMap((group) => group.options);
  const chosen = chosenOption(options, value);
  const active = rows.find((row) => row.id === activeId) ?? null;
  const firstActive = active !== null && active.id === rows[0]?.id;

  function sideText(option: ChooserOption): string | null {
    if (option.currencyCode === null) return null;
    return amountsHidden || option.balance === null ? option.currencyCode : option.balance;
  }

  // The marked row stays in view. The first row brings its heading with it.
  useEffect(() => {
    if (!open || activeId === null) return;
    if (firstActive) listRef.current?.scrollTo({ top: 0 });
    else listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, activeId, firstActive]);

  useEffect(() => {
    if (open) panelRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  // A press outside closes the panel when it ends (click), not when it starts: the panel is in the flow, so closing it on the
  // press would move the pressed control away from the pointer and lose the click. Keyboard moves close it in handleBlur.
  useEffect(() => {
    if (!open) return;
    const isOutside = (event: Event) => event.target instanceof Node && !rootRef.current?.contains(event.target);
    const onPointerDown = (event: Event) => { pressedOutsideRef.current = isOutside(event); };
    const onKeyDown = () => { pressedOutsideRef.current = false; };
    const onClick = (event: Event) => { if (isOutside(event)) setOpen(false); };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      pressedOutsideRef.current = false;
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [open]);

  function openPanel() {
    typedRef.current = { text: "", at: 0 };
    setActiveId(chosen !== null && chosen.disabledReason === null ? chosen.id : null);
    setOpen(true);
  }

  function closePanel(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) {
      buttonRef.current?.focus({ preventScroll: true });
      buttonRef.current?.scrollIntoView({ block: "nearest" });
    }
  }

  // The chosen row again changes nothing, as in a native select.
  function choose(option: ChooserOption) {
    if (option.disabledReason !== null) return;
    closePanel(true);
    if (option.id === chosen?.id) return;
    onChange(option.id);
    buttonRef.current?.form?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function type(letter: string, from: string | null, at: number) {
    const previous = at - typedRef.current.at <= TYPING_PAUSE_MS ? typedRef.current.text : "";
    const text = previous + letter;
    typedRef.current = { text, at };
    const next = typedRow(rows, from, text);
    if (next !== null) setActiveId(next);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    // Alt+Down opens and Alt+Up chooses, as in a native select. Other Alt shortcuts, such as Alt+N, are not for the list.
    if (event.altKey) {
      if (key === "ArrowDown" && !open) {
        event.preventDefault();
        openPanel();
      } else if (key === "ArrowUp" && open) {
        event.preventDefault();
        if (active) choose(active);
        else closePanel(true);
      }
      return;
    }
    if (!open) {
      if (OPENING_KEYS.includes(key)) {
        event.preventDefault();
        openPanel();
      } else if (key.length === 1) {
        event.preventDefault();
        openPanel();
        type(key, chosen?.id ?? null, event.timeStamp);
      }
      return;
    }
    const typing = typedRef.current.text !== "" && event.timeStamp - typedRef.current.at <= TYPING_PAUSE_MS;
    if (key === "Enter" || (key === " " && !typing)) {
      // Never submits the form.
      event.preventDefault();
      if (active) choose(active);
      return;
    }
    const moved = movedRow(rows, activeId, key);
    if (moved !== undefined) {
      event.preventDefault();
      setActiveId(moved);
    } else if (key.length === 1) {
      event.preventDefault();
      type(key, activeId, event.timeStamp);
    }
  }

  // Escape closes the panel only: a prevented keydown does not reach the drawer's dialog.
  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    closePanel(true);
  }

  // Tab to another control closes the panel and chooses nothing. A press outside is handled by the click listener above.
  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!open || pressedOutsideRef.current) return;
    if (event.relatedTarget instanceof Node && !rootRef.current?.contains(event.relatedTarget)) closePanel(false);
  }

  function renderOption(option: ChooserOption) {
    const selected = option.id === chosen?.id;
    const side = option.disabledReason ?? sideText(option);
    return (
      <div
        aria-disabled={option.disabledReason === null ? undefined : true}
        aria-selected={selected}
        className="cp-option ac-option"
        data-active={active?.id === option.id ? "true" : undefined}
        data-option-id={option.id}
        id={optionId(option.id)}
        key={option.id}
        onClick={() => choose(option)}
        role="option"
      >
        <OptionTile option={option} />
        <span className="ac-text">
          <span className="ac-text-name">{option.name}</span>
          {option.detail !== null && <small>{option.detail}</small>}
        </span>
        {side !== null && <span className="ac-side">{side}</span>}
        <svg aria-hidden="true" className="ac-check" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
          {selected && <path d="m5 12 5 5 9-10" />}
        </svg>
      </div>
    );
  }

  const chosenSide = chosen === null ? null : sideText(chosen);
  const describedBy = [error ? `${id}-error` : otherErrorId, open && rows.length === 0 ? `${id}-empty` : undefined].filter(Boolean).join(" ");
  const buttonClass = ["account-field-control cp-button ac-button", chosen ? "has-tile" : "", open ? "is-open" : ""].filter(Boolean).join(" ");
  return (
    <div onBlur={handleBlur} onKeyDown={handleRootKeyDown} ref={rootRef}>
      <label className="account-field-label" htmlFor={id} id={`${id}-label`}>{label}</label>
      <button
        aria-activedescendant={open && active ? optionId(active.id) : undefined}
        aria-controls={open && rows.length > 0 ? listId : undefined}
        aria-describedby={describedBy || undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-invalid={Boolean(error || otherErrorId)}
        aria-labelledby={chosenSide === null ? `${id}-label ${id}-value` : `${id}-label ${id}-value ${id}-side`}
        aria-required={required ? true : undefined}
        className={buttonClass}
        id={id}
        onClick={() => {
          if (open) {
            closePanel(false);
            return;
          }
          // Safari does not focus a pressed button, and the keys work only while it has focus.
          buttonRef.current?.focus({ preventScroll: true });
          openPanel();
        }}
        onKeyDown={handleKeyDown}
        // Firefox clicks a button when Space is released, even after its keydown was prevented.
        onKeyUp={(event) => { if (event.key === " ") event.preventDefault(); }}
        ref={buttonRef}
        role="combobox"
        type="button"
      >
        {chosen && <OptionTile option={chosen} />}
        <span
          className={chosen ? "ac-name" : "ac-name cp-placeholder"}
          id={`${id}-value`}
          title={chosen === null ? undefined : chosen.detail === null ? chosen.name : `${chosen.name} · ${chosen.detail}`}
        >
          {chosen ? <span className="ac-name-main">{chosen.name}</span> : placeholder}
          {chosen && chosen.detail !== null && <small>{` · ${chosen.detail}`}</small>}
        </span>
        {chosenSide !== null && <span className="ac-side" id={`${id}-side`}>{chosenSide}</span>}
      </button>
      <input name={name} type="hidden" value={chosen?.id ?? ""} />
      {open && (
        <div className="cp-panel ac-panel" data-draft-ignore="true" onMouseDown={(event) => event.preventDefault()} ref={panelRef}>
          {rows.length === 0 ? <p className="cp-empty" id={`${id}-empty`}>No active account is available.</p> : (
            <div aria-labelledby={`${id}-label`} className="cp-list" id={listId} ref={listRef} role="listbox" tabIndex={-1}>
              {groups.map((group) => (
                <div aria-labelledby={group.heading === null ? undefined : `${id}-group-${group.key}`} className="cp-group" key={group.key ?? "none"} role="group">
                  {group.heading !== null && <div className="cp-heading" id={`${id}-group-${group.key}`} role="presentation">{group.heading}</div>}
                  {group.options.map(renderOption)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}
