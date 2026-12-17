import Link from "next/link";
import { signOut } from "@/lib/auth/actions";
import { PaymentMethodManager } from "@/components/transactions/setup-manager";
import { AppShell } from "@/components/app-shell";
import { SettingsDraftGuard } from "@/components/settings/settings-draft-guard";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { TransactionPaymentMethod } from "@/lib/transactions/repository";

type SettingsContentProps = {
  accounts: TrackedAccount[] | null;
  email: string | null;
  paymentMethods: TransactionPaymentMethod[] | null;
  notice: "methodCreated" | "methodSaved" | "methodArchived" | null;
  timezone: string;
};

export function SettingsContent({ accounts, email, paymentMethods, notice, timezone }: SettingsContentProps) {
  return (
    <div className="settings-page" style={{ maxWidth: "1040px", width: "100%" }}>
      <header className="settings-page-header">
        <p className="settings-kicker">Workspace</p>
        <h1>Settings</h1>
        <p>Manage payment methods and your Faylo account.</p>
      </header>

      <nav aria-label="Settings sections" className="settings-section-nav">
        <a href="#general">General</a>
        <a href="#transactions">Transaction setup</a>
        <a href="#account">Account</a>
      </nav>

      <section aria-labelledby="settings-general-title" className="settings-section" id="general">
        <div className="settings-section-heading">
          <div>
            <p className="settings-kicker">Workspace</p>
            <h2 id="settings-general-title">General</h2>
          </div>
        </div>
        <dl className="settings-readonly-list">
          <div><dt>Reporting currency</dt><dd>JPY</dd></div>
          <div><dt>Time zone</dt><dd>{timezone}</dd></div>
        </dl>
      </section>

      <section aria-labelledby="settings-transactions-title" className="settings-section" id="transactions">
        <div className="settings-section-heading">
          <div>
            <p className="settings-kicker">Transaction setup</p>
            <h2 id="settings-transactions-title">Payment methods</h2>
            <p>Manage how income and expenses are paid. Credit cards are payment methods, not tracked balances.</p>
          </div>
          <Link className="settings-shortcut" data-confirm-discard="true" href="/categories">Manage categories <span aria-hidden="true">→</span></Link>
        </div>
        {notice && <p className="settings-notice" role="status">{notice === "methodCreated" ? "Payment method added." : notice === "methodSaved" ? "Payment method name updated." : "Payment method archived. Existing transaction history is unchanged."}</p>}
        {accounts === null || paymentMethods === null
          ? <p className="settings-error" role="alert">Payment methods are unavailable. Try again after the transaction database is available.</p>
          : <PaymentMethodManager accounts={accounts} paymentMethods={paymentMethods} />}
      </section>

      <section aria-labelledby="settings-account-title" className="settings-section" id="account">
        <div className="settings-section-heading">
          <div>
            <p className="settings-kicker">Account</p>
            <h2 id="settings-account-title">Owner account</h2>
          </div>
        </div>
        <div className="settings-account-row">
          <div><p className="settings-value-label">Signed in as</p><p className="settings-owner-email">{email ?? "Owner account"}</p></div>
          <form action={signOut} data-discard-guard>
            <button className="settings-signout w-full sm:w-auto" type="submit">Sign out</button>
@@:end_patch
          </form>
        </div>
      </section>
    </div>
  );
}

export function SettingsWorkspace({ accounts, email, ownerId, paymentMethods, notice, timezone, resetDraftKey }: SettingsContentProps & { ownerId: string; resetDraftKey: string | null }) {
  return (
    <AppShell activeSection="settings" accountShortcuts={accounts} ownerId={ownerId}>
      <SettingsDraftGuard resetDraftKey={resetDraftKey}>
        <SettingsContent accounts={accounts} email={email} notice={notice} paymentMethods={paymentMethods} timezone={timezone} />
      </SettingsDraftGuard>
    </AppShell>
  );
}
