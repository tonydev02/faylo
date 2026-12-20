"use client";

import { useActionState, useState } from "react";
import { saveReportingPeriodAction, type ReportingPeriodFormState } from "@/app/settings/actions";
import { discardSettingsDraft } from "@/components/settings/settings-draft-guard";
import { periodLabel } from "@/lib/dashboard/period-label";
import {
  holidayDataMissingNotes,
  PERIOD_START_DAY_MAX,
  PERIOD_START_DAY_MIN,
  periodForSettings,
  type PeriodStartShift,
  type ReportingPeriodCandidate,
} from "@/lib/dashboard/reporting-period";
import type { ReportingPeriodSettings } from "@/lib/dashboard/repository";

const DRAFT_KEY = "reporting-period";
const INITIAL_STATE: ReportingPeriodFormState = {};
const START_DAYS = Array.from({ length: PERIOD_START_DAY_MAX - PERIOD_START_DAY_MIN + 1 }, (_, index) => PERIOD_START_DAY_MIN + index);
const HINT_ID = "period-start-day-hint";
const ERROR_ID = "period-start-day-error";

// The reporting period controls (#101, #102). A changed, unsaved start day or shift shows the regroup warning inline
// before Save; there is no extra confirm step. The preview and holiday note come from the database candidates, so the
// app never computes a boundary itself. Both controls live in one form under the draft key, so the draft guard covers
// both.
export function ReportingPeriodForm({
  saved,
  candidates,
  missingHolidayYears,
}: {
  saved: ReportingPeriodSettings;
  candidates: ReportingPeriodCandidate[];
  missingHolidayYears: number[];
}) {
  const [state, formAction, pending] = useActionState(saveReportingPeriodAction, INITIAL_STATE);
  const [startDay, setStartDay] = useState(saved.startDay);
  const [shift, setShift] = useState<PeriodStartShift>(saved.shift);
  const changed = startDay !== saved.startDay || shift !== saved.shift;
  const current = periodForSettings(candidates, startDay, shift);
  const notes = holidayDataMissingNotes(missingHolidayYears, shift);
  const describedBy = state.message ? `${HINT_ID} ${ERROR_ID}` : HINT_ID;

  function discard() {
    setStartDay(saved.startDay);
    setShift(saved.shift);
    discardSettingsDraft(DRAFT_KEY);
  }

  return (
    <form action={formAction} className="reporting-period-form" data-draft-key={DRAFT_KEY}>
      <div>
        <label className="account-field-label" htmlFor="period-start-day">Period start day</label>
        <select aria-describedby={describedBy} autoComplete="off" className="account-field-control" id="period-start-day" name="periodStartDay" onChange={(event) => setStartDay(Number(event.currentTarget.value))} value={startDay}>
          {START_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
        </select>
        <p className="reporting-period-hint" id={HINT_ID}>Choose 1 to 28, so every month has this day.</p>
      </div>
      <fieldset className="reporting-period-shift">
        <legend className="account-field-label">When the start day is not a business day</legend>
        <label><input checked={shift === "none"} name="periodStartShift" onChange={() => setShift("none")} type="radio" value="none" /> Keep the start day</label>
        <label><input checked={shift === "previous_business_day"} name="periodStartShift" onChange={() => setShift("previous_business_day")} type="radio" value="previous_business_day" /> Move to the previous business day</label>
        <p className="reporting-period-hint">Weekends, Japanese national holidays, Dec 31, Jan 2 and Jan 3 are not business days.</p>
      </fieldset>
      {notes.map((note) => <p className="reporting-period-note" key={note} role="status">{note}</p>)}
      {changed && (
        <div className="reporting-period-warning" role="status">
          <p className="reporting-period-warning-title">Every past period will be regrouped</p>
          <p>Saving moves every past period to the new settings. Transactions keep their dates, and budgets keep their amounts.</p>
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
