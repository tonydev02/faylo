import Link from "next/link";
import type { ReactNode } from "react";
import { accountsHref } from "@/components/accounts/accounts-list";
import { AccountSettingsForm, ArchiveAccountForm, DeleteAccountForm } from "@/components/accounts/account-settings-form";
import { OpeningCorrectionsHistory } from "@/components/accounts/opening-corrections-history";
import { Amount } from "@/components/dashboard/amount-visibility";
import { Disclosure } from "@/components/ui/disclosure";
import { formatMoney } from "@/lib/accounts/money";
import { ACCOUNT_KIND_LABELS } from "@/lib/accounts/drawer-view";
import { canCorrectOpening, type OpeningCorrection } from "@/lib/accounts/opening-correction";
import { formatOpeningDate } from "@/lib/accounts/presentation";
import type { AccountWithAppearance } from "@/lib/accounts/repository";

// Account settings (#136): collapsed by default (?edit=1 opens it). It holds the account's facts, the rename form, Archive
// (active accounts only) and Delete. Delete asks for the typed account name and stays available for archived accounts.
export function AccountSettingsSection({ account, defaultOpen, extraRows, extraAction, corrections, timezone }: {
  account: AccountWithAppearance;
  defaultOpen: boolean;
  // Rows after the account's own facts (for an investment, its invested so far), and a link after them.
  extraRows?: ReactNode;
  extraAction?: ReactNode;
  // The opening corrections (#285) and the owner's timezone; omitted for accounts without a correction history (gold).
  corrections?: OpeningCorrection[] | null;
  timezone?: string;
}) {
  const archived = account.status === "archived";
  return (
    <section aria-label="Account settings" className="account-drawer-section">
      <Disclosure defaultOpen={defaultOpen} title="Account settings">
        <dl className="account-drawer-facts">
          <div><dt>Opening balance</dt><dd><Amount>{formatMoney(account.openingBalance, account.currencyCode)}</Amount></dd></div>
          <div><dt>Opening date</dt><dd>{formatOpeningDate(account.openingAsOf)}</dd></div>
          <div><dt>Account type</dt><dd>{ACCOUNT_KIND_LABELS[account.accountKind]}</dd></div>
          {extraRows}
        </dl>
        {corrections !== undefined && timezone !== undefined && <OpeningCorrectionsHistory corrections={corrections} currencyCode={account.currencyCode} timezone={timezone} />}
        {canCorrectOpening(account) && <Link className="account-drawer-see-all" data-confirm-discard="true" href={accountsHref(account.id, "correct")} scroll={false}>Correct opening balance</Link>}
        {extraAction}
        {archived ? (
          <p className="account-field-help" role="note">Archived accounts are read-only. Their name cannot be changed here.</p>
        ) : (
          <AccountSettingsForm accountId={account.id} currencyCode={account.currencyCode} icon={account.icon} includeInAssets={account.includeInAssets} key={account.id} kind={account.accountKind} name={account.name} tint={account.tint} />
        )}
        {!archived && (
          <section className="account-drawer-danger">
            <h3>Archive account</h3>
            <p>Keep the account and its history, but make it read-only and unavailable for new activity.</p>
            <ArchiveAccountForm accountId={account.id} accountName={account.name} />
          </section>
        )}
        <section className="account-drawer-danger">
          <h3>Delete unused account</h3>
          <p>Deletion is available only when no transactions, payment methods, or other records depend on this account.</p>
          <DeleteAccountForm accountId={account.id} accountName={account.name} />
        </section>
      </Disclosure>
    </section>
  );
}
