// Tapping a line of text to gather pages, in the lightbox harness on 61178 (see
// ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/text-gather-check.mjs
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium, devices } = require("playwright");
const url = (id) => `http://localhost:61178/iframe.html?id=${id}&viewMode=story`;
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  (${extra})` : ""}`);
};
const browser = await chromium.launch();
const shots = "../../tmp/shots";

async function open(id, options) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(url(id));
  await page.waitForSelector(".gather-line", { state: "attached", timeout: 20000 });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    window.__verdicts = 0;
    window.addEventListener("stub-verdict", () => window.__verdicts++);
  });
  return page;
}
const panel = (page) => page.getByRole("region", { name: "Hent sider med samme tekst" });
const said = (page) => page.locator("#said").innerText();
/** The middle of a line's mark on screen. */
const middle = async (page, i) => {
  const b = await page.locator(".gather-line").nth(i).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const click = async (page, i) => {
  const { x, y } = await middle(page, i);
  await page.mouse.click(x, y);
  await page.waitForTimeout(400);
};

{
  const page = await open("text-gather--on-set", { viewport: { width: 1400, height: 850 } });
  ok("no panel before a tap", (await panel(page).count()) === 0);
  await click(page, 0);
  ok("a click on the title opens the panel", (await panel(page).innerText()).includes("25 sider utenfor dette notesettet"));
  ok("the line is marked", (await page.locator(".gather-line[data-picked]").count()) === 1);
  await page.screenshot({ path: `${shots}/gather-set.png` });
  const boxes = panel(page).getByRole("checkbox");
  ok("unsorted is ticked, the sets are not", (await boxes.nth(0).isChecked()) && !(await boxes.nth(1).isChecked()));
  ok("an approved set cannot be ticked", await boxes.nth(2).isDisabled());
  await page.keyboard.press("Enter");
  await page.keyboard.press("n");
  await page.keyboard.press("i");
  await page.waitForTimeout(300);
  ok("no verdict keys while a line is picked", (await page.evaluate(() => window.__verdicts)) === 0);
  const strip = panel(page).getByRole("list", { name: "Sider fra «West Side Story»" });
  ok("a set's pages are hidden until it is ticked", (await strip.count()) === 0);
  const widths = () => panel(page).evaluate((el) => `${el.clientWidth}/${el.scrollWidth}`);
  const before = await widths();
  await boxes.nth(1).click();
  ok("a ticked set shows its pages", (await strip.getByRole("img").count()) === 14);
  ok("a ticked set keeps the panel's width", (await widths()) === before, `${before} then ${await widths()}`);
  const link = panel(page).getByRole("link", { name: "«West Side Story»" });
  ok("the set is a link to a new tab", (await link.getAttribute("href")) === "/notesett/polar" && (await link.getAttribute("target")) === "_blank");
  const [tab] = await Promise.all([page.context().waitForEvent("page"), link.click()]);
  await tab.close();
  ok("the link does not untick the set", await boxes.nth(1).isChecked());
  await page.screenshot({ path: `${shots}/gather-ticked.png` });
  await panel(page).getByRole("button", { name: "Hent sidene" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  await page.waitForTimeout(300);
  ok("a large move asks, with the number and where from", (await dialog.innerText()).includes("9 usorterte og 14 fra «West Side Story»"), await dialog.innerText());
  ok("the question shows the pages of the set", (await dialog.getByRole("img").count()) === 14);
  ok("and links to the set", (await dialog.getByRole("link", { name: "«West Side Story»" }).getAttribute("href")) === "/notesett/polar");
  ok("its buttons are in view", await dialog.getByRole("button", { name: "Flytt 23 sider" }).evaluate((el) => el.getBoundingClientRect().bottom <= window.innerHeight));
  ok("Avbryt has the focus", (await page.evaluate(() => document.activeElement?.textContent)) === "Avbryt");
  await page.screenshot({ path: `${shots}/gather-question.png` });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  ok("Enter there moves nothing and gives no verdict", (await said(page)) === "0 | nothing" && (await page.evaluate(() => window.__verdicts)) === 0, await said(page));
  await panel(page).getByRole("button", { name: "Hent sidene" }).click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  ok("Escape closes the question, not the panel", (await dialog.count()) === 0 && (await panel(page).count()) === 1);
  await panel(page).getByRole("button", { name: "Hent sidene" }).click();
  await dialog.getByRole("button", { name: "Flytt 23 sider" }).click();
  await page.waitForTimeout(900);
  ok("the yes moves them and closes the lightbox", (await said(page)) === "closed | 0 | moved 23 into story", await said(page));
  await page.close();
}
{
  const page = await open("text-gather--on-set", { viewport: { width: 1400, height: 850 } });
  await click(page, 1);
  ok("an instrument alone is refused", (await panel(page).innerText()).includes("«Trumpet 1» sier ikke hvilken sang det er"));
  ok("with no button", (await panel(page).getByRole("button", { name: "Hent sidene" }).count()) === 0);
  await page.screenshot({ path: `${shots}/gather-weak.png` });
  await click(page, 0);
  await page.waitForTimeout(700);
  ok("two lines are counted together", (await panel(page).innerText()).includes("2 sider utenfor"));
  await click(page, 1);
  ok("a second click lets a line go", (await page.locator(".gather-line[data-picked]").count()) === 1);
  await panel(page).getByRole("textbox").fill("Mamb");
  await page.waitForTimeout(700);
  ok("a corrected text is counted again", (await panel(page).innerText()).includes("Ingen andre sider"));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  ok("Escape closes the panel first", (await panel(page).count()) === 0 && !(await said(page)).startsWith("closed"));
  await click(page, 2);
  ok("the text up the edge can be clicked", (await panel(page).getByRole("textbox").inputValue()) === "Ordrenummer 000049457");
  await page.goBack();
  await page.waitForTimeout(500);
  ok("back closes the panel first", (await panel(page).count()) === 0 && !(await said(page)).startsWith("closed"));
  await click(page, 0);
  await page.mouse.click(700, 840);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  ok("the next page starts with nothing picked", (await panel(page).count()) === 0 && (await said(page)).startsWith("1"), await said(page));
  await page.close();
}
{
  const page = await open("text-gather--in-staging", { viewport: { width: 1400, height: 850 } });
  await click(page, 0);
  const text = await panel(page).innerText();
  ok("staging offers the set that has the text, and a new one", text.includes("Legg 8 sider i «Mambo»") && text.includes("Nytt notesett"), text);
  await page.screenshot({ path: `${shots}/gather-staging.png` });
  await panel(page).getByRole("button", { name: "Nytt notesett" }).click();
  await page.waitForTimeout(900);
  ok("a new set is made", (await said(page)) === "closed | 0 | moved 9 into new", await said(page));
  await page.close();
}
{
  const page = await open("text-gather--on-set", { ...devices["iPhone 13"] });
  const cdp = await page.context().newCDPSession(page);
  const tap = async ({ x, y }) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const at = await middle(page, 0);
  await tap(at);
  await page.waitForTimeout(80);
  await tap(at);
  await page.waitForTimeout(700);
  ok("a double tap zooms and picks nothing", (await panel(page).count()) === 0);
  await tap(at);
  await page.waitForTimeout(80);
  await tap(at);
  await page.waitForTimeout(700);
  const title = await middle(page, 0);
  await tap({ x: title.x, y: title.y + 14 });
  await page.waitForTimeout(700);
  ok("one tap near the title picks it", (await panel(page).count()) === 1);
  const sheet = await panel(page).boundingBox();
  const part = await middle(page, 1);
  ok("the lines at the top stay above the sheet", part.y < sheet.y, `line ${Math.round(part.y)}, sheet ${Math.round(sheet.y)}`);
  await page.screenshot({ path: `${shots}/gather-phone.png` });
  await panel(page).getByRole("checkbox").nth(1).click();
  await panel(page).getByRole("button", { name: "Hent sidene" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  await page.waitForTimeout(500);
  const yes = await dialog.getByRole("button", { name: "Flytt 23 sider" }).boundingBox();
  ok("on a phone the question's buttons are in view", yes.y + yes.height <= page.viewportSize().height);
  await page.screenshot({ path: `${shots}/gather-question-phone.png` });
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
