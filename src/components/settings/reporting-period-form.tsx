"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveReportingPeriodAction, type ReportingPeriodFormState } from "@/app/settings/actions";
import { Icon } from "@/components/shell/icons";
import { discardSettingsDraft } from "@/components/settings/settings-draft-guard";
import { reportingPeriodSummary, SHIFT_LABELS } from "@/components/settings/settings-presentation";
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
const FORM_ID = "reporting-period-form";
const INITIAL_STATE: ReportingPeriodFormState = {};
const START_DAYS = Array.from({ length: PERIOD_START_DAY_MAX - PERIOD_START_DAY_MIN + 1 }, (_, index) => PERIOD_START_DAY_MIN + index);
const HINT_ID = "period-start-day-hint";
const ERROR_ID = "period-start-day-error";
const SHIFT_HINT_ID = "period-shift-hint";
const HOLIDAY_NOTES_ID = "period-holiday-notes";

// The reporting period row and its form (#101, #102, #164). The row always shows the saved period and its preview; the
// "Edit reporting period" toggle opens the form under it. The form stays mounted while closed (hidden), so an unsaved
// change is kept and the draft guard still sees it. The inputs are uncontrolled: they start at the saved values through
// defaultValue and defaultChecked, and the draft guard's form reset (after a save) relies on those defaults. React 19
// resets the fields when a form action completes, so after a failed save the entered values are put back from state
// (see the effect below; the mockup keeps them). The form's native change events (user changes, and the draft guard
// restoring a draft) drive the form preview, the holiday note and the regroup warning. A changed, unsaved value shows
// the warning inline before Save; there is no extra confirm step. The preview comes from the database candidates, so
// the app never computes a boundary itself.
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
  const [open, setOpen] = useState(false);
  const [startDay, setStartDay] = useState(saved.startDay);
  const [shift, setShift] = useState<PeriodStartShift>(saved.shift);
  const changed = startDay !== saved.startDay || shift !== saved.shift;
  const savedPeriod = periodForSettings(candidates, saved.startDay, saved.shift);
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

  // React 19 resets the form's fields when a form action completes, so the DOM can show the saved day after a failed
  // save while the state still holds the entered one. Put the entered values back (the mockup keeps them).
  useEffect(() => {
    const form = formRef.current;
    if (!form || !state.message) return;
    const day = form.elements.namedItem("periodStartDay");
    if (day instanceof HTMLSelectElement) day.value = String(startDay);
    for (const radio of form.querySelectorAll<HTMLInputElement>("input[name='periodStartShift']")) radio.checked = radio.value === shift;
  }, [state, startDay, shift]);

  function discard() {
    formRef.current?.reset();
    setStartDay(saved.startDay);
    setShift(saved.shift);
    discardSettingsDraft(DRAFT_KEY);
  }

  return (
    <div className="reporting-period">
      <div className="reporting-period-row">
        <div className="reporting-period-row-text">
          <h3 id="reporting-period-title">Reporting period</h3>
          <p className="reporting-period-summary">{reportingPeriodSummary(saved)}</p>
          <p className="reporting-period-hint">Each period runs from one paycheck to the next. Transactions keep their real dates.</p>
          <p className="reporting-period-row-preview">Current period with these settings: <strong>{periodLabel(savedPeriod, savedPeriod.periodKey)}</strong></p>
        </div>
        <button
          aria-controls={FORM_ID}
          aria-expanded={open}
          className="reporting-period-toggle"
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          <Icon className="reporting-period-toggle-icon" name="pencil" />
          Edit reporting period
        </button>
      </div>
      <form
        action={formAction}
        aria-labelledby="reporting-period-title"
        className="reporting-period-form"
        data-draft-key={DRAFT_KEY}
        hidden={!open}
        id={FORM_ID}
        ref={formRef}
      >
        <div className="reporting-period-field">
          <label className="reporting-period-label" htmlFor="period-start-day">Period start day</label>
          <select
            aria-describedby={selectDescribedBy}
            autoComplete="off"
            className="reporting-period-select"
            defaultValue={saved.startDay}
            id="period-start-day"
            name="periodStartDay"
          >
            {START_DAYS.map((day) => <option key={day} value={day}>{day}</option>)}
          </select>
          <p className="reporting-period-hint" id={HINT_ID}>Choose 1 to 28, so every month has this day.</p>
        </div>
        <fieldset className="reporting-period-shift">
          <legend className="reporting-period-label">When the start day is not a business day</legend>
          <label><input aria-describedby={shiftDescribedBy} defaultChecked={saved.shift === "none"} name="periodStartShift" type="radio" value="none" /> {SHIFT_LABELS.none}</label>
          <label><input aria-describedby={shiftDescribedBy} defaultChecked={saved.shift === "previous_business_day"} name="periodStartShift" type="radio" value="previous_business_day" /> {SHIFT_LABELS.previous_business_day}</label>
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
        <p className="reporting-period-preview">Current period with these settings: <strong>{periodLabel(current, current.periodKey)}</strong></p>
        {state.message && <p className="reporting-period-error" id={ERROR_ID} role="alert">{state.message}</p>}
        <div className="reporting-period-actions">
          <button className="reporting-period-discard" disabled={!changed || pending} onClick={discard} type="button">Discard changes</button>
          <button className="reporting-period-save" disabled={!changed || pending} type="submit">{pending ? "Saving…" : "Save reporting period"}</button>
        </div>
      </form>
    </div>
  );
}
