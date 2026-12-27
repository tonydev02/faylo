import assert from "node:assert/strict";
import test from "node:test";
import { SIDEBAR_COOKIE, sidebarCookieString, sidebarExpandedFromCookie } from "../src/components/shell/sidebar-preference.ts";

// #162: the sidebar choice is one cookie. Only an explicit "collapsed" closes the rail; anything else (no cookie, a
// stale or forged value) renders the expanded rail, which is the default (owner decision 2026-12-24).
test("only the collapsed value closes the sidebar", () => {
  assert.equal(SIDEBAR_COOKIE, "faylo-sidebar");
  assert.equal(sidebarExpandedFromCookie("expanded"), true);
  assert.equal(sidebarExpandedFromCookie("collapsed"), false);
  assert.equal(sidebarExpandedFromCookie(undefined), true);
  assert.equal(sidebarExpandedFromCookie(""), true);
  assert.equal(sidebarExpandedFromCookie("COLLAPSED"), true);
});

test("the cookie written on toggle is readable, long-lived and site-wide", () => {
  assert.equal(sidebarCookieString(true), "faylo-sidebar=expanded; Path=/; Max-Age=31536000; SameSite=Lax");
  assert.equal(sidebarCookieString(false), "faylo-sidebar=collapsed; Path=/; Max-Age=31536000; SameSite=Lax");
});
