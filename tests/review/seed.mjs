// Seeds the review scenario through the app's own PostgREST tables and RPCs, as the signed-in owner.
// Posting goes through post_transaction, so the database enforces the financial rules (entry signs,
// currency scale, opening dates, card settlement and transfer shapes). FX snapshots are written through
// record_transaction_reporting_fx_snapshot with synthetic rates, so no live provider is called.
import { randomUUID } from "node:crypto";
import { shiftIsoDate } from "./scenario.mjs";

const NOTE = "Synthetic review fixture; not real financial data.";

async function callApi(ctx, pathName, body) {
  const response = await fetch(`${ctx.apiUrl}${pathName}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      apikey: ctx.publishableKey,
      Authorization: `Bearer ${ctx.token}`,
      "Content-Type": "application/json",
      ...(body === undefined ? {} : { Prefer: "return=representation" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let value = null;
  try {
    value = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    value = text;
  }
  if (!response.ok) throw new Error(`${pathName} failed (${response.status}): ${typeof value === "string" ? value : JSON.stringify(value)}`);
  return value;
}

// Maps each inserted row back to its scenario key by name (PostgREST does not promise row order).
function idsByName(rows, label) {
  if (!Array.isArray(rows)) throw new Error(`${label} insert returned no rows.`);
  return Object.fromEntries(rows.map((row) => [row.name, row.id]));
}

function snapshotRequest(transactionId, transaction, now) {
  const base = {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
  };
  const fx = transaction.fx;
  if (fx.status === "unavailable") {
    return {
      ...base,
      p_status: "unavailable",
      p_rate_to_jpy: null,
      p_source_kind: "unresolved",
      p_provider_code: "frankfurter",
      p_rate_effective_on: null,
      p_fetched_at: now,
      p_provider_metadata: { fixture: "unavailable_fx" },
      p_resolution_reason: "No synthetic historical rate is supplied for this review fixture.",
      p_cache_rates: [],
      p_cache_requested_from: null,
      p_cache_requested_through: null,
    };
  }
  if (fx.source === "identity") {
    return {
      ...base,
      p_status: "resolved",
      p_rate_to_jpy: "1",
      p_source_kind: "identity",
      p_provider_code: null,
      p_rate_effective_on: transaction.occurredOn,
      p_fetched_at: null,
      p_provider_metadata: {},
      p_resolution_reason: null,
      p_cache_rates: [],
      p_cache_requested_from: null,
      p_cache_requested_through: null,
    };
  }
  // Synthetic blended rate: the cache observation sits inside the exact seven-day lookup window.
  const providers = ["synthetic-fixture"];
  return {
    ...base,
    p_status: "resolved",
    p_rate_to_jpy: fx.rate,
    p_source_kind: "frankfurter_blended",
    p_provider_code: "frankfurter",
    p_rate_effective_on: fx.effectiveOn,
    p_fetched_at: now,
    p_provider_metadata: { fixture: "synthetic", providers },
    p_resolution_reason: null,
    p_cache_rates: [{ effective_on: fx.effectiveOn, rate: fx.rate, providers }],
    p_cache_requested_from: shiftIsoDate(transaction.occurredOn, -7),
    p_cache_requested_through: transaction.occurredOn,
  };
}

export async function seedReviewScenario({ apiUrl, publishableKey, token, ownerId, scenario, now = new Date() }) {
  const ctx = { apiUrl, publishableKey, token };
  const nowIso = now.toISOString();

  const accountRows = await callApi(ctx, "/rest/v1/accounts", scenario.accounts.map((account) => ({
    user_id: ownerId,
    name: account.name,
    account_kind: account.kind,
    currency_code: account.currency,
    opening_balance: account.openingBalance,
    opening_as_of: account.openingAsOf,
    include_in_assets: account.includeInAssets,
  })));
  const accountIds = idsByName(accountRows, "accounts");
  const accountIdByKey = Object.fromEntries(scenario.accounts.map((account) => [account.key, accountIds[account.name]]));

  const categoryRows = await callApi(ctx, "/rest/v1/categories", scenario.categories.map((category) => ({
    user_id: ownerId,
    kind: category.kind,
    name: category.name,
  })));
  const categoryIds = idsByName(categoryRows, "categories");

  const methodRows = await callApi(ctx, "/rest/v1/payment_methods", scenario.paymentMethods.map((method) => ({
    user_id: ownerId,
    name: method.name,
    method_kind: method.kind,
    linked_account_id: method.account ? accountIdByKey[method.account] : null,
  })));
  const methodIds = idsByName(methodRows, "payment methods");
  const methodIdByKey = Object.fromEntries(scenario.paymentMethods.map((method) => [method.key, methodIds[method.name]]));

  await callApi(ctx, "/rest/v1/category_budgets", scenario.budgets.map((budget) => ({
    user_id: ownerId,
    category_id: categoryIds[budget.category],
    month_start: scenario.monthStart,
    limit_jpy: budget.limitJpy,
  })));

  // Posts one scenario item and records its FX snapshot, returning the new transaction id.
  const postItem = async (transaction) => {
    const isTransfer = transaction.kind === "transfer";
    const transactionId = await callApi(ctx, "/rest/v1/rpc/post_transaction", {
      p_idempotency_key: randomUUID(),
      p_transaction_kind: transaction.kind,
      p_occurred_on: transaction.occurredOn,
      p_amount: isTransfer ? null : transaction.amount,
      p_currency_code: isTransfer ? null : transaction.currency,
      p_category_id: transaction.category ? categoryIds[transaction.category] : null,
      p_payment_method_id: transaction.paymentMethod ? methodIdByKey[transaction.paymentMethod] : null,
      p_entries: transaction.entries.map((entry) => ({
        account_id: accountIdByKey[entry.account],
        amount: entry.amount,
        currency_code: entry.currency,
      })),
      p_source: "manual",
      p_merchant: transaction.merchant ?? null,
      p_note: NOTE,
      p_adjustment_reason: null,
      p_occurred_at: null,
    });
    if (transaction.fx) {
      await callApi(ctx, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", snapshotRequest(transactionId, transaction, nowIso));
    }
    return transactionId;
  };

  for (const transaction of scenario.transactions) await postItem(transaction);

  // Rate-cache seeds: post, record the synthetic latest rate (which fills the owner's rate cache), then void
  // so the seed never counts in any reporting total. The cache row survives the void.
  for (const seedTransaction of scenario.rateSeedTransactions) {
    const seedId = await postItem(seedTransaction);
    await callApi(ctx, "/rest/v1/rpc/void_transaction", { p_transaction_id: seedId, p_reason: seedTransaction.voidReason });
  }

  return {
    accounts: scenario.accounts.length,
    categories: scenario.categories.length,
    methods: scenario.paymentMethods.length,
    budgets: scenario.budgets.length,
    posted: scenario.transactions.length,
    rateSeeds: scenario.rateSeedTransactions.length,
    snapshots: scenario.transactions.filter((transaction) => transaction.fx).length + scenario.rateSeedTransactions.length,
  };
}
