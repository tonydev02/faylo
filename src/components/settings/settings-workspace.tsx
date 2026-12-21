import Link from "next/link";
import { signOut } from "@/lib/auth/actions";
import { PaymentMethodManager } from "@/components/transactions/setup-manager";
import { AppShell } from "@/components/app-shell";
import { SettingsDraftGuard } from "@/components/settings/settings-draft-guard";
import { ReportingPeriodForm } from "@/components/settings/reporting-period-form";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { ReportingPeriodCandidate } from "@/lib/dashboard/reporting-period";
import type { ReportingPeriodSettings } from "@/lib/dashboard/repository";
import type { TransactionPaymentMethod } from "@/lib/transactions/repository";

// The reporting period inputs (#101, #102) read on the server; null when they could not be read.
export type ReportingPeriodInputs = {
  settings: ReportingPeriodSettings;
  candidates: ReportingPeriodCandidate[];
  missingHolidayYears: number[];
};

type SettingsContentProps = {
  accounts: TrackedAccount[] | null;
  email: string | null;
  paymentMethods: TransactionPaymentMethod[] | null;
  notice: "methodCreated" | "methodSaved" | "methodArchived" | null;
  periodSaved: boolean;
  reportingPeriod: ReportingPeriodInputs | null;
  timezone: string;
};

export function SettingsContent({ accounts, email, paymentMethods, notice, periodSaved, reportingPeriod, timezone }: SettingsContentProps) {
  return (
    <div className="settings-page">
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
        <div>
          <p className="settings-kicker">Workspace</p>
          <h2 id="settings-general-title">General</h2>
        </div>
        <dl className="settings-readonly-list">
          <div><dt>Reporting currency</dt><dd>JPY</dd></div>
          <div><dt>Time zone</dt><dd>{timezone}</dd></div>
        </dl>
        <div className="reporting-period">
          <h3>Reporting period</h3>
          <p>Each period runs from one paycheck to the next. Transactions keep their real dates.</p>
          {periodSaved && <p className="settings-notice" role="status">Reporting period saved. Every period now follows the new settings.</p>}
          {reportingPeriod === null
            ? <p className="settings-error" role="alert">Reporting period settings are unavailable. Try again later.</p>
            : <ReportingPeriodForm key={`${reportingPeriod.settings.startDay}-${reportingPeriod.settings.shift}`} saved={reportingPeriod.settings} candidates={reportingPeriod.candidates} missingHolidayYears={reportingPeriod.missingHolidayYears} />}
        </div>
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
        <div>
          <p className="settings-kicker">Account</p>
          <h2 id="settings-account-title">Owner account</h2>
        </div>
        <div className="settings-account-row">
          <div><p className="settings-value-label">Signed in as</p><p className="settings-owner-email">{email ?? "Owner account"}</p></div>
          <form action={signOut} data-discard-guard>
            <button className="settings-signout" type="submit">Sign out</button>
          </form>
        </div>
      </section>
    </div>
  );
}

export function SettingsWorkspace({ accounts, email, paymentMethods, notice, periodSaved, reportingPeriod, timezone, resetDraftKey }: SettingsContentProps & { resetDraftKey: string | null }) {
  return (
    <AppShell activeSection="settings">
      <SettingsDraftGuard resetDraftKey={resetDraftKey}>
        <SettingsContent accounts={accounts} email={email} notice={notice} paymentMethods={paymentMethods} periodSaved={periodSaved} reportingPeriod={reportingPeriod} timezone={timezone} />
      </SettingsDraftGuard>
    </AppShell>
  );
}
