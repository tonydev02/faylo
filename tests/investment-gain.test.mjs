import assert from "node:assert/strict";
import test from "node:test";
import { accountGain, accountGainsForAccounts, groupGain, investmentGroupGainFor } from "../src/lib/investments/gain.ts";

// Issue #109: account and group gain. The cost arrives from the database (invested so far plus posted transfers after its
// date, up to the as-of instant), as exact decimal text. Gain = value minus cost in the account currency; the percentage is
// gain over cost, truncated. A foreign gain also gets a JPY reference: native gain times the account's rate, rounded to
// whole yen as #108 converts a value. The Investments group sums the rounded JPY gains and JPY costs.

test("SBI sample: cost 1,080,000 and value 1,212,400 give +132,400 (+12.25%)", () => {
  assert.deepEqual(accountGain({ currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null }), {
    cost: "1080000",
    rate: "1",
    gain: { currencyCode: "JPY", amount: "132400", percent: "12.25", jpyAmount: "132400" },
    needsInvestedSoFar: false,
    nonPositiveCost: false,
    unknownEntry: null,
  });
});

test("loss: value 1,037,400 against cost 1,080,000 is -42,600 (3.94% unsigned, the sign is in amount)", () => {
  const result = accountGain({ currencyCode: "JPY", value: "1037400", cost: "1080000", rate: null });
  assert.equal(result.gain?.amount, "-42600");
  assert.equal(result.gain?.percent, "3.94");
});

test("a decimal JPY cost is normalised through minor units and does not throw (1000000.0)", () => {
  const result = accountGain({ currencyCode: "JPY", value: "1212400", cost: "1000000.0", rate: null });
  assert.equal(result.cost, "1000000");
  assert.deepEqual(result.gain, { currencyCode: "JPY", amount: "212400", percent: "21.24", jpyAmount: "212400" });
});

test("a decimal USD cost is normalised to the currency precision (12.5 becomes 12.50)", () => {
  const result = accountGain({ currencyCode: "USD", value: "15", cost: "12.5", rate: "151.42" });
  assert.equal(result.cost, "12.50");
  assert.deepEqual(result.gain, { currencyCode: "USD", amount: "2.50", percent: "20.00", jpyAmount: "379" });
});

test("a foreign gain shows native gain and percent, with the JPY reference at the account rate", () => {
  assert.deepEqual(accountGain({ currencyCode: "USD", value: "1200", cost: "1000", rate: "151.42" }).gain, {
    currencyCode: "USD",
    amount: "200.00",
    percent: "20.00",
    jpyAmount: "30284",
  });
});

test("a foreign gain with no rate shows its native gain and no JPY reference", () => {
  assert.deepEqual(accountGain({ currencyCode: "USD", value: "1200", cost: "1000", rate: null }).gain, {
    currencyCode: "USD",
    amount: "200.00",
    percent: "20.00",
    jpyAmount: null,
  });
});

test("a gain of -1 yen on a cost of 1,000,000 keeps its sign with a 0.00 percentage", () => {
  assert.deepEqual(accountGain({ currencyCode: "JPY", value: "999999", cost: "1000000", rate: null }).gain, {
    currencyCode: "JPY",
    amount: "-1",
    percent: "0.00",
    jpyAmount: "-1",
  });
});

test("unknown invested so far means unknown cost, no gain, and the link when there is a value", () => {
  assert.deepEqual(accountGain({ currencyCode: "JPY", value: "1212400", cost: null, rate: null }), {
    cost: null,
    rate: "1",
    gain: null,
    needsInvestedSoFar: true,
    nonPositiveCost: false,
    unknownEntry: null,
  });
  assert.equal(accountGain({ currencyCode: "USD", value: "1200", cost: null, rate: "151.42" }).needsInvestedSoFar, true);
});

test("no value means no gain, no link and no zero-cost note", () => {
  assert.deepEqual(accountGain({ currencyCode: "JPY", value: null, cost: "1080000", rate: null }), {
    cost: "1080000",
    rate: "1",
    gain: null,
    needsInvestedSoFar: false,
    nonPositiveCost: false,
    unknownEntry: null,
  });
});

