// Moving pages out of a set from the lightbox, in the lightbox harness on
// 61178 (see ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/move-check.mjs
// Checks that the set picker opens over the lightbox, that the lightbox stays
// open on the next page after either move, that the keys work there at once,
// and that a new analysis that orders the pages anew leaves the page on screen.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");
const url = "http://localhost:61178/iframe.html?id=lightbox--set-move-cover-to-another-set&viewMode=story";
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra !== "" ? `  (${extra})` : ""}`);
};
const browser = await chromium.launch();
const open = async (options = {}) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 850 }, ...options });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForTimeout(1500);
  return page;
};
const line = async (page) => (await page.locator("#focused").innerText()).trim();
const on = async (page) => (await line(page)).split(" | ")[0];
const used = async (page) => /used: ([^|]*)/.exec(await line(page))?.[1].trim() ?? "";
const menu = async (page, item) => {
  await page.getByRole("button", { name: "Flere handlinger" }).click();
  await page.waitForTimeout(250);
  await page.getByRole("menuitem", { name: item }).click();
  await page.waitForTimeout(500);
};
const picker = (page) => page.getByRole("dialog", { name: "Hvor hører siden til?" });

{
  const page = await open();
  await menu(page, "Flytt til annet notesett");
  ok("the picker opens over the page", (await picker(page).isVisible()) && (await on(page)) === "on cover", await on(page));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  ok("Escape closes only the picker", !(await picker(page).isVisible()) && (await on(page)) === "on cover", await on(page));

  await menu(page, "Flytt til annet notesett");
  await page.keyboard.type("goddess");
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  ok("a pick moves the page and the next one shows", (await on(page)) === "on overview", await line(page));
  ok("the page that left is not in the strip", !(await used(page)).includes("cover"), await used(page));

  await page.keyboard.press("d");
  await page.waitForTimeout(300);
  ok("the arrows go on from there", (await on(page)) === "on horn", await on(page));
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  ok("and so does a verdict", (await line(page)).includes("approved: horn"), await line(page));

  await menu(page, "Flytt til usorterte");
  ok("a move to the staging area does the same", (await on(page)) === "on trombone", await line(page));

  const before = await used(page);
  await page.evaluate(() => window.dispatchEvent(new Event("stub-analysis")));
  await page.waitForTimeout(400);
  ok("a new analysis changes the order, not the page on screen", (await used(page)) !== before && (await on(page)) === "on trombone", await line(page));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  ok("Escape closes the lightbox", (await line(page)).startsWith("closed"), await line(page));
  await page.context().close();
}
{
  // The page a move went on to must be held too, not its place in the list.
  const page = await open();
  await menu(page, "Flytt til usorterte");
  const next = await on(page);
  await page.evaluate(() => window.dispatchEvent(new Event("stub-analysis")));
  await page.waitForTimeout(400);
  ok("so does the page a move went on to", (await on(page)) === next, `${next}, then ${await on(page)}`);
  await page.context().close();
}
{
  const page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await menu(page, "Flytt til annet notesett");
  ok("on a phone the picker is over the page as well", await picker(page).isVisible());
  await picker(page).getByRole("option", { name: /Home Alone/ }).click();
  await page.waitForTimeout(500);
  ok("and the next page shows after a pick", (await on(page)) === "on overview", await line(page));
  await page.context().close();
}
await browser.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
