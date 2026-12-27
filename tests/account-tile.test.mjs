import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ACCOUNT_ICON_GROUPS } from "../src/lib/accounts/icon-groups.ts";
import { accountTile, parseAccountAppearance, withAppearance } from "../src/lib/accounts/tile.ts";
import { accountTileElement } from "../src/lib/accounts/tile-render.ts";
import { CATEGORY_ICON_KEYS } from "../src/lib/categories/icons.ts";
import { CATEGORY_TINTS } from "../src/lib/categories/tints.ts";

// #233: the tile of an account. Its rule is a table (the truth table of the brief, section 0 and 4.4): every row is a case
// below. The expected values are written out here, not read back from the code under test.

const AUTOMATIC = { bank: "blue", cash: "green", investment: "teal", gold: "neutral" };
const ICON_OF = { bank: "bank", cash: "cash", investment: "investment", gold: "gold" };

function tile(source, extra = {}) {
  return accountTile({ kind: "bank", currencyCode: "JPY", archived: false, icon: null, tint: null, ...source, ...extra });
}

test("U1: no choice, a yen account: its own automatic icon and colour, for each kind", () => {
  for (const kind of ["bank", "cash", "investment", "gold"]) {
    assert.deepEqual(tile({ kind }), { icon: { source: "automatic", key: ICON_OF[kind] }, tint: AUTOMATIC[kind] }, kind);
  }
});

test("U1: no choice, a foreign account (USD or VND): the automatic globe in violet, for each kind but gold", () => {
  for (const currencyCode of ["USD", "VND"]) {
    for (const kind of ["bank", "cash", "investment"]) {
      assert.deepEqual(tile({ kind, currencyCode }), { icon: { source: "automatic", key: "globe" }, tint: "violet" }, `${kind} ${currencyCode}`);
    }
  }
});

test("U1: a chosen icon alone keeps the automatic colour of the kind (yen)", () => {
  for (const kind of ["bank", "cash", "investment", "gold"]) {
    assert.deepEqual(tile({ kind, icon: "vault" }), { icon: { source: "chosen", key: "vault" }, tint: AUTOMATIC[kind] }, kind);
  }
});

test("U1: a chosen colour alone keeps the automatic icon of the kind (yen)", () => {
  for (const kind of ["bank", "cash", "investment", "gold"]) {
    assert.deepEqual(tile({ kind, tint: "pink" }), { icon: { source: "automatic", key: ICON_OF[kind] }, tint: "pink" }, kind);
  }
});

test("U1: a chosen icon and colour on a yen account: both chosen", () => {
  for (const kind of ["bank", "cash", "investment", "gold"]) {
    assert.deepEqual(tile({ kind, icon: "vault", tint: "pink" }), { icon: { source: "chosen", key: "vault" }, tint: "pink" }, kind);
  }
});

test("U1: a chosen icon on a foreign account replaces the globe and keeps violet", () => {
  for (const kind of ["bank", "cash", "investment"]) {
    assert.deepEqual(tile({ kind, currencyCode: "USD", icon: "vault" }), { icon: { source: "chosen", key: "vault" }, tint: "violet" }, kind);
  }
});

test("U1: a chosen colour on a foreign account replaces violet and keeps the globe", () => {
  assert.deepEqual(tile({ kind: "cash", currencyCode: "USD", tint: "pink" }), { icon: { source: "automatic", key: "globe" }, tint: "pink" });
});

test("U1: a chosen icon and colour on a foreign account: both chosen", () => {
  assert.deepEqual(tile({ kind: "bank", currencyCode: "VND", icon: "vault", tint: "pink" }), { icon: { source: "chosen", key: "vault" }, tint: "pink" });
});

test("U1: an archived account always shows the archive tile, whatever is stored", () => {
  for (const kind of ["bank", "cash", "investment", "gold"]) {
    for (const currencyCode of ["JPY", "USD"]) {
      for (const choice of [{ icon: null, tint: null }, { icon: "vault", tint: null }, { icon: null, tint: "pink" }, { icon: "vault", tint: "pink" }]) {
        assert.deepEqual(
          tile({ kind, currencyCode, archived: true, ...choice }),
          { icon: { source: "automatic", key: "archive" }, tint: "neutral" },
          `${kind} ${currencyCode} ${JSON.stringify(choice)}`,
        );
      }
    }
  }
});