test("a zero or negative cost shows no gain and no percentage, and says so", () => {
  const zero = accountGain({ currencyCode: "JPY", value: "500000", cost: "0", rate: null });
  assert.equal(zero.gain, null);
  assert.equal(zero.nonPositiveCost, true);
  const negative = accountGain({ currencyCode: "JPY", value: "500000", cost: "-20000", rate: null });
  assert.equal(negative.cost, "-20000");
  assert.equal(negative.gain, null);
  assert.equal(negative.nonPositiveCost, true);
});

test("a foreign account with no rate and a known cost still shows its native gain", () => {
  const result = accountGain({ currencyCode: "USD", value: "12000.00", cost: "10000.00", rate: null });
  assert.equal(result.gain?.amount, "2000.00");
  assert.equal(result.needsInvestedSoFar, false);
});

test("group gain: JPY accounts sum to whole yen, and the percentage is over their combined cost", () => {
  assert.deepEqual(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null },
    { currencyCode: "JPY", value: "891000", cost: "720000", rate: null },
    { currencyCode: "JPY", value: null, cost: null, rate: null },
  ]), { currencyCode: "JPY", amount: "303400", percent: "16.85", jpyAmount: "303400" });
});

test("group gain: a mixed JPY and USD group converts each USD gain and cost at its rate and rounds them", () => {
  // JPY gain 132,400 + USD gain 200.00 x 151.42 = 30,284; JPY cost 1,080,000 + USD cost 1,000 x 151.42 = 151,420.
  assert.deepEqual(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null },
    { currencyCode: "USD", value: "1200", cost: "1000", rate: "151.42" },
  ]), { currencyCode: "JPY", amount: "162684", percent: "13.21", jpyAmount: "162684" });
});

test("group gain is hidden when a valued account has no cost, a valued foreign account has no rate, or the cost is zero", () => {
  assert.equal(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null },
    { currencyCode: "JPY", value: "420000", cost: null, rate: null },
  ]), null, "unknown cost");
  assert.equal(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null },
    { currencyCode: "USD", value: "1200", cost: "1000", rate: null },
  ]), null, "foreign account with no rate");
  assert.equal(groupGain([{ currencyCode: "JPY", value: "500000", cost: "0", rate: null }]), null, "zero total cost");
  assert.equal(groupGain([{ currencyCode: "JPY", value: "500000", cost: "-20000", rate: null }]), null, "negative total cost");
});

test("group gain: a valued account with a zero cost still counts in both sums", () => {
  assert.deepEqual(groupGain([
    { currencyCode: "JPY", value: "500000", cost: "0", rate: null },
    { currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null },
  ]), { currencyCode: "JPY", amount: "632400", percent: "58.55", jpyAmount: "632400" });
});

test("an account with no value is left out of the group, so its unknown cost does not hide the group gain", () => {
  assert.deepEqual(groupGain([
    { currencyCode: "JPY", value: "1212400", cost: "1080000", rate: null },
    { currencyCode: "JPY", value: null, cost: null, rate: null },
  ]), { currencyCode: "JPY", amount: "132400", percent: "12.25", jpyAmount: "132400" });
});

test("no valued accounts means no group gain", () => {
  assert.equal(groupGain([{ currencyCode: "JPY", value: null, cost: null, rate: null }]), null);
  assert.equal(groupGain([]), null);
});

// Issue #109 review (M1): one rate read per Dashboard render. The gains take the rates they are given and fetch nothing, so
// the value, net worth and gain of a render all use the same rate. accountGainsForAccounts is synchronous: it has no seam
// through which a rate could be loaded.
const usdState = (accountId, balance = "1200") => ({ accountId, currencyCode: "USD", hasValue: true, balance });

test("M1: the gain's JPY reference uses the rate it is given, not another rate for the same currency", () => {
  const gains = accountGainsForAccounts([usdState("a1")], new Map([["a1", "1000"]]), [{ currencyCode: "USD", rate: "151.42" }]);
  assert.equal(gains.get("a1").rate, "151.42");
  assert.equal(gains.get("a1").gain.jpyAmount, "30284");
  const other = accountGainsForAccounts([usdState("a1")], new Map([["a1", "1000"]]), [{ currencyCode: "USD", rate: "150.00" }]);
  assert.equal(other.get("a1").gain.jpyAmount, "30000");
});

