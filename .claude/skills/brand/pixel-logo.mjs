// Preview every grid in grids.mjs: SVG + 16/32/48/64 px PNG per variant and
// a composite.png of all of them side by side on paper, to judge with the
// Read tool. No dependencies.
//
//   node .claude/skills/brand/pixel-logo.mjs <outDir> [compositeScale]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { variants, PAPER } from "./grids.mjs";
import { toSvg, png, cellsOf } from "./lib.mjs";

const outDir = process.argv[2];
if (!outDir) {
  console.error("usage: node pixel-logo.mjs <outDir> [compositeScale]");
  process.exit(1);
}
const compositeScale = Number(process.argv[3] ?? 16);
mkdirSync(outDir, { recursive: true });

function composite(list, scale, bg) {
  const gap = 4;
  const w = list.reduce((s, v) => s + v.rows[0].length, 0) + gap * (list.length + 1);
  const h = list[0].rows.length + gap * 2;
  const cells = Array.from({ length: h }, () => Array(w).fill("."));
  const colors = {};
  let ox = gap;
  list.forEach((v, i) => {
    for (const [k, c] of Object.entries(v.colors)) colors[`${i}${k}`] = c;
    v.rows.forEach((row, y) =>
      [...row].forEach((ch, x) => {
        if (ch !== ".") cells[y + gap][ox + x] = `${i}${ch}`;
      }),
    );
    ox += v.rows[0].length + gap;
  });
  return png(cells, colors, scale, { bg });
}

for (const v of variants) {
  writeFileSync(join(outDir, `${v.name}.svg`), toSvg(v));
  for (const px of [16, 32, 48, 64]) {
    writeFileSync(join(outDir, `${v.name}-${px}.png`), png(cellsOf(v), v.colors, px / 16));
  }
}
writeFileSync(join(outDir, "composite.png"), composite(variants, compositeScale, PAPER));
console.log(`wrote ${variants.length} variants to ${outDir}`);
