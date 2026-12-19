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
    let failQuery = requestUrl.pathname === "/rest/v1/rpc/list_transactions" && !failMissingFilter;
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
  });
});

server.listen(Number(proxyUrl.port), proxyUrl.hostname);
