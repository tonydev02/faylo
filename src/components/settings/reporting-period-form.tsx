"use client";

import { useActionState, useState } from "react";
import { saveReportingPeriodAction, type ReportingPeriodFormState } from "@/app/settings/actions";
import { discardSettingsDraft } from "@/components/settings/settings-draft-guard";
import { PERIOD_START_DAY_MAX, PERIOD_START_DAY_MIN } from "@/lib/dashboard/reporting-period";

const DRAFT_KEY = "reporting-period";
const INITIAL_STATE: ReportingPeriodFormState = {};
const START_DAYS = Array.from({ length: PERIOD_START_DAY_MAX - PERIOD_START_DAY_MIN + 1 }, (_, index) => PERIOD_START_DAY_MIN + index);

// The period start day control. A changed, unsaved value shows the regroup warning inline before Save; there is no
// extra confirm step. The form is keyed by the saved day, so a saved change resets it to the stored value.
export function ReportingPeriodForm({ savedStartDay }: { savedStartDay: number }) {
  const [state, formAction, pending] = useActionState(saveReportingPeriodAction, INITIAL_STATE);
  const [startDay, setStartDay] = useState(savedStartDay);
  const changed = startDay !== savedStartDay;

  function discard() {
    setStartDay(savedStartDay);
    discardSettingsDraft(DRAFT_KEY);
  }

  return (
    <form action={formAction} className="reporting-period-form" data-draft-key={DRAFT_KEY}>
      <div>
        <label className="account-field-label" htmlFor="period-start-day">Period start day</label>
        <select className="account-field-control" id="period-start-day" name="periodStartDay" onChange={(event) => setStartDay(Number(event.currentTarget.value))} value={startDay}>
          {START_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
        </select>
        <p className="reporting-period-hint">Choose 1 to 28, so every month has this day.</p>
      </div>
      {changed && (
        <div className="reporting-period-warning" role="status">
          <p className="reporting-period-warning-title">Every past period will be regrouped</p>
          <p>Saving moves every past period to the new start day. Transactions keep their dates, and budgets keep their amounts.</p>
        </div>
      )}
      {state.message && <p className="settings-error" role="alert">{state.message}</p>}
      <div className="reporting-period-actions">
        <button className="reporting-period-save" disabled={!changed || pending} type="submit">{pending ? "Saving…" : "Save reporting period"}</button>
        <button className="reporting-period-discard" disabled={!changed || pending} onClick={discard} type="button">Discard changes</button>
      </div>
    </form>
  );
}
