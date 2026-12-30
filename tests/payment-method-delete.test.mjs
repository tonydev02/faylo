import assert from "node:assert/strict";
import test from "node:test";
import { deletePaymentMethodWithClient, listUnusedPaymentMethodIdsWithClient } from "../src/lib/transactions/unused-payment-methods.ts";
import { deletePaymentMethodFailureMessage } from "../src/lib/transactions/validation.ts";

// #289: a payment method can be deleted while no transaction, posted or voided, uses it. The database decides at the delete.
const OWNER = "a1111111-1111-4111-8111-111111111111";
const METHOD = "b2222222-2222-4222-8222-222222222222";
const OTHER = "c3333333-3333-4333-8333-333333333333";

// Records every call of the query chain and answers with one fixed result.
function fakeClient(result) {
  const calls = [];
  const query = new Proxy({}, {
    get(_target, name) {
      if (name === "then") return (resolve, reject) => Promise.resolve(result).then(resolve, reject);
      return (...values) => {
        calls.push([name, ...values]);
        return query;
      };
    },
  });
  return { calls, from: (table) => { calls.push(["from", table]); return query; } };
}

test("only a method without any transaction is unused", async () => {
  const client = fakeClient({ data: [{ id: METHOD, transactions: [] }, { id: OTHER, transactions: [{ id: OWNER }] }], error: null });
  assert.deepEqual(await listUnusedPaymentMethodIdsWithClient(client, OWNER), { ok: true, value: [METHOD] });
  // Posted and voided both count: the read is limited to the owner and never filters by status.
  assert.deepEqual(client.calls.filter(([name]) => name === "eq"), [["eq", "user_id", OWNER]]);
  assert.deepEqual(client.calls.filter(([name]) => !["from", "select", "eq", "limit"].includes(name)), []);
});

test("a method whose use is not known is not offered for deletion", async () => {
  assert.deepEqual(await listUnusedPaymentMethodIdsWithClient(fakeClient({ data: [{ id: METHOD }, { id: OTHER, transactions: null }], error: null }), OWNER), { ok: true, value: [] });
  assert.deepEqual(await listUnusedPaymentMethodIdsWithClient(fakeClient({ data: null, error: { code: "PGRST000" } }), OWNER), { ok: false, kind: "unavailable" });
});

test("the delete is one owner-scoped statement for one method", async () => {
  const client = fakeClient({ data: { id: METHOD }, error: null });
  assert.deepEqual(await deletePaymentMethodWithClient(client, OWNER, METHOD), { ok: true, value: METHOD });
  assert.deepEqual(client.calls, [
    ["from", "payment_methods"], ["delete"], ["eq", "user_id", OWNER], ["eq", "id", METHOD], ["select", "id"], ["maybeSingle"],
  ]);
});

test("a transaction added in the meantime is the database's refusal, not a failure", async () => {
  assert.deepEqual(await deletePaymentMethodWithClient(fakeClient({ data: null, error: { code: "23503" } }), OWNER, METHOD), { ok: false, kind: "in-use" });
  assert.deepEqual(await deletePaymentMethodWithClient(fakeClient({ data: null, error: { code: "08006" } }), OWNER, METHOD), { ok: false, kind: "unavailable" });
  assert.deepEqual(await deletePaymentMethodWithClient(fakeClient({ data: null, error: null }), OWNER, METHOD), { ok: false, kind: "not-found" });
});

test("each refusal reads plainly", () => {
  assert.equal(deletePaymentMethodFailureMessage("in-use"), "This payment method has transactions, so it can’t be deleted.");
  assert.equal(deletePaymentMethodFailureMessage("not-found"), "This payment method no longer exists. Reload the page.");
  assert.equal(deletePaymentMethodFailureMessage("unavailable"), "The payment method could not be deleted. Try again.");
});
