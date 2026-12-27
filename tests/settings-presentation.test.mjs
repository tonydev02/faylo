import assert from "node:assert/strict";
import test from "node:test";
import {
  ownerAccountLabel,
  reportingPeriodSummary,
  SHIFT_LABELS,
} from "../src/components/settings/settings-presentation.ts";

// Issue #164 (F43): the account row shows the owner's email, or "Owner account" when no email is available.
test("the owner account row shows the email, or the fallback when there is none", () => {
  assert.equal(ownerAccountLabel("owner@local.test"), "owner@local.test");
  assert.equal(ownerAccountLabel(null), "Owner account");
});

// Issue #164 (F15): the two business-day choices keep their current copy, and the General summary reuses it.
test("the business-day choices keep the current copy", () => {
  assert.deepEqual(SHIFT_LABELS, {
    none: "Keep the start day",
    previous_business_day: "Move to the previous business day",
  });
});

// Issue #164 (F11 and F14 in the mockup row): the row shows the saved day and shift in one line.
test("the reporting period row summarises the saved start day and shift", () => {
  assert.equal(reportingPeriodSummary({ startDay: 1, shift: "none" }), "Starts on day 1 · Keep the start day");
  assert.equal(
    reportingPeriodSummary({ startDay: 15, shift: "previous_business_day" }),
    "Starts on day 15 · Move to the previous business day",
  );
});
