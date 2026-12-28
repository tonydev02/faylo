import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import test from "node:test";
import { createCertificate, startTlsFront } from "./browser/tls-front.mjs";

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function send(port, { ca, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request({ host: "127.0.0.1", port, path: "/a?b=1", method: body ? "POST" : "GET", ca, headers }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

test("the front passes a request and its answer on unchanged, over TLS (#253)", async (t) => {
  const seen = [];
  const target = await listen((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, host: request.headers.host, proto: request.headers["x-forwarded-proto"], body });
      response.writeHead(201, { "set-cookie": ["a=1; Secure", "b=2; Secure"], "content-security-policy": "default-src 'self'" });
      response.write("first ");
      response.end("second");
    });
  });
  const certificate = createCertificate();
  const front = await startTlsFront({ port: 0, target: `http://127.0.0.1:${target.address().port}`, certificate });
  t.after(async () => { await front.close(); certificate.remove(); target.close(); });

  const answer = await send(front.port, { ca: certificate.cert, body: "hello" });
  assert.equal(answer.status, 201);
  assert.equal(answer.text, "first second");
  assert.deepEqual(answer.headers["set-cookie"], ["a=1; Secure", "b=2; Secure"]);
  assert.equal(answer.headers["content-security-policy"], "default-src 'self'");
  // Next compares the Host header with the browser's Origin before it runs a server action.
  assert.deepEqual(seen, [{ method: "POST", url: "/a?b=1", host: `127.0.0.1:${front.port}`, proto: "https", body: "hello" }]);

  // Control: a client that does not know the throwaway certificate is refused, so the certificate really is checked.
  await assert.rejects(send(front.port), /self-signed certificate/i);
});

test("a target that is down gives 502", async (t) => {
  const target = await listen(() => {});
  const { port } = target.address();
  await new Promise((resolve) => target.close(resolve));
  const certificate = createCertificate();
  const front = await startTlsFront({ port: 0, target: `http://127.0.0.1:${port}`, certificate });
  t.after(async () => { await front.close(); certificate.remove(); });
  assert.equal((await send(front.port, { ca: certificate.cert })).status, 502);
});

test("the front accepts a loopback target only, and its key is deleted", async () => {
  const certificate = createCertificate();
  await assert.rejects(startTlsFront({ port: 0, target: "http://192.0.2.1:80", certificate }), /loopback/);
  assert.equal(existsSync(certificate.certPath), true);
  certificate.remove();
  assert.equal(existsSync(path.dirname(certificate.certPath)), false);
});

test("the app knows nothing about the test's TLS front, so no deployment can switch it on (#253)", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const files = ["next.config.ts", ...readdirSync(path.join(root, "src"), { recursive: true }).map((name) => path.join("src", name))]
    .filter((name) => /\.(?:ts|tsx|mjs|js)$/.test(name));
  assert.ok(files.length > 100, "the app's files are read");
  const found = files.filter((name) => /tls-front|production-app|FAYLO_BROWSER_PRODUCTION|NODE_TLS_REJECT_UNAUTHORIZED|NODE_EXTRA_CA_CERTS/.test(readFileSync(path.join(root, name), "utf8")));
  assert.deepEqual(found, []);
});
