import http from "node:http";
import https from "node:https";

const localUrl = new URL(process.env.LOCAL_SUPABASE_URL ?? "");
const proxyUrl = new URL(process.env.FAYLO_BROWSER_PROXY_URL ?? "");
const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
if (!loopbackHosts.has(localUrl.hostname) || !loopbackHosts.has(proxyUrl.hostname) || proxyUrl.protocol !== "http:") {
  throw new Error("The transaction error proxy accepts loopback URLs only.");
}

const transport = localUrl.protocol === "https:" ? https : http;
const failMissingFilter = process.env.FAYLO_BROWSER_MISSING_FILTER_ERROR === "1";
// Paths that fail with a 503 until a spec changes the list (POST /__control with {"fail": [...]}). Used by the
// Settings failure spec (#164) to make the reporting period reads or the save unavailable on demand.
const runtimeFailures = new Set();
// Fixed JSON answers per path (POST /__control with {"respond": {"/rest/v1/...": value}}; #206). Each control call sets them; none by default.
const runtimeResponses = new Map();
// Milliseconds to hold each /rest/v1/ request before it is forwarded (POST /__control with {"delay": ms}; #195 F holds the
// data so a route's loading screen is on screen long enough to read). 0 means no delay.
let restDelayMs = 0;
// Every list_transactions call fails by default (503 after 5 s). POST /__control {"listTransactions": "ok"} lets it through
// again, so a spec can test that Try again recovers (#195 G). Each control call sets it: the default is "fail".
let listTransactionsOk = false;
const server = http.createServer((request, response) => {
  const requestUrl = new URL(request.url ?? "/", localUrl);
  if (requestUrl.pathname === "/health") {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("ok");
    return;
  }

  const chunks = [];
  request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
  request.on("end", () => {
    const requestBody = Buffer.concat(chunks);
    if (restDelayMs > 0 && requestUrl.pathname.startsWith("/rest/v1/") && requestUrl.pathname !== "/__control") {
      setTimeout(() => forwardRequest(requestBody), restDelayMs);
      return;
    }
    forwardRequest(requestBody);
  });
  function forwardRequest(requestBody) {
    if (requestUrl.pathname === "/__control") {
      try {
        const { fail = [], delay = 0, listTransactions = "fail", respond = {} } = JSON.parse(requestBody.toString("utf8") || "{}");
        if (!Array.isArray(fail) || !fail.every((item) => typeof item === "string" && item.startsWith("/rest/v1/"))) throw new Error("bad");
        if (!Number.isInteger(delay) || delay < 0 || delay > 10_000) throw new Error("bad");
        if (listTransactions !== "fail" && listTransactions !== "ok") throw new Error("bad");
        if (respond === null || typeof respond !== "object" || Array.isArray(respond) || !Object.keys(respond).every((item) => item.startsWith("/rest/v1/"))) throw new Error("bad");
        runtimeFailures.clear();
        for (const item of fail) runtimeFailures.add(item);
        runtimeResponses.clear();
        for (const [item, value] of Object.entries(respond)) runtimeResponses.set(item, value);
        restDelayMs = delay;
        listTransactionsOk = listTransactions === "ok";
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ fail: [...runtimeFailures], delay: restDelayMs, listTransactions }));
      } catch {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(JSON.stringify({ message: "Expected {\"fail\": [\"/rest/v1/...\"]}." }));
      }
      return;
    }
    let failQuery = requestUrl.pathname === "/rest/v1/rpc/list_transactions" && !failMissingFilter && !listTransactionsOk;
    if (runtimeFailures.has(requestUrl.pathname)) {
      const body = JSON.stringify({ code: "PGRST500", message: "Synthetic local browser-test failure.", details: null, hint: null });
      response.writeHead(503, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      response.end(body);
      return;
    }
    if (runtimeResponses.has(requestUrl.pathname)) {
      const body = JSON.stringify(runtimeResponses.get(requestUrl.pathname));
      response.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
      response.end(body);
      return;
    }
    if (failMissingFilter && requestUrl.pathname === "/rest/v1/rpc/list_transactions") {
      try {
        const params = JSON.parse(requestBody.toString("utf8"));
        failQuery = params.p_missing_jpy_conversion === true && params.p_search === "Issue 88 synthetic failure query";
      } catch {
        failQuery = false;
      }
    }

    if (failQuery) {
      const body = JSON.stringify({
        code: "PGRST500",
        message: "Synthetic local browser-test failure.",
        details: "The transaction list query was intentionally made unavailable.",
        hint: null,
      });
      setTimeout(() => {
        response.writeHead(503, {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        });
        response.end(body);
      }, 5000);
      return;
    }

    const headers = { ...request.headers, host: localUrl.host, "content-length": requestBody.length };
    delete headers["transfer-encoding"];
    const upstream = transport.request({
      hostname: localUrl.hostname,
      port: localUrl.port || undefined,
      method: request.method,
      path: `${requestUrl.pathname}${requestUrl.search}`,
      headers,
    }, (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    });
    upstream.on("error", (error) => {
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      response.writeHead(502, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Local Supabase proxy request failed." }));
    });
    upstream.end(requestBody);
  }
});

server.listen(Number(proxyUrl.port), proxyUrl.hostname);
