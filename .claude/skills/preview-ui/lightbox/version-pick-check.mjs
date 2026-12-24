// Choosing which version of a page the set uses ("Bruk denne", or Enter on an
// older version), in the lightbox harness on 61178 (see ../SKILL.md). Run from
// apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/version-pick-check.mjs
// Checks that a choice is saved the moment it is made and not when the
// lightbox closes, that the page on screen stays when the server's render
// brings it, that taking it back works, and that a failed save says so.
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
  await page.evaluate(() => {
    window.__saves = [];
    window.addEventListener("stub-swap", (e) => window.__saves.push(`use ${e.detail.keep} for ${e.detail.demote}`));
    window.addEventListener("stub-verdict", (e) => window.__saves.push(`${e.detail.fileId}:${e.detail.verdict}`));
  });
  return page;
};
const status = (page) => page.locator("#focused").innerText();
const saves = (page) => page.evaluate(() => window.__saves.join(", "));
const press = async (page, key, wait = 200) => {
  await page.keyboard.press(key);
  await page.waitForTimeout(wait);
};
const use = async (page, wait = 200) => {
  await page.getByText("Flere handlinger").click();
  await page.waitForTimeout(300);
  await page.getByText("Bruk denne").click();
  await page.waitForTimeout(wait);
};
/** The version drawn large: its id is in the image's address. */
const shown = (page) =>
  page.evaluate(() => {
    const big = [...document.querySelectorAll("img")]
      .map((img) => ({ src: decodeURIComponent(img.currentSrc || img.src), area: img.clientWidth * img.clientHeight }))
      .sort((a, b) => b.area - a.area)[0];
    return big?.src.match(/files\/([^/]+)\//)?.[1] ?? "none";
  });

{
  const page = await open("lightbox--set-on-page-with-versions");
  await press(page, "s");
  ok("on the older version", (await shown(page)) === "trumpet-old", await shown(page));
  await press(page, "Enter");
  ok(
    "Enter saves the choice at once, before the approval",
    (await saves(page)) === "use trumpet-old for trumpet-new, trumpet-old:approved",
    await saves(page),
  );
  await page.waitForTimeout(1500);
  ok("the server's render has it in use", !/used:[^|]*trumpet-new/.test(await status(page)), await status(page));
  ok("and approved", /approved:[^|]*trumpet-old/.test(await status(page)), await status(page));
  ok("and the page on screen did not turn", (await shown(page)) === "trumpet-old", await shown(page));

  await press(page, "a");
  await press(page, "d", 400);
  ok("coming back to the page shows the version in use or the one opened", /trumpet/.test(await shown(page)), await shown(page));
  await page.close();
}
{
  const page = await open("lightbox--set-on-page-with-versions");
  await press(page, "s");
  await press(page, "Enter");
  await press(page, "Enter");
  ok(
    "Enter again takes both back",
    (await saves(page)).endsWith("use trumpet-new for trumpet-old, trumpet-old:null"),
    await saves(page),
  );
  await page.waitForTimeout(1500);
  ok("and the first version is in use, with no approval", /used:[^|]*trumpet-new/.test(await status(page)) && !/approved:[^|]*trumpet/.test(await status(page)), await status(page));
  await page.close();
}
{
  // The version in use is approved. "Bruk denne" on the older one, and back.
  // Both choices are made before a render comes, as in the app, where one comes
  // only when the lightbox closes.
  const page = await open("lightbox--set-on-older-version-of-approved-page");
  await page.evaluate(() => (window.__swapAnswerMs = 5000));
  await use(page);
  ok("«Bruk denne» is saved at once", (await saves(page)) === "use trumpet-old for trumpet-new", await saves(page));
  await press(page, "w");
  await use(page);
  ok(
    "going back to the first version gives it back the approval it had",
    (await saves(page)).endsWith("use trumpet-new for trumpet-old, trumpet-new:approved"),
    await saves(page),
  );
  await page.close();
}
{
  const page = await open("lightbox--set-on-page-with-versions");
  await page.evaluate(() => (window.__failSwaps = true));
  await press(page, "s");
  await use(page, 500);
  ok("a failed save says so", (await page.getByText("Lagringen feilet").count()) === 1);
  ok("and the choice is taken back", (await page.getByText(/Duplikat av/).count()) > 0);
  await page.close();
}
await browser.close();
console.log(failed === 0 ? "\nall ok" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
