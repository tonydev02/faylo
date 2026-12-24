import assert from "node:assert/strict";
import test from "node:test";
import { SIDEBAR_COOKIE, sidebarCookieString, sidebarExpandedFromCookie } from "../src/components/shell/sidebar-preference.ts";

// #162: the sidebar choice is one cookie. Only an explicit "expanded" opens the rail; anything else (no cookie, a
// stale or forged value) renders the collapsed rail, which is the default.
test("only the expanded value opens the sidebar", () => {
  assert.equal(SIDEBAR_COOKIE, "faylo-sidebar");
  assert.equal(sidebarExpandedFromCookie("expanded"), true);
  assert.equal(sidebarExpandedFromCookie("collapsed"), false);
  assert.equal(sidebarExpandedFromCookie(undefined), false);
  assert.equal(sidebarExpandedFromCookie(""), false);
  assert.equal(sidebarExpandedFromCookie("EXPANDED"), false);
});

test("the cookie written on toggle is readable, long-lived and site-wide", () => {
  assert.equal(sidebarCookieString(true), "faylo-sidebar=expanded; Path=/; Max-Age=31536000; SameSite=Lax");
  assert.equal(sidebarCookieString(false), "faylo-sidebar=collapsed; Path=/; Max-Age=31536000; SameSite=Lax");
});
