// Screenshot a local HTML file at retina scale, to judge pixel art and type
// pairings by eye with the Read tool. Uses the Playwright that apps/web
// already installs, from any cwd.
//
//   node .claude/skills/brand/shot-html.mjs <file.html> <out.png> [width] [scale]
//
// Waits for web fonts (Google Fonts links work) before shooting the full page.
import { createRequire } from "node:module";
import { markNotSheet } from "../../hooks/mark-image.mjs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [, , file, out, width = "1000", scale = "2"] = process.argv;
if (!file || !out) {
  console.error("usage: node shot-html.mjs <file.html> <out.png> [width] [scale]");
  process.exit(1);
}
const require = createRequire(resolve(import.meta.dirname, "../../../apps/web/package.json"));
const { chromium } = require("playwright");

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: Number(width), height: 800 },
  deviceScaleFactor: Number(scale),
});
await page.goto(pathToFileURL(resolve(file)).href);
await page.waitForFunction(() => document.fonts.status === "loaded");
await page.waitForTimeout(300);
await page.screenshot({ path: resolve(out), fullPage: true });
markNotSheet(resolve(out), "rendered HTML file");
await browser.close();
console.log(`shot ${out}`);
