import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// #167: the approved logo. The mark's path lives in one brand component; the app icons are generated PNGs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MARK_PATH = "M21 3H17A14 14 0 0 0 3 17V21H7A14 14 0 0 0 21 7ZM9 7.5H16.5V10H11.5V12H14.5V14.5H11.5V17H9Z";
const OLD_MARK_FRAGMENT = "M5.5 14.2c0-4.4 3.1-7.3 8.8-9.4";

function sourceFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(tsx?|mjs|css|svg|md)$/.test(name) ? [full] : [];
  });
}

// PNG header: 8-byte signature, then IHDR with big-endian width and height at bytes 16..23.
function pngSize(file) {
  const bytes = readFileSync(path.join(root, file));
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("the mark path is drawn by exactly one component and the old mark is gone", () => {
  const files = sourceFiles(path.join(root, "src"));
  const withMark = files.filter((file) => readFileSync(file, "utf8").includes(MARK_PATH));
  assert.deepEqual(withMark.map((file) => path.relative(root, file)), ["src/components/shell/brand-mark.tsx"]);
  for (const file of files) {
    assert.ok(!readFileSync(file, "utf8").includes(OLD_MARK_FRAGMENT), `old mark still drawn in ${path.relative(root, file)}`);
  }
});

test("the manifest names the app and points at the approved icons with the design colours", async () => {
  const { default: buildManifest } = await import("../src/app/manifest.ts");
  const manifest = buildManifest();
  assert.equal(manifest.name, "Faylo");
  assert.equal(manifest.short_name, "Faylo");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.background_color, "#0b0b0c");
  assert.equal(manifest.theme_color, "#0f0f10");
  const icons = manifest.icons;
  assert.deepEqual(icons.map((icon) => icon.src), [
    "/icons/icon-192.png",
    "/icons/icon-512.png",
    "/icons/icon-maskable-512.png",
  ]);
  assert.deepEqual(icons.map((icon) => icon.sizes), ["192x192", "512x512", "512x512"]);
  assert.ok(icons.every((icon) => icon.type === "image/png"));
  assert.equal(icons[2].purpose, "maskable");
});

test("the generated icon PNGs have their approved sizes", () => {
  assert.deepEqual(pngSize("public/icons/icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(pngSize("public/icons/icon-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngSize("public/icons/icon-maskable-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngSize("src/app/apple-icon.png"), { width: 180, height: 180 });
});

test("the browser-tab icon is the plain leaf and the old tile favicon is gone", () => {
  const svg = readFileSync(path.join(root, "src/app/icon.svg"), "utf8");
  assert.ok(svg.includes("M21 3H18A15 15 0 0 0 3 18V21H6A15 15 0 0 0 21 6Z"), "plain leaf path missing");
  assert.ok(svg.includes("svg{color:#174a39}"), "forest default for light tabs missing");
  assert.ok(svg.includes("@media (prefers-color-scheme:dark){svg{color:#80c7a2}}"), "mint dark-tab rule missing");
  assert.ok(!svg.includes("rx=\"20\""), "old rounded tile still present");
});

// The proxy only refreshes the Supabase session cookie and never redirects or blocks, so the public icon and manifest
// routes answer without a session. Icon files are excluded from the proxy by its matcher.
test("the proxy matcher skips the icon files and the proxy never redirects", () => {
  const source = readFileSync(path.join(root, "src/proxy.ts"), "utf8");
  const literal = source.match(/matcher:\s*\["(.+)"\]/)?.[1];
  assert.ok(literal, "proxy matcher not found");
  const matcher = new RegExp(`^${literal.replace(/\\\\/g, "\\")}$`);
  for (const file of ["/icon.svg", "/apple-icon.png", "/icons/icon-192.png", "/icons/icon-maskable-512.png"]) {
    assert.equal(matcher.test(file), false, `${file} must bypass the proxy`);
  }
  assert.equal(matcher.test("/login"), true, "pages still pass through the proxy");
  assert.ok(!source.includes("redirect("), "the proxy must not redirect");
});
