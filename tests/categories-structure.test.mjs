import assert from "node:assert/strict";
import test from "node:test";
import { parseMonthlyCategoryRollupRow } from "../src/lib/categories/rollup.ts";
import {
  categorySetupPayload,
  parseCategorySetupSummary,
  parseStructureRefusal,
  structureFailure,
} from "../src/lib/categories/structure.ts";

// #198 slice 7: the typed refusals of the category RPCs and trigger. The messages and detail keys are the ones the
// migration raises (20261225010000_two_layer_categories.sql); the cases below are the database's, not the code's.

test("the hierarchy refusal names its reason, for each of the three reasons", () => {
  for (const reason of ["parent_is_a_subcategory", "subcategory_has_children", "parent_has_transactions"]) {
    assert.deepEqual(
      parseStructureRefusal({ code: "23514", message: "category_hierarchy_refused", details: `{"reason":"${reason}"}` }),
      { kind: "hierarchy", reason },
    );
  }
});

test("the move refusal names its reason, for each of the six reasons", () => {
  for (const reason of ["not_a_subcategory", "target_archived", "kind_mismatch", "target_is_subcategory", "same_parent", "parent_has_transactions"]) {
    assert.deepEqual(
      parseStructureRefusal({ code: "23514", message: "category_move_refused", details: `{"reason":"${reason}"}` }),
      { kind: "move", reason },
    );
  }
});

test("a name clash is a unique violation with no detail", () => {
  assert.deepEqual(parseStructureRefusal({ code: "23505", message: "category_name_taken", details: "" }), { kind: "name_taken" });
});

test("a second setup is refused as already set up, with the unique violation code", () => {
  assert.deepEqual(parseStructureRefusal({ code: "23505", message: "categories_already_set_up", details: null }), { kind: "already_set_up" });
});

test("an incomplete setup mapping reads the existing and mapped counts", () => {
  assert.deepEqual(
    parseStructureRefusal({ code: "22023", message: "category_setup_mapping_incomplete", details: '{"existing": 9, "mapped": 8}' }),
    { kind: "setup_mapping_incomplete", existingCount: 9, mappedCount: 8 },
  );
  assert.equal(
    parseStructureRefusal({ code: "22023", message: "category_setup_mapping_incomplete", details: '{"existing": -1, "mapped": 8}' }),
    null,
  );
});

test("the setup refusals name their reason, and an unknown action, parent or subcategory names its field", () => {
  for (const reason of ["kind_mismatch", "archived_category_with_budget_must_merge", "parent_has_merged_children", "default_budgets_exist"]) {
    assert.deepEqual(parseStructureRefusal({ code: "23514", message: "category_setup_refused", details: `{"reason":"${reason}"}` }), {
      kind: "setup_refused",
      reason,
    });
  }
  assert.deepEqual(parseStructureRefusal({ code: "22023", message: "category_setup_action_unknown", details: "" }), { kind: "setup_invalid", field: "action" });
  assert.deepEqual(parseStructureRefusal({ code: "22023", message: "category_setup_parent_unknown", details: "" }), { kind: "setup_invalid", field: "parent" });
  assert.deepEqual(parseStructureRefusal({ code: "22023", message: "category_setup_subcategory_unknown", details: "" }), { kind: "setup_invalid", field: "subcategory" });
});

test("other SQLSTATEs, other messages and malformed or unknown details are not category refusals", () => {
  assert.equal(parseStructureRefusal({ code: "42501", message: "category_move_refused", details: '{"reason":"same_parent"}' }), null);
  assert.equal(parseStructureRefusal({ code: "23514", message: "category_move_refused", details: '{"reason":"invented"}' }), null);
  assert.equal(parseStructureRefusal({ code: "23514", message: "category_move_refused", details: "not json" }), null);
  assert.equal(parseStructureRefusal({ code: "23514", message: "category_hierarchy_refused", details: "[]" }), null);
  assert.equal(parseStructureRefusal({ code: "23505", message: "duplicate key value violates unique constraint" }), null);
  assert.equal(parseStructureRefusal({ code: "22023", message: "month start must be the first calendar day", details: null }), null);
  assert.equal(parseStructureRefusal({ code: "23514", message: 42, details: null }), null);
});

