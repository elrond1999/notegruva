// Draws the iOS splash images: the pixel note centered on paper, one PNG per
// screen in apps/web/src/lib/splash-screens.ts. layout.tsx links them from
// the same list. Run from the repo root after changing the list or the logo,
// then bump SPLASH_VERSION in that file:
//
//   node .claude/skills/brand/build-splash.mjs [variant]   (default: a-slim)
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { variants, PAPER } from "./grids.mjs";
import { png, cellsOf } from "./lib.mjs";
// Node strips the types, so the list has one source for app and script.
import { SPLASH_SCREENS, splashFileName } from "../../../apps/web/src/lib/splash-screens.ts";

// The note is about this share of the screen width (like the vaerhona logo).
const LOGO_WIDTH_SHARE = 0.3;

const name = process.argv[2] ?? "a-slim";
const v = variants.find((x) => x.name === name);
if (!v) {
  console.error(`unknown variant ${name}; have ${variants.map((x) => x.name).join(", ")}`);
  process.exit(1);
}
const out = resolve(import.meta.dirname, "../../../apps/web/public/splash");
mkdirSync(out, { recursive: true });
const cells = cellsOf(v);

for (const screen of SPLASH_SCREENS) {
  const width = screen.width * screen.ratio;
  const height = screen.height * screen.ratio;
  // Whole pixels per grid cell, so the pixel art stays crisp.
  const scale = Math.floor((width * LOGO_WIDTH_SHARE) / cells[0].length);
  const file = resolve(out, splashFileName(screen));
  writeFileSync(file, png(cells, v.colors, scale, { bg: PAPER, width, height }));
  console.log(file);
}
