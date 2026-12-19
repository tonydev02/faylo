import assert from "node:assert/strict";
import test from "node:test";
import { parseAllowedDevOrigins } from "../src/lib/dev-origins.ts";

test("an unset or blank variable yields no allowedDevOrigins, leaving Next's default in place", () => {
  assert.equal(parseAllowedDevOrigins(undefined), undefined);
  assert.equal(parseAllowedDevOrigins(""), undefined);
  assert.equal(parseAllowedDevOrigins("   "), undefined);
  assert.equal(parseAllowedDevOrigins(" , ,, "), undefined);
});

test("a single bare hostname is accepted", () => {
  assert.deepEqual(parseAllowedDevOrigins("127.0.0.1"), ["127.0.0.1"]);
  assert.deepEqual(parseAllowedDevOrigins("your-machine.your-tailnet.ts.net"), ["your-machine.your-tailnet.ts.net"]);
});

test("comma-separated entries are trimmed and empty entries dropped", () => {
  assert.deepEqual(parseAllowedDevOrigins(" 127.0.0.1 , *.example.ts.net ,, "), ["127.0.0.1", "*.example.ts.net"]);
});

test("single-label and multi-label wildcards are accepted, and ** is accepted only as the first label", () => {
  assert.deepEqual(parseAllowedDevOrigins("*.your-tailnet.ts.net"), ["*.your-tailnet.ts.net"]);
  assert.deepEqual(parseAllowedDevOrigins("**.your-tailnet.ts.net"), ["**.your-tailnet.ts.net"]);
  assert.throws(() => parseAllowedDevOrigins("team.**.ts.net"), /FAYLO_ALLOWED_DEV_ORIGINS/);
});

test("partial wildcards inside a label are rejected, as Next does not support them", () => {
  assert.throws(() => parseAllowedDevOrigins("team-*.ts.net"), /FAYLO_ALLOWED_DEV_ORIGINS/);
  assert.throws(() => parseAllowedDevOrigins("*a.ts.net"), /FAYLO_ALLOWED_DEV_ORIGINS/);
});

test("hostnames are lowercased so they match browser Origin headers", () => {
  assert.deepEqual(parseAllowedDevOrigins("Your-Machine.Example.NET"), ["your-machine.example.net"]);
});

test("entries with a scheme, port, path, query, or whitespace fail fast and name the variable", () => {
  for (const bad of [
    "https://your-machine.example.net",
    "http://127.0.0.1",
    "your-machine.example.net:3200",
    "127.0.0.1:3000",
    "your-machine.example.net/dashboard",
    "your-machine.example.net?x=1",
    "your-machine.example.net#frag",
    "user@your-machine.example.net",
    "your machine.example.net",
    "127.0.0.1,https://evil.example",
    "[::1]",
    ".example.net",
    "example.net.",
  ]) {
    assert.throws(
      () => parseAllowedDevOrigins(bad),
      (error) => error instanceof Error && error.message.includes("FAYLO_ALLOWED_DEV_ORIGINS"),
      `expected rejection for ${JSON.stringify(bad)}`,
    );
  }
});

test("one bad entry rejects the whole list rather than silently dropping it", () => {
  assert.throws(() => parseAllowedDevOrigins("127.0.0.1,https://your-machine.example.net"), /FAYLO_ALLOWED_DEV_ORIGINS/);
});
