import Link from "next/link";
import { SignOutForm } from "@/components/shell/sign-out-form";
import { PaymentMethodManager } from "@/components/transactions/setup-manager";
import { AppShell } from "@/components/app-shell";
import { SettingsDraftGuard } from "@/components/settings/settings-draft-guard";
import { ReportingPeriodForm } from "@/components/settings/reporting-period-form";
import { SettingsSectionNav } from "@/components/settings/settings-section-nav";
import { ownerAccountLabel } from "@/components/settings/settings-presentation";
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

const METHOD_NOTICES = {
  methodCreated: "Payment method added.",
  methodSaved: "Payment method name updated.",
  methodArchived: "Payment method archived. It is now with the archived ones, below the list. Existing transaction history is unchanged.",
  methodDeleted: "Payment method deleted.",
} as const;

type SettingsContentProps = {
  accounts: TrackedAccount[] | null;
  email: string | null;
  paymentMethods: TransactionPaymentMethod[] | null;
  // The methods no transaction uses: only these get Delete (#289).
  unusedPaymentMethodIds: string[];
  notice: keyof typeof METHOD_NOTICES | null;
  periodSaved: boolean;
  reportingPeriod: ReportingPeriodInputs | null;
  timezone: string;
  // The draft reset token of the last save (page.tsx); closes a Payment methods drawer after its save (#165).
  resetDraftKey?: string | null;
};

// The one Settings frame, rendered by the page and by the dialog (#166): the dialog's layout is set by CSS under .settings-dialog.
export function SettingsContent({ accounts, email, paymentMethods, unusedPaymentMethodIds, notice, periodSaved, reportingPeriod, timezone, resetDraftKey = null }: SettingsContentProps) {
  return (
    <div className="settings-page settings-page-frame">
      <header className="settings-page-header">
        <h1>Settings</h1>
      </header>

      <SettingsSectionNav />

      <div className="settings-sections">
        <section aria-labelledby="settings-general-title" className="settings-section" id="general">
          <h2 id="settings-general-title">General</h2>
          {periodSaved && <p className="cat-notice settings-notice" role="status">Reporting period saved. Every period now follows the new settings.</p>}
          <div className="settings-card">
            <dl className="settings-readonly-list">
              <div><dt>Reporting currency</dt><dd>JPY</dd></div>
              <div><dt>Time zone</dt><dd>{timezone}</dd></div>
            </dl>
            {reportingPeriod === null
              ? <div className="settings-card-alert"><p className="tx-notice settings-error" role="alert">Reporting period settings are unavailable. Try again later.</p></div>
              : <ReportingPeriodForm key={`${reportingPeriod.settings.startDay}-${reportingPeriod.settings.shift}`} saved={reportingPeriod.settings} candidates={reportingPeriod.candidates} missingHolidayYears={reportingPeriod.missingHolidayYears} />}
          </div>
        </section>

        <section aria-labelledby="settings-transactions-title" className="settings-section" id="transactions">
          <div className="settings-section-heading">
            <div>
              <h2 id="settings-transactions-title">Payment methods</h2>
              <p>Manage how income and expenses are paid. Credit cards are payment methods, not tracked balances.</p>
              <Link className="settings-shortcut" data-confirm-discard="true" href="/categories">Manage categories <span aria-hidden="true">→</span></Link>
            </div>
          </div>
          {notice && <p className="cat-notice settings-notice" role="status">{METHOD_NOTICES[notice]}</p>}
          {accounts === null || paymentMethods === null
            ? <p className="tx-notice settings-error" role="alert">Payment methods could not be loaded. Try reloading the page.</p>
            : <PaymentMethodManager accounts={accounts} paymentMethods={paymentMethods} resetDraftKey={resetDraftKey} unusedMethodIds={unusedPaymentMethodIds} />}
        </section>

        <section aria-labelledby="settings-account-title" className="settings-section" id="account">
          <h2 id="settings-account-title">Owner account</h2>
          <div className="settings-card">
            <div className="settings-account-row">
              <div>
                <p className="settings-value-label">Signed in as</p>
                <p className="settings-owner-email">{ownerAccountLabel(email)}</p>
              </div>
              <SignOutForm>
                <button className="settings-signout" type="submit">Sign out</button>
              </SignOutForm>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export function SettingsWorkspace({ accounts, email, paymentMethods, unusedPaymentMethodIds, notice, periodSaved, reportingPeriod, timezone, resetDraftKey }: SettingsContentProps & { resetDraftKey: string | null }) {
  return (
    <AppShell activeSection="settings">
      <SettingsDraftGuard resetDraftKey={resetDraftKey}>
        <SettingsContent accounts={accounts} email={email} notice={notice} paymentMethods={paymentMethods} periodSaved={periodSaved} reportingPeriod={reportingPeriod} resetDraftKey={resetDraftKey} timezone={timezone} unusedPaymentMethodIds={unusedPaymentMethodIds} />
      </SettingsDraftGuard>
    </AppShell>
  );
}
