// Synthetic review scenario that mirrors the Faylo mockup. Pure data: no I/O, no Supabase.
// Money stays as exact decimal strings. Every date is relative to "today" in Asia/Tokyo and is
// clamped to today's day of the month, so a run never dates a transaction in the future.
// Account, category and method references use stable keys/names; the capture script maps them to ids.

const TOKYO_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// The Tokyo calendar date of an instant, as YYYY-MM-DD plus its day number and month start.
export function tokyoDateParts(now) {
  const parts = Object.fromEntries(TOKYO_FORMAT.formatToParts(now).map((part) => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, day: Number(parts.day), monthStart: `${parts.year}-${parts.month}-01` };
}

function pad(value) {
  return String(value).padStart(2, "0");
}

// Calendar arithmetic on a YYYY-MM-DD date (no time zone involved).
export function shiftIsoDate(isoDate, days) {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// First day of the month that is `months` away from a YYYY-MM-01 month start.
export function shiftMonth(monthStart, months) {
  const date = new Date(`${monthStart}T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

export function buildReviewScenario(todayTokyo) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayTokyo)) throw new Error("todayTokyo must be a YYYY-MM-DD date.");
  const monthPrefix = todayTokyo.slice(0, 7);
  const monthStart = `${monthPrefix}-01`;
  // Two completed earlier months give the Monthly summary a previous-month comparison; the current month is month-to-date.
  const trackedFrom = shiftMonth(monthStart, -2);
  const novemberStart = shiftMonth(monthStart, -1);
  const todayDay = Number(todayTokyo.slice(8, 10));
  // Day N of the current month, never later than today.
  const onDay = (day) => `${monthPrefix}-${pad(Math.min(Math.max(day, 1), todayDay))}`;
  // Day N of a completed earlier month, which is wholly in the past and needs no clamp.
  const dayOf = (firstOfMonth, day) => `${firstOfMonth.slice(0, 7)}-${pad(day)}`;
  const octoberDay = (day) => dayOf(trackedFrom, day);
  const earlierDay = (day) => dayOf(novemberStart, day);
  const today = () => todayTokyo;

  const accounts = [
    { key: "everyday", name: "Everyday account", kind: "bank", currency: "JPY", openingBalance: "1250000", includeInAssets: true },
    { key: "savings", name: "Savings account", kind: "bank", currency: "JPY", openingBalance: "3800000", includeInAssets: true },
    { key: "wallet", name: "Wallet", kind: "cash", currency: "JPY", openingBalance: "150000", includeInAssets: true },
    { key: "travel", name: "Travel wallet", kind: "cash", currency: "USD", openingBalance: "2500.00", includeInAssets: true },
    { key: "hanoi", name: "Hanoi cash", kind: "cash", currency: "VND", openingBalance: "30000000", includeInAssets: true },
    { key: "brokerage", name: "Brokerage ledger", kind: "investment", currency: "JPY", openingBalance: "2000000", includeInAssets: false },
    { key: "old-wallet", name: "Old wallet", kind: "cash", currency: "JPY", openingBalance: "6000", includeInAssets: false },
  ].map((account) => ({ ...account, openingAsOf: trackedFrom }));

  const categories = [
    { name: "Salary", kind: "income" },
    { name: "Travel", kind: "expense" },
    { name: "Housing", kind: "expense" },
    { name: "Groceries", kind: "expense" },
    { name: "Transport", kind: "expense" },
    { name: "Shopping", kind: "expense" },
  ];

  const paymentMethods = [
    { key: "everyday-debit", name: "Everyday debit", kind: "debit_card", account: "everyday" },
    { key: "wallet-cash", name: "Wallet cash", kind: "cash", account: "wallet" },
    { key: "travel-debit", name: "Travel debit", kind: "debit_card", account: "travel" },
    { key: "hanoi-cash", name: "Hanoi cash", kind: "cash", account: "hanoi" },
    { key: "rewards-card", name: "Rewards card", kind: "credit_card", account: null },
  ];

  const budgets = [
    { category: "Housing", limitJpy: "140000" },
    { category: "Groceries", limitJpy: "90000" },
    { category: "Transport", limitJpy: "70000" },
  ];

  // JPY-native items carry an identity snapshot; the VND item a resolved synthetic rate; the USD item
  // has no eligible rate, so it stays unavailable and is the single missing conversion.
  const identity = (amount) => ({ status: "resolved", source: "identity", rate: "1", jpyAmount: amount });
  const expense = ({ occurredOn, day, amount, currency = "JPY", category, method, merchant, fx, entryAccount }) => ({
    kind: "expense",
    occurredOn: occurredOn ?? onDay(day),
    amount,
    currency,
    category,
    paymentMethod: method,
    merchant,
    fx: fx ?? identity(amount),
    entries: entryAccount ? [{ account: entryAccount, amount: `-${amount}`, currency }] : [],
  });

  const transactions = [
    // Two completed earlier months, so the Monthly summary has a previous-month comparison.
    {
      kind: "income",
      occurredOn: octoberDay(3),
      amount: "425000",
      currency: "JPY",
      category: "Salary",
      paymentMethod: "everyday-debit",
      merchant: "Monthly salary",
      fx: identity("425000"),
      entries: [{ account: "everyday", amount: "425000", currency: "JPY" }],
    },
    expense({ occurredOn: octoberDay(2), amount: "130000", category: "Housing", method: "everyday-debit", merchant: "Apartment rent", entryAccount: "everyday" }),
    expense({ occurredOn: octoberDay(9), amount: "64000", category: "Groceries", method: "everyday-debit", merchant: "Supermarket weekly", entryAccount: "everyday" }),
    expense({ occurredOn: octoberDay(7), amount: "19000", category: "Transport", method: "everyday-debit", merchant: "Rail and taxi", entryAccount: "everyday" }),
    expense({ occurredOn: octoberDay(14), amount: "41000", category: "Shopping", method: "everyday-debit", merchant: "Clothing and household", entryAccount: "everyday" }),
    {
      kind: "income",
      occurredOn: earlierDay(3),
      amount: "425000",
      currency: "JPY",
      category: "Salary",
      paymentMethod: "everyday-debit",
      merchant: "Monthly salary",
      fx: identity("425000"),
      entries: [{ account: "everyday", amount: "425000", currency: "JPY" }],
    },
    expense({ occurredOn: earlierDay(2), amount: "130000", category: "Housing", method: "everyday-debit", merchant: "Apartment rent", entryAccount: "everyday" }),
    expense({ occurredOn: earlierDay(9), amount: "58000", category: "Groceries", method: "everyday-debit", merchant: "Supermarket weekly", entryAccount: "everyday" }),
    expense({ occurredOn: earlierDay(7), amount: "21000", category: "Transport", method: "everyday-debit", merchant: "Rail and taxi", entryAccount: "everyday" }),
    expense({ occurredOn: earlierDay(14), amount: "62000", category: "Shopping", method: "everyday-debit", merchant: "Clothing and household", entryAccount: "everyday" }),
    // Current month, up to today. The salary lands early in the month, as in the mockup's cash flow.
    {
      kind: "income",
      occurredOn: onDay(3),
      amount: "425000",
      currency: "JPY",
      category: "Salary",
      paymentMethod: "everyday-debit",
      merchant: "Monthly salary",
      fx: identity("425000"),
      entries: [{ account: "everyday", amount: "425000", currency: "JPY" }],
    },
    expense({ day: 2, amount: "130000", category: "Housing", method: "everyday-debit", merchant: "Apartment rent", entryAccount: "everyday" }),
    expense({
      day: 5,
      amount: "1356000",
      currency: "VND",
      category: "Housing",
      method: "hanoi-cash",
      merchant: "Utilities in Hanoi",
      fx: { status: "resolved", source: "frankfurter_blended", rate: "0.0059", effectiveOn: onDay(5), jpyAmount: "8000" },
      entryAccount: "hanoi",
    }),
    expense({ day: 9, amount: "71920", category: "Groceries", method: "everyday-debit", merchant: "Supermarket weekly", entryAccount: "everyday" }),
    expense({ day: 15, amount: "12400", category: "Groceries", method: "wallet-cash", merchant: "Market and groceries", entryAccount: "wallet" }),
    expense({ day: 7, amount: "26000", category: "Transport", method: "everyday-debit", merchant: "Rail and taxi", entryAccount: "everyday" }),
    expense({ day: 10, amount: "12800", category: "Transport", method: "wallet-cash", merchant: "Train pass", entryAccount: "wallet" }),
    expense({ day: 8, amount: "82000", category: "Travel", method: "rewards-card", merchant: "Flight to Vietnam" }),
    expense({ day: 9, amount: "103000", category: "Travel", method: "wallet-cash", merchant: "Local tours", entryAccount: "wallet" }),
    expense({
      day: 12,
      amount: "690.00",
      currency: "USD",
      category: "Travel",
      method: "travel-debit",
      merchant: "Hotel in Hanoi",
      fx: { status: "unavailable" },
      entryAccount: "travel",
    }),
    expense({ day: 11, amount: "88340", category: "Shopping", method: "everyday-debit", merchant: "Clothing and household", entryAccount: "everyday" }),
    expense({ day: 4, amount: "35000", category: "Shopping", method: "everyday-debit", merchant: "Books and gifts", entryAccount: "everyday" }),
    {
      kind: "card_settlement",
      occurredOn: onDay(14),
      amount: "32000",
      currency: "JPY",
      category: null,
      paymentMethod: "rewards-card",
      merchant: null,
      fx: null,
      entries: [{ account: "everyday", amount: "-32000", currency: "JPY" }],
    },
    {
      kind: "transfer",
      occurredOn: onDay(6),
      amount: "150000",
      currency: "JPY",
      category: null,
      paymentMethod: null,
      merchant: "Brokerage contribution",
      fx: null,
      entries: [
        { account: "savings", amount: "-150000", currency: "JPY" },
        { account: "brokerage", amount: "150000", currency: "JPY" },
      ],
    },
  ];

  // Deterministic synthetic latest rates, dated today. They seed the owner's FX rate cache through
  // record_transaction_reporting_fx_snapshot, so no capture ever calls the live provider. Each seed
  // rides on a voided transaction, so it never counts in any reporting total.
  const rateSeedTransactions = [
    {
      kind: "expense",
      occurredOn: today(),
      amount: "1.00",
      currency: "USD",
      category: "Shopping",
      paymentMethod: null,
      merchant: "Rate cache seed (USD)",
      fx: { status: "resolved", source: "frankfurter_blended", rate: "150.25", effectiveOn: today(), jpyAmount: "150" },
      entries: [],
      voidReason: "Synthetic fixture: seeds the USD to JPY rate cache; voided so it never counts in reporting.",
    },
    {
      kind: "expense",
      occurredOn: today(),
      amount: "1000",
      currency: "VND",
      category: "Shopping",
      paymentMethod: null,
      merchant: "Rate cache seed (VND)",
      fx: { status: "resolved", source: "frankfurter_blended", rate: "0.0059", effectiveOn: today(), jpyAmount: "6" },
      entries: [],
      voidReason: "Synthetic fixture: seeds the VND to JPY rate cache; voided so it never counts in reporting.",
    },
  ];
  const rateSeeds = rateSeedTransactions.map((seed) => ({ currency: seed.currency, rate: seed.fx.rate, effectiveOn: seed.fx.effectiveOn }));

  return { monthStart, accounts, categories, paymentMethods, budgets, transactions, rateSeeds, rateSeedTransactions };
}
