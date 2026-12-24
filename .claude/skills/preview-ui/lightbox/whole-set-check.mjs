// A set that is analyzed again while it is reviewed, on the whole set page in
// the lightbox harness on 61178 (see ../SKILL.md). Run from apps/web:
//   node ../../.claude/skills/preview-ui/lightbox/whole-set-check.mjs [screenshot dir]
// Checks that the header, the voice table and an open lightbox stay as they
// are while a set with a result is analyzed again, that the new result comes
// in one step, that a page with no result yet is not shown as uncategorised,
// and that a set's first run still shows no half result.
import { createRequire } from "node:module";
import { markNotSheet } from "../../../hooks/mark-image.mjs";
const require = createRequire(process.cwd() + "/");
const { chromium } = require("playwright");
const shots = process.argv[2];
let failed = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra !== "" ? `  (${extra})` : ""}`);
};
const browser = await chromium.launch();
const open = async (story) => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: shots ? 2 : 1 });
  page.on("pageerror", (e) => ok("no error on the page", false, e.message));
  await page.goto(`http://localhost:61178/iframe.html?id=whole-set--${story}&viewMode=story`);
  await page.getByRole("heading", { name: "Hele settet" }).waitFor();
  await page.waitForTimeout(500);
  return page;
};
const shot = async (page, name) => {
  if (!shots) return;
  await page.screenshot({ path: `${shots}/${name}.png` });
  markNotSheet(`${shots}/${name}.png`, "storybook screenshot");
};
/** One question to the server, and the render after it (PROGRESS_FAST_MS is 3 s). */
const poll = (page) => page.waitForTimeout(3700);
const server = (page, step, ...args) => page.evaluate(([s, a]) => window.__set[s](...a), [step, args]);
const badge = (page, text) => page.locator(".status-line").getByText(text).first().isVisible();
const voices = async (page) =>
  (await page.locator(".main-content").innerText())
    .split("\n")
    .filter((l) => /^(flute|horn|trumpet|tuba|oboe) \(C\)$/.test(l))
    .map((l) => l.split(" ")[0])
    .join(",");
const title = async (page) => {
  const field = page.locator(".set-hero-title textarea");
  return (await field.count()) ? field.inputValue() : null;
};
const refreshes = async (page) => Number(await page.locator("#refreshes").innerText());
/** The page the lightbox shows: its largest image. Null when it is closed. */
const shown = (page) =>
  page.evaluate(() => {
    const images = [...document.querySelectorAll("body > div img[alt]")].filter((i) => i.closest("[style*='fixed']"));
    const area = (i) => i.getBoundingClientRect().width * i.getBoundingClientRect().height;
    const largest = images.sort((a, b) => area(b) - area(a))[0];
    return largest && area(largest) > 60_000 ? largest.alt.replace(".png", "") : null;
  });
const menu = async (page, item) => {
  await page.getByRole("button", { name: "Flere handlinger" }).last().click();
  await page.waitForTimeout(250);
  await page.getByRole("menuitem", { name: item }).click();
  await page.waitForTimeout(500);
};
/** A page's tile in the voice table (compact tiles carry the name as `title`). */
const row = (page, name) => page.locator(`.main-content [title="${name}.png"]`).first();
const upload = (page) => page.getByRole("button", { name: "Last opp til Styreportalen" }).first();

{
  const page = await open("analyzed");
  const before = await voices(page);
  await row(page, "stray").click();
  await page.waitForTimeout(700);
  ok("a page opens from the voice table", (await shown(page)) === "stray", await shown(page));
  await menu(page, "Flytt til annet notesett");
  await page.keyboard.type("goddess");
  await page.waitForTimeout(200);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const next = await shown(page);
  ok("after the move the next page shows", next !== null && next !== "stray", next);
  await page.keyboard.press("Enter");
  await poll(page);
  ok("the set is processed behind it", await badge(page, "Behandles"));
  ok("the voices stay, without the page that left", (await voices(page)) === before.replace("trumpet,", ""), await voices(page));
  ok("so does the title", (await title(page)) === "Loch Lomond", await title(page));
  ok("the upload keeps its place, disabled", await upload(page).isDisabled());
  const during = await refreshes(page);
  await server(page, "status", "deduping");
  await poll(page);
  await server(page, "status", "analyzing");
  await poll(page);
  ok("the steps render nothing again", (await refreshes(page)) === during, `${during}, then ${await refreshes(page)}`);
  ok("the lightbox is on the same page all along", (await shown(page)) === next, await shown(page));
  await server(page, "finish", { "horn-1": "oboe" });
  await poll(page);
  await page.waitForTimeout(600);
  ok("and when the new result is in", (await shown(page)) === next, await shown(page));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  ok("the new result shows, with its new voice", /oboe/.test(await voices(page)) && !/horn/.test(await voices(page)), await voices(page));
  ok("the set is out of processing", !(await badge(page, "Behandles")));
  ok("and can be uploaded", await upload(page).isEnabled());
  await page.close();
}
{
  const page = await open("analyzed");
  const before = await voices(page);
  await menu(page, "Kjør OCR + analyse på nytt");
  await server(page, "status", "file_processing");
  await server(page, "read", "pending");
  await poll(page);
  ok("read again: the voices stay", (await voices(page)) === before, await voices(page));
  ok("read again: no page says it waits", (await page.getByText("I kø", { exact: true }).count()) === 0);
  ok("read again: the count starts over", await page.getByText(/0 av 6/).first().isVisible());
  await shot(page, "analyzed-again");
  await row(page, "horn-1").click();
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  ok("read again: a page can be approved", await page.getByText(/Godkjent/).first().isVisible());
  await page.keyboard.press("Escape");
  await server(page, "read", "done");
  await poll(page);
  await server(page, "finish", {});
  await poll(page);
  ok("read again: done", !(await badge(page, "Behandles")) && (await voices(page)) !== "", await voices(page));
  await page.close();
}
{
  const page = await open("analyzed");
  const before = await voices(page);
  // Someone else's page: this tab sees it with its own next render.
  await server(page, "add", "oboe-1");
  await row(page, "stray").click();
  await page.waitForTimeout(500);
  await menu(page, "Flytt til usorterte");
  await page.keyboard.press("Escape");
  await poll(page);
  ok("a page with no result yet waits among the files", await page.getByText("I kø", { exact: true }).first().isVisible());
  ok("and is not called uncategorised", !/kategorisert/i.test(await page.locator(".main-content").innerText()));
  ok("the voices are those of the last result", (await voices(page)) === before.replace("trumpet,", ""), await voices(page));
  await server(page, "read", "done");
  await poll(page);
  await server(page, "finish", { "oboe-1": "oboe" });
  await poll(page);
  ok("the new result places it", /oboe/.test(await voices(page)), await voices(page));
  await page.close();
}
{
  const page = await open("first-time");
  ok("first time: no title and no voices yet", (await title(page)) === null && (await voices(page)) === "", `${await title(page)} ${await voices(page)}`);
  ok("first time: no upload button", (await upload(page).count()) === 0);
  await shot(page, "first-time");
  await server(page, "finish", {});
  await poll(page);
  ok("first time: both come with the result", (await title(page)) === "Loch Lomond" && (await voices(page)) !== "", await voices(page));
  await page.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : "all ok");
process.exit(failed ? 1 : 0);
