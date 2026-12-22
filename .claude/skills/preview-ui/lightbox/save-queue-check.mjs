// The save queue behind the pages (app/_components/save-queue.ts), in the
// lightbox harness on 61178 (see ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/save-queue-check.mjs
// Checks with a slow "server" that verdicts show on the page the moment the
// lightbox closes, that the page is served again once and not per verdict,
// that saves go on when the page is left, that no answer means a new try and
// not an error, and that an error is said where the member is, with the set's
// name, and the change taken back.
import { createRequire } from "node:module";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");
const url = "http://localhost:61178/iframe.html?id=save-queue--two-sets&viewMode=story";
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra !== "" ? `  (${extra})` : ""}`);
};
const browser = await chromium.launch();

const open = async (server) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  await page.goto(url);
  await page.waitForTimeout(1500);
  await page.evaluate((s) => {
    window.__stubServer = s;
    window.__asked = [];
    window.addEventListener("stub-verdict", (e) => window.__asked.push(`${e.detail.fileId}:${e.detail.verdict}`));
  }, server);
  return page;
};
const answers = (page, server) => page.evaluate((s) => (window.__stubServer = s), server);
const verdicts = async (page) => (await page.locator("#pages output").allInnerTexts()).join(",");
const refreshes = async (page) => Number(await page.locator("#refreshes").innerText());
const asked = (page) => page.evaluate(() => window.__asked.join(" "));
const text = async (page, where) => ((await page.locator(where).textContent()) ?? "").trim();
const review = async (page, keys) => {
  await page.locator("#pages button").first().click();
  await page.waitForTimeout(600);
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
  }
};
const close = async (page) => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
};

{
  const page = await open({ answerMs: 900 });
  await review(page, ["Enter", "d", "Enter", "d", "n"]);
  ok("one save at a time", (await asked(page)) === "loch-flute:approved", await asked(page));
  await close(page);
  ok("the verdicts are on the page when the lightbox closes", (await verdicts(page)) === "approved,approved,rescan", await verdicts(page));
  ok("with «Lagrer …» by the title", /Lagrer/.test(await text(page, "#by-title")), await text(page, "#by-title"));
  ok("and not in the top bar as well", !(await page.locator(".top-bar-saves").isVisible()));
  await page.waitForTimeout(3500);
  ok("all three were saved, in order", (await asked(page)) === "loch-flute:approved loch-horn:approved loch-tuba:rescan", await asked(page));
  ok("and the page was served again once", (await refreshes(page)) === 1, await refreshes(page));
  ok("with the verdicts on it", (await verdicts(page)) === "approved,approved,rescan", await verdicts(page));
  ok("and nothing left to say", (await text(page, "#by-title")) === "");
  await page.close();
}
{
  const page = await open({ answerMs: 0 });
  await review(page, ["Enter", "d", "Enter"]);
  await page.waitForTimeout(800);
  ok("no render of the page behind while the lightbox is open", (await refreshes(page)) === 0, await refreshes(page));
  await close(page);
  await page.waitForTimeout(500);
  ok("one when it closes", (await refreshes(page)) === 1, await refreshes(page));
  await page.close();
}
{
  const page = await open({ answerMs: 700 });
  await review(page, ["Enter", "d", "Enter"]);
  await close(page);
  await page.locator("#go-list").click();
  await page.waitForTimeout(100);
  ok("the top bar says so when the page is left", /Lagrer/.test(await text(page, ".top-bar-saves")) && (await page.locator(".top-bar-saves").isVisible()));
  const warned = await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  ok("and closing the tab asks first", warned);
  await page.waitForTimeout(1800);
  ok("the saves went on", (await asked(page)) === "loch-flute:approved loch-horn:approved", await asked(page));
  ok("with nothing drawn again for a page nobody sees", (await refreshes(page)) === 0, await refreshes(page));
  const free = await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  ok("and the tab can be closed", free);
  await page.locator("#go-loch").click();
  await page.waitForTimeout(100);
  ok("they are on the page when it is opened again", (await verdicts(page)) === "approved,approved,none", await verdicts(page));
  await page.close();
}
{
  const page = await open({ verdict: "no-answer" });
  await review(page, ["Enter"]);
  await close(page);
  await page.waitForTimeout(300);
  ok("no answer: «Prøver igjen …»", /Prøver igjen/.test(await text(page, "#by-title")), await text(page, "#by-title"));
  ok("and the verdict stays", (await verdicts(page)) === "approved,none,none", await verdicts(page));
  await answers(page, {});
  await page.waitForTimeout(3500);
  ok("saved on a later try", (await text(page, "#by-title")) === "" && (await refreshes(page)) === 1, await asked(page));
  await page.close();
}
{
  const page = await open({ answerMs: 700, verdict: "refuse" });
  await review(page, ["Enter"]);
  await page.waitForTimeout(1000);
  ok("a refusal is said in the open lightbox", (await page.getByText("Notesettet finnes ikke").count()) === 1);
  await close(page);
  ok("not once more on the page", (await text(page, "#by-title")) === "", await text(page, "#by-title"));
  ok("and the verdict is taken back", (await verdicts(page)) === "none,none,none", await verdicts(page));
  await page.close();
}
{
  const page = await open({ answerMs: 900, verdict: "refuse" });
  await review(page, ["Enter"]);
  await close(page);
  await page.locator("#go-goddess").click();
  await page.waitForTimeout(1200);
  const said = await text(page, "#by-title");
  ok("a refusal after the page is left names the set", /^Loch Lomond: /.test(said), said);
  ok("and links to it", (await page.locator("#by-title a").getAttribute("href")) === "#loch");
  await page.locator('#by-title [aria-label="Lukk"]').click();
  ok("and can be closed", (await text(page, "#by-title")) === "");
  await page.locator("#go-loch").click();
  await page.waitForTimeout(100);
  ok("the verdict is not on the page", (await verdicts(page)) === "none,none,none", await verdicts(page));
  await page.close();
}
await browser.close();
console.log(failed === 0 ? "\nall ok" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
