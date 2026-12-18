// Does the page change size while it loads? Samples the drawn page (the
// preview, then the full image) every animation frame across a page turn or a
// version switch, and prints ok/FAIL. Needs the harness with raster scans:
//   FAKE_SCAN=1 FAKE_SCAN_DELAY_MS=600 storybook dev ... --port 61178
// From apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/image-size-check.mjs [story] [key] [width] [height]
// Defaults: lightbox--set-with-landscape-page ArrowRight 1440 900.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/package.json");
const { chromium } = require("playwright");

const [story = "lightbox--set-with-landscape-page", key = "ArrowRight", w = "1440", h = "900"] =
  process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
await page.goto(`http://localhost:61178/iframe.html?id=${story}&viewMode=story`);
await page.waitForTimeout(6000);
// The full-size copy is slow from here on, as on a page not seen before.
await page.route(/variant=(display|cleaned)/, async (r) => {
  await new Promise((ok) => setTimeout(ok, 700));
  await r.continue();
});
await page.evaluate(() => {
  window.__sizes = [];
  const tick = () => {
    const img = [...document.querySelectorAll("img")].find(
      (i) => i.style.objectFit === "contain" && i.closest("[style*='height: 100%']"),
    );
    if (img) {
      const root = img.parentElement;
      const shown =
        getComputedStyle(img).visibility === "visible" && img.complete && img.naturalWidth > 0;
      const bg = root.style.background.match(/url\("([^"]+)"\)/)?.[1];
      window.__sizes.push({ shown, w: img.getBoundingClientRect().width, bg, box: root.getBoundingClientRect() });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
await page.keyboard.press(key);
await page.waitForTimeout(4000);
const sizes = await page.evaluate(async () => {
  // The preview's drawn width: `contain` in the box, from its own shape.
  const ratioOf = (src) =>
    new Promise((ok) => {
      const i = new Image();
      i.onload = () => ok(i.naturalWidth / i.naturalHeight);
      i.src = src;
    });
  const out = [];
  for (const s of window.__sizes) {
    if (s.shown) out.push(Math.round(s.w));
    else if (s.bg) {
      const r = await ratioOf(s.bg);
      out.push(Math.round(Math.min(s.box.width, s.box.height * r)));
    }
  }
  return out;
});
await browser.close();
// From the first preview frame of the new page to the end.
const after = sizes.slice(sizes.findIndex((_, i) => i > 0 && sizes[i] !== sizes[0]));
const widths = [...new Set(after)];
// 2 %: the harness's preview (an SVG) is a little off the scan's shape; a real
// preview is the same image made smaller. The bug this guards was 7 %.
const spread = (Math.max(...widths) - Math.min(...widths)) / Math.max(...widths);
if (spread <= 0.02) console.log(`ok page keeps its width (${widths.join(" -> ")} px) while it loads`);
else {
  console.log(`FAIL page width changes while it loads: ${widths.join(" -> ")} px`);
  process.exitCode = 1;
}