test("the setup payload carries each entry's category, action, parent and, for a merge, its subcategory", () => {
  assert.deepEqual(
    categorySetupPayload([
      { categoryId: "e1991000-0000-4000-8000-0000000000a1", action: "merge", parent: "Food & Drinks", subcategory: "Dinner" },
      { categoryId: "e1991000-0000-4000-8000-0000000000a5", action: "move", parent: "Shopping" },
    ]),
    [
      { category_id: "e1991000-0000-4000-8000-0000000000a1", action: "merge", parent: "Food & Drinks", subcategory: "Dinner" },
      { category_id: "e1991000-0000-4000-8000-0000000000a5", action: "move", parent: "Shopping" },
    ],
  );
});

test("the setup summary reads the counts and the budget totals as whole yen text", () => {
  const summary = parseCategorySetupSummary({
    created_parents: 15,
    created_subcategories: 69,
    moved: 3,
    merged: 6,
    transactions_refiled: 5,
    budget_rows_repointed: 2,
    budget_rows_combined: 1,
    budget_clashes: [],
    budget_total_before_jpy: 12800,
    budget_total_after_jpy: 12800,
  });
  assert.deepEqual(summary, {
    createdParents: 15,
    createdSubcategories: 69,
    moved: 3,
    merged: 6,
    transactionsRefiled: 5,
    budgetRowsRepointed: 2,
    budgetRowsCombined: 1,
    budgetTotalBeforeJpy: "12800",
    budgetTotalAfterJpy: "12800",
  });
  assert.equal(parseCategorySetupSummary({ ...summary, moved: 1.5 }), null);
  assert.equal(parseCategorySetupSummary(null), null);
});

const ROLLUP_ROW = {
  category_id: "e1991000-0000-4000-8000-0000000000a1",
  parent_category_id: null,
  category_name: "Food & Drinks",
  parent_category_name: null,
  is_archived: false,
  native_totals: [{ currency_code: "JPY", native_total: "1200", transaction_count: 1 }],
  included_transaction_count: 2,
  resolved_total_jpy: "2000",
  resolved_transaction_count: 2,
  unresolved_transaction_count: 0,
  own_budget_jpy: null,
  budget_in_effect_jpy: "6000",
  budget_source: "subcategories",
  budget_is_custom: false,
  default_budget_jpy: null,
  as_of: "2026-12-25T00:00:00Z",
};

test("a rollup row reads its names, native totals, JPY totals and budget source", () => {
  assert.deepEqual(parseMonthlyCategoryRollupRow(ROLLUP_ROW), {
    categoryId: "e1991000-0000-4000-8000-0000000000a1",
    parentCategoryId: null,
    categoryName: "Food & Drinks",
    parentCategoryName: null,
    isArchived: false,
    nativeTotals: [{ currencyCode: "JPY", nativeTotal: "1200", transactionCount: 1 }],
    includedTransactionCount: 2,
    resolvedTotalJpy: "2000",
    resolvedTransactionCount: 2,
    unresolvedTransactionCount: 0,
    ownBudgetJpy: null,
    budgetInEffectJpy: "6000",
    budgetSource: "subcategories",
    budgetIsCustom: false,
    defaultBudgetJpy: null,
    asOf: "2026-12-25T00:00:00Z",
  });
});

test("an archived subcategory row reads as archived with its own budget, which its parent's total includes", () => {
  const row = parseMonthlyCategoryRollupRow({
    ...ROLLUP_ROW,
    category_id: "e1991000-0000-4000-8000-0000000000b2",
    parent_category_id: "e1991000-0000-4000-8000-0000000000a1",
    category_name: "Old snacks",
    parent_category_name: "Food & Drinks",
    is_archived: true,
    own_budget_jpy: "2000",
    budget_in_effect_jpy: "2000",
    budget_source: "own",
  });
  assert.equal(row?.isArchived, true);
  assert.equal(row?.parentCategoryId, "e1991000-0000-4000-8000-0000000000a1");
  assert.equal(row?.ownBudgetJpy, "2000");
  assert.equal(row?.budgetSource, "own");
});

