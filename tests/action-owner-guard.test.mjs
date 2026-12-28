import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

// Every server action is an address on the internet, so each one asks for the owner before it waits for anything else (#246).
const SRC = new URL("../src/", import.meta.url).pathname;
const PUBLIC_ACTIONS = ["signInWithGoogle", "signOut"];

function exportedActions(source) {
  return source.split(/^export /m).slice(1).filter((part) => !/^(type|interface)\b/.test(part)).map((part) => ({
    name: /^async function (\w+)/.exec(part)?.[1] ?? part.slice(0, 40),
    guarded: /\bawait\s+([^;]*)/.exec(part)?.[1] === "requireOwner()",
  }));
}

test("every private server action checks the owner first", () => {
  const files = readdirSync(SRC, { recursive: true }).filter((file) => /\.tsx?$/.test(file))
    .map((file) => readFileSync(path.join(SRC, file), "utf8")).filter((source) => /^\s*["']use server["']/m.test(source));
  const actions = files.flatMap(exportedActions);
  assert.ok(actions.length >= 37, `found ${actions.length} actions`);
  assert.deepEqual(actions.filter(({ guarded }) => !guarded).map(({ name }) => name).sort(), PUBLIC_ACTIONS);
});

test("the check notices an action that reads before it asks", () => {
  assert.equal(exportedActions("export async function bad() {\n  await read();\n  await requireOwner();\n}")[0].guarded, false);
  assert.equal(exportedActions("export async function none() {\n  return 1;\n}")[0].guarded, false);
});
