// The keys of the page view, in the lightbox harness on 61178 (see
// ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/keys-check.mjs
// Checks that a verdict never moves the lightbox, that W A S D move like the
// arrows, that N (not S) marks a page for a new scan, and that "Alle sider er
// vurdert" shows after the last verdict and not before.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");
const url = (id) => `http://localhost:61178/iframe.html?id=${id}&viewMode=story`;
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  (${extra})` : ""}`);
};
const browser = await chromium.launch();

const open = async (story) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  await page.goto(url(story));
  await page.waitForTimeout(1500);
  // The stubbed server action announces every verdict it is asked to save.
  await page.evaluate(() => {
    window.__verdicts = [];
    window.addEventListener("stub-verdict", (e) => window.__verdicts.push(e.detail));
  });
  return page;
};
const on = async (page) => (await page.locator("#focused").innerText()).split(" | ")[0];
const status = (page) => page.locator("#focused").innerText();
const verdicts = (page) => page.evaluate(() => window.__verdicts.map((v) => `${v.fileId}:${v.verdict}`).join(" "));
const press = async (page, key, wait = 400) => {
  await page.keyboard.press(key);
  await page.waitForTimeout(wait);
};
const pill = (page) => page.getByText("Alle sider er vurdert").count();
const onOlderVersion = async (page) => (await page.getByText(/Duplikat av/).count()) > 0;

{
  // Strip: cover, overview, horn, trombone, loose, trumpet (two versions).
  const page = await open("lightbox--set-on-page-with-versions");
  ok("opens on the trumpet page", (await on(page)) === "on trumpet-new", await on(page));

  // Longer than the old wait before the move, and than the stub's answer.
  await press(page, "Enter", 1500);
  ok("Enter approves the page", (await status(page)).includes("approved: trumpet-new"), await status(page));
  ok("and the lightbox stays on it", (await on(page)) === "on trumpet-new", await on(page));
  ok("with no pill while other pages have no verdict", (await pill(page)) === 0);

  await press(page, "a");
  ok("A goes to the page before", (await on(page)) === "on loose", await on(page));
  await press(page, "d");
  ok("D goes to the next page", (await on(page)) === "on trumpet-new", await on(page));
  await press(page, "d");
  ok("and does nothing on the last page", (await on(page)) === "on trumpet-new", await on(page));
  await press(page, "ArrowLeft");
  ok("the left arrow does the same as A", (await on(page)) === "on loose", await on(page));
  await press(page, "ArrowRight");
  await press(page, "Shift+A");
  ok("a capital letter moves too (Caps Lock)", (await on(page)) === "on loose", await on(page));
  await press(page, "d");

  const before = await verdicts(page);
  await press(page, "s");
  ok("S steps down to the older version", await onOlderVersion(page));
  ok("and gives the page no verdict", (await verdicts(page)) === before, await verdicts(page));
  await press(page, "w");
  ok("W steps back up", !(await onOlderVersion(page)));
  await press(page, "ArrowDown");
  ok("the down arrow does the same as S", await onOlderVersion(page));
  await press(page, "ArrowUp");

  await press(page, "Meta+a");
  await press(page, "Control+a");
  ok("a letter held with Cmd or Ctrl is not a move", (await on(page)) === "on trumpet-new", await on(page));

  await press(page, "n", 1500);
  ok("N marks the page for a new scan", (await verdicts(page)).endsWith("trumpet-new:rescan"), await verdicts(page));
  ok("and the lightbox stays on it", (await on(page)) === "on trumpet-new", await on(page));
  await page.close();
}
{
  // A verdict on every page, from the last one back to the first.
  const page = await open("lightbox--set-on-page-with-versions");
  for (const expected of ["trumpet-new", "loose", "trombone", "horn", "overview"]) {
    ok(`on ${expected}`, (await on(page)) === `on ${expected}`, await on(page));
    await press(page, "Enter", 300);
    ok(`no pill after ${expected}: a page is left`, (await pill(page)) === 0);
    await press(page, "a");
  }
  ok("on the first page", (await on(page)) === "on cover", await on(page));
  await press(page, "Enter", 300);
  ok("the last verdict shows \"Alle sider er vurdert\"", (await pill(page)) === 1);
  ok("and stays on the page", (await on(page)) === "on cover", await on(page));
  await page.waitForTimeout(3200);
  ok("the pill fades by itself", (await pill(page)) === 0);
  await press(page, "Enter", 300);
  ok("taking the verdict back shows no pill", (await pill(page)) === 0);
  await page.close();
}
await browser.close();
console.log(failed === 0 ? "\nall ok" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
