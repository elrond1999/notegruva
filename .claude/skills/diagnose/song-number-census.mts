/**
 * Library-wide census of song books (docs/spec/note-set-status.md, *Page
 * order within a voice*, rule 3, and *Missing songs in a song book*), with
 * this checkout's rules on the stored OCR text of every done set. Read-only.
 *
 *   npx tsx .claude/skills/diagnose/song-number-census.mts
 *
 * Prints:
 *
 * - every set with a voice the song numbers order (`isSongBookVoice`), and
 *   per voice its pages in scan order, the order the app shows now (stored
 *   hints) and after "Kjør på nytt → Analyse" (hints re-read, see
 *   `library-pages.mts`), plus the songs `missingSongs` says it may lack;
 * - every voice outside the song books whose order an Analyse would change;
 * - voices with exactly two pages that start with different song numbers
 *   (the rule needs three), and the song headings read outside the song
 *   books, so a false heading shows.
 *
 * A cell is `<sort_order>{songs}`. 2026-12-15: 125 done sets, 2,684 part
 * pages; two song books, 10 voices ordered by song number, 2 flagged, both
 * true.
 */
import { isSongBookVoice, sortPagesInPart } from "../../../apps/web/src/lib/page-order.ts"
import { missingSongs, songRangeText } from "../../../apps/web/src/app/notesett/[id]/_components/voice-completeness.ts"
import { asEntry, byVoice, loadLibraryPages, rereadHints, voiceName, type LibraryPage } from "./library-pages.mts"

const rows = loadLibraryPages()
const voices = byVoice(rows)
const sets = new Map<string, LibraryPage[][]>()
for (const list of voices.values()) sets.set(list[0].set, [...(sets.get(list[0].set) ?? []), list])

const songsOf = (r: LibraryPage) => rereadHints(r).songs ?? []
const cell = (r: LibraryPage) => `${r.so}{${songsOf(r).join("+")}}`
const order = (list: LibraryPage[], hints: "stored" | "reread") =>
  (sortPagesInPart(list.map((r) => asEntry(r, hints === "stored" ? r.po : rereadHints(r))) as never[]) as {
    id: string
  }[]).map((e) => e.id)
const cells = (list: LibraryPage[], ids: string[]) => ids.map((id) => cell(list.find((r) => r.id === id)!)).join(" ")
const same = (a: string[], b: string[]) => a.join() === b.join()

console.log(`library: ${sets.size} done sets, ${voices.size} voices, ${rows.length} part pages\n`)

let bookVoices = 0
let flaggedVoices = 0
const outside: string[] = []
for (const setVoices of sets.values()) {
  const title = setVoices[0][0].title
  const entries = (list: LibraryPage[]) => list.map((r) => asEntry(r, rereadHints(r)))
  const songBook = setVoices.some((list) => isSongBookVoice(entries(list)))
  if (!songBook) {
    for (const list of setVoices) {
      if (list.length < 2) continue
      const before = order(list, "stored")
      const after = order(list, "reread")
      if (!same(before, after)) {
        outside.push(`${title} / ${voiceName(list[0])}\n     now:   ${cells(list, before)}\n     after: ${cells(list, after)}`)
      }
    }
    continue
  }
  const flagged = missingSongs(
    setVoices.map((list) => ({ key: list[0].id, pageSongs: list.map(songsOf) })),
    true,
  )
  console.log(`${title}: ${setVoices.length} voices, ${setVoices.flat().length} part pages`)
  for (const list of setVoices) {
    const ordered = isSongBookVoice(entries(list))
    if (ordered) bookVoices++
    const lacks = flagged.get(list[0].id)
    if (lacks) flaggedVoices++
    const scan = list.map((r) => r.id)
    const now = order(list, "stored")
    const after = order(list, "reread")
    console.log(
      `  ${voiceName(list[0])} (${list.length} pages)${ordered ? "" : ", not ordered by song"}${lacks ? `  -> "kan mangle sang ${songRangeText(lacks)}"` : ""}`,
    )
    console.log(`     scan:  ${cells(list, scan)}`)
    if (!same(now, scan)) console.log(`     now:   ${cells(list, now)}`)
    if (!same(after, scan)) console.log(`     after: ${cells(list, after)}`)
  }
  console.log("")
}
console.log(`voices ordered by song number: ${bookVoices}; flagged as missing songs: ${flaggedVoices}\n`)

console.log(`voices outside the song books whose order an Analyse changes: ${outside.length}`)
for (const line of outside) console.log(`  ${line}`)

const thin: string[] = []
const heads = new Map<string, number>()
for (const setVoices of sets.values()) {
  for (const list of setVoices) {
    const starts = new Set(list.map((r) => songsOf(r)[0]).filter((n) => n !== undefined))
    if (starts.size === 2) thin.push(`${list[0].title} / ${voiceName(list[0])}: ${list.map(cell).join(" ")}`)
  }
  if (setVoices.some((list) => isSongBookVoice(list.map((r) => asEntry(r, rereadHints(r)))))) continue
  for (const r of setVoices.flat()) {
    if (songsOf(r).length === 0) continue
    const key = `${r.title}: {${songsOf(r).join("+")}}`
    heads.set(key, (heads.get(key) ?? 0) + 1)
  }
}
console.log(`\nvoices with two pages that start with different song numbers (not ordered): ${thin.length}`)
for (const t of thin.slice(0, 14)) console.log(`   ${t}`)
console.log(`\nsong numbers read outside the song books (pages, by set):`)
for (const [k, n] of [...heads].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`   ${n}x ${k}`)
