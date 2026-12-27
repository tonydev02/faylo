"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { CategoryIcon } from "@/components/categories/category-icon";
import { filterPickerOptions, pickerOptions, type PickerGroup, type PickerOption } from "@/lib/transactions/category-picker";

// The Category field of Add and Correct transaction once the owner has two layers (#201). A button that looks like the other
// fields opens a panel in the flow: a filter field over a listbox grouped by parent. Headings are not options.
// The chosen id is submitted by a hidden field. A pick fires no input event, so it is announced to the form the way the icon
// picker does, for the draft guard. The filter field has no name and is ignored by that guard.
export function CategoryPicker({
  groups,
  value,
  onChange,
  hint,
  error,
}: {
  groups: PickerGroup[];
  value: string;
  onChange: (categoryId: string) => void;
  hint: string | null;
  error?: string;
}) {
  const baseId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // A key press on the button always moves into the filter field; a tap does so only with a fine pointer.
  const focusFilterRef = useRef(false);
  // True from a press outside the picker until the next key press. See the effect below.
  const pressedOutsideRef = useRef(false);

  const listId = `${baseId}-list`;
  const optionId = (id: string) => `${baseId}-option-${id}`;
  const filtering = query.trim() !== "";
  const shown = filterPickerOptions(groups, query);
  const chosen = pickerOptions(groups).find((option) => option.id === value) ?? null;
  const active = shown.find((option) => option.id === activeId) ?? null;
  const describedBy = [error ? "transaction-category-error" : null, hint ? "transaction-category-hint" : null].filter(Boolean).join(" ");

  useEffect(() => {
    if (!open) return;
    if (focusFilterRef.current || window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
    focusFilterRef.current = false;
    panelRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  useEffect(() => {
    if (open && activeId !== null) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, activeId]);

  // A press outside closes the panel when it ends (click), not when it starts: the panel is in the flow, so closing it on the
  // press would move the pressed control away from the pointer and lose the click. Keyboard moves close it in handleBlur.
  useEffect(() => {
    if (!open) return;
    const isOutside = (event: Event) => event.target instanceof Node && !rootRef.current?.contains(event.target);
    const onPointerDown = (event: Event) => { pressedOutsideRef.current = isOutside(event); };
    const onKeyDown = () => { pressedOutsideRef.current = false; };
    const onClick = (event: Event) => {
      if (!isOutside(event)) return;
      setOpen(false);
      setQuery("");
    };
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

  function openPanel(focusFilter: boolean) {
    focusFilterRef.current = focusFilter;
    setQuery("");
    setActiveId(chosen?.id ?? null);
    setOpen(true);
  }

  function closePanel(returnFocus: boolean) {
    setOpen(false);
    setQuery("");
    if (returnFocus) {
      buttonRef.current?.focus({ preventScroll: true });
      buttonRef.current?.scrollIntoView({ block: "nearest" });
    }
  }

  function choose(option: PickerOption) {
    onChange(option.id);
    closePanel(true);
    buttonRef.current?.form?.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function handleQuery(next: string) {
    setQuery(next);
    setActiveId(next.trim() === "" ? chosen?.id ?? null : filterPickerOptions(groups, next)[0]?.id ?? null);
  }

  function handleButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (open) inputRef.current?.focus({ preventScroll: true });
      else openPanel(true);
    }
  }

  function handleFilterKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Keys that end or confirm an input-method composition belong to the input method.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      // Never submits the form.
      event.preventDefault();
      if (active) choose(active);
      return;
    }
    if (shown.length === 0) return;
    const index = active ? shown.indexOf(active) : -1;
    let next: number | null = null;
    if (event.key === "ArrowDown") next = Math.min(index + 1, shown.length - 1);
    else if (event.key === "ArrowUp") next = Math.max(index - 1, 0);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = shown.length - 1;
    if (next === null) return;
    event.preventDefault();
    setActiveId(shown[next].id);
  }

  // Escape closes the panel only: a prevented keydown does not reach the drawer's dialog.
  function handleRootKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    closePanel(true);
  }

  // Tab to another control closes the panel. A press outside is handled by the click listener above.
  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    if (!open || pressedOutsideRef.current) return;
    if (event.relatedTarget instanceof Node && !rootRef.current?.contains(event.relatedTarget)) closePanel(false);
  }

  function renderOption(option: PickerOption, nested: boolean) {
    const isActive = active?.id === option.id;
    return (
      <div
        aria-selected={option.id === value}
        className={nested ? "cp-option is-nested" : "cp-option"}
        data-active={isActive ? "true" : undefined}
        id={optionId(option.id)}
        key={option.id}
        onClick={() => choose(option)}
        onMouseDown={(event) => event.preventDefault()}
        role="option"
      >
        <span aria-hidden="true" className="tx-tile cp-tile" data-tint={option.tint}><CategoryIcon icon={option.icon} /></span>
        <span className="cp-option-text">
          {filtering && option.parentName !== null && <span className="cp-option-parent">{`${option.parentName} › `}</span>}
          {option.name}
        </span>
        {option.id === value && (
          <svg aria-hidden="true" className="cp-option-check" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
            <path d="m5 12 5 5 9-10" />
          </svg>
        )}
      </div>
    );
  }

  return (
    <div className="cp" onBlur={handleBlur} onKeyDown={handleRootKeyDown} ref={rootRef}>
      <label className="account-field-label" htmlFor="transaction-category" id="transaction-category-label">Category</label>
      <button
        aria-controls={open ? listId : undefined}
        aria-describedby={describedBy || undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-invalid={Boolean(error)}
        aria-labelledby="transaction-category-label"
        aria-required="true"
        className={open ? "account-field-control cp-button is-open" : "account-field-control cp-button"}
        id="transaction-category"
        onClick={(event) => (open ? closePanel(false) : openPanel(event.detail === 0))}
        onKeyDown={handleButtonKeyDown}
        ref={buttonRef}
        role="combobox"
        type="button"
      >
        <span className={chosen ? undefined : "cp-placeholder"} id="transaction-category-value">{chosen?.path ?? "Choose category"}</span>
      </button>
      <input name="categoryId" type="hidden" value={chosen?.id ?? ""} />
      {open && (
        <div className="cp-panel" data-draft-ignore="true" ref={panelRef}>
          <div className="cp-filter">
            <svg aria-hidden="true" className="cp-filter-icon" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-4-4" />
            </svg>
            <input
              aria-activedescendant={active ? optionId(active.id) : undefined}
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded="true"
              aria-label="Filter categories"
              autoComplete="off"
              onChange={(event) => handleQuery(event.currentTarget.value)}
              onKeyDown={handleFilterKeyDown}
              placeholder="Type to filter, for example lun"
              ref={inputRef}
              role="combobox"
              type="text"
              value={query}
            />
          </div>
          <div aria-labelledby="transaction-category-label" className="cp-list" id={listId} ref={listRef} role="listbox" tabIndex={-1}>
            {filtering
              ? shown.map((option) => renderOption(option, false))
              : groups.map((group) => group.heading === null
                ? group.options.map((option) => renderOption(option, false))
                : (
                  <div aria-labelledby={`${baseId}-group-${group.id}`} className="cp-group" key={group.id} role="group">
                    <div className="cp-heading" id={`${baseId}-group-${group.id}`} onMouseDown={(event) => event.preventDefault()} role="presentation">
                      <span aria-hidden="true" className="tx-tile cp-heading-tile" data-tint={group.heading.tint}><CategoryIcon icon={group.heading.icon} /></span>
                      {group.heading.name}
                    </div>
                    {group.options.map((option) => renderOption(option, true))}
                  </div>
                ))}
          </div>
          <div role="status">
            {shown.length === 0 && <p className="cp-empty">{`No category matches “${query.trim()}”. Add it from Categories.`}</p>}
          </div>
        </div>
      )}
      {error && <p className="account-field-error" id="transaction-category-error">{error}</p>}
      {hint && <p className="account-field-help" id="transaction-category-hint">{hint}</p>}
    </div>
  );
}
