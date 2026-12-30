// Stand-in for the four market price services in the browser run of issue-272-market-strip.spec.mjs. playwright.config.mjs
// loads it into the app's server with --import. The real services are never called: these hosts are always answered here.
// The spec writes {"id": "...", "answers": {"<host>": "<body>" | "hang"}} to FAYLO_BROWSER_MARKET_FILE. A host without an
// answer gets a 503. "hang" never answers, so the app's own time limit ends the wait.
import { readFileSync } from "node:fs";

const file = process.env.FAYLO_BROWSER_MARKET_FILE;
if (file) {
  // The app keeps outside services off while this is "disabled" (run.mjs). Only a process with this stand-in turns them on.
  delete process.env.FAYLO_FX_PROVIDER_REFRESH;
  const HOSTS = new Set(["api.frankfurter.dev", "public.bitbank.cc", "api.coinbase.com", "developer.am.mufg.jp"]);
  const scenario = () => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return { id: "none", answers: {} };
    }
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!HOSTS.has(url.hostname)) return realFetch(input, init);
    const answer = scenario().answers[url.hostname];
    if (answer === undefined) return new Response("unavailable", { status: 503 });
    if (answer !== "hang") return new Response(answer, { status: 200, headers: { "content-type": "application/json" } });
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    return new Promise((_resolve, reject) => {
      if (signal?.aborted) reject(signal.reason);
      else signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  };
  // The app's in-memory cache, emptied when the spec moves to the next scenario.
  globalThis.__fayloMarketCache = new class extends Map {
    #id = null;
    get(key) {
      const { id } = scenario();
      if (id !== this.#id) {
        this.clear();
        this.#id = id;
      }
      return super.get(key);
    }
  }();
}
