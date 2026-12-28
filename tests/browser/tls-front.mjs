// HTTPS in front of a local http server, for the production browser run only (#253). A production build refuses plain http
// and marks its cookies Secure; that stays so, and this test helper gives it HTTPS instead. Loopback only.
// The certificate is made for one run in a temporary folder and deleted with it. Nothing in src/ knows this file.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";

const LOOPBACK_HOSTS = ["127.0.0.1", "localhost"];

export function createCertificate() {
  const directory = mkdtempSync(path.join(tmpdir(), "faylo-test-tls-"));
  const remove = () => rmSync(directory, { recursive: true, force: true });
  const keyPath = path.join(directory, "key.pem");
  const certPath = path.join(directory, "cert.pem");
  const result = spawnSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
    "-subj", "/CN=Faylo local test", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", keyPath, "-out", certPath,
  ], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    remove();
    throw new Error(`openssl could not make the test certificate: ${result.error?.message ?? result.stderr}`);
  }
  return { key: readFileSync(keyPath), cert: readFileSync(certPath), certPath, remove };
}

export async function startTlsFront({ port, target, certificate }) {
  const url = new URL(target);
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.includes(url.hostname)) throw new Error("The TLS front needs a loopback http target.");
  const server = https.createServer({ key: certificate.key, cert: certificate.cert }, (request, response) => {
    const upstream = http.request({
      host: url.hostname,
      port: url.port,
      method: request.method,
      path: request.url,
      // The Host header stays the browser's: Next compares it with Origin.
      headers: { ...request.headers, "x-forwarded-proto": "https" },
    }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.on("error", () => response.destroy());
      answer.pipe(response);
    });
    upstream.on("error", () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502).end();
    });
    response.on("close", () => { if (!response.writableFinished) upstream.destroy(); });
    request.pipe(upstream);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
