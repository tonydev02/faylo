import assert from "node:assert/strict";
import test from "node:test";
import { checkExposedSchemas, checkSignUps, checkStrangerRefused } from "../scripts/release/hosted.mjs";

process.env.RELEASE_RETRY_MS = "0";
const target = { url: "https://project.example.invalid", key: "sb_publishable_synthetic" };
const answer = (status, body) => async () => ({ status, json: async () => body });

test("sign-ups must be off and Google on (#248)", async () => {
  await assert.doesNotReject(checkSignUps(target, answer(200, { disable_signup: true, external: { google: true, anonymous_users: false, email: false, phone: false } })));
  await assert.rejects(checkSignUps(target, answer(200, { disable_signup: false, external: { google: true } })), /Sign-ups are open/);
  await assert.rejects(checkSignUps(target, answer(200, {})), /Sign-ups are open/);
  await assert.rejects(checkSignUps(target, answer(200, { disable_signup: true, external: { google: true, anonymous_users: true } })), /Anonymous/);
  await assert.rejects(checkSignUps(target, answer(200, { disable_signup: true, external: {} })), /Google sign-in is off/);
  const external = { google: true, anonymous_users: false, email: false, phone: false };
  for (const name of ["email", "phone", "github"]) {
    await assert.rejects(checkSignUps(target, answer(200, { disable_signup: true, external: { ...external, [name]: true } })), /Other ways to sign in/, name);
  }
  await assert.rejects(checkSignUps(target, answer(200, { disable_signup: true, saml_enabled: true, external })), /Other ways to sign in/);
  // An answer that does not name Email or Phone proves nothing about them.
  await assert.rejects(checkSignUps(target, answer(200, { disable_signup: true, external: { google: true } })), /list of ways to sign in could not be read/);
});

test("only the public schema may be exposed (#248)", async () => {
  const refused = (texts) => answer(406, { code: "PGRST106", ...texts });
  await assert.doesNotReject(checkExposedSchemas(target, refused({ message: "The schema must be one of the following: public" })));
  await assert.doesNotReject(checkExposedSchemas(target, refused({ message: "Invalid schema: private", hint: "Only the following schemas are exposed: public" })));
  await assert.rejects(checkExposedSchemas(target, refused({ message: "The schema must be one of the following: public, graphql_public" })), /more than the public schema/);
  await assert.rejects(checkExposedSchemas(target, answer(200, [])), /more than the public schema/);
  await assert.rejects(checkExposedSchemas(target, refused({ message: "Other words" })), /could not be read/);
});

test("a stranger must be refused by the database, not only see nothing (#248)", async () => {
  await assert.doesNotReject(checkStrangerRefused(target, answer(401, { code: "42501" })));
  await assert.rejects(checkStrangerRefused(target, answer(200, [])), /stranger/);
  await assert.rejects(checkStrangerRefused(target, answer(401, { message: "Invalid API key" })), /publishable key/);
});

test("an unreachable project gives a message without its address (#248)", async () => {
  await assert.rejects(checkSignUps(target, async () => { throw new Error("getaddrinfo project.example.invalid"); }), (error) => {
    assert.match(error.message, /did not answer/);
    assert.doesNotMatch(error.message, /example/);
    return true;
  });
});