test("U1: an unknown stored key is treated as nothing chosen", () => {
  assert.deepEqual(tile({ kind: "cash", icon: "skull", tint: "amber" }), { icon: { source: "automatic", key: "cash" }, tint: "green" });
  assert.deepEqual(tile({ kind: "cash", currencyCode: "USD", icon: "skull", tint: "amber" }), { icon: { source: "automatic", key: "globe" }, tint: "violet" });
});

test("U1: every type, currency, state, icon and colour together", () => {
  let cases = 0;
  for (const kind of ["bank", "cash", "investment", "gold"]) {
    for (const currencyCode of kind === "gold" ? ["JPY"] : ["JPY", "USD", "VND"]) {
      for (const archived of [false, true]) {
        for (const icon of [null, "vault"]) {
          for (const tint of [null, "pink"]) {
            const foreign = currencyCode !== "JPY";
            const automaticKey = foreign ? "globe" : ICON_OF[kind];
            const automaticTint = foreign ? "violet" : AUTOMATIC[kind];
            const expected = archived
              ? { icon: { source: "automatic", key: "archive" }, tint: "neutral" }
              : { icon: icon ? { source: "chosen", key: icon } : { source: "automatic", key: automaticKey }, tint: tint ?? automaticTint };
            assert.deepEqual(tile({ kind, currencyCode, archived, icon, tint }), expected, `${kind} ${currencyCode} ${archived} ${icon} ${tint}`);
            cases += 1;
          }
        }
      }
    }
  }
  assert.equal(cases, 80);
});

// U2: the six automatic tiles, byte for byte. The drawings are the ones the Accounts list drew before #233.
const SIX = [
  ["bank", "JPY", false, "blue", '<path d="M3 10l9-6 9 6"></path><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"></path>'],
  ["cash", "JPY", false, "green", '<rect height="11" rx="2" width="19" x="2.5" y="6.5"></rect><circle cx="12" cy="12" r="2.5"></circle>'],
  ["investment", "JPY", false, "teal", '<path d="M3 17l6-6 4 4 8-8"></path><path d="M15 7h6v6"></path>'],
  ["gold", "JPY", false, "neutral", '<path d="M6 9l3-5h6l3 5-3 3H9z"></path><path d="M3 15l3 5h12l3-5-3-3H6z"></path>'],
  ["bank", "USD", false, "violet", '<circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c2.5 2.7 3.5 5.7 3.5 9s-1 6.3-3.5 9c-2.5-2.7-3.5-5.7-3.5-9S9.5 5.7 12 3z"></path>'],
  ["bank", "JPY", true, "neutral", '<rect height="5" rx="1" width="18" x="3" y="4"></rect><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"></path>'],
];

test("U2: the six automatic tiles render as the literal markup of the Accounts list", () => {
  for (const [kind, currencyCode, archived, tint, drawing] of SIX) {
    const expected = `<span aria-hidden="true" class="account-tile" data-tint="${tint}"><svg class="size-5" fill="none" focusable="false" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" viewBox="0 0 24 24">${drawing}</svg></span>`;
    assert.equal(renderToStaticMarkup(accountTileElement({ kind, currencyCode, archived, icon: null, tint: null })), expected, `${kind} ${currencyCode} ${archived}`);
  }
});

test("U3: a chosen icon renders its own drawing with data-icon and size-5; an automatic tile has no data-icon", () => {
  const chosen = renderToStaticMarkup(accountTileElement({ kind: "bank", currencyCode: "JPY", archived: false, icon: "vault", tint: null }));
  assert.match(chosen, /data-icon="vault"/);
  assert.match(chosen, /class="size-5"/);
  assert.match(chosen, /data-tint="blue"/);
  const automatic = renderToStaticMarkup(accountTileElement({ kind: "bank", currencyCode: "JPY", archived: false, icon: null, tint: null }));
  assert.doesNotMatch(automatic, /data-icon/);
});

