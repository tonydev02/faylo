"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveReportingPeriodAction, type ReportingPeriodFormState } from "@/app/settings/actions";
import { discardSettingsDraft } from "@/components/settings/settings-draft-guard";
import { periodLabel } from "@/lib/dashboard/period-label";
import {
  holidayDataMissingNotes,
  PERIOD_START_DAY_MAX,
  PERIOD_START_DAY_MIN,
  parsePeriodStartDay,
  parsePeriodStartShift,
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
const SHIFT_HINT_ID = "period-shift-hint";
const HOLIDAY_NOTES_ID = "period-holiday-notes";

// The reporting period controls (#101, #102). The inputs are uncontrolled: they start at the saved values through
// defaultValue and defaultChecked, so a form reset or a remount after a save shows the saved day and shift. The
// form's native change events (user changes, and the draft guard restoring a draft) drive the preview, the holiday note
// and the regroup warning. A changed, unsaved value shows the warning inline before Save; there is no extra confirm
// step. The preview comes from the database candidates, so the app never computes a boundary itself.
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
  const formRef = useRef<HTMLFormElement>(null);
  const [startDay, setStartDay] = useState(saved.startDay);
  const [shift, setShift] = useState<PeriodStartShift>(saved.shift);
  const changed = startDay !== saved.startDay || shift !== saved.shift;
  const current = periodForSettings(candidates, startDay, shift);
  const notes = holidayDataMissingNotes(missingHolidayYears, shift);
  const selectDescribedBy = state.message ? `${HINT_ID} ${ERROR_ID}` : HINT_ID;
  const shiftDescribedBy = [SHIFT_HINT_ID, notes.length > 0 ? HOLIDAY_NOTES_ID : null].filter(Boolean).join(" ");

  // Reads the form's own values after any change event. This also picks up values the draft guard restores, which
  // are set on the controls and announced with a native change event rather than a React event.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const readValues = () => {
      const data = new FormData(form);
      const day = parsePeriodStartDay(data.get("periodStartDay"));
      const nextShift = parsePeriodStartShift(data.get("periodStartShift"));
      if (day.ok) setStartDay(day.value);
      if (nextShift.ok) setShift(nextShift.value);
    };
    form.addEventListener("change", readValues);
    return () => form.removeEventListener("change", readValues);
  }, []);

  function discard() {
    formRef.current?.reset();
    setStartDay(saved.startDay);
    setShift(saved.shift);
    discardSettingsDraft(DRAFT_KEY);
  }

  return (
    <form action={formAction} className="reporting-period-form" data-draft-key={DRAFT_KEY} ref={formRef}>
      <div>
        <label className="account-field-label" htmlFor="period-start-day">Period start day</label>
        <select aria-describedby={selectDescribedBy} autoComplete="off" className="account-field-control" defaultValue={saved.startDay} id="period-start-day" name="periodStartDay">
          {START_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
        </select>
        <p className="reporting-period-hint" id={HINT_ID}>Choose 1 to 28, so every month has this day.</p>
      </div>
      <fieldset className="reporting-period-shift">
        <legend className="account-field-label">When the start day is not a business day</legend>
        <label><input aria-describedby={shiftDescribedBy} defaultChecked={saved.shift === "none"} name="periodStartShift" type="radio" value="none" /> Keep the start day</label>
        <label><input aria-describedby={shiftDescribedBy} defaultChecked={saved.shift === "previous_business_day"} name="periodStartShift" type="radio" value="previous_business_day" /> Move to the previous business day</label>
        <p className="reporting-period-hint" id={SHIFT_HINT_ID}>Weekends, Japanese national holidays, Dec 31, Jan 2 and Jan 3 are not business days.</p>
      </fieldset>
      {notes.length > 0 && (
        <div id={HOLIDAY_NOTES_ID}>
          {notes.map((note) => <p className="reporting-period-note" key={note} role="status">{note}</p>)}
        </div>
      )}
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