test("M1: a foreign account with no rate in the given list shows its native gain and no JPY reference", () => {
  const gains = accountGainsForAccounts([usdState("a1")], new Map([["a1", "1000"]]), []);
  assert.equal(gains.get("a1").rate, null);
  assert.deepEqual(gains.get("a1").gain, { currencyCode: "USD", amount: "200.00", percent: "20.00", jpyAmount: null });
});

test("M1: a JPY account ignores the given rates", () => {
  const gains = accountGainsForAccounts(
    [{ accountId: "j1", currencyCode: "JPY", hasValue: true, balance: "1212400" }],
    new Map([["j1", "1080000"]]),
    [{ currencyCode: "JPY", rate: "9" }],
  );
  assert.equal(gains.get("j1").gain.jpyAmount, "132400");
});

test("M1: an account with no cost row makes the whole set unavailable, so no partial gains are shown", () => {
  assert.equal(accountGainsForAccounts([usdState("a1"), usdState("a2")], new Map([["a1", "1000"]]), [{ currencyCode: "USD", rate: "150" }]), null);
});

test("M1: an account with no value has no gain, and its cost still has to be present", () => {
  const gains = accountGainsForAccounts(
    [{ accountId: "a1", currencyCode: "USD", hasValue: false, balance: null }],
    new Map([["a1", null]]),
    [],
  );
  assert.equal(gains.get("a1").gain, null);
  assert.equal(gains.get("a1").needsInvestedSoFar, false);
});

// Issue #110 review item 1, as amended by #111: a valued gold account joins the Investments group gain once its cost is
// known. The sample sums to +303,400 (+16.85%) with the SBI sample: 132,400 + 171,000 over 1,080,000 + 720,000.
test("Issue #111: a valued gold account with a known cost joins the Investments group gain", () => {
  const gains = accountGainsForAccounts(
    [
      { accountId: "sbi", currencyCode: "JPY", hasValue: true, balance: "1212400" },
      { accountId: "gold", currencyCode: "JPY", hasValue: true, balance: "891000" },
    ],
    new Map([["sbi", "1080000"], ["gold", "720000"]]),
    [],
  );
  const rows = [
    { id: "sbi", currencyCode: "JPY", nativeBalance: "1212400" },
    { id: "gold", currencyCode: "JPY", nativeBalance: "891000" },
  ];
  const group = investmentGroupGainFor(rows, gains);
  assert.equal(group.amount, "303400");
  assert.equal(group.percent, "16.85");
});

// Issue #111: a valued gold account whose cost is unknown hides the group gain, and its gain carries the entry to add a
// price to (the earliest one without a total paid).
test("Issue #111: a valued gold account with an unknown cost hides the Investments group gain", () => {
  const unknownEntry = { id: "buy-1", kind: "buy", occurredOn: "2026-10-20" };
  const gains = accountGainsForAccounts(
    [
      { accountId: "sbi", currencyCode: "JPY", hasValue: true, balance: "1212400" },
      { accountId: "gold", currencyCode: "JPY", hasValue: true, balance: "891000" },
    ],
    new Map([["sbi", "1080000"], ["gold", null]]),
    [],
    new Map([["gold", unknownEntry]]),
  );
  assert.equal(gains.get("gold").gain, null);
  assert.deepEqual(gains.get("gold").unknownEntry, unknownEntry);
  const rows = [
    { id: "sbi", currencyCode: "JPY", nativeBalance: "1212400" },
    { id: "gold", currencyCode: "JPY", nativeBalance: "891000" },
  ];
  assert.equal(investmentGroupGainFor(rows, gains), null);
});

test("Issue #110 review item 1: a gold account with no value is left out of the group gain even with no cost", () => {
  const gains = accountGainsForAccounts(
    [{ accountId: "sbi", currencyCode: "JPY", hasValue: true, balance: "1212400" }, { accountId: "gold", currencyCode: "JPY", hasValue: false, balance: null }],
    new Map([["sbi", "1080000"], ["gold", null]]),
    [],
  );
  const rows = [
    { id: "sbi", currencyCode: "JPY", nativeBalance: "1212400" },
    { id: "gold", currencyCode: "JPY", nativeBalance: null },
  ];
  assert.equal(investmentGroupGainFor(rows, gains).amount, "132400", "a gold account with no value is left out");
});
