"use client";

import { createContext, useActionState, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { saveAllowanceAccountsAction } from "@/app/allowance/actions";
import { AccountTile } from "@/components/accounts/account-tile";
import { useAmountsHidden } from "@/components/dashboard/amount-visibility";
import { Drawer } from "@/components/ui/drawer";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import type { AllowanceAccountRow } from "@/lib/dashboard/allowance-accounts";

// The Edit panel of the Available balance row (#296). The card (a server component) passes its rows in; the panel is the
// app's shared drawer. Its form mounts only while the drawer is open, so it starts from the saved choice each time.
type AllowanceEditor = { openEditor: () => void };
const AllowanceEditorContext = createContext<AllowanceEditor | null>(null);

// Wraps the card's section and adds the drawer beside it, never inside it, so the drawer stays mounted (closed) and focus
// returns to Edit in every browser.
export function AllowanceAccountsPanel({ rows, picked, children }: { rows: readonly AllowanceAccountRow[]; picked: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openEditor = useCallback(() => setOpen(true), []);
  const closeEditor = useCallback(() => setOpen(false), []);
  return (
    <AllowanceEditorContext.Provider value={{ openEditor }}>
      {children}
      <Drawer onClose={closeEditor} open={open} subtitle="Bank and cash accounts that count" title="Available balance">
        <AllowanceAccountsForm onClose={closeEditor} picked={picked} rows={rows} />
      </Drawer>
    </AllowanceEditorContext.Provider>
  );
}

export function AllowanceEditButton() {
  const editor = useContext(AllowanceEditorContext);
  if (editor === null) throw new Error("AllowanceEditButton must be rendered inside AllowanceAccountsPanel.");
  return (
    <button
      aria-haspopup="dialog"
      aria-label="Edit which accounts count in Available balance"
      className="-my-[11px] -mr-3 ml-2 inline-flex min-h-11 min-w-11 items-center text-[13px] font-medium text-mint underline underline-offset-4 hover:text-mint-hover"
      onClick={editor.openEditor}
      type="button"
    >
      Edit
    </button>
  );
}

function AllowanceAccountsForm({ rows, picked, onClose }: { rows: readonly AllowanceAccountRow[]; picked: boolean; onClose: () => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(saveAllowanceAccountsAction, {});
  const amountsHidden = useAmountsHidden();
  // "All accounts" starts when no choice is saved; "Only ticked accounts" when one is. The ticks start from what counts now.
  const [mode, setMode] = useState<"all" | "some">(picked ? "some" : "all");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(rows.filter((row) => row.counts).map((row) => row.id)));
  const noneTicked = !rows.some((row) => ticked.has(row.id));
  useRefusalFocus(formRef, state);

  // A saved choice closes the panel. The card shows the new accounts after the page is revalidated.
  useEffect(() => {
    if (state.kind === "saved") onClose();
  }, [state, onClose]);

  // "All accounts" ticks every row. Changing a row moves the choice to "Only ticked accounts", which keeps the ticks.
  function chooseMode(next: "all" | "some") {
    setMode(next);
    if (next === "all") setTicked(new Set(rows.map((row) => row.id)));
  }

  function toggle(id: string, checked: boolean) {
    setMode("some");
    setTicked((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <form className="allowance-accounts" onSubmit={drawerFormSubmit(formAction)} ref={formRef}>
      {state.kind === "error" && state.message && (
        <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>
      )}
      <fieldset aria-label="Which accounts count" className="allowance-accounts-mode">
        <label>
          <input checked={mode === "all"} name="mode" onChange={() => chooseMode("all")} type="radio" value="all" />
          <span>All accounts<small>A new account joins automatically.</small></span>
        </label>
        <label>
          <input checked={mode === "some"} name="mode" onChange={() => chooseMode("some")} type="radio" value="some" />
          <span>Only ticked accounts<small>A new account stays out until you tick it.</small></span>
        </label>
      </fieldset>
      <ul aria-label="Bank and cash accounts" className="allowance-accounts-list">
        {rows.map((row) => {
          // The small line names the type and currency; an amount hidden on screen leaves out the currency there.
          const detail = [row.kind === "bank" ? "Bank" : "Cash", amountsHidden ? null : row.currencyCode, row.inNetWorth ? null : "Not in net worth"]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={row.id}>
              <label>
                <input
                  checked={ticked.has(row.id)}
                  className="account-checkbox"
                  name="accountId"
                  onChange={(event) => toggle(row.id, event.currentTarget.checked)}
                  type="checkbox"
                  value={row.id}
                />
                <AccountTile account={{ kind: row.kind, currencyCode: row.currencyCode, archived: false, icon: row.icon, tint: row.tint }} />
                <span className="allowance-accounts-text">
                  {row.name}
                  <small>{detail}</small>
                </span>
                <span className="allowance-accounts-amount">{amountsHidden ? row.currencyCode : row.balance}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="allowance-accounts-none" hidden={!noneTicked} role="status">Tick at least one account to save.</p>
      <DrawerActionRow>
        <button className="cat-secondary-button" onClick={onClose} type="button">Cancel</button>
        <button className="cat-primary-button" disabled={pending || noneTicked} type="submit">{pending ? "Saving…" : "Save"}</button>
      </DrawerActionRow>
    </form>
  );
}
