import assert from "node:assert/strict";
import test from "node:test";
import { deleteUnusedAccountWithClient } from "../src/lib/accounts/delete-unused-account.ts";
import { formatEffectiveBalance } from "../src/lib/accounts/presentation.ts";
import { formatMoney, isDecimalAmount, supportedCurrencies } from "../src/lib/accounts/money.ts";
import {
  accountNameMatchesConfirmation,
  validateAccountDeletionRequest,
  validateAccountInput,
  validateAccountUpdate,
  validateOpeningBalance,
} from "../src/lib/accounts/validation.ts";

function validAccount(overrides = {}) {
  return {
    name: "Daily checking",
    accountKind: "bank",
    currencyCode: "JPY",
    openingBalance: "12000",
    openingAsOf: "2026-11-09",
    includeInAssets: true,
    ...overrides,
  };
}

test("supported currencies include JPY, VND, and USD with the database scale", () => {
  const currencies = new Map(supportedCurrencies().map(({ code, fractionDigits }) => [code, fractionDigits]));
  assert.equal(currencies.get("JPY"), 0);
  assert.equal(currencies.get("VND"), 0);
  assert.equal(currencies.get("USD"), 2);
});

test("account input preserves exact native decimal strings and date-only snapshots", () => {
  for (const currencyCode of ["JPY", "VND", "USD"]) {
    const openingBalance = currencyCode === "USD" ? "9007199254740993.45" : "9007199254740993";
    const result = validateAccountInput(validAccount({ currencyCode, openingBalance }));
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.openingBalance, openingBalance);
      assert.equal(result.value.openingAsOf, "2026-11-09");
    }
  }
});

test("currency precision rejects fractional JPY/VND and more than two USD decimals", () => {
  assert.match(validateOpeningBalance("1.01", "JPY") ?? "", /whole numbers/);
  assert.match(validateOpeningBalance("1.5", "VND") ?? "", /whole numbers/);
  assert.match(validateOpeningBalance("1.001", "USD") ?? "", /at most 2 decimal places/);
  assert.equal(validateOpeningBalance("1.00", "USD"), null);
});

test("movement decimal validation accepts exact fractional strings without numeric conversion", () => {
  for (const amount of ["250.00", "-12.34", "0.01", "-0.50", "9007199254740993.45"]) {
    assert.equal(isDecimalAmount(amount), true, amount);
  }
  for (const amount of [250.00, "-.50", "1.", "1e3", "12.3.4", " 1.00"]) {
    assert.equal(isDecimalAmount(amount), false, String(amount));
  }
});

test("blank, malformed, exponent, and invalid-currency amounts are rejected", () => {
  // #195 (P-003): a correctly grouped "12,000" is now accepted (see tests/amount-input.test.mjs); "1,2,000" is not.
  for (const amount of ["", " ", "NaN", "1e3", "1,2,000", "+", "-", ".", "1.", "12.3.4", "1.0 "]) {
    assert.notEqual(validateOpeningBalance(amount, "USD"), null, amount);
  }
  for (const amount of ["0001", ".50", "+1", "-1.25", "12,000"]) {
    assert.equal(validateOpeningBalance(amount, "USD"), null, amount);
  }
  assert.notEqual(validateOpeningBalance("100", "ZZZ"), null);
  assert.equal(validateAccountInput(validAccount({ currencyCode: "ZZZ" })).ok, false);
});

test("very large exact amounts remain valid up to PostgreSQL numeric limits", () => {
  const large = `1${"0".repeat(130_000)}.99`;
  assert.equal(validateOpeningBalance(large, "USD"), null);
  assert.match(validateOpeningBalance(`${"9".repeat(131_073)}`, "JPY") ?? "", /too large/);
  assert.equal(formatMoney("9007199254740993.45", "USD"), "$9,007,199,254,740,993.45");
  assert.equal(formatMoney("9007199254740993", "JPY"), "¥9,007,199,254,740,993");
  assert.equal(formatMoney("9007199254740993", "VND"), "₫9,007,199,254,740,993");
  assert.equal(formatMoney("-9007199254740993.45", "USD"), "−$9,007,199,254,740,993.45");
});

