import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("the data API exposes only the public schema (#246)", () => {
  const schemas = /^schemas = (\[.*\])$/m.exec(read("supabase/config.toml"));
  assert.ok(schemas, "supabase/config.toml lists the exposed schemas");
  assert.deepEqual(JSON.parse(schemas[1]), ["public"]);
});
