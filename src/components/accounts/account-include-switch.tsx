import { excludeAccountFromNetWorthAction, includeAccountInNetWorthAction } from "@/app/accounts/actions";

// The Include in net worth switch at the top of the account drawer (#136). A plain form: it posts to the existing include
// action when the account is off, and to the exclude action when it is on, so it works before any script loads. Both
// actions keep the drawer on this account (returnSelected) and read the name from the owner's account.
export function AccountIncludeSwitch({ accountId, included }: { accountId: string; included: boolean }) {
  return (
    <section className="account-drawer-switch" aria-labelledby="account-include-label">
      <div className="account-drawer-switch-text">
        <p className="account-drawer-switch-label" id="account-include-label">Include in net worth</p>
        <p className="account-drawer-switch-note">{included ? "Counts in the total." : "Not in net worth."}</p>
      </div>
      <form action={included ? excludeAccountFromNetWorthAction : includeAccountInNetWorthAction} data-draft-guard="true">
        <input name="accountId" type="hidden" value={accountId} />
        <input name="returnSelected" type="hidden" value={accountId} />
        <button aria-checked={included} aria-labelledby="account-include-label" className="account-drawer-switch-button" role="switch" type="submit">
          <span aria-hidden="true" className="account-drawer-switch-knob" />
        </button>
      </form>
    </section>
  );
}
