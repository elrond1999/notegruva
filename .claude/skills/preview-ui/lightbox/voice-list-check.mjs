// The voice list beside the page ("Velg stemme"), in the lightbox harness on
// 61178 (see ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/voice-list-check.mjs
// Checks that the page stays in full view, that Escape and the back gesture
// close the list before the lightbox, and that no key meant for the list
// gives the page a verdict.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium, devices } = require("playwright");
const url = (id) => `http://localhost:61178/iframe.html?id=${id}&viewMode=story`;
const ok = (name, pass, extra = "") => console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  (${extra})` : ""}`);
const browser = await chromium.launch();

{
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  await page.goto(url("lightbox--set-pick-voice-for-loose-page"));
  await page.waitForTimeout(1500);
  const list = page.locator("[data-voice-picker]");
  ok("no list before the button is pressed", (await list.count()) === 0);
  await page.getByRole("button", { name: "Velg stemme" }).click();
  await page.waitForTimeout(400);
  ok("the button opens the list", (await list.count()) === 1);
  ok("the search has focus on a big screen", await page.evaluate(() => document.activeElement?.tagName === "INPUT"));
  const pageBox = await page.locator("img").first().boundingBox();
  const listBox = await list.boundingBox();
  ok("the page is still in full view, left of the list", pageBox.x + pageBox.width <= listBox.x, `page ends ${Math.round(pageBox.x + pageBox.width)}, list starts ${Math.round(listBox.x)}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  ok("Escape closes the list", (await list.count()) === 0);
  ok("and leaves the lightbox open", (await page.getByRole("button", { name: "Velg stemme" }).count()) === 1);
  await page.getByRole("button", { name: "Velg stemme" }).click();
  await page.waitForTimeout(300);
  await page.goBack();
  await page.waitForTimeout(500);
  ok("back closes the list", (await list.count()) === 0);
  ok("and leaves the lightbox open", (await page.getByRole("button", { name: "Velg stemme" }).count()) === 1);
  await page.getByRole("button", { name: "Velg stemme" }).click();
  await page.waitForTimeout(300);
  await page.keyboard.type("tuba");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1200);
  const status = await page.locator("#focused").innerText();
  ok("Enter on a voice picks it", (await page.getByText("tuba", { exact: false }).count()) > 0 && (await list.count()) === 0);
  ok("and does not approve the page", status.includes("approved: none"), status);
  ok("the page then has no \"Velg stemme\" button", (await page.getByRole("button", { name: "Velg stemme" }).count()) === 0);
  await page.close();
}
{
  // Opened from the menu, and the verdict keys while the list is open.
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  await page.goto(url("lightbox--set-move-page-to-another-voice"));
  await page.waitForTimeout(1500);
  // The stubbed server action announces every verdict it is asked to save.
  await page.evaluate(() => {
    window.__verdicts = [];
    window.addEventListener("stub-verdict", (e) => window.__verdicts.push(e.detail));
  });
  const verdicts = () => page.evaluate(() => window.__verdicts.length);
  const list = page.locator("[data-voice-picker]");
  await page.getByRole("button", { name: /Flere handlinger/ }).click();
  await page.getByRole("menuitem", { name: /Flytt til annen stemme/ }).click();
  await page.waitForTimeout(700);
  ok("the menu opens the list", (await list.count()) === 1);
  ok(
    "and hands the focus to the search, not back to its own button",
    await page.evaluate(() => document.activeElement?.closest("[data-voice-picker]") !== null && document.activeElement?.tagName === "INPUT"),
    await page.evaluate(() => document.activeElement?.tagName + " " + (document.activeElement?.textContent ?? "").slice(0, 30)),
  );
  await page.keyboard.type("is");
  await page.waitForTimeout(500);
  ok("typed letters land in the search", (await list.locator("input").inputValue()) === "is");
  ok("and give the page no verdict", (await verdicts()) === 0);
  // Focus out of the list: a click on the dark area beside the page.
  await page.mouse.click(60, 200);
  await page.waitForTimeout(200);
  ok("the focus has left the list", await page.evaluate(() => document.activeElement?.closest("[data-voice-picker]") === null));
  await page.keyboard.press("n");
  await page.keyboard.press("i");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  ok("no verdict keys while the list is open, wherever the focus is", (await verdicts()) === 0, `${await verdicts()} verdicts`);
  const onBefore = (await page.locator("#focused").innerText()).split(" | ")[0];
  await page.keyboard.press("d");
  await page.keyboard.press("a");
  await page.keyboard.press("d");
  await page.waitForTimeout(400);
  const onAfter = (await page.locator("#focused").innerText()).split(" | ")[0];
  ok("nor do the move letters (W A S D) turn the page", onAfter === onBefore, `${onBefore} then ${onAfter}`);
  ok("and the list is still open", (await list.count()) === 1);
  await page.getByRole("button", { name: "Neste side" }).click();
  await page.waitForTimeout(700);
  ok("the list follows to the next page", (await list.count()) === 1 && (await list.getByText("Her nå").count()) === 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  await page.keyboard.press("n");
  await page.waitForTimeout(600);
  ok("with the list closed, N marks the page again", (await verdicts()) === 1, `${await verdicts()} verdicts`);
  await page.close();
}
{
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  const page = await ctx.newPage();
  await page.goto(url("lightbox--set-pick-voice-for-loose-page"));
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Velg stemme" }).tap();
  await page.waitForTimeout(500);
  const list = page.locator("[data-voice-picker]");
  const listBox = await list.boundingBox();
  const vh = page.viewportSize().height;
  ok("phone: the list is a sheet over the lower part", listBox.y > vh * 0.25 && listBox.y + listBox.height <= vh + 1, `top ${Math.round(listBox.y)} of ${vh}`);
  const img = await page.locator("img").first().boundingBox();
  ok("phone: the top of the page is above the sheet", img.y < listBox.y - 40, `page top ${Math.round(img.y)}, sheet top ${Math.round(listBox.y)}`);
  ok("phone: the search is not focused", await page.evaluate(() => document.activeElement?.tagName !== "INPUT"));
  const row = await page.locator(".voice-pick-row").first().boundingBox();
  ok("phone: a row is a finger high", row.height >= 44, `${Math.round(row.height)} px`);
  await page.close();
  await ctx.close();
}
await browser.close();
