// Shared top-bar control styles (#173). Plain module, not "use client": the server-rendered AppShell and loading fallbacks
// import these strings, and a client module would export references instead.

// Quiet Add transaction: the page's own add action is the filled one. Mint edge at 0.48 alpha is 3.24:1 against the chrome.
// Explicit rgb alphas, not border-mint/NN: Tailwind's colour-mix computes to lab() in the browser, which is not rgba().
export const ADD_TRANSACTION_CLASS =
  "inline-flex h-11 items-center justify-center gap-2 rounded-[10px] border border-[rgb(128_199_162/0.48)] bg-surface px-3.5 text-[14px] font-semibold text-ink transition-[background-color,border-color,transform] duration-150 hover:border-[rgb(128_199_162/0.65)] hover:bg-raised active:translate-y-px active:border-[rgb(128_199_162/0.48)] active:bg-surface sm:px-4 motion-reduce:transition-none motion-reduce:active:translate-y-0";

// Neutral avatar trigger: the stone edge is 3.93:1 against the chrome; the icon turns ink on hover.
export const AVATAR_BUTTON_CLASS =
  "inline-flex size-11 items-center justify-center rounded-full border border-stone bg-surface text-muted transition-[color,translate] duration-150 hover:text-ink active:translate-y-px motion-reduce:transition-none motion-reduce:active:translate-y-0";

// Header search: 10px radius only; the border colour is unchanged (owner exception, #173).
export const SEARCH_FIELD_RADIUS_CLASS = "rounded-[10px]";