test("U4: withAppearance adds each stored choice by id, null for an account without an entry and for every account when the map is null", () => {
  const accounts = [{ id: "a", name: "One", archived: false }, { id: "b", name: "Two", archived: true }];
  const appearances = new Map([["a", { icon: "vault", tint: null }]]);
  assert.deepEqual(withAppearance(accounts, appearances), [
    { id: "a", name: "One", archived: false, icon: "vault", tint: null },
    { id: "b", name: "Two", archived: true, icon: null, tint: null },
  ]);
  assert.deepEqual(withAppearance(accounts, null), [
    { id: "a", name: "One", archived: false, icon: null, tint: null },
    { id: "b", name: "Two", archived: true, icon: null, tint: null },
  ]);
});

test("U5: parseAccountAppearance: both absent gives no fields; empty clears; known keys are kept; unknown ones are refused", () => {
  assert.deepEqual(parseAccountAppearance({ icon: undefined, tint: undefined }), { ok: true, value: {} });
  assert.deepEqual(parseAccountAppearance({ icon: "", tint: "" }), { ok: true, value: { icon: null, tint: null } });
  assert.deepEqual(parseAccountAppearance({ icon: "vault", tint: "pink" }), { ok: true, value: { icon: "vault", tint: "pink" } });
  assert.deepEqual(parseAccountAppearance({ icon: "skull", tint: undefined }), { ok: false, message: "Choose an icon from the list." });
  assert.deepEqual(parseAccountAppearance({ icon: undefined, tint: "amber" }), { ok: false, message: "Choose a colour from the list." });
  const onlyTint = parseAccountAppearance({ icon: undefined, tint: "gold" });
  assert.deepEqual(Object.keys(onlyTint.value), ["tint"]);
});

test("U6: the account picker has eleven groups, none is 'most', and the first is Accounts & money with 26 icons in its order", () => {
  assert.equal(ACCOUNT_ICON_GROUPS.length, 11);
  assert.ok(ACCOUNT_ICON_GROUPS.every((group) => group.id !== "most"));
  const [first] = ACCOUNT_ICON_GROUPS;
  assert.equal(first.id, "money");
  assert.equal(first.label, "Accounts & money");
  assert.equal(first.icons.length, 26);
  assert.deepEqual(first.icons.slice(0, 8), ["landmark", "wallet", "credit-card", "piggy-bank", "vault", "coins", "banknote", "people"]);
});

test("U7: every icon of the set is in one of the account groups, and no group repeats an icon", () => {
  const listed = new Set(ACCOUNT_ICON_GROUPS.flatMap((group) => group.icons));
  for (const key of CATEGORY_ICON_KEYS) assert.ok(listed.has(key), key);
  for (const group of ACCOUNT_ICON_GROUPS) assert.equal(new Set(group.icons).size, group.icons.length, `${group.id} has no repeats`);
});

// U8: the account lists must equal the shared lists. Same reading as category-icons.test.mjs and category-tints.test.mjs.
test("U8: the accounts_icon_known and accounts_tint_known checks in the newest migration that defines them equal the shared lists", () => {
  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
  const newestWith = (needle) => {
    const files = readdirSync(migrationsDir).sort().filter((file) => readFileSync(path.join(migrationsDir, file), "utf8").includes(needle));
    return readFileSync(path.join(migrationsDir, files.at(-1)), "utf8");
  };
  const iconMigration = newestWith("ADD CONSTRAINT accounts_icon_known");
  const iconBlock = iconMigration.slice(iconMigration.indexOf("ADD CONSTRAINT accounts_icon_known"));
  const icons = [...iconBlock.slice(0, iconBlock.indexOf(");")).matchAll(/'([a-z0-9-]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...icons].sort(), [...CATEGORY_ICON_KEYS].sort());

  const tintMigration = newestWith("ADD CONSTRAINT accounts_tint_known");
  const tintBlock = tintMigration.slice(tintMigration.indexOf("ADD CONSTRAINT accounts_tint_known"));
  const tints = [...tintBlock.slice(0, tintBlock.indexOf(")")).matchAll(/'([a-z]+)'/g)].map((match) => match[1]);
  assert.deepEqual([...tints].sort(), [...CATEGORY_TINTS].sort());
});