test("a rollup row keeps unresolved spend apart and accepts a null JPY total with a parent", () => {
  const row = parseMonthlyCategoryRollupRow({
    ...ROLLUP_ROW,
    parent_category_id: "e1991000-0000-4000-8000-0000000000b1",
    parent_category_name: "Lifestyle",
    native_totals: [{ currency_code: "USD", native_total: "12.50", transaction_count: 1 }],
    resolved_total_jpy: null,
    resolved_transaction_count: 0,
    unresolved_transaction_count: 1,
    budget_in_effect_jpy: null,
    budget_source: null,
  });
  assert.equal(row.resolvedTotalJpy, null);
  assert.equal(row.unresolvedTransactionCount, 1);
  assert.equal(row.budgetSource, null);
  assert.equal(row.parentCategoryName, "Lifestyle");
});

// #191: a value of its own is the month's custom value, else the default; the default is also given beside a custom value.
test("a rollup row reads whether its budget is custom and the default beside it", () => {
  const inherited = parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, own_budget_jpy: "5000", budget_in_effect_jpy: "5000", budget_source: "own", default_budget_jpy: "5000" });
  assert.deepEqual([inherited?.budgetInEffectJpy, inherited?.budgetIsCustom, inherited?.defaultBudgetJpy], ["5000", false, "5000"]);
  const custom = parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, own_budget_jpy: "7000", budget_in_effect_jpy: "7000", budget_source: "own", budget_is_custom: true, default_budget_jpy: "5000" });
  assert.deepEqual([custom?.budgetInEffectJpy, custom?.budgetIsCustom, custom?.defaultBudgetJpy], ["7000", true, "5000"]);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, budget_is_custom: null }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, default_budget_jpy: "12.5" }), null);
});

test("a rollup row with a malformed id, amount, budget source or date is refused", () => {
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, category_id: "not-a-uuid" }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, resolved_total_jpy: "12.5" }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, budget_source: "parent" }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, as_of: "yesterday" }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, native_totals: [{ currency_code: "JPY", native_total: "x", transaction_count: 1 }] }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ ...ROLLUP_ROW, is_archived: "no" }), null);
});


// Fix round (PR #203): the move and restore budget refusals, the archived-parent reason, the transaction refusal, and
// the rule that a failed call is never reported as a success.
test("a move or restore that breaks the subcategory rule reads the amounts the parent needs", () => {
  assert.deepEqual(
    parseStructureRefusal({
      code: "23514",
      message: "parent_budget_below_subcategory_budgets",
      details: '{"minimum_jpy": 7000, "subcategory_budgets_jpy": 7000, "parent_budget_jpy": 6000}',
    }),
    { kind: "subcategory_budget", minimumJpy: "7000", subcategoryBudgetsJpy: "7000", parentBudgetJpy: "6000" },
  );
});

test("a move or restore that breaks the monthly rule reads the excess and both totals", () => {
  assert.deepEqual(
    parseStructureRefusal({
      code: "23514",
      message: "category_budgets_exceed_monthly_budget",
      details: '{"over_by_jpy": 4000, "monthly_budget_jpy": 14000, "category_budgets_jpy": 18000}',
    }),
    { kind: "monthly_budget", overByJpy: "4000", monthlyBudgetJpy: "14000", categoryBudgetsJpy: "18000" },
  );
});

