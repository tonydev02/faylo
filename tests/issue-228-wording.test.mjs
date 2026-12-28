// Issue #228: the failure and refusal texts of table rows 6 and 12 to 22 (the rows no browser test covers). Each new text is in
// its source file and each old developer text is gone. Reads the source only; no browser or database.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const ROWS = [
  { row: 6, file: "src/components/dashboard/recent-activity-card.tsx", old: "Recent activity is unavailable. Try reloading the transaction history.", text: "Recent activity is unavailable. Try reloading the Dashboard." },
  { row: 12, file: "src/lib/transactions/validation.ts", old: "This amount is too large for the database.", text: "This amount is too large. Enter a smaller amount." },
  { row: 15, file: "src/lib/transactions/repository.ts", old: "Icons and colours from the latest update are not available yet. Try again after the database update is applied.", text: "Icons and colours are not available yet. Finish the Faylo update, then try again." },
  { row: 16, file: "src/app/transactions/actions.ts", old: "Transaction storage is unavailable. Try again.", text: "The transaction could not be saved. Try again." },
  { row: 17, file: "src/app/transactions/actions.ts", old: "Settlement storage is unavailable. Try again.", text: "The card settlement could not be saved. Try again." },
  { row: 18, file: "src/app/transactions/actions.ts", old: "Transfer storage is unavailable. Try again.", text: "The transfer could not be saved. Try again." },
  { row: 19, file: "src/app/transactions/actions.ts", old: "Adjustment storage is unavailable. Try again.", text: "The adjustment could not be saved. Try again." },
  { row: 20, file: "src/app/transactions/actions.ts", old: "Transaction storage is unavailable. The original transaction was not changed.", text: "The correction could not be saved. The original transaction was not changed. Try again." },
  { row: 21, file: "src/lib/transactions/fx-service.ts", old: "FX revision storage is unavailable. The native transaction was not changed.", text: "The rate could not be saved. The original transaction was not changed. Try again." },
  { row: 22, file: "src/lib/auth/login-message.ts", old: "Faylo could not verify your session with Supabase. Try again in a moment.", text: "Faylo could not verify your session. Try again in a moment." },
];

const sources = new Map();
for (const { file } of ROWS) {
  if (!sources.has(file)) sources.set(file, await readFile(new URL(`../${file}`, import.meta.url), "utf8"));
}

for (const { row, file, old, text } of ROWS) {
  test(`#228 wording row ${row} (${file}): the new text is there and the old text is gone`, () => {
    const source = sources.get(file);
    assert.ok(source.includes(text), `the new text is in ${file}: ${text}`);
    assert.ok(!source.includes(old), `the old text is gone from ${file}: ${old}`);
  });
}

test("#255: the login page does not hold the old Supabase wording (the text moved to login-message.ts)", async () => {
  const page = await readFile(new URL("../src/app/login/page.tsx", import.meta.url), "utf8");
  assert.equal(page.includes("Faylo could not verify your session with Supabase. Try again in a moment."), false);
});
