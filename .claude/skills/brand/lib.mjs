// Shared encoders for the pixel-art logo: SVG, PNG and ICO, with no
// dependencies so they run in a fresh worktree before pnpm install.
import { deflateSync } from "node:zlib";

/** Grid rows ("." transparent) to one <path> per colour, crisp edges. */
export function toSvg(v, { fill, darkFill } = {}) {
  const h = v.rows.length;
  const w = v.rows[0].length;
  const byColor = {};
  v.rows.forEach((row, y) => {
    let x = 0;
    while (x < w) {
      const ch = row[x];
      if (ch === ".") {
        x++;
        continue;
      }
      let x2 = x;
      while (x2 < w && row[x2] === ch) x2++;
      const col = fill ?? v.colors[ch];
      (byColor[col] ??= []).push(`M${x} ${y}h${x2 - x}v1h-${x2 - x}z`);
      x = x2;
    }
  });
  const paths = Object.entries(byColor)
    .map(([c, d]) => `<path fill="${c}" d="${d.join("")}"/>`)
    .join("");
  // A favicon has no page to inherit a colour from, so the dark variant is
  // switched inside the file; browsers that honour SVG favicons apply it.
  const style = darkFill
    ? `<style>@media (prefers-color-scheme: dark){path{fill:${darkFill}}}</style>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges">${style}${paths}</svg>`;
}

/** The merged path data for one colour, for inlining the glyph in markup. */
export function pathData(v) {
  const svg = toSvg(v, { fill: "x" });
  return svg.match(/d="([^"]+)"/)[1];
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

/**
 * Minimal PNG encoder (8-bit RGBA, no filtering). `cells` is a 2D array of
 * colour keys ("." = transparent), `scale` the integer pixel size, `bg` an
 * optional background hex, `pad` extra background pixels on every side.
 */
// `width` and `height` set a canvas size (the art is centered on it), for
// non-square images like the iOS splash screens. Otherwise the canvas is the
// art plus `pad` on every side.
export function png(cells, colors, scale, { bg, pad = 0, width, height } = {}) {
  const h = cells.length;
  const w = cells[0].length;
  const W = width ?? w * scale + pad * 2;
  const H = height ?? h * scale + pad * 2;
  const padX = Math.floor((W - w * scale) / 2);
  const padY = Math.floor((H - h * scale) / 2);
  const stride = W * 4 + 1;
  const raw = Buffer.alloc(stride * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const gx = Math.floor((x - padX) / scale);
      const gy = Math.floor((y - padY) / scale);
      const inside = x >= padX && y >= padY && gx < w && gy < h;
      const key = inside ? cells[gy][gx] : ".";
      const col = key === "." ? bg : colors[key];
      const o = y * stride + 1 + x * 4;
      if (!col) continue;
      const [r, g, b] = hex(col);
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** ICO container holding PNG entries (every current browser reads these). */
export function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dirSize = 16 * entries.length;
  let offset = 6 + dirSize;
  const dirs = [];
  for (const { size, data } of entries) {
    const d = Buffer.alloc(16);
    d[0] = size === 256 ? 0 : size;
    d[1] = size === 256 ? 0 : size;
    d[2] = 0;
    d[3] = 0;
    d.writeUInt16LE(1, 4);
    d.writeUInt16LE(32, 6);
    d.writeUInt32LE(data.length, 8);
    d.writeUInt32LE(offset, 12);
    offset += data.length;
    dirs.push(d);
  }
  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.data)]);
}

export const cellsOf = (v) => v.rows.map((r) => [...r]);
