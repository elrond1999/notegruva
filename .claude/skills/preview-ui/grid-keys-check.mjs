// The keys of a `useMultiSelect` grid, on the app's Storybook on 61123 (see
// SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/grid-keys-check.mjs
// Reads where the focus lands, which a screenshot shows poorly: W A S D must
// walk the grid like the arrows, Shift with a move key ticks as it moves, and
// Ctrl+A ticks everything without moving.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 1400 } });
await page.goto("http://localhost:61123/iframe.html?id=page-thumbnail--selecting&viewMode=story");
await page.waitForTimeout(2000);
const options = page.locator("[role=option]");
const focused = () => page.evaluate(() => document.activeElement?.getAttribute("data-multi-select-id") ?? "(none)");
const ticked = () => page.evaluate(() => [...document.querySelectorAll('[role=option][aria-selected="true"]')].map((el) => el.getAttribute("data-multi-select-id")).join(","));
const ids = await options.evaluateAll((els) => els.map((el) => el.getAttribute("data-multi-select-id")));
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  (${extra})` : ""}`);
};
await options.first().focus();
const walk = async (keys) => { const out = []; for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(120); out.push(await focused()); } return out.join(" "); };
const arrows = await walk(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]);
await options.first().focus();
const letters = await walk(["d", "s", "a", "w"]);
ok("W A S D walk the grid like the arrows", arrows === letters && new Set(letters.split(" ")).size > 1, `arrows: ${arrows} | letters: ${letters}`);
await options.first().focus();
await page.keyboard.press("Shift+D");
await page.keyboard.press("Shift+D");
await page.waitForTimeout(200);
ok("Shift+D ticks as it moves", (await ticked()) === ids.slice(0, 3).join(","), await ticked());
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
await options.first().focus();
await page.keyboard.press("Control+a");
await page.waitForTimeout(200);
ok("Ctrl+A still ticks everything and does not move", (await ticked()) === ids.join(",") && (await focused()) === ids[0], `focus ${await focused()}`);
await browser.close();
console.log(failed === 0 ? "\nall ok" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
