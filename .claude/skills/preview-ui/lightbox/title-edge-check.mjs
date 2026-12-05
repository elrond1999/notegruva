// Where the voice's name stands in the lightbox, in the harness on 61178 (see
// ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/title-edge-check.mjs
// A part prints its name in its top left corner, so the name must start at the
// drawn page's left edge, right above it. The verdict ends at the frame's top
// right corner, the same spot whatever the name's length or the page's shape.
// Checked at three window sizes, for an upright page and one on its side,
// across a page turn, with the voice list open, with the name field open and
// with a name longer than its row (it is cut, and the page keeps its size). On
// touch the name is in the header, top left.
// Also the arrowhead that points at the name the page prints: level with it,
// in the margin on the name's side, never on the page unless there is no
// margin, and absent on a page that prints no part name.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium, devices } = require("playwright");
const url = (id) => `http://localhost:61178/iframe.html?id=${id}&viewMode=story`;
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  (${extra})` : ""}`);
};
const browser = await chromium.launch();

/** The title, the page image and the verdict pill as drawn. */
async function boxes(page) {
  const title = await page.locator("[data-lightbox-title]").first().boundingBox();
  const sheet = await page.locator("img").first().boundingBox();
  // The toast after a verdict is a status too; it is the one with aria-live.
  const pill = await page.locator('[role="status"]:not([aria-live])').first().boundingBox();
  // The frame is the box around the page with the thick border.
  const frame = await page.locator("img").first().evaluate((img) => {
    let el = img.parentElement;
    while (el && parseFloat(getComputedStyle(el).borderLeftWidth) < 3) el = el.parentElement;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  return { title, sheet, pill, frame };
}

/** The name starts at the page's left edge and ends just above the page. */
async function aligned(page, what) {
  const { title, sheet, pill, frame } = await boxes(page);
  const dx = Math.round(title.x - sheet.x);
  const gap = Math.round(sheet.y - (title.y + title.height));
  ok(`${what}: the name starts at the page's left edge`, Math.abs(dx) <= 1, `name ${Math.round(title.x)}, page ${Math.round(sheet.x)}`);
  ok(`${what}: the name is right above the page`, gap >= 0 && gap <= 40, `${gap} px above`);
  const pillEnd = pill.x + pill.width;
  const frameEnd = frame.x + frame.width;
  ok(
    `${what}: the verdict ends at the frame's right corner, on the name's first line`,
    Math.abs(pillEnd - frameEnd) <= 1 && Math.abs(pill.y + pill.height / 2 - (title.y + 13)) <= 3,
    `verdict ends ${Math.round(pillEnd)}, frame ends ${Math.round(frameEnd)}`,
  );
  ok(`${what}: the name ends before the verdict`, title.x + title.width <= pill.x - 8, `name ends ${Math.round(title.x + title.width)}, verdict starts ${Math.round(pill.x)}`);
  return { title, sheet, pill };
}

{
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(url("lightbox--set-with-landscape-page"));
  await page.waitForTimeout(1500);
  const upright = await aligned(page, "upright page, 1400 wide");
  ok("an upright page leaves room beside it", upright.sheet.x - 250 > 100, `page starts ${Math.round(upright.sheet.x)}`);

  // The next page lies on its side: the name follows its edge.
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  const wide = await aligned(page, "page on its side");
  ok("the page on its side starts further left", wide.sheet.x < upright.sheet.x - 50, `${Math.round(wide.sheet.x)} against ${Math.round(upright.sheet.x)}`);
  ok(
    "the verdict is at the same spot on both pages",
    Math.abs(wide.pill.x - upright.pill.x) < 0.5 && Math.abs(wide.pill.y - upright.pill.y) < 0.5,
    `${Math.round(upright.pill.x)},${Math.round(upright.pill.y)} and ${Math.round(wide.pill.x)},${Math.round(wide.pill.y)}`,
  );
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(700);
  await aligned(page, "back on the upright page");

  await page.setViewportSize({ width: 1024, height: 700 });
  await page.waitForTimeout(400);
  await aligned(page, "1024 wide");
  await page.setViewportSize({ width: 1700, height: 1000 });
  await page.waitForTimeout(400);
  await aligned(page, "1700 wide");

  // The voice list takes room on the right: the page moves, the name with it.
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.locator("button", { hasText: "Flere handlinger" }).click();
  await page.getByRole("menuitem", { name: /Flytt til annen stemme/ }).click();
  await page.waitForTimeout(700);
  ok("the voice list is open", (await page.locator("[data-voice-picker]").count()) === 1);
  await aligned(page, "voice list open");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // A verdict: the pill changes at its corner and the page does not move.
  const before = (await boxes(page)).sheet;
  await page.keyboard.press("Enter");
  await page.waitForTimeout(120);
  const after = (await boxes(page)).sheet;
  ok("a verdict does not move the page", Math.abs(after.y - before.y) < 0.5 && Math.abs(after.height - before.height) < 0.5, `top ${before.y} -> ${after.y}`);
  await page.waitForTimeout(1200);
  await aligned(page, "after the verdict has landed");
  // A verdict never moves the lightbox: the reviewer turns the page.
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(500);
  await aligned(page, "on the next page");

  // The name field opens where the name stood. It is taller than the name, so
  // the page gets lower and narrower: compare with the page as it is now.
  await page.getByRole("button", { name: "Endre stemmenavn" }).click();
  await page.waitForTimeout(300);
  ok("the name field is open", (await page.getByLabel("Stemmenavn").count()) === 1);
  const open = await boxes(page);
  ok("the name field starts at the page's left edge", Math.abs(open.title.x - open.sheet.x) <= 1, `field ${Math.round(open.title.x)}, page ${Math.round(open.sheet.x)}`);
  await page.close();
}
{
  // A name longer than its row is cut, on one line, and the page is as large
  // as under a short name. (A name that wrapped made the page smaller, which
  // made the row narrower, which wrapped the name again.)
  const page = await browser.newPage({ viewport: { width: 1024, height: 700 } });
  await page.goto(url("lightbox--set-on-named-voice"));
  await page.waitForTimeout(1500);
  const short = await aligned(page, "short name, 1024 wide");
  await page.goto(url("lightbox--set-on-long-named-voice"));
  await page.waitForTimeout(1500);
  const long = await aligned(page, "long name, 1024 wide");
  ok("a long name stays on one line", long.title.height <= 30, `${Math.round(long.title.height)} px high`);
  ok("a long name does not move the page", Math.abs(long.sheet.y - short.sheet.y) < 0.5, `page top ${short.sheet.y} and ${long.sheet.y}`);
  ok("the verdict is at the same spot under a long name", Math.abs(long.pill.x - short.pill.x) < 0.5 && Math.abs(long.pill.y - short.pill.y) < 0.5);
  await page.close();
}
{
  // The arrowhead that points at the name the page prints. The fake sheets
  // print their name 29/240 down (FAKE_NAME_Y in the stories), top left, or
  // top right for an id with "nameright".
  const NAME_Y = 29 / 240;
  const mark = (page) => page.locator("[data-printed-name-mark]");
  async function marked(page, what, side) {
    ok(`${what}: one mark`, (await mark(page).count()) === 1);
    if ((await mark(page).count()) !== 1) return;
    const m = await mark(page).boundingBox();
    const sheet = await page.locator("img").first().boundingBox();
    const level = sheet.y + NAME_Y * sheet.height;
    ok(`${what}: the mark is level with the printed name`, Math.abs(m.y + m.height / 2 - level) <= 3, `mark ${Math.round(m.y + m.height / 2)}, name ${Math.round(level)}`);
    ok(`${what}: it says ${side}`, (await mark(page).getAttribute("data-printed-name-mark")) === side);
    return { m, sheet };
  }
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.goto(url("lightbox--set-with-landscape-page"));
  await page.waitForTimeout(1500);
  const upright = await marked(page, "upright page", "left");
  ok("upright page: the mark is in the margin, off the page", upright.m.x + upright.m.width <= upright.sheet.x && upright.sheet.x - (upright.m.x + upright.m.width) <= 8, `mark ends ${Math.round(upright.m.x + upright.m.width)}, page starts ${Math.round(upright.sheet.x)}`);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  const side = await marked(page, "page on its side", "left");
  ok("page on its side: the mark is in the margin, off the page", side.m.x + side.m.width <= side.sheet.x);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  const right = await marked(page, "name printed top right", "right");
  ok("name printed top right: the mark is in the right margin", right.m.x >= right.sheet.x + right.sheet.width, `mark starts ${Math.round(right.m.x)}, page ends ${Math.round(right.sheet.x + right.sheet.width)}`);
  // A page with no voice that prints no part name, and the cover: no mark.
  await page.goto(url("lightbox--set-from-loose-page"));
  await page.waitForTimeout(1500);
  ok("a page that prints no part name has no mark", (await mark(page).count()) === 0);
  await page.close();

  // A phone held upright with a page on its side: the page fills the width,
  // so the mark goes just inside the page's edge.
  const phone = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
  await phone.goto(url("lightbox--set-with-landscape-page"));
  await phone.waitForTimeout(1500);
  await phone.locator(".lightbox-strip img").nth(4).click();
  await phone.waitForTimeout(900);
  const status = await phone.locator("#focused").innerText();
  ok("phone: on the page that lies on its side", status.startsWith("on tuba-landscape"), status.slice(0, 40));
  const tight = await marked(phone, "phone, no margin", "left");
  if (tight) ok("phone, no margin: the mark is just inside the page's edge", tight.m.x >= tight.sheet.x && tight.m.x - tight.sheet.x <= 8, `mark starts ${Math.round(tight.m.x)}, page starts ${Math.round(tight.sheet.x)}`);
  await phone.close();
}
{
  // Touch: the page fills the width and the name is top left in the header.
  const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
  await page.goto(url("lightbox--set-on-named-voice"));
  await page.waitForTimeout(1500);
  const { title, sheet } = await boxes(page);
  ok("phone: the name is top left", title.x <= 12 && title.y <= 20, `${Math.round(title.x)}, ${Math.round(title.y)}`);
  ok("phone: the name is above the page", title.y + title.height <= sheet.y, `name ends ${Math.round(title.y + title.height)}, page starts ${Math.round(sheet.y)}`);
  await page.close();
}

await browser.close();
console.log(failed === 0 ? "\nall ok" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
