// Renders the app icons (#167) from the approved forest tile: a #174A39 square with the #80C7A2 F-vein mark at 270/512.
// The mark path is read from the brand component, so the path is written in one place only. Rendering uses Playwright's
// Chromium with file:// pages only (every other request is refused). Outputs are committed; run with `npm run icons`.
//   src/app/apple-icon.png          180px, apple-touch-icon
//   public/icons/icon-192.png       192px, manifest "any"
//   public/icons/icon-512.png       512px, manifest "any"
//   public/icons/icon-maskable-512.png  512px, manifest "maskable" (mark inside the 80% safe circle: 191px of 204.8px)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const brand = readFileSync(path.join(root, "src/components/shell/brand-mark.tsx"), "utf8");
const paths = [...brand.matchAll(/\bd="([^"]+)"/g)].map((match) => match[1]);
if (paths.length !== 1) throw new Error(`expected one mark path in brand-mark.tsx, found ${paths.length}`);
const markPath = paths[0];

const outputs = [
  { file: "src/app/apple-icon.png", size: 180 },
  { file: "public/icons/icon-192.png", size: 192 },
  { file: "public/icons/icon-512.png", size: 512 },
  { file: "public/icons/icon-maskable-512.png", size: 512 },
];

function tileSvg(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">`
    + `<rect width="512" height="512" fill="#174a39"/>`
    + `<path transform="translate(76 76) scale(15)" fill="#80c7a2" fill-rule="evenodd" d="${markPath}"/>`
    + `</svg>`;
}

const workdir = mkdtempSync(path.join(tmpdir(), "faylo-icons-"));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ deviceScaleFactor: 1, serviceWorkers: "block" });
  // file:// only: anything else is refused, so the render cannot fetch over the network.
  await context.route((url) => url.protocol !== "file:", (route) => route.abort());
  const page = await context.newPage();
  for (const { file, size } of outputs) {
    const svgPath = path.join(workdir, `icon-${size}-${path.basename(file)}.svg`);
    writeFileSync(svgPath, tileSvg(size));
    await page.setViewportSize({ width: size, height: size });
    await page.goto(pathToFileURL(svgPath).href);
    await page.screenshot({ path: path.join(root, file), clip: { x: 0, y: 0, width: size, height: size }, type: "png" });
    console.log(`${file} ${size}x${size}`);
  }
} finally {
  await browser.close();
  rmSync(workdir, { recursive: true, force: true });
}