test("the archived-parent hierarchy reason and the transaction refusal name their reasons", () => {
  assert.deepEqual(parseStructureRefusal({ code: "23514", message: "category_hierarchy_refused", details: '{"reason":"parent_archived"}' }), {
    kind: "hierarchy",
    reason: "parent_archived",
  });
  assert.deepEqual(
    parseStructureRefusal({ code: "23514", message: "transaction_category_refused", details: '{"reason":"category_has_subcategories"}' }),
    { kind: "transaction_category", reason: "category_has_subcategories" },
  );
  assert.deepEqual(
    parseStructureRefusal({ code: "23514", message: "transaction_category_refused", details: '{"reason":"category_needs_subcategory"}' }),
    { kind: "transaction_category", reason: "category_needs_subcategory" },
  );
  assert.equal(parseStructureRefusal({ code: "23514", message: "transaction_category_refused", details: '{"reason":"other"}' }), null);
});

test("an unknown or raw database error is not a refusal, and the call reports it as a failure, never a success", () => {
  const raw = [
    { code: "23514", message: "some trigger we do not know", details: '{"reason":"x"}' },
    { code: "XX000", message: "internal error" },
    { code: "42501", message: "category_move_refused", details: '{"reason":"same_parent"}' },
    { code: "23514", message: "parent_budget_below_subcategory_budgets", details: '{"minimum_jpy": "lots"}' },
    { code: "23505", message: "duplicate key value violates unique constraint" },
    {},
  ];
  for (const error of raw) {
    assert.equal(parseStructureRefusal(error), null, JSON.stringify(error));
    const failure = structureFailure(error);
    assert.equal(failure.ok, false, JSON.stringify(error));
    assert.equal(failure.kind, "unavailable", JSON.stringify(error));
  }
});

test("a missing or archived category is reported as not-found and a malformed input as rejected, both failures", () => {
  assert.deepEqual(structureFailure({ code: "P0002", message: "category not found" }), { ok: false, kind: "not-found" });
  assert.deepEqual(structureFailure({ code: "22023", message: "month start must be the first calendar day" }), { ok: false, kind: "rejected" });
  assert.deepEqual(
    structureFailure({ code: "23514", message: "category_move_refused", details: '{"reason":"target_archived"}' }),
    { ok: false, kind: "refused", refusal: { kind: "move", reason: "target_archived" } },
  );
});

test("the setup summary and the rollup row parsers reject a raw error object instead of reading it as data", () => {
  assert.equal(parseCategorySetupSummary({ code: "23505", message: "categories_already_set_up" }), null);
  assert.equal(parseMonthlyCategoryRollupRow({ code: "42501", message: "database owner authorization required" }), null);
});

// #200 B5: a refused new subcategory says why, for the two reasons the owner can act on. Other reasons keep the generic text.
test("a refused subcategory names the parent's transactions or archive state, and other reasons have no text of their own", async () => {
  const { hierarchyRefusalMessage } = await import("../src/lib/categories/structure.ts");
  assert.equal(hierarchyRefusalMessage("parent_has_transactions"), "This category has transactions of its own, so it cannot take subcategories.");
  assert.equal(hierarchyRefusalMessage("parent_archived"), "This category is archived, so it cannot take a subcategory.");
  assert.equal(hierarchyRefusalMessage("parent_is_a_subcategory"), null);
  assert.equal(hierarchyRefusalMessage("subcategory_has_children"), null);
});

// #200 round 4 U1: a top-level category gets its "Other" subcategory whenever the owner is set up or has subcategories,
// and a failed read is never taken as "no".
test("a top-level create is with-other for any true, plain only when both reads say no, and unavailable on a failed read", async () => {
  const { topLevelCreateMode } = await import("../src/lib/categories/structure.ts");
  const states = [true, false, null];
  for (const setUp of states) {
    for (const withSubs of states) {
      const expected = setUp === true || withSubs === true ? "with-other" : setUp === null || withSubs === null ? "unavailable" : "plain";
      assert.equal(topLevelCreateMode(setUp, withSubs), expected, `setUp=${setUp} withSubcategories=${withSubs}`);
    }
  }
  assert.equal(topLevelCreateMode(false, false), "plain");
});
