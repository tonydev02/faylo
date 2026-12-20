"use client";

import { useActionState, useRef, useState } from "react";
import { saveReportingPeriodAction, type ReportingPeriodFormState } from "@/app/settings/actions";
import { discardSettingsDraft } from "@/components/settings/settings-draft-guard";
import { periodLabel } from "@/lib/dashboard/period-label";
import { PERIOD_START_DAY_MAX, PERIOD_START_DAY_MIN, periodForLocalDate } from "@/lib/dashboard/reporting-period";

const DRAFT_KEY = "reporting-period";
const INITIAL_STATE: ReportingPeriodFormState = {};
const START_DAYS = Array.from({ length: PERIOD_START_DAY_MAX - PERIOD_START_DAY_MIN + 1 }, (_, index) => PERIOD_START_DAY_MIN + index);
const HINT_ID = "period-start-day-hint";
const ERROR_ID = "period-start-day-error";

// The period start day control. A changed, unsaved value shows the regroup warning inline before Save; there is no
// extra confirm step. The select is uncontrolled with the saved day as its default, so a form reset after a save
// returns to the stored value; the form is also keyed by the saved day. The preview
// names the period that contains today under the day shown in the control, saved or not.
export function ReportingPeriodForm({ savedStartDay, today }: { savedStartDay: number; today: string }) {
  const [state, formAction, pending] = useActionState(saveReportingPeriodAction, INITIAL_STATE);
  const selectRef = useRef<HTMLSelectElement>(null);
  const [startDay, setStartDay] = useState(savedStartDay);
  const changed = startDay !== savedStartDay;
  const current = periodForLocalDate(today, startDay);
  const describedBy = state.message ? `${HINT_ID} ${ERROR_ID}` : HINT_ID;

  function discard() {
    setStartDay(savedStartDay);
    if (selectRef.current) selectRef.current.value = String(savedStartDay);
    discardSettingsDraft(DRAFT_KEY);
  }

  return (
    <form action={formAction} className="reporting-period-form" data-draft-key={DRAFT_KEY}>
      <div>
        <label className="account-field-label" htmlFor="period-start-day">Period start day</label>
        <select aria-describedby={describedBy} autoComplete="off" className="account-field-control" defaultValue={savedStartDay} id="period-start-day" name="periodStartDay" onChange={(event) => setStartDay(Number(event.currentTarget.value))} ref={selectRef}>
          {START_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
        </select>
        <p className="reporting-period-hint" id={HINT_ID}>Choose 1 to 28, so every month has this day.</p>
      </div>
      {changed && (
        <div className="reporting-period-warning" role="status">
          <p className="reporting-period-warning-title">Every past period will be regrouped</p>
          <p>Saving moves every past period to the new start day. Transactions keep their dates, and budgets keep their amounts.</p>
        </div>
      )}
      <p className="reporting-period-preview">Current period with these settings: {periodLabel(current, current.periodKey)}</p>
      {state.message && <p className="settings-error" id={ERROR_ID} role="alert">{state.message}</p>}
      <div className="reporting-period-actions">
        <button className="reporting-period-save" disabled={!changed || pending} type="submit">{pending ? "Saving…" : "Save reporting period"}</button>
        <button className="reporting-period-discard" disabled={!changed || pending} onClick={discard} type="button">Discard changes</button>
      </div>
    </form>
  );
}
