import { test } from "node:test";
import assert from "node:assert/strict";
import { isIsolatedConfig, renderIsolatedConfig, ISOLATED_PROJECT_ID, ISOLATED_PORTS } from "./isolated-stack.mjs";

const SOURCE = `project_id = "faylo"

[api]
schemas = ["public", "storage", "graphql_public"]

[local_smtp]
enabled = false
`;

function portsOf(config) {
  return [...config.matchAll(/=\s*(\d+)\s*$/gm)].map((match) => Number(match[1]));
}

test("renders the isolated project id", () => {
  const config = renderIsolatedConfig(SOURCE);
  assert.match(config, /^project_id = "faylo-test"$/m);
  assert.equal(ISOLATED_PROJECT_ID, "faylo-test");
});

test("keeps every section header unique and the original settings intact", () => {
  const config = renderIsolatedConfig(SOURCE);
  const headers = config.match(/^\[[^\]]+\]$/gm);
  assert.equal(new Set(headers).size, headers.length);
  assert.match(config, /schemas = \["public", "storage", "graphql_public"\]/);
  assert.match(config, /enabled = false/);
});

test("remaps every service port into the 56320-56329 range", () => {
  const config = renderIsolatedConfig(SOURCE);
  const ports = portsOf(config);
  assert.ok(ports.length >= 7, `expected at least 7 remapped ports, got ${ports.length}`);
  for (const port of ports) {
    assert.ok(port >= 56320 && port <= 56329, `port ${port} is outside 56320-56329`);
  }
  assert.equal(new Set(ports).size, ports.length, "remapped ports must be unique");
});

test("never uses the default local ports or the browser proxy port", () => {
  const config = renderIsolatedConfig(SOURCE);
  for (const port of portsOf(config)) {
    assert.ok(!(port >= 54320 && port <= 54329), `default port ${port} leaked`);
    assert.notEqual(port, 55321);
    assert.notEqual(port, 8083);
  }
  assert.deepEqual(ISOLATED_PORTS.api, 56321);
});

test("recognises only the rendered isolated project as isolated", () => {
  assert.equal(isIsolatedConfig(renderIsolatedConfig(SOURCE)), true);
  assert.equal(isIsolatedConfig(SOURCE), false);
});
