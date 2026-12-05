// Drive the live Styreportalen with the app's real page objects. Run from apps/web:
//   npx tsx --env-file=.env.local ../../.claude/skills/styreportalen-docs/portal.mts <cmd> [args] [<cmd> [args]...]
// Opens a headed Chromium; the user signs in by hand (never type credentials for them).
// The session lives in memory only. Commands run in order in one session:
//   list                          print the band's voices (hidden ones included)
//   propose '<json AssignedInstrument[]>'   print proposeMissingVoices for the live list
//   exists '<name>'               search the "Søk" box for an exact name (read-only)
//   create '<name>' '<gruppe>'    WRITE: add a voice (ask the user first)
//   delete '<name>'               WRITE: delete a voice, only if exactly that row is selected
//   entry '<externalId>'          does the note set entry exist (read-only)
//   files '<externalId>' '<stemme>'   notefil ids tagged with that voice (read-only)
//   entry-voices '<externalId>'   every voice the entry has a file for (read-only)
//   complete '<externalId>'       the entry's Komplett flag (read-only)
//   set-complete '<externalId>' ja|nei   WRITE: set Komplett and read it back (ask first)
//   archive                       print the Notearkiv list of entries (read-only)
//   match '<title>' '<arranger>'     ('' for none) which listed entries a first upload of <title> would offer (read-only)
//   delete-file '<externalId>' '<notefilId>' '<stemme>'   WRITE: delete one notefil (ask first)
//   create-entry '<title>'        WRITE: create a note set entry with only a title (ask first)
//   upload '<externalId>' '<stemme>' '<label>'   WRITE: upload a one-page test PDF tagged <stemme>
//                                 '<a>+<b>' as <stemme> is a shared part: one file under both voices
//                                 ('Cornet 1+Trumpet 1'); prints how the entry lists the file
//   replace '<externalId>' '<stemme>' '<label>'  WRITE: what a re-sync does for a changed voice:
//                                 upload <label>, find its new id, delete the one file it replaces
//   delete-entry '<externalId>' '<title>'        WRITE: delete the entry, only if its heading has <title>
// '@last' as an <externalId> means the entry the last create-entry made.
//   shot '<file.png>'             screenshot the current page
import { createRequire } from "node:module"
import type { Browser } from "playwright"
import type Sharp from "sharp"
import { assemblePdf } from "@/lib/external/pdf-assemble"
import { CreatePage } from "@/lib/external/styreportalen/pages/create"
import { matchEntries } from "@/lib/external/styreportalen/entry-match"
import { ArchivePage } from "@/lib/external/styreportalen/pages/archive"
import { EntryPage } from "@/lib/external/styreportalen/pages/entry"
import { UploadPage } from "@/lib/external/styreportalen/pages/upload"
import { VoicesPage } from "@/lib/external/styreportalen/pages/voices"
import { isGruppe, proposeMissingVoices } from "@/lib/external/styreportalen/voice-plan"

// playwright and sharp are installed in apps/web, not next to this skill.
const requireWeb = createRequire(`${process.cwd()}/`)
const { chromium } = requireWeb("playwright") as {
  chromium: { launch(o: { headless: boolean }): Promise<Browser> }
}
const sharp = requireWeb("sharp") as typeof Sharp

const ROOM_URL = "https://drift.styreportalen.no/room/owFvtNPNcJ53bndQfXRN"
const args = process.argv.slice(2)
if (args.length === 0) {
  console.log("usage: portal.mts list | propose <json> | exists <name> | create <name> <gruppe> | delete <name> | entry <id> | files <id> <stemme> | entry-voices <id> | archive | match <title> <arranger> | delete-file <id> <notefilId> <stemme> | shot <file> ...")
  process.exit(0)
}

const browser = await chromium.launch({ headless: false })
const page = await browser.newPage()
page.setDefaultTimeout(60_000)
const voices = new VoicesPage(page)
let lastId = ""
const entryId = (arg: string) => (arg === "@last" ? lastId : arg)

