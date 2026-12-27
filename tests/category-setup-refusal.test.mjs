import assert from "node:assert/strict";
import test from "node:test";
import { setupFailureView } from "../src/lib/categories/setup-refusal.ts";

// #202: the words for a setup that did not go through. A refusal rolls the whole setup back, so each refusal says nothing
// was changed; the amounts come from the database.

const INVALID = "One of the choices is not available. Nothing was changed. Reload the page and review them again.";
const refused = (refusal) => ({ ok: false, kind: "refused", refusal });

test("an already set up refusal says so and offers Categories", () => {
  assert.deepEqual(setupFailureView(refused({ kind: "already_set_up" })), {
    message: "Your categories are already set up. Nothing was changed.",
    next: "categories",
  });
});

test("an incomplete mapping asks the owner to reload, and says nothing was changed", () => {
  assert.deepEqual(setupFailureView(refused({ kind: "setup_mapping_incomplete", existingCount: 3, mappedCount: 2 })), {
    message: "Your categories changed after this page opened. Nothing was changed. Reload the page and review them again.",
    next: "reload",
  });
});

test("a name clash asks for another place and offers no link", () => {
  assert.deepEqual(setupFailureView(refused({ kind: "name_taken" })), {
    message: "Two subcategories would have the same name under one category. Nothing was changed. Choose another place for one of them.",
    next: null,
  });
});

test("a monthly budget refusal shows the database's amounts", () => {
  const view = setupFailureView(refused({ kind: "monthly_budget", categoryBudgetsJpy: "51000", overByJpy: "1000", monthlyBudgetJpy: "50000" }));
  assert.ok(view.message.includes("¥51,000"), view.message);
  assert.ok(view.message.includes("¥1,000"), view.message);
  assert.ok(view.message.includes("¥50,000"), view.message);
  assert.ok(view.message.endsWith("then set up again."), view.message);
  assert.equal(view.next, "categories");
  assert.ok(view.message.includes("Nothing was changed."));
});

test("each setup refusal reason has its own text", () => {
  assert.deepEqual(setupFailureView(refused({ kind: "setup_refused", reason: "default_budgets_exist" })), {
    message: "Categories cannot be set up after default budgets have been used. Nothing was changed.",
    next: "categories",
  });
  assert.deepEqual(setupFailureView(refused({ kind: "setup_refused", reason: "archived_category_with_budget_must_merge" })), {
    message: "An archived category with budgets cannot keep its own name. Nothing was changed. Reload the page and choose a subcategory for it.",
    next: "reload",
  });
  assert.deepEqual(setupFailureView(refused({ kind: "setup_refused", reason: "parent_has_merged_children" })), {
    message: "A category that has subcategories cannot keep its own name. Nothing was changed. Reload the page and choose a subcategory for it.",
    next: "reload",
  });
  assert.deepEqual(setupFailureView(refused({ kind: "setup_refused", reason: "kind_mismatch" })), { message: INVALID, next: "reload" });
});

test("an invalid choice, and a rejected input, say the choice is not available", () => {
  assert.deepEqual(setupFailureView(refused({ kind: "setup_invalid", field: "parent" })), { message: INVALID, next: "reload" });
  assert.deepEqual(setupFailureView({ ok: false, kind: "rejected" }), { message: INVALID, next: "reload" });
});

test("a read or connection failure never says that nothing was changed", () => {
  for (const kind of ["unavailable", "not-found"]) {
    const view = setupFailureView({ ok: false, kind });
    assert.equal(view.message, "Faylo could not confirm the setup. Reload the page to see whether it was applied.");
    assert.equal(view.next, "reload");
    assert.equal(view.message.includes("Nothing was changed"), false);
  }
});