test("future opening balances show an unavailable state until effective", () => {
  assert.equal(formatEffectiveBalance(null, "USD"), "Not yet effective");
  assert.equal(formatEffectiveBalance("9007199254740993.45", "USD"), "$9,007,199,254,740,993.45");
});

test("date validation rejects timestamps and impossible calendar dates", () => {
  assert.equal(validateAccountInput(validAccount({ openingAsOf: "2024-02-29" })).ok, true);
  for (const openingAsOf of ["2023-02-29", "2026-02-30", "2026-11-09T12:00:00Z", "0000-01-01", "11/09/2026"]) {
    assert.equal(validateAccountInput(validAccount({ openingAsOf })).ok, false, openingAsOf);
  }
});

test("account validation rejects unsupported types and blank names", () => {
  const result = validateAccountInput(validAccount({ accountKind: "credit_card", name: "   " }));
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.errors.accountKind ?? "", /bank, cash, investment, or gold/);
    assert.match(result.errors.name ?? "", /account name/);
  }
});

test("account updates accept only a name and tracked-assets preference", () => {
  assert.deepEqual(validateAccountUpdate("  Daily checking  ", false), {
    ok: true,
    value: { name: "Daily checking", includeInAssets: false },
  });
  assert.equal(validateAccountUpdate("", true).ok, false);
  assert.equal(validateAccountUpdate("Account", "false").ok, false);
});

test("account deletion requires a valid account ID and the exact account name", () => {
  const accountId = "a1111111-1111-4111-8111-111111111111";
  assert.deepEqual(validateAccountDeletionRequest(accountId, "Everyday checking"), {
    ok: true,
    value: { accountId, confirmationName: "Everyday checking" },
  });
  assert.deepEqual(validateAccountDeletionRequest(accountId, ""), { ok: false, kind: "confirmation-required" });
  assert.deepEqual(validateAccountDeletionRequest("not-an-id", "Everyday checking"), { ok: false, kind: "invalid-account" });
  assert.equal(accountNameMatchesConfirmation("Everyday checking", "Everyday checking"), true);
  assert.equal(accountNameMatchesConfirmation("Everyday checking", "everyday checking"), false);
  assert.equal(accountNameMatchesConfirmation("Everyday checking", "Everyday checking "), false);
});

test("a rename after deletion confirmation preserves the account and requests fresh confirmation", async () => {
  const ownerId = "a1111111-1111-4111-8111-111111111111";
  const accountId = "b2222222-2222-4222-8222-222222222222";
  let currentAccount = { id: accountId, name: "Old account name" };
  const renamedAccountName = "Renamed after confirmation";

  const supabase = {
    from(table) {
      if (!["accounts", "account_entries", "payment_methods"].includes(table)) {
        throw new Error(`Unexpected table: ${table}`);
      }
      let operation = "select";
      const filters = [];
      const query = {
        select() {
          return query;
        },
        delete() {
          operation = "delete";
          return query;
        },
        eq(column, value) {
          filters.push([column, value]);
          return query;
        },
        maybeSingle() {
          if (operation === "delete") currentAccount.name = renamedAccountName;
          const matches = currentAccount && filters.every(([column, value]) => (
            column === "user_id" ? value === ownerId : currentAccount[column] === value
          ));
          if (!matches) return Promise.resolve({ data: null, error: null });
          if (operation === "delete") {
            const deletedId = currentAccount.id;
            currentAccount = null;
            return Promise.resolve({ data: { id: deletedId }, error: null });
          }
          return Promise.resolve({
            data: { id: currentAccount.id, name: currentAccount.name },
            error: null,
          });
        },
        then(resolve, reject) {
          return Promise.resolve({ data: null, count: 0, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };

  const result = await deleteUnusedAccountWithClient(
    supabase,
    ownerId,
    accountId,
    "Old account name",
  );

  assert.deepEqual(result, { ok: false, kind: "confirmation-required" });
  assert.deepEqual(currentAccount, { id: accountId, name: renamedAccountName });
});
