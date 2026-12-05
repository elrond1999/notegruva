// Build the shipped icon set for one variant and copy it into both apps.
//
//   node .claude/skills/brand/build-icons.mjs [variant]   (default: a-slim)
//
// Writes:
//   apps/web/src/app/icon.svg, favicon.ico, apple-icon.png   (Next.js file conventions)
//   apps/marketing/public/icon.svg, favicon.ico, apple-touch-icon.png, logo-512.png
// and prints the inline <path d> so logo-mark.tsx, index.astro, 404.astro and
// offline.html can be checked against it. Run from the repo root.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { variants, INK, PAPER } from "./grids.mjs";
import { toSvg, png, ico, cellsOf, pathData } from "./lib.mjs";

const name = process.argv[2] ?? "a-slim";
const v = variants.find((x) => x.name === name);
if (!v) {
  console.error(`unknown variant ${name}; have ${variants.map((x) => x.name).join(", ")}`);
  process.exit(1);
}
const root = resolve(import.meta.dirname, "../../..");
const web = resolve(root, "apps/web/src/app");
const www = resolve(root, "apps/marketing/public");
const cells = cellsOf(v);

// Ink in light tabs, paper in dark tabs. The .ico fallback (Safari) has no
// media query, so it stays ink; see SKILL.md for the trade-off.
const svg = toSvg(v, { fill: INK, darkFill: PAPER });
const favicon = ico([16, 32].map((size) => ({ size, data: png(cells, v.colors, size / 16) })));
// iOS fills transparent areas with black, so the touch icon sits on paper:
// 180 = 9 * 16 + 2 * 18 padding; 512 = 28 * 16 + 2 * 32 padding.
const touch = png(cells, v.colors, 9, { bg: PAPER, pad: 18 });
const big = png(cells, v.colors, 28, { bg: PAPER, pad: 32 });

writeFileSync(resolve(web, "icon.svg"), svg);
writeFileSync(resolve(web, "favicon.ico"), favicon);
writeFileSync(resolve(web, "apple-icon.png"), touch);
writeFileSync(resolve(www, "icon.svg"), svg);
writeFileSync(resolve(www, "favicon.ico"), favicon);
writeFileSync(resolve(www, "apple-touch-icon.png"), touch);
writeFileSync(resolve(www, "logo-512.png"), big);

console.log(`built ${name}: web icon.svg/favicon.ico/apple-icon.png, marketing icon.svg/favicon.ico/apple-touch-icon.png/logo-512.png`);
console.log(`inline path d="${pathData(v)}"`);