try {
  await page.goto(ROOM_URL)
  console.log("sign in in the Chromium window (10 min)...")
  await page.getByRole("button", { name: "Moduler" }).first().waitFor({ timeout: 10 * 60_000 })

  for (let i = 0; i < args.length; ) {
    const cmd = args[i++]
    if (cmd === "list") {
      await voices.open()
      for (const v of await voices.list()) console.log(`${v.name}\t${v.gruppe}${v.hidden ? "\t(skjult)" : ""}`)
    } else if (cmd === "propose") {
      await voices.open()
      console.log(JSON.stringify(proposeMissingVoices(JSON.parse(args[i++]), await voices.list()), null, 1))
    } else if (cmd === "exists") {
      const name = args[i++]
      await voices.open()
      console.log(`exists ${name}: ${await voices.exists(name)}`)
    } else if (cmd === "create") {
      const name = args[i++]
      const gruppe = args[i++]
      if (!isGruppe(gruppe)) throw new Error(`unknown Instrumentgruppe "${gruppe}"`)
      await voices.open()
      console.log(`${name} (${gruppe}): ${await voices.create({ name, gruppe })}`)
    } else if (cmd === "delete") {
      const name = args[i++]
      await voices.open()
      const classes = () =>
        page.locator("table tbody tr").evaluateAll((trs) =>
          trs.map((tr) => [(tr.children[1] as HTMLElement | undefined)?.innerText.trim() ?? "", tr.className]),
        )
      const before = await classes()
      await page.locator("table tbody tr td").filter({ hasText: name }).first().click()
      const changed = (await classes()).filter((r, k) => r[1] !== before[k]?.[1])
      if (changed.length !== 1 || changed[0][0] !== name) {
        throw new Error(`selection is not exactly "${name}": ${JSON.stringify(changed)}; not deleting`)
      }
      await page.getByRole("button", { name: /Slett stemme/i }).first().click()
      await page.locator(".swal2-popup .swal2-confirm").click()
      await page.locator(".swal2-popup").waitFor({ state: "hidden" })
      console.log(`deleted ${name}`)
    } else if (cmd === "entry") {
      const id = entryId(args[i++])
      console.log(`entry ${id} exists: ${await new EntryPage(page, id).exists()}`)
    } else if (cmd === "files") {
      const id = entryId(args[i++])
      const stemme = args[i++]
      console.log(`files ${stemme}: ${JSON.stringify(await new EntryPage(page, id).notefilIds(stemme))}`)
    } else if (cmd === "entry-voices") {
      const id = entryId(args[i++])
      console.log(`voices in ${id}: ${JSON.stringify(await new EntryPage(page, id).voiceLabels())}`)
    } else if (cmd === "complete") {
      const id = entryId(args[i++])
      console.log(`complete ${id}: ${await new EntryPage(page, id).complete()}`)
    } else if (cmd === "set-complete") {
      const [id, value] = [entryId(args[i++]), args[i++]]
      if (value !== "ja" && value !== "nei") throw new Error(`set-complete wants ja or nei, got "${value}"`)
      const entry = new EntryPage(page, id)
      await entry.setComplete(value === "ja")
      console.log(`complete ${id}: now ${await entry.complete()}`)
    } else if (cmd === "archive") {
      const archive = new ArchivePage(page)
      await archive.open()
      const { entries, complete } = await archive.list()
      for (const e of entries) console.log(`${e.archiveNumber ?? "?"}\t${e.externalId}\t${e.title}\t${e.arranger ?? ""}\t${e.fileCount ?? "?"} filer`)
      console.log(`${entries.length} entries${complete ? "" : " (NOT the whole list)"}`)
    } else if (cmd === "match") {
      const title = args[i++]
      const arranger = args[i++] ? [args[i - 1]] : []
      const archive = new ArchivePage(page)
      await archive.open()
      console.log(JSON.stringify(matchEntries({ title, arranger }, (await archive.list()).entries), null, 1))
    } else if (cmd === "delete-file") {
      const [id, notefilId, stemme] = [entryId(args[i++]), args[i++], args[i++]]
      await new EntryPage(page, id).deleteNotefil(notefilId, stemme)
      console.log(`deleted notefil ${notefilId} (${stemme})`)
    } else if (cmd === "create-entry") {
      const title = args[i++]
      const create = new CreatePage(page)
      await create.open()
      await create.fillMetadata({ title, composer: [], arranger: [], comment: "" })
      lastId = await create.submit()
      console.log(`created entry ${lastId} (${title})`)
    } else if (cmd === "upload" || cmd === "replace") {
      const [id, stemme, label] = [entryId(args[i++]), args[i++], args[i++]]
      const entry = new EntryPage(page, id)
      const before = cmd === "replace" ? await entry.notefilIds(stemme) : []
      if (cmd === "replace" && before.length !== 1) throw new Error(`replace wants exactly one ${stemme} file, found ${JSON.stringify(before)}`)
      const upload = new UploadPage(page, id)
      await entry.goToUploadPage()
      await upload.defuseBeforeUnload()
      const png = await sharp({
        create: { width: 800, height: 1100, channels: 3, background: "#ffffff" },
      })
        .composite([{ input: Buffer.from(`<svg width="800" height="200"><text x="40" y="120" font-size="64">${label}</text></svg>`), top: 100, left: 0 }])
        .png()
        .toBuffer()
      await upload.uploadOne({ filename: label, content: await assemblePdf([{ png }]) })
      const members = stemme.includes("+") ? stemme.split("+").map((m) => m.trim()) : undefined
      const voices = await upload.assignVoiceToRow(label, [{ label: members ? label : stemme, members }])
      const matched = voices[0] ?? stemme
      await upload.commit()
      await entry.verifyVoiceUploaded(matched)
      console.log(`uploaded ${label} as ${voices.join(" + ")}`)
      if (voices.length > 1) {
        const ids = await entry.notefilIds(matched, { shared: true })
        console.log(`shared file ids by ${matched}: ${JSON.stringify(ids)}`)
        for (const id of ids) {
          const cells = await page.locator(`.MuiDataGrid-row[data-id="${id}"] [role=gridcell]`).allInnerTexts()
          console.log(`  ${id}: ${JSON.stringify(cells)}`)
        }
      }
      if (cmd === "replace") {
        const fresh = await entry.waitForNewNotefils(matched, new Set(before))
        console.log(`old ${before[0]}, new ${JSON.stringify(fresh)}`)
        if (fresh.length !== 1) throw new Error("expected exactly one new file; not deleting")
        await entry.deleteNotefil(before[0], matched)
        console.log(`after replace: ${JSON.stringify(await entry.notefilIds(matched))}`)
      }
    } else if (cmd === "delete-entry") {
      const [id, title] = [entryId(args[i++]), args[i++]]
      const entry = new EntryPage(page, id)
      if (!(await entry.exists())) throw new Error(`entry ${id} does not exist`)
      const heading = (await page.locator("h1, h2, h3, h4").first().innerText()).trim()
      if (!heading.includes(title)) throw new Error(`heading "${heading}" lacks "${title}"; not deleting`)
      page.once("dialog", (d) => void d.accept().catch(() => {}))
      // The red trash button top-right of the heading.
      await page.locator("button.btn-danger").first().click()
      const swal = page.locator(".swal2-popup .swal2-confirm")
      await swal.waitFor({ state: "visible", timeout: 10_000 })
      await swal.click()
      // The portal goes back to the list once the entry is gone.
      await page.waitForURL(/\/notearchive\/notes/, { timeout: 30_000 })
      console.log(`delete-entry ${id}: now exists=${await new EntryPage(page, id).exists()}`)
    } else if (cmd === "shot") {
      await page.screenshot({ path: args[i++] })
    } else {
      throw new Error(`unknown command "${cmd}"`)
    }
  }
} catch (err) {
  console.error("ERROR:", err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await browser.close()
}
