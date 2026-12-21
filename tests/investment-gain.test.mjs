import assert from "node:assert/strict";
import test from "node:test";
import { accountGain, accountGainsById, groupGain, investmentCost } from "../src/lib/investments/gain.ts";

// Issue #109: account-level gain and loss. Cost = invested so far + posted transfers after its date, up to the as-of
// instant. Gain = current value - cost, shown in JPY only, with % = gain / cost (truncated by percentOf).

const ASOF = "2026-12-22T12:00:00+09:00";

function transfer(amount, occurredOn, overrides = {}) {
  return {
    amount,
    transactionKind: "transfer",
    status: "posted",
    occurredOn,
    occurredAt: `${occurredOn}T10:00:00+09:00`,
    ...overrides,
  };
}

// SBI Securities sample from the approved mockup: invested 1,000,000 on Oct 1; transfers in of 50,000 and 30,000 since.
const SBI_INVESTED = { investedSoFar: "1000000", investedSoFarOn: "2026-10-01" };
const SBI_ENTRIES = [transfer("50000", "2026-11-25"), transfer("30000", "2026-12-18")];

test("SBI sample: cost is invested so far plus transfers in, and the gain is +132,400 (+12.25%)", () => {
  assert.equal(investmentCost({ currencyCode: "JPY", ...SBI_INVESTED }, SBI_ENTRIES, ASOF), "1080000");
  assert.deepEqual(
    accountGain({ currencyCode: "JPY", value: "1212400", ...SBI_INVESTED, entries: SBI_ENTRIES, asOf: ASOF }),
    { cost: "1080000", gain: { amount: "132400", percent: "12.25" }, needsInvestedSoFar: false },
  );
});

test("loss: value 1,037,400 against cost 1,080,000 is -42,600 (-3.94%)", () => {
  assert.deepEqual(
    accountGain({ currencyCode: "JPY", value: "1037400", ...SBI_INVESTED, entries: SBI_ENTRIES, asOf: ASOF }),
    { cost: "1080000", gain: { amount: "-42600", percent: "-3.94" }, needsInvestedSoFar: false },
  );
});

test("a transfer out after the invested date reduces cost", () => {
  const entries = [...SBI_ENTRIES, transfer("-20000", "2026-12-01")];
  assert.equal(investmentCost({ currencyCode: "JPY", ...SBI_INVESTED }, entries, ASOF), "1060000");
});

test("a transfer dated on the invested-so-far date is not counted again", () => {
  const entries = [...SBI_ENTRIES, transfer("5000", "2026-10-01")];
  assert.equal(investmentCost({ currencyCode: "JPY", ...SBI_INVESTED }, entries, ASOF), "1080000");
});

test("only posted transfers after the invested date and up to the as-of instant count", () => {
  const entries = [
    ...SBI_ENTRIES,
    transfer("7000", "2026-12-05", { status: "voided" }),
    transfer("9000", "2026-12-06", { transactionKind: "income" }),
    transfer("11000", "2026-12-22", { occurredAt: "2026-12-22T13:00:00+09:00" }),
  ];
  assert.equal(investmentCost({ currencyCode: "JPY", ...SBI_INVESTED }, entries, ASOF), "1080000");
});

test("unknown invested so far means unknown cost, no gain, and the link to add it", () => {
  const account = { currencyCode: "JPY", investedSoFar: null, investedSoFarOn: null };
  assert.equal(investmentCost(account, SBI_ENTRIES, ASOF), null);
  assert.deepEqual(
    accountGain({ ...account, value: "1212400", entries: SBI_ENTRIES, asOf: ASOF }),
    { cost: null, gain: null, needsInvestedSoFar: true },
  );
});

test("no value means no gain, and the link is not offered", () => {
  assert.deepEqual(
    accountGain({ currencyCode: "JPY", value: null, ...SBI_INVESTED, entries: SBI_ENTRIES, asOf: ASOF }),
    { cost: "1080000", gain: null, needsInvestedSoFar: false },
  );
});

test("a zero or negative cost shows no gain", () => {
  const zeroCost = accountGain({ currencyCode: "JPY", value: "500000", investedSoFar: "0", investedSoFarOn: "2026-10-01", entries: [], asOf: ASOF });
  assert.deepEqual(zeroCost, { cost: "0", gain: null, needsInvestedSoFar: false });

  const negativeCost = accountGain({
    currencyCode: "JPY",
    value: "500000",
    investedSoFar: "10000",
    investedSoFarOn: "2026-10-01",
    entries: [transfer("-30000", "2026-11-01")],
    asOf: ASOF,
  });
  assert.deepEqual(negativeCost, { cost: "-20000", gain: null, needsInvestedSoFar: false });
});

test("a non-JPY account shows no gain, while its cost can still be read", () => {
  const result = accountGain({
    currencyCode: "USD",
    value: "12000.00",
    investedSoFar: "10000.00",
    investedSoFarOn: "2026-10-01",
    entries: [],
    asOf: ASOF,
  });
  assert.deepEqual(result, { cost: "10000.00", gain: null, needsInvestedSoFar: false });
});

test("a non-JPY account with no invested so far is not sent to the link, because no gain can show", () => {
  const result = accountGain({ currencyCode: "USD", value: "12000", investedSoFar: null, investedSoFarOn: null, entries: [], asOf: ASOF });
  assert.equal(result.needsInvestedSoFar, false);
  assert.equal(result.gain, null);
});

test("group gain sums only valued accounts, with a percentage of their combined cost", () => {
  const group = groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000" },
    { currencyCode: "JPY", value: "891000", cost: "720000" },
    { currencyCode: "JPY", value: null, cost: null },
  ]);
  assert.deepEqual(group, { amount: "303400", percent: "16.85" });
});

test("group gain is hidden when any valued account has unknown cost, non-positive cost or a non-JPY currency", () => {
  assert.equal(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000" },
    { currencyCode: "JPY", value: "420000", cost: null },
  ]), null, "unknown cost");
  assert.equal(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000" },
    { currencyCode: "JPY", value: "420000", cost: "0" },
  ]), null, "non-positive cost");
  assert.equal(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000" },
    { currencyCode: "USD", value: "12000", cost: "10000" },
  ]), null, "non-JPY currency");
});

test("an account with no value is left out of the group, so its unknown cost does not hide the group gain", () => {
  assert.deepEqual(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000" },
    { currencyCode: "JPY", value: null, cost: null },
  ]), { amount: "132400", percent: "12.25" });
});

test("no valued accounts means no group gain", () => {
  assert.equal(groupGain([{ currencyCode: "JPY", value: null, cost: null }]), null);
  assert.equal(groupGain([]), null);
});

test("each account's cost reads only its own entries", () => {
  const gains = accountGainsById(
    [
      { accountId: "sbi", currencyCode: "JPY", value: "1212400", ...SBI_INVESTED },
      { accountId: "brokerage", currencyCode: "JPY", value: "420000", investedSoFar: "400000", investedSoFarOn: "2026-10-01" },
    ],
    [
      ...SBI_ENTRIES.map((entry) => ({ ...entry, accountId: "sbi" })),
      { ...transfer("9000", "2026-12-10"), accountId: "brokerage" },
    ],
    ASOF,
  );
  assert.deepEqual(gains.get("sbi"), { cost: "1080000", gain: { amount: "132400", percent: "12.25" }, needsInvestedSoFar: false });
  assert.deepEqual(gains.get("brokerage"), { cost: "409000", gain: { amount: "11000", percent: "2.68" }, needsInvestedSoFar: false });
});
