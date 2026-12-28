import assert from "node:assert/strict";
import test from "node:test";
import { contentSecurityPolicy, securityHeaders } from "../src/lib/security/headers.ts";

const directives = (policy) => Object.fromEntries(policy.split("; ").map((part) => {
  const [name, ...values] = part.split(" ");
  return [name, values];
}));

test("the production policy allows no inline script, no eval, no framing and no foreign connection", () => {
  const policy = directives(contentSecurityPolicy({ nonce: "abc", supabaseOrigin: "https://project.example", development: false }));
  assert.deepEqual(policy["script-src"], ["'self'", "'nonce-abc'", "'strict-dynamic'"]);
  assert.deepEqual(policy["connect-src"], ["'self'"]);
  assert.deepEqual(policy["form-action"], ["'self'", "https://project.example", "https://accounts.google.com"]);
  assert.deepEqual(policy["style-src"], ["'self'", "'unsafe-inline'"]);
  for (const name of ["object-src", "base-uri", "frame-src", "frame-ancestors"]) assert.deepEqual(policy[name], ["'none'"], name);
  assert.ok("upgrade-insecure-requests" in policy);
});

test("only development allows eval, and it does not upgrade http", () => {
  const policy = directives(contentSecurityPolicy({ nonce: "abc", supabaseOrigin: null, development: true }));
  assert.ok(policy["script-src"].includes("'unsafe-eval'"));
  assert.equal("upgrade-insecure-requests" in policy, false);
  assert.deepEqual(policy["form-action"], ["'self'", "https://accounts.google.com"]);
});

test("the fixed headers; HTTPS is pinned in production only", () => {
  const production = Object.fromEntries(securityHeaders(true).map(({ key, value }) => [key, value]));
  assert.equal(production["Strict-Transport-Security"], "max-age=63072000");
  assert.equal(production["X-Content-Type-Options"], "nosniff");
  assert.equal(production["X-Frame-Options"], "DENY");
  assert.equal(production["Referrer-Policy"], "same-origin");
  assert.match(production["X-Robots-Tag"], /noindex/);
  assert.equal(securityHeaders(false).some(({ key }) => key === "Strict-Transport-Security"), false);
});
