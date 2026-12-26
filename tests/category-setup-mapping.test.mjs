import assert from "node:assert/strict";
import test from "node:test";
import {
  destinationOptions,
  destinationValue,
  parseDestination,
  proposeCategorySetup,
  readSetupChoices,
  setupFingerprint,
} from "../src/lib/categories/setup-mapping.ts";
import { categorySetupPayload } from "../src/lib/categories/structure.ts";

// #202: the automatic mapping of existing categories to the starting set (#194). Expected targets come from the spec's table
// (202 instructions, 2.4), not from the code. All names are made up.

const id = (n) => `e2030000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const category = (name, kind = "expense", extra = {}) => ({
  id: id(1),
  name,
  kind,
  archived: false,
  hasChildren: false,
  archivedWithBudget: false,
  ...extra,
});
const merge = (parent, subcategory) => ({ action: "merge", parent, subcategory });
const keep = (parent) => ({ action: "keep", parent });

function proposalFor(name, kind = "expense", extra = {}) {
  const [proposal] = proposeCategorySetup([category(name, kind, extra)]);
  return proposal;
}

const TABLE = [
  ["Dining out", "expense", merge("Food & Drinks", "Dinner"), "keyword"],
  ["Groceries", "expense", merge("Food & Drinks", "Groceries & Cooking"), "keyword"],
  ["Utilities", "expense", merge("Housing & Utilities", "Other Housing & Utilities"), "keyword"],
  ["Subscriptions", "expense", merge("Subscriptions", "Other Subscriptions"), "parent"],
  ["Transport", "expense", merge("Transport", "Other Transport"), "parent"],
  ["Health & fitness", "expense", merge("Lifestyle", "Fitness"), "keyword"],
  ["Gifts", "expense", merge("Shopping", "Gifts"), "exact"],
  ["Family & Hometown", "expense", merge("Family & Support", "Other Support"), "keyword"],
  ["Rent", "expense", merge("Housing & Utilities", "Rent"), "exact"],
  ["Other", "expense", merge("Shopping", "Other Shopping"), "keyword"],
  ["  LUNCH ", "expense", merge("Food & Drinks", "Lunch"), "exact"],
  ["drinks and cafes", "expense", merge("Food & Drinks", "Drinks & Cafés"), "exact"],
  ["Food & Drink", "expense", merge("Food & Drinks", "Other Food & Drinks"), "keyword"],
  ["Coffee shop", "expense", merge("Food & Drinks", "Drinks & Cafés"), "keyword"],
  ["Gym membership", "expense", merge("Lifestyle", "Fitness"), "keyword"],
  ["Gas", "expense", merge("Housing & Utilities", "Gas"), "exact"],
  ["Gas station", "expense", merge("Transport", "Private Transport"), "keyword"],
  ["Train tickets", "expense", merge("Transport", "Commuting"), "keyword"],
  ["Training course", "expense", merge("Education", "Courses"), "keyword"],
  ["Car rental", "expense", merge("Transport", "Private Transport"), "keyword"],
  ["Business trip", "expense", merge("Transport", "Business Transport"), "keyword"],
  ["Hotels", "expense", merge("Travel", "Accommodation"), "keyword"],
  ["Medical checkup", "expense", merge("Healthcare", "Health Checkups"), "keyword"],
  ["Mobile games", "expense", merge("Entertainment", "Games & Top-ups"), "keyword"],
  ["Electricity bill", "expense", merge("Housing & Utilities", "Electricity"), "keyword"],
  ["Tickets & Activities", "expense", merge("Travel", "Tickets & Activities"), "exact"],
  ["Travel", "expense", merge("Travel", "Other Travel"), "parent"],
  ["Pets", "expense", keep("Shopping"), "none"],
  ["Insurance", "expense", keep("Shopping"), "none"],
  ["!!!", "expense", keep("Shopping"), "none"],
  ["Salary", "income", merge("Employment", "Salary"), "exact"],
  ["Other income", "income", merge("Other Income", "Miscellaneous Income"), "parent"],
  ["Freelance", "income", merge("Side Income", "Freelancing"), "keyword"],
  ["Gifts", "income", merge("Other Income", "Gifts Received"), "keyword"],
  ["Refunds", "income", merge("Other Income", "Miscellaneous Income"), "keyword"],
  ["Stock dividends", "income", merge("Investment Income", "Dividends"), "keyword"],
  ["Side job", "income", merge("Side Income", "Other Side Income"), "keyword"],
  ["Pension", "income", keep("Other Income"), "none"],
  ["Travel & gifts", "expense", merge("Shopping", "Gifts"), "keyword"],
  ["Food & transport", "expense", merge("Transport", "Other Transport"), "keyword"],
  ["Water sports", "expense", merge("Entertainment", "Sports & Activities"), "keyword"],
  ["School lunch", "expense", merge("Food & Drinks", "Lunch"), "keyword"],
  ["Pet food", "expense", keep("Shopping"), "none"],
];

test("the mapping gives every example of the table its target and match", () => {
  assert.equal(TABLE.length, 43);
  for (const [name, kind, destination, match] of TABLE) {
    const proposal = proposalFor(name, kind);
    assert.deepEqual(proposal.destination, destination, `${JSON.stringify(name)} destination`);
    assert.equal(proposal.match, match, `${JSON.stringify(name)} match`);
  }
});

test("every destination of the table survives a round trip through the form value", () => {
  for (const [, , destination] of TABLE) {
    assert.deepEqual(parseDestination(destinationValue(destination)), destination);
  }
});

test("every choice offered to the owner survives a round trip through the form value", () => {
  for (const kind of ["expense", "income"]) {
    for (const option of destinationOptions(category("Pets", kind))) {
      const parsed = parseDestination(option.value);
      assert.notEqual(parsed, null, option.value);
      assert.equal(destinationValue(parsed), option.value);
    }
  }
});

test("a name that matches nothing is kept under its own name, and a second one of the same name goes to Other", () => {
  const pets = category("Pets", "expense", { id: id(1) });
  const archivedPets = category("pets ", "expense", { id: id(2), archived: true });
  const [first, second] = proposeCategorySetup([archivedPets, pets]);
  assert.equal(first.categoryId, id(1));
  assert.deepEqual(first.destination, keep("Shopping"));
  assert.equal(second.categoryId, id(2));
  assert.deepEqual(second.destination, merge("Shopping", "Other Shopping"));
  assert.equal(second.match, "none");
});

test("an archived category with a budget, or with subcategories, merges into Other Shopping instead of keeping its name", () => {
  for (const extra of [{ archived: true, archivedWithBudget: true }, { hasChildren: true }]) {
    assert.deepEqual(
      proposalFor("Pets", "expense", extra),
      { categoryId: id(1), destination: merge("Shopping", "Other Shopping"), match: "none", mixed: [], partial: false },
    );
  }
});

test("a joined name that could belong to two parents is flagged with both", () => {
  const mixedOf = (name) => proposalFor(name).mixed;
  assert.deepEqual(mixedOf("Travel & gifts"), ["Travel", "Shopping"]);
  assert.deepEqual(mixedOf("Health & fitness"), ["Healthcare", "Lifestyle"]);
  assert.deepEqual(mixedOf("Food & transport"), ["Food & Drinks", "Transport"]);
  for (const name of ["Food & Drink", "Rent and utilities", "Family & Hometown", "Tickets & Activities", "Coffee shop", "Pets"]) {
    assert.deepEqual(mixedOf(name), [], name);
  }
});

test("the order of the input does not change the proposal", () => {
  const categories = [
    category("Pets", "expense", { id: id(1) }),
    category("pets ", "expense", { id: id(2), archived: true }),
    category("Lunch", "expense", { id: id(3) }),
    category("Transport", "expense", { id: id(4) }),
    category("Salary", "income", { id: id(5) }),
    category("Other income", "income", { id: id(6) }),
  ];
  assert.deepEqual(proposeCategorySetup([...categories].reverse()), proposeCategorySetup(categories));
});

test("the choices offered are the starting subcategories, plus a keep choice where the database allows it", () => {
  assert.equal(destinationOptions(category("Pets", "expense")).length, 68);
  assert.equal(destinationOptions(category("Lunch", "expense")).length, 67);
  assert.equal(destinationOptions(category("Pets", "income")).length, 16);
  assert.equal(destinationOptions(category("Pets", "expense", { hasChildren: true })).length, 57);
});

test("a joined name with a part that matches nothing is flagged as partly matched", () => {
  for (const name of ["Family & Hometown", "Family & Relatives"]) {
    const proposal = proposalFor(name);
    assert.deepEqual(proposal.destination, merge("Family & Support", "Other Support"), name);
    assert.equal(proposal.partial, true, name);
  }
  for (const name of ["Food & Drink", "Rent and utilities", "Travel & gifts", "Tickets & Activities", "Groceries", "Pets"]) {
    assert.equal(proposalFor(name).partial, false, name);
  }
});

test("parseDestination accepts only the starting set's own names", () => {
  for (const value of ["merge|Shopping|Lunch", "keep|Shopping|x", "keep|Nowhere", "", undefined]) {
    assert.equal(parseDestination(value), null, String(value));
  }
});

test("readSetupChoices reads one entry per category, ignores other fields, and refuses bad input", () => {
  const first = id(0xa1);
  const second = id(0xa2);
  const entries = readSetupChoices([
    [`destination:${first}`, "merge|Food & Drinks|Lunch"],
    [`destination:${second}`, "keep|Shopping"],
    ["name", "ignored"],
  ]);
  assert.deepEqual(entries, [
    { categoryId: first, action: "merge", parent: "Food & Drinks", subcategory: "Lunch" },
    { categoryId: second, action: "move", parent: "Shopping" },
  ]);
  assert.deepEqual(categorySetupPayload(entries), [
    { category_id: first, action: "merge", parent: "Food & Drinks", subcategory: "Lunch" },
    { category_id: second, action: "move", parent: "Shopping" },
  ]);
  assert.deepEqual(readSetupChoices([]), []);
  assert.equal(readSetupChoices([[`destination:not-an-id`, "merge|Shopping|Gifts"]]), null);
  assert.equal(readSetupChoices([[`destination:${first}`, "merge|Shopping|Gifts"], [`destination:${first}`, "keep|Shopping"]]), null);
  assert.equal(readSetupChoices([[`destination:${first}`, "merge|Shopping|Lunch"]]), null);
});

test("the fingerprint ignores order and changes with a name, an archived state or an added category", () => {
  const a = category("Pets", "expense", { id: id(1) });
  const b = category("Lunch", "expense", { id: id(2) });
  const seen = setupFingerprint([a, b]);
  assert.equal(setupFingerprint([b, a]), seen);
  assert.notEqual(setupFingerprint([{ ...a, name: "Rent" }, b]), seen);
  assert.notEqual(setupFingerprint([{ ...a, archived: true }, b]), seen);
  assert.notEqual(setupFingerprint([a, b, category("New", "expense", { id: id(3) })]), seen);
});
