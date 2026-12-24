// #162: the sidebar's expanded choice is one cookie. The root layout reads it on the server, so the first paint
// already has the right rail width, and the client writes it when the toggle changes. No new dependency.
export const SIDEBAR_COOKIE = "faylo-sidebar";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

// Only an explicit "collapsed" closes the rail. No cookie, or any other value, means expanded (the default).
export function sidebarExpandedFromCookie(value: string | undefined): boolean {
  return value !== "collapsed";
}

export function sidebarCookieString(expanded: boolean): string {
  return `${SIDEBAR_COOKIE}=${expanded ? "expanded" : "collapsed"}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
}
