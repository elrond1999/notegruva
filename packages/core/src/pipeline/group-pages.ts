import { isMovementTitle, type Credits, type PageType } from "@notegruva/parser"
import { setsOfEdition, type EditionSet } from "./editions.js"

/**
 * Sorting uploaded pages into songs by the title printed on them, and
 * matching each song against the note sets that already exist.
 *
 * Used by batch ingestion (the home-page drop zone, SFTP and email): files
 * arrive without saying which note set they belong to. After Phase 1 has
 * OCR'd every page, the pages of a batch are grouped here, in upload order.
 * See docs/spec.md, *Batch ingestion*.
 *
 * Pure: no I/O, deterministic. The caller supplies per-page titles, page
 * types and credits from the parse stage.
 */

export interface PageEvidence {
  id: string
  /** Title the parser picked for the page ("" when none). */
  title: string
  pageType: PageType | null
  /** Arranger names the parser found on the page. */
  arrangers?: string[]
  /** Whether the parser found any credit (composer, arranger, lyricist,
   *  artist) on the page. A cover page without one is a part page whose
   *  largest line happened to look like a title, so it is not trusted. */
  credited?: boolean
  /** Fingerprints of the print: a catalog number or copyright line printed
   *  on every page of one piece (`footerFingerprints` in @notegruva/parser),
   *  and a store's order number printed in the margin of every page of one
   *  purchase (`order:<number>`, `orderFingerprint`). */
  fingerprints?: string[]
  /** The song's name as a part prints it small on every page, in the line
   *  at the top or bottom beside the page number ("Mambo - 2"), the page
   *  number removed (`runningTitles`). It only points at a song the batch
   *  has found by other means: it never starts or names one. */
  runningTitles?: string[]
  /** True for a page that prints a numbered part ("Part 1 in Bb"), false for
   *  page 1 of an ordinary one. Undefined when the page does not say. */
  numberedPart?: boolean
}

export interface DocumentEvidence {
  id: string
  /** Pages in page order. */
  pages: PageEvidence[]
  /** True for unsorted pages left from an earlier batch, or moved to the
   *  staging area by a person: pages that are not part of the batch being
   *  grouped. Each such page is placed on its own evidence only (a matching
   *  title, or the same catalog number). Scan order says nothing about it:
   *  what was scanned next to it is gone, placed or picked apart by hand. */
  earlier?: boolean
}

/** Why grouping is unsure about a group: no strong title was read, or the
 *  only one is a title page that nothing else in the batch confirms. */
export type UnsureReason = "no-title" | "unconfirmed-title"

export interface PageGroup {
  /** Page ids in upload order. */
  pageIds: string[]
  /** Normalized title the group was matched on, or null. */
  title: string | null
  /** Every usable title read on the group's pages, heaviest first. For an
   *  unsure group these are all weak: one part page's largest line each,
   *  still worth a try against note sets that already exist. */
  titles: string[]
  /** Normalized arranger names found on the group's pages. */
  arrangers: string[]
  unsure: UnsureReason | null
}

/** Whether the parser found any credit on a page. */
export function hasAnyCredit(credits: Credits): boolean {
  return (
    credits.composers.length > 0 ||
    credits.arrangers.length > 0 ||
    credits.lyricists.length > 0 ||
    credits.recordingArtists.length > 0
  )
}

/** A credited cover or an overview page prints the real title in large
 *  type; a part page's "largest line" is sometimes noise, so it counts for
 *  less. */
const TITLE_PAGE_WEIGHT = 3
const PART_PAGE_WEIGHT = 1

/** A title is only evidence of a song once it carries this much weight: a
 *  title page, or two part pages that agree. One part page's largest line
 *  alone never starts or names a song. */
export const STRONG_TITLE_WEIGHT = 2

/** Normalized Levenshtein similarity at or above which two titles match. */
export const TITLE_MATCH_SIMILARITY = 0.8

/** Containment ("Loch Lomond" in "Loch Lomond arr Ralph Ford") only counts
 *  when both titles are at least this long and the shorter one has at least
 *  two words, so "Fine" or a stamp's "Tilhorer" doesn't swallow a set. */
const CONTAINMENT_MIN_LENGTH = 6
const CONTAINMENT_MIN_WORDS = 2
/** Below this many letters (spaces dropped), containment must be exact. */
const FUZZY_CONTAINMENT_MIN_LENGTH = 10

/** Shorter normalized titles are treated as no title at all. */
const MIN_TITLE_LENGTH = 3

/** Below the strict match, a misread title ("Eliot Morketida" for "Et lys
 *  imot mørketida") still keeps most of its letters or a long word. That is
 *  only evidence together with an arranger both sides name. */
const SIMILAR_TITLE_SIMILARITY = 0.6
const SHARED_WORD_MIN_LENGTH = 6

/**
 * Words a part page prints large that are not a title. A "title" made only
 * of these is OCR's largest line on a page with no printed title: a tempo
 * or expression mark ("Allegro", "56 Gently", "Slowly with tender
 * emotion"), a playing instruction, a cue label ("3rd Trb."), a navigation
 * word, or the small words that join them. Real titles made only of such
 * words are rare enough to give up on.
 */
const NOTATION_WORDS = new Set([
  // Playing instructions and navigation.
  "accel", "arco", "cantabile", "coda", "con", "cresc", "decresc", "dim", "div", "divisi",
  "dolce", "espr", "fine", "legato", "marc", "meno", "molto", "mute", "mutes", "open", "piu",
  "pizz", "poco", "rall", "rit", "ritard", "segno", "senza", "sim", "simile", "soli", "solo",
  "sord", "stacc", "sub", "subito", "tacet", "tempo", "tutti", "unis", "cue", "cues", "opt",
  "optional", "play", "repeat", "capo", "dal", "lib", "trio", "verse", "chorus", "intro",
  "bridge", "outro",
  // Tempo and expression, Italian.
  "adagio", "aggressive", "aggressively", "agitato", "allargando", "allegretto", "allegro", "andante", "andantino", "anima",
  "animato", "assai", "brillante", "brio", "calando", "crescendo", "diminuendo", "energico",
  "espressivo", "forte", "fortissimo", "fuoco", "giocoso", "grave", "grazioso", "larghetto",
  "largo", "leggiero", "lento", "istesso", "maestoso", "marcato", "marcia", "mezzo",
  "misterioso", "mysterioso", "moderato", "morendo", "mosso", "moto", "non", "pesante", "pianissimo", "piano",
  "presto", "prestissimo", "primo", "rallentando", "ritenuto", "ritmico", "rubato", "scherzando",
  "sempre", "sforzando", "smorzando", "sonore", "sostenuto", "spirito", "stringendo", "tranquillo",
  "troppo", "vivace", "vivo",
  // Tempo and expression, English, with the words that join them (words of
  // one or two letters are already notation, see `isNotationWord`).
  "and", "bit", "bright", "brightly", "broad", "broadly", "delicate", "driving", "easy", "emotion",
  "expression", "fast", "faster", "feel", "feeling", "flowing", "freely", "gentle", "gently",
  "groove", "half", "heavy", "heavily", "joyful", "joyfully", "joyous", "less", "light",
  "joyously", "lightly", "little", "lively", "majestic", "majestically", "moderately", "more", "motion",
  "moving", "much", "mysterious", "mysteriously", "not", "playful", "playfully", "quick", "quickly",
  "reflectively", "richly", "calmly", "slightly", "somewhat", "slow", "slower", "slowly", "smoothly", "solemn", "solemnly", "stately", "steady",
  "straight", "sweetly", "swing", "shuffle",
  "ballad", "rock", "latin", "march", "waltz", "tender", "tenderly", "the", "three", "time", "too", "very",
  "warmly", "with",
  // Tempo and expression, Norwegian and Dutch, without accents as
  // `normalizeTitle` leaves them. Words that are titles on their own are left
  // out: "Stille", "Mars", French "mer" ("La Mer").
  "bredt", "bredere", "drivende", "energisk", "folelse", "fortere", "fritt", "friskt", "hoytidelig", "hurtig",
  "hurtigere", "inderlig", "kraftig", "langsom", "langsomt", "langsommere", "lett", "litt", "livlig", "livligere",
  "majestetisk", "marsj", "marsjtempo", "med", "meget", "moderat", "muntert", "mykt", "rask", "raskere", "raskt",
  "rolig", "roligere", "sakte", "saktere", "syngende", "tungt", "uttrykk", "vals", "valsetempo",
  "energiek", "gematigd", "gevoel", "krachtig", "langzaam", "langzamer", "levendig", "marstempo", "met",
  "opgewekt", "plechtig", "rustig", "rustiger", "snel", "sneller", "statig", "uitdrukking", "vloeiend", "vlug",
  "vlugger", "vrolijk", "wals", "walstempo", "zacht", "zangerig", "zeer",
  // Instrument abbreviations, as printed on cue notes inside a part.
  "asx", "bar", "bari", "bsn", "bsx", "cls", "drs", "euph", "fls", "hns", "perc", "picc", "sax", "saxes", "ssx", "str",
  "tba", "tbn", "timp", "tpt", "tpts", "trb", "trbs", "trp", "tsx", "vla", "vln",
  // Part numbers of a flexible arrangement ("PART 3", "Part 4 in Bb"), printed
  // as the staff label on every page of its score: on 2026-11-16 three score
  // pages became a set named "Part 3".
  "part",
  // Instrument names, as printed on a part label or an instrumentation list
  // ("2-Bb Tenor Saxophone", "3-1st Bb Cornet/Trumpet"). A title that only
  // names a part is no title; "Trumpet Voluntary" keeps its other word.
  "alto", "baritone", "bass", "bassoon", "bells", "cello", "clarinet", "clarinets", "conductor",
  "cornet", "cornets", "cymbal", "cymbals", "drum", "drums", "euphonium", "flugelhorn", "flute",
  "flutes", "french", "glockenspiel", "guitar", "horn", "horns", "mallet", "mallets", "oboe", "oboes",
  "percussion", "piccolo", "saxophone", "saxophones", "score", "snare", "soprano", "tenor", "timpani",
  "trombone", "trombones", "trumpet", "trumpets", "tuba", "tubas", "viola", "violin", "xylophone",
  // Credit words printed where a composer would be ("Trad.", seen as a
  // title page's title on 2026-10-25).
  "trad", "traditional",
])

/**
 * Lowercase, fold diacritics and the Norwegian letters (OCR drops them
 * inconsistently, so "Gå" and "Ga" must compare equal), keep only letters,
 * digits and single spaces.
 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/å/g, "a")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

/** A chord symbol as it reads once normalized ("bb7", "ebsus", "fm7",
 *  "cmaj7"; the slash of "Eb/G" is already a space). A bass part's chord line
 *  named a set "Eb Bb7 Eb" on 2026-11-16. */
const CHORD_SYMBOL = /^[a-g][b#]?(?:m|maj|min|dim|aug|sus|add)?\d{0,2}$/

/** Rehearsal letters, bar numbers and ordinals ("1st"), dynamics ("mp",
 *  "sfz"), the words above, and stray glyphs: what OCR finds as the
 *  largest line on a part page that prints no title. A title of only one-
 *  and two-letter words is rare enough to give up. */
function isNotationWord(word: string): boolean {
  return (
    word.length <= 2 ||
    /^\d+$/.test(word) ||
    /^\d+(st|nd|rd|th)$/.test(word) ||
    /^[pmfszr]{1,4}$/.test(word) ||
    CHORD_SYMBOL.test(word) ||
    NOTATION_WORDS.has(word)
  )
}

/** Month names a date prints, short and long, English and Norwegian. "jul"
 *  and "mai" are left out: "Hjem til jul" is a title. */
const MONTHS = new Set([
  "jan", "january", "januar", "feb", "february", "februar", "mar", "march", "mars", "apr", "april",
  "may", "jun", "june", "juni", "july", "juli", "aug", "august", "sep", "sept", "september",
  "oct", "october", "okt", "oktober", "nov", "november", "dec", "december", "des", "desember",
])

/** A date stamp: a day number right before a month, with a clock on the line
 *  (another short number; a year does not count, so "9. april 1940" stays a
 *  title). A phone's status bar on a printed screenshot ("Filer 20:44 søn.
 *  26. okt.", OCR'd as "I nc zu.44 s0n. 26. okt.") was read as the title of
 *  two pages on 2026-11-16, and they made a set. */
function isDateStamp(words: string[]): boolean {
  const shortNumbers = words.filter((w) => /^\d{1,2}$/.test(w)).length
  return shortNumbers >= 2 && words.some((w, i) => MONTHS.has(w) && /^\d{1,2}$/.test(words[i - 1] ?? ""))
}

/** Copyright societies, printed after a credit ("By ROBERT W. SMITH
 *  (ASCAP)"). */
const RIGHTS_SOCIETIES = new Set(["ascap", "bmi", "sesac", "socan", "gema", "tono", "stim", "koda", "teosto"])

/** A line with more words than this is prose or a notice, not a title: a
 *  copyright notice OCR'd as one line ("This arrangement Copyright © … Fox Film
 *  Music Corporation …", 18 words) named a set on 2026-11-17, as did a
 *  publisher's note on the inside cover. Long real titles have about eight
 *  ("It's Beginning to Look a Lot Like Christmas"). */
const MAX_TITLE_WORDS = 12

/** Words a credit puts before "by". */
const CREDIT_VERBS = ["arranged", "composed", "written", "orchestrated", "transcribed", "adapted", "music", "words", "lyrics"]

/**
 * A credit whose start the scan or a split cut off: "nged by PAUL LAVENDER",
 * OCR'd once as "A unged by PAUL LAVENDER" (2026-11-17, two pages made a set
 * of that name). "by" comes right after a credit verb or the end of one, at
 * most two words in. "Stand by Me" stays a title: "stand" ends no credit verb.
 */
function isCutCredit(words: string[]): boolean {
  const at = words.indexOf("by")
  if (at < 1 || at > 2) return false
  const before = words[at - 1]
  // OCR may misread the first letter of the cut end ("unged" for "nged").
  const tails = [before, before.slice(1)].filter((w) => w.length >= 3)
  return CREDIT_VERBS.some((verb) => tails.some((tail) => verb.endsWith(tail)))
}

/**
 * A line that is printed large but is not the piece's title: a credit
 * ("By Robert W. Smith (ASCAP)"), an ownership stamp ("TILHØRER", "Store
 * Bergan Skolekorps", "Property of"), or a sheet-music store's watermark
 * ("Order 5779807 | copies purchased by ..."). Seen as page titles on
 * 2026-10-29; a stamp on an overview page named a song "tilhorer".
 */
function isNoiseLine(words: string[]): boolean {
  const first = words[0]
  if (first === "by" || first === "property") return true
  if (words.length > MAX_TITLE_WORDS) return true
  if (isDateStamp(words) || isCutCredit(words)) return true
  return words.some(
    (w, i) =>
      RIGHTS_SOCIETIES.has(w) ||
      w === "tilhorer" ||
      w === "purchased" ||
      w.endsWith("korps") ||
      (w === "order" && /^\d{4,}$/.test(words[i + 1] ?? "")),
  )
}

/** A bar number and one adverb, English or Norwegian: an expression mark over
 *  the music ("70 Richly", "231 Calmly", "70 Nydelig"). The list above cannot hold them all, and one
 *  it lacks names a set after it: the second pages of *Holiday Cheer*, scanned
 *  as files of their own, became the set "70 Richly" (2026-11-22). */
function isBarNumberedMark(words: string[]): boolean {
  return words.length === 2 && /^\d{1,3}$/.test(words[0]) && /^[a-z]{3,}(?:ly|ligt?)$/.test(words[1])
}

/** A numbered credit ending in a catalogue reference, read as a title. */
export function isCatalogCreditTitle(title: string): boolean {
  return /^\d+\s+\p{L}[\p{L}.'’−-]*(?:\s+\p{L}[\p{L}.'’−-]*)+,\s*\d+\s+op\.?\s*\d+\s*$/iu.test(title.trim())
}

/** The normalized title, or null when it is too short, only notation
 *  words, or a credit, stamp or watermark. Exported for the analyze
 *  merge's part-page title vote. */
export function usableTitle(title: string): string | null {
  // A metronome mark or its swing sign: "Easy Three (\u2669= 62)", "Easy Swing(+ = )".
  if (title.includes("=") || isCatalogCreditTitle(title)) return null
  const normalized = normalizeTitle(title)
  if (normalized.length < MIN_TITLE_LENGTH) return null
  const words = normalized.split(" ")
  return words.every(isNotationWord) || isBarNumberedMark(words) || isNoiseLine(words) ? null : normalized
}

/** Whether two titles, either possibly missing, name the same piece once
 *  normalized: a spelling-only change is not a new title. */
export function sameTitle(a: string | null | undefined, b: string | null | undefined): boolean {
  return usableTitle(a ?? "") === usableTitle(b ?? "")
}

function levenshteinDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = prev[0]
    prev[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = prev[j]
      prev[j] =
        a[i - 1] === b[j - 1] ? diagonal : 1 + Math.min(diagonal, above, prev[j - 1])
      diagonal = above
    }
  }
  return prev[b.length]
}

export function levenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length)
  if (maxLen === 0) return 1
  return 1 - levenshteinDistance(a, b) / maxLen
}

/** The fewest edits that turn `needle` into some substring of `haystack`
 *  (Levenshtein with free start and end in the haystack). */
function substringDistance(needle: string, haystack: string): number {
  // prev[j]: edits to turn the needle read so far into a substring ending at j.
  let prev = new Array<number>(haystack.length + 1).fill(0)
  for (let i = 1; i <= needle.length; i++) {
    const row = [i]
    for (let j = 1; j <= haystack.length; j++) {
      const swap = prev[j - 1] + (needle[i - 1] === haystack[j - 1] ? 0 : 1)
      row.push(Math.min(swap, prev[j] + 1, row[j - 1] + 1))
    }
    prev = row
  }
  return Math.min(...prev)
}

/** Whether two normalized titles name the same piece. */
export function titlesMatch(a: string, b: string): boolean {
  if (a === b) return true
  if (levenshteinSimilarity(a, b) >= TITLE_MATCH_SIMILARITY) return true
  if (a.length < CONTAINMENT_MIN_LENGTH || b.length < CONTAINMENT_MIN_LENGTH) return false
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  if (shorter.split(" ").length < CONTAINMENT_MIN_WORDS) return false
  // Containment, fuzzy: OCR splits or glues words ("NOTREDAME"), misreads a
  // letter, and adds noise after a title ("NOTRE DAME FRE DME"). Spaces are
  // dropped, and a long enough title may differ in a fifth of its letters
  // (2026-11-18: one Hunchback batch became two sets on exactly that).
  const needle = shorter.replace(/ /g, "")
  const haystack = longer.replace(/ /g, "")
  const allowed =
    needle.length >= FUZZY_CONTAINMENT_MIN_LENGTH
      ? Math.floor(needle.length * (1 - TITLE_MATCH_SIMILARITY))
      : 0
  return substringDistance(needle, haystack) <= allowed
}

/** Whether two normalized titles print the same numbers. `titlesMatch`
 *  forgives one letter in five, and in "Flexibility 1" and "Flexibility 3",
 *  or two symphonies, that letter is the number: another piece. Asked of a
 *  running title, which is trusted less than the title the parser picks. */
export function sameNumbers(a: string, b: string): boolean {
  const numbers = (title: string) => (title.match(/\d+/g) ?? []).sort().join(" ")
  return numbers(a) === numbers(b)
}

/** Whether two normalized titles may name the same piece, a misread
 *  included: a strict match, most letters in common, or a shared long word. */
export function titlesSimilar(a: string, b: string): boolean {
  if (titlesMatch(a, b)) return true
  if (levenshteinSimilarity(a, b) >= SIMILAR_TITLE_SIMILARITY) return true
  const words = new Set(a.split(" ").filter((w) => w.length >= SHARED_WORD_MIN_LENGTH))
  return b.split(" ").some((w) => words.has(w))
}

/** An instrument list or a page of the full score: both name every
 *  instrument of the piece, and grouping treats them alike. */
function namesTheBand(pageType: PageType | null | undefined): boolean {
  return pageType === "overview" || pageType === "score"
}

/** A page whose title can be trusted: an overview or score page, or a cover that also
 *  carries a credit. `classifyPage` calls any page with a title and no
 *  instrument a cover, so a part page reading "Slower" is a cover too; the
 *  credit tells the real cover apart. Not on a page headed by one song of a
 *  book, with that song's credit ("9. Jingle Bells", the lower half of a page
 *  the splitter cut): a book's cover prints the book's name. */
function isTitlePage(page: PageEvidence): boolean {
  if (namesTheBand(page.pageType)) return true
  if (page.pageType !== "cover" || isMovementTitle(page.title)) return false
  return page.credited === true || (page.arrangers?.length ?? 0) > 0
}

/** A part page that prints its title with a credit beside it ("MAMBO",
 *  "Arranged by Michael Sweeney"): the first page of a part. Its title is
 *  the song's, not a tempo mark or a part label, but one part page alone
 *  is not a title page: it does not name a group (see `isTitlePage`). */
function creditedPartTitle(page: PageEvidence): string | null {
  if (isTitlePage(page) || namesTheBand(page.pageType)) return null
  if (page.credited !== true && (page.arrangers?.length ?? 0) === 0) return null
  return usableTitle(page.title)
}

/**
 * A full score is a run of score pages: every page lists the band's
 * staves. Only the first prints the title. On the others the largest line
 * OCR finds is a staff label or a dynamic, and the same label ("Picc.",
 * read as "Pice.") heads every page, so the pages confirm each other: on
 * 2026-11-16 the scores of two songs became a five-page set named "Pice.",
 * and 30 more score pages were cut loose one junk title at a time. So a
 * score or overview page right after another one is no title page; what it
 * reads still counts as a part page's title does. The piece-cluster stage
 * drops those titles instead (`withConfirmedScoreTitles`).
 */
function withoutScoreTitlePages(doc: DocumentEvidence): DocumentEvidence {
  return {
    ...doc,
    pages: doc.pages.map((page, i) =>
      namesTheBand(page.pageType) && namesTheBand(doc.pages[i - 1]?.pageType) ? { ...page, pageType: null } : page,
    ),
  }
}

/** A title page weighs as one only once confirmed (see
 *  `confirmedTitlePages`); without `confirmed`, every title page counts. */
function pageWeight(page: PageEvidence, confirmed?: Set<string>): number {
  const trusted = isTitlePage(page) && (confirmed === undefined || confirmed.has(page.id))
  return trusted ? TITLE_PAGE_WEIGHT : PART_PAGE_WEIGHT
}

/**
 * The title pages whose title something else confirms: another page of
 * the batch reads a matching title, or the batch's title hint does. One
 * title page alone is not enough to start a song: on 2026-10-29, 2 of 7
 * title pages had a wrong title ("2-Bb Tenor Saxophone", "3 YOUNG BAND"),
 * and each became a one-page set. An unconfirmed one can still be
 * confirmed by an existing note set, which the caller checks.
 */
function confirmedTitlePages(docs: DocumentEvidence[], hint: string | null): Set<string> {
  const pages = docs.flatMap((d) => d.pages)
  const titled = pages.flatMap((p) => {
    const title = usableTitle(p.title)
    return title ? [{ page: p, title }] : []
  })
  const confirmed = new Set<string>()
  for (const { page, title } of titled) {
    if (!isTitlePage(page)) continue
    const byHint = hint !== null && titlesMatch(hint, title)
    if (byHint || titled.some((o) => o.page.id !== page.id && titlesMatch(o.title, title))) {
      confirmed.add(page.id)
    }
  }
  return confirmed
}

/** "c:1968 ": the kind and the year of a copyright line. */
const COPYRIGHT_YEAR_LENGTH = 7

/** Two fingerprints name the same print: equal, catalog numbers one OCR
 *  misread apart ("BDM00030", "BDN00030"), or copyright lines of one year
 *  whose publisher is one misread apart ("molenaarnv", "molenaarnw": on
 *  2026-11-16 two of 70 footers of one piece read the second). */
function fingerprintsMatch(a: string, b: string): boolean {
  if (a === b) return true
  if (a.startsWith("cat:") && b.startsWith("cat:")) return levenshteinDistance(a, b) <= 1
  if (isOrderNumber(a) && isOrderNumber(b)) return orderNumbersMatch(a, b)
  return (
    a.startsWith("c:") &&
    a.slice(0, COPYRIGHT_YEAR_LENGTH) === b.slice(0, COPYRIGHT_YEAR_LENGTH) &&
    levenshteinDistance(a, b) <= 1
  )
}

function shareFingerprint(a: string[], b: string[]): boolean {
  return a.some((x) => b.some((y) => fingerprintsMatch(x, y)))
}

const fingerprintKind = (fp: string) => fp.slice(0, fp.indexOf(":"))

const isCatalogNumber = (fp: string) => fp.startsWith("cat:")

const isOrderNumber = (fp: string) => fp.startsWith("order:")

/**
 * A fingerprint that names one print by itself: a catalog number (one
 * piece) or a store's order number (one purchase). Pages from an earlier
 * batch are tied by these alone, and a run that carries one that pages of
 * another song carry is that song's, wherever it was scanned.
 */
const isPrintId = (fp: string) => isCatalogNumber(fp) || isOrderNumber(fp)

/**
 * Two order numbers are one when equal, or when one is the other with a
 * digit lost: the store's line is faint, and on 2026-11-19 Paddle read
 * "10010558" on one page of order 100105458. A digit read as another one is
 * not forgiven: the store numbers its orders in sequence, so a band's two
 * orders a minute apart differ in one digit.
 */
function orderNumbersMatch(a: string, b: string): boolean {
  return Math.abs(a.length - b.length) === 1 && levenshteinDistance(a, b) === 1
}

/** The same catalog number, letter for letter. The only footer evidence
 *  for a page from an earlier batch: a copyright line names a publisher and
 *  a year, not a piece, and a number one character off may be the next
 *  piece of a series ("BDM00030", "BDM00031"), which no scan order is there
 *  to tell apart from a misread. */
function shareCatalogNumber(a: string[], b: string[]): boolean {
  return a.some((fp) => isPrintId(fp) && b.includes(fp))
}

/** Two sides are different prints when both carry a fingerprint of the
 *  same kind and share none. A page whose catalog number was not read is
 *  no evidence either way. Order numbers never part two sides: a band may
 *  buy the same piece twice (a part more, a year later), so two orders can
 *  hold one piece. They only tie. */
function fingerprintsConflict(a: string[], b: string[]): boolean {
  if (shareFingerprint(a, b)) return false
  const kinds = new Set(a.filter((fp) => !isOrderNumber(fp)).map(fingerprintKind))
  return b.some((fp) => kinds.has(fingerprintKind(fp)))
}

function catalogNumbers(pages: PageEvidence[]): string[] {
  return pages.flatMap((p) => (p.fingerprints ?? []).filter((fp) => fp.startsWith("cat:")))
}

/** A song holding less than this share of a fingerprint's titled pages is
 *  a noise title on a few of its pages, not a second piece. */
const MINORITY_SHARE = 0.25

/**
 * Fingerprints not to trust in this grouping: ones read on many pages of
 * two songs with different strong titles. A copyright line names a
 * publisher and a year, and one publisher prints many pieces a year. A
 * few pages under another strong title don't count: on 2026-10-29,
 * "Mallet Percussion - 2" read on three pages of a 276-page song was one.
 */
function sharedFingerprints(docs: DocumentEvidence[], confirmed: Set<string>): Set<string> {
  const pages = docs.flatMap((d) => d.pages)
  const strong = weigh(pages, confirmed).strong()
  const songsOf = new Map<string, Map<string, number>>()
  for (const page of pages) {
    const title = usableTitle(page.title)
    const song = title ? strong.find((t) => titlesMatch(t, title)) : undefined
    if (!song) continue
    for (const fp of page.fingerprints ?? []) {
      const counts = songsOf.get(fp) ?? new Map<string, number>()
      counts.set(song, (counts.get(song) ?? 0) + 1)
      songsOf.set(fp, counts)
    }
  }
  const untrusted = new Set<string>()
  for (const [fp, counts] of songsOf) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0)
    const songs = [...counts.values()].filter((n) => n >= MINORITY_SHARE * total)
    if (songs.length > 1) untrusted.add(fp)
  }
  return untrusted
}

/**
 * Title weights, with matching titles ("Loch Lomond" and "Loch Lornond")
 * counted together under the first spelling seen. Insertion order breaks
 * ties, so the earliest title wins.
 */
class TitleWeights {
  private readonly weights = new Map<string, number>()

  add(title: string, weight: number): void {
    const key = [...this.weights.keys()].find((k) => titlesMatch(k, title)) ?? title
    this.weights.set(key, (this.weights.get(key) ?? 0) + weight)
  }

  addPage(page: PageEvidence, confirmed?: Set<string>): void {
    const title = usableTitle(page.title)
    if (title) this.add(title, pageWeight(page, confirmed))
  }

  /** Take back what a page that leaves the group added. */
  removePage(page: PageEvidence, confirmed?: Set<string>): void {
    const title = usableTitle(page.title)
    const key = title === null ? undefined : [...this.weights.keys()].find((k) => titlesMatch(k, title))
    if (key === undefined) return
    const left = (this.weights.get(key) ?? 0) - pageWeight(page, confirmed)
    if (left > 0) this.weights.set(key, left)
    else this.weights.delete(key)
  }

  /** Titles by weight, heaviest first. */
  ranked(): Array<{ title: string; weight: number }> {
    return [...this.weights]
      .map(([title, weight]) => ({ title, weight }))
      .sort((a, b) => b.weight - a.weight)
  }

  heaviest(): { title: string; weight: number } | null {
    return this.ranked()[0] ?? null
  }

  /** Titles with enough weight to be evidence of a song. */
  strong(): string[] {
    return this.ranked()
      .filter((t) => t.weight >= STRONG_TITLE_WEIGHT)
      .map((t) => t.title)
  }
}

function weigh(pages: PageEvidence[], confirmed?: Set<string>): TitleWeights {
  const weights = new TitleWeights()
  for (const page of pages) weights.addPage(page, confirmed)
  return weights
}

/** The title with the most weight among the pages, or null. */
function heaviestTitle(pages: PageEvidence[]): string | null {
  return weigh(pages).heaviest()?.title ?? null
}

/**
 * Cut one file into segments, one per song. A new segment starts when a
 * title page (an overview, or a cover with a credit) carries a title that
 * does not match the current segment, or when two consecutive pages agree
 * on such a title. One part page alone is not enough: its "largest line"
 * is sometimes a tempo marking. Pages without a usable title stay in the
 * current segment.
 */
export function splitSegments(doc: DocumentEvidence): PageEvidence[][] {
  const segments: PageEvidence[][] = []
  let current: PageEvidence[] = []
  doc.pages.forEach((page, i) => {
    const title = usableTitle(page.title)
    const currentTitle = heaviestTitle(current)
    let cut = false
    if (title && currentTitle && !titlesMatch(title, currentTitle)) {
      const nextTitle = usableTitle(doc.pages[i + 1]?.title ?? "")
      const confirmed = nextTitle !== null && titlesMatch(nextTitle, title)
      cut = isTitlePage(page) || confirmed
    }
    // A new catalog number that the next page repeats: a new piece, even
    // where no title was read.
    const print = catalogNumbers([page])
    const next = doc.pages[i + 1]
    if (fingerprintsConflict(catalogNumbers(current), print) && next && shareFingerprint(print, catalogNumbers([next]))) {
      cut = true
    }
    if (cut && current.length > 0) {
      segments.push(current)
      current = []
    }
    current.push(page)
  })
  if (current.length > 0) segments.push(current)
  return segments
}

/** Lowercased, diacritics folded, deduplicated: what `arrangersConflict`
 *  and `arrangersAgree` compare. */
export function normalizeNames(names: string[]): string[] {
  return [...new Set(names.map(normalizeTitle).filter((n) => n.length > 0))]
}

/** A surname shorter than this is an OCR fragment ("John M"), not a name. */
const MIN_SURNAME_LENGTH = 3
/** Surnames at least this long may differ by one letter after the first
 *  ("Mosd", "Muss" for "Moss") and still be the same person. */
const FUZZY_SURNAME_LENGTH = 4

function surname(name: string): string {
  return name.split(" ").at(-1) ?? name
}

/** The surnames worth comparing: fragments too short to be a name are
 *  dropped, so "John M" is an unread credit, not a different arranger. */
function surnames(names: string[]): string[] {
  return names.map(surname).filter((s) => s.length >= MIN_SURNAME_LENGTH)
}

/** Whether two OCR'd surnames are the same name: equal, one a prefix of
 *  the other ("Mos" for "Moss"), or, when long enough and starting with
 *  the same letter, one letter apart. "Moss" and "Ross" stay two people. */
function surnamesMatch(a: string, b: string): boolean {
  if (a === b) return true
  if (a.startsWith(b) || b.startsWith(a)) return true
  if (Math.min(a.length, b.length) >= FUZZY_SURNAME_LENGTH && a[0] === b[0]) {
    return levenshteinDistance(a, b) <= 1
  }
  return false
}

function shareSurname(a: string[], b: string[]): boolean {
  return a.some((x) => b.some((y) => surnamesMatch(x, y)))
}

/** Arrangers conflict only when both sides name someone and no surname is
 *  shared: an unread or fragmentary credit is not evidence of a different
 *  arrangement. Takes names normalized with `normalizeNames`. */
export function arrangersConflict(a: string[], b: string[]): boolean {
  const left = surnames(a)
  const right = surnames(b)
  if (left.length === 0 || right.length === 0) return false
  return !shareSurname(left, right)
}

/** Arrangers agree when both sides name someone with the same surname. */
export function arrangersAgree(a: string[], b: string[]): boolean {
  const left = surnames(a)
  const right = surnames(b)
  return left.length > 0 && right.length > 0 && shareSurname(left, right)
}

/** An arranger counts as having an arrangement of a title in the batch when
 *  at least this many pages with that title name them: one page or two can
 *  be a misread name. */
const ARRANGEMENT_MIN_PAGES = 3

/**
 * Two arrangements that print nearly the same title, scanned mixed in one
 * file, as a file each: *Holiday Cheer* (Lavender) and *Holiday Cheers*
 * (Lopez) lay sheet by sheet in one pile and became one set (2026-11-22).
 * Grouping keeps arrangers apart from run to run, but here every run holds
 * both, and scan order alone says which sheet a page without a credit is on.
 *
 * The pages of every arrangement but the largest leave the file: the pages
 * that credit its arranger, and the pages after each of them up to the next
 * page that names a song (a credit or a title of the piece itself).
 */
function separateArrangements(docs: DocumentEvidence[]): DocumentEvidence[] {
  interface Arrangement {
    titles: string[]
    names: string[]
    pages: Set<string>
  }
  const creditOf = (page: PageEvidence) => {
    const title = usableTitle(page.title)
    const names = normalizeNames(page.arrangers ?? [])
    return title !== null && surnames(names).length > 0 ? { title, names } : null
  }
  const sameName = (a: string[], b: string[]) => a.some((x) => b.some((y) => titlesMatch(x, y)))
  // One arranger, read in many ways: "Lavendi" and "Lavenl" are both close to
  // "Lavend", so a page may tie two readings together.
  const arrangements = docs
    .flatMap((d) => (d.earlier ? [] : d.pages))
    .reduce<Arrangement[]>((found, page) => {
      const credit = creditOf(page)
      if (!credit) return found
      const same = found.filter((a) => sameName(a.titles, [credit.title]) && arrangersAgree(a.names, credit.names))
      return [
        ...found.filter((a) => !same.includes(a)),
        {
          titles: [...new Set([...same.flatMap((a) => a.titles), credit.title])],
          names: [...new Set([...same.flatMap((a) => a.names), ...credit.names])],
          pages: new Set([...same.flatMap((a) => [...a.pages]), page.id]),
        },
      ]
    }, [])
  const real = arrangements
    .filter((a) => a.pages.size >= ARRANGEMENT_MIN_PAGES)
    .sort((a, b) => b.pages.size - a.pages.size)
  const rivals = (a: Arrangement, b: Arrangement) =>
    sameName(a.titles, b.titles) &&
    surnames(a.names).every((x) => surnames(b.names).every((y) => levenshteinSimilarity(x, y) < SIMILAR_TITLE_SIMILARITY))
  const smaller = real.filter((a, i) => real.slice(0, i).some((o) => rivals(o, a)))
  if (smaller.length === 0) return docs
  // A copyright line both arrangements print says nothing about which is which.
  const printsOf = (a: Arrangement) =>
    new Set(docs.flatMap((d) => d.pages.filter((p) => a.pages.has(p.id)).flatMap((p) => p.fingerprints ?? [])))
  const shared = new Set(
    smaller.flatMap((a) =>
      real.filter((o) => o !== a && rivals(o, a)).flatMap((o) => {
        const theirs = printsOf(o)
        return [...printsOf(a)].filter((fp) => theirs.has(fp) && !isPrintId(fp))
      }),
    ),
  )
  return docs.flatMap((read) => {
    if (read.earlier) return [read]
    const doc = {
      ...read,
      pages: read.pages.map((page) =>
        page.fingerprints?.some((fp) => shared.has(fp))
          ? { ...page, fingerprints: page.fingerprints.filter((fp) => !shared.has(fp)) }
          : page,
      ),
    }
    const taken = new Map<Arrangement, PageEvidence[]>()
    let on: Arrangement | null = null
    const kept = doc.pages.filter((page) => {
      const title = usableTitle(page.title)
      const credit = creditOf(page)
      const own = smaller.find((a) => a.pages.has(page.id))
      if (own) on = own
      else if (credit || (on !== null && title !== null && sameName(on.titles, [title]))) on = null
      if (on === null) return true
      taken.set(on, [...(taken.get(on) ?? []), page])
      return false
    })
    const apart = [...taken.values()].map((pages) => ({ ...doc, pages }))
    return kept.length > 0 ? [{ ...doc, pages: kept }, ...apart] : apart
  })
}

interface WorkingGroup {
  pageIds: string[]
  /** Every title read on the group's pages, weighted. The group is named by
   *  the heaviest strong one. */
  weights: TitleWeights
  /** The titles read on the pages that themselves say they belong to the
   *  group (see `join`). With the group's name, these are the titles a page
   *  joins the group by. */
  known: TitleWeights
  /** The batch's title hint, when a segment without a title took it. */
  hint: string | null
  arrangers: string[]
  /** Started by a title page nothing confirms: unsure, and not to be named
   *  by the next song's title. */
  unconfirmed: boolean
  /** Pages scan order could not place: they lay between two songs. Not to
   *  be named by the next song's title, nor by the batch's title hint. */
  loose: boolean
  /** Footer fingerprints of the group's pages of this batch, the untrusted
   *  ones left out. */
  fingerprints: string[]
  /** Catalog numbers read on the group's pages from earlier batches. Kept
   *  apart: they tie pages together only when they are exactly the same. */
  earlierCatalogs: string[]
  /** Movement titles (`isMovementTitle`, normalized) read on pages that lie
   *  inside the song: between two pages that speak for it. A later page or
   *  file that reads only such a title joins the group by it. On 2026-11-20
   *  the back sides of *Cirque Du Soleil* were scanned as files of their own
   *  and read nothing but "“O (from O)" - Composed by BENOIT JUTRAS": they
   *  became a set of that name, 120 pages. */
  movements: string[]
}

/** The titles a page of a run is counted as the group's own by: the ones the
 *  group is matched by, and the movement titles read inside it. */
function titlesInside(group: WorkingGroup): string[] {
  return [...matchingTitles(group), ...group.movements]
}

/** A group is matched by its strong titles. One without any is matched by
 *  its weak ones too: a page that agrees with it is the confirmation it
 *  lacked (2026-10-29: a lone "LOCOMOTIVE CHASE" page left unsorted, and a
 *  later batch reading "The Great Locomotive Chase" throughout). */
function groupMatches(group: WorkingGroup, title: string, arrangers: string[]): boolean {
  // Another arranger under the same title is another arrangement: its own song.
  if (arrangersConflict(group.arrangers, arrangers)) return false
  return matchingTitles(group).some((t) => titlesMatch(t, title))
}

/**
 * The titles a page joins a group by: the group's name (its heaviest strong
 * title) and the strong titles of the pages that speak for it. Not every
 * strong title read somewhere in it: a group also holds pages that are
 * there by scan order, and two of those agreeing on a staff label must not
 * pull in the next song that prints the same label. A group with no strong
 * title is matched by every title read on it.
 */
function matchingTitles(group: WorkingGroup): string[] {
  const name = group.weights.strong()[0]
  if (name === undefined) return group.weights.ranked().map((t) => t.title)
  return [name, ...group.known.strong().filter((t) => !titlesMatch(t, name))]
}

/**
 * Group the pages of a batch, documents given in upload order, into songs.
 *
 * Each file is cut into runs (`splitSegments`: multi-song scans), and a run
 * is placed by what is printed on it:
 *
 * - a run reading a title of a group joins it, the current group first,
 *   then an earlier one (a misread file in between must not split a song in
 *   two); any usable title on the run counts, since a part page's largest
 *   line can outweigh the real title; a title never joins a group that
 *   names another arranger (two arrangements of one song in a batch are two
 *   songs);
 * - a run that shares a footer fingerprint (catalog number, copyright
 *   line) with a group joins it;
 * - a run with a **strong** title (a title page, or two part pages that
 *   agree) that matches nothing names a group that has no title yet, else
 *   starts a new group;
 * - a run led by a title page that nothing confirms (no other page of the
 *   batch, nor the hint, reads its title or shares its footer) is a new
 *   song whose name is in doubt: it starts an unsure group, or joins a
 *   current group that has no title at all.
 *
 * Only the pages that say so are placed that way: from the first to the
 * last page of the run that reads the group's title or carries its footer,
 * and never past a page that carries another footer. The pages before and
 * after have nothing but scan order, and scan order counts inside one song
 * only. One song is scanned in one go, so:
 *
 * - between two runs of the same song, everything belongs to that song,
 *   also a run with a title of its own (a tempo mark, a part label, a
 *   movement of a suite), unless its footer says another piece; not when
 *   a run between names another song (a title printed as one, no arranger
 *   in common): then the pile was not one song scanned in one go;
 * - at the end of a file, untitled pages follow the song before them, and
 *   a file that nothing places follows the song of the file before it,
 *   unless they carry a catalog number that song does not and pages
 *   scanned elsewhere in the batch do: then they stay loose and go to that
 *   piece (`printedForAnotherPiece`);
 * - at the start of a file, pages belong with the file's first song,
 *   unless they read a song title of their own;
 * - between two different songs, a run with a strong title starts a song,
 *   and pages with none stay **loose**: an unsure group that is never named
 *   or matched as a whole. A stray sheet scanned between two songs reads
 *   like the last page of the first one, and a wrong page inside a note set
 *   is harder to find than a loose one is to place. A loose page that
 *   itself names a song of the batch still joins it.
 *
 * Titles accumulate per group, so two files with one part page each that
 * agree still name their group. `titleHint` (an email subject) stands in
 * for groups with no strong title, loose pages left out. A group with no
 * strong title and no hint is marked unsure.
 *
 * Documents marked `earlier` (unsorted pages of earlier batches, pages a
 * person moved to the staging area) are placed with evidence only. The
 * other documents are grouped first, as they would be alone, wherever the
 * earlier ones sit in `docs`. Then each earlier page is taken alone: it
 * joins a group that a title read on it matches, or one that holds a page
 * with exactly the same catalog number, and otherwise stays a group of its
 * own (earlier pages that agree on a title this way still make a song).
 * Scan order never places such a page, never lets a title name it, and
 * never lets a page of the batch follow it. The title hint is about the
 * batch and never names it. Groups come out batch first.
 */
export function groupPages(
  uploaded: DocumentEvidence[],
  opts: { titleHint?: string | null } = {},
): PageGroup[] {
  const hint = opts.titleHint ? usableTitle(opts.titleHint) : null
  // Pages from an earlier batch lie in no order, so no run of them is a score.
  const docs = separateArrangements(uploaded).map((doc) => (doc.earlier ? doc : withoutScoreTitlePages(doc)))
  const byTitle = confirmedTitlePages(docs, hint)
  const untrusted = sharedFingerprints(docs, byTitle)
  const trusted = (pages: PageEvidence[]) => [
    ...new Set(pages.flatMap((p) => (p.fingerprints ?? []).filter((fp) => !untrusted.has(fp)))),
  ]
  // A title page that shares its footer with another page of the batch is
  // confirmed too: the title is the print's, and the print is here. When
  // either page is from an earlier batch, only the same catalog number counts.
  const allPages = docs.flatMap((d) => d.pages)
  const earlierIds = new Set(docs.flatMap((d) => (d.earlier ? d.pages.map((p) => p.id) : [])))
  const samePrintPages = (a: PageEvidence, b: PageEvidence) =>
    earlierIds.has(a.id) || earlierIds.has(b.id)
      ? shareCatalogNumber(trusted([a]), trusted([b]))
      : shareFingerprint(trusted([a]), trusted([b]))
  const confirmed = new Set(byTitle)
  for (const page of allPages) {
    if (isTitlePage(page) && allPages.some((o) => o.id !== page.id && samePrintPages(page, o))) {
      confirmed.add(page.id)
    }
  }
  const groups: WorkingGroup[] = []
  // The groups the file being read has put pages in.
  let touched: Set<WorkingGroup> | null = null
  // The group the previous run was placed in. Not always the newest group: a
  // file can rejoin an earlier song, and an untitled file right after it
  // belongs to that song too (seen 2026-10-29: "Page 2 - Percussion" of one
  // song landed in the song scanned before it).
  let lastJoined: WorkingGroup | undefined

  // The titles of the batch that have the shape of a movement title, as
  // they read once normalized.
  const movementTitles = new Set(
    allPages.flatMap((p) => {
      const title = isMovementTitle(p.title) ? usableTitle(p.title) : null
      return title ? [title] : []
    }),
  )
  const isMovement = (title: string) => movementTitles.has(title)
  /** Teach `group` the movement titles read on `pages`, which lie inside it.
   *  Not from a page that credits another arranger: that is another piece. */
  const learnMovements = (group: WorkingGroup, pages: PageEvidence[]) => {
    for (const page of pages) {
      const title = usableTitle(page.title)
      if (title === null || !isMovement(title) || group.movements.some((m) => titlesMatch(m, title))) continue
      if (arrangersConflict(group.arrangers, normalizeNames(page.arrangers ?? []))) continue
      // A title the batch prints as a song's own (with a credit) is that
      // song's, also when a medley quotes it: *The Polar Express* prints
      // "When Christmas Comes To Town" over a passage, and the band scanned
      // another arrangement of that song in the same batch (2026-11-16).
      // Unless the credit is this group's arranger: a book credits every
      // song in it to the same one.
      const creditedTo = normalizeNames(
        batchPages.flatMap((p) => {
          const read = usableTitle(p.title)
          return read !== null && titlesMatch(read, title) ? (p.arrangers ?? []) : []
        }),
      )
      const anotherSongs = songTitles.some((song) => titlesMatch(song, title)) && !arrangersAgree(group.arrangers, creditedTo)
      if (anotherSongs) continue
      group.movements.push(title)
    }
  }

  const describe = (segment: PageEvidence[], earlier: boolean) => {
    const weights = weigh(segment, confirmed)
    const strongTitle = weights.strong()[0] ?? null
    return {
      arrangers: normalizeNames(segment.flatMap((p) => p.arrangers ?? [])),
      /** The arrangers credited on the pages that read `title`. A credit names
       *  the arrangement of the title printed beside it, not of every page the
       *  run holds: on 2026-11-17 a stray page credited to the arranger of *A
       *  Home Alone Christmas* kept the score of *Home for Christmas*, scanned
       *  right before it, out of its song. */
      arrangersOf: (title: string) =>
        normalizeNames(
          segment.flatMap((p) => {
            const read = usableTitle(p.title)
            return read !== null && titlesMatch(read, title) ? (p.arrangers ?? []) : []
          }),
        ),
      ranked: weights.ranked(),
      strongTitle,
      unconfirmed:
        !strongTitle && segment.some((p) => isTitlePage(p) && usableTitle(p.title) && !confirmed.has(p.id)),
      fingerprints: earlier ? trusted(segment).filter(isPrintId) : trusted(segment),
    }
  }
  const newGroup = (loose = false): WorkingGroup => {
    const group: WorkingGroup = {
      pageIds: [],
      weights: new TitleWeights(),
      known: new TitleWeights(),
      hint: null,
      arrangers: [],
      unconfirmed: false,
      loose,
      fingerprints: [],
      earlierCatalogs: [],
      movements: [],
    }
    groups.push(group)
    return group
  }
  /**
   * Put pages in a group.
   *
   * `speaks`: the pages that themselves say they belong (they read the
   * group's title or carry its footer). Only what those read becomes part
   * of what the group is matched by, its `known` titles and its footers.
   * The others are there by scan order, and a stray among them must not
   * teach the group a title or a footer: on 2026-11-16 a staff label read
   * on two score pages of one song ("Pice.") pulled the next song's file
   * into it. Left out, every page speaks, as for a group with no name yet.
   *
   * `follow: false` for pages scan order does not continue from: loose
   * ones, and pages of an earlier batch.
   */
  const join = (
    group: WorkingGroup,
    segment: PageEvidence[],
    opts: { earlier?: boolean; follow?: boolean; speaks?: Set<PageEvidence> } = {},
  ) => {
    const earlier = opts.earlier === true
    const speaks = opts.speaks
    const speaking = speaks ? segment.filter((p) => speaks.has(p)) : segment
    const s = describe(segment, earlier)
    group.pageIds.push(...segment.map((p) => p.id))
    touched?.add(group)
    for (const { title, weight } of s.ranked) group.weights.add(title, weight)
    for (const { title, weight } of weigh(speaking, confirmed).ranked()) group.known.add(title, weight)
    if (!earlier && !group.loose && !s.strongTitle && !s.unconfirmed && hint && !group.hint) group.hint = hint
    if (s.unconfirmed) group.unconfirmed = true
    for (const name of s.arrangers) if (!group.arrangers.includes(name)) group.arrangers.push(name)
    const prints = earlier ? group.earlierCatalogs : group.fingerprints
    const footers = (pages: PageEvidence[]) => (earlier ? trusted(pages).filter(isPrintId) : trusted(pages))
    for (const fp of footers(speaking)) if (!prints.includes(fp)) prints.push(fp)
    // A footer on a page that does not speak for the group is still the
    // group's own when it says nothing else than the footers known so far,
    // and is no catalog number of another piece of the batch: a stray cover
    // that followed this song by scan order must not pull its piece in.
    for (const page of speaks ? segment.filter((p) => !speaks.has(p)) : []) {
      const own = footers([page])
      if (fingerprintsConflict(prints, own)) continue
      for (const fp of own) {
        if (prints.includes(fp) || anotherPiecesCatalog([fp], group)) continue
        prints.push(fp)
      }
    }
    if (opts.follow !== false && !earlier) lastJoined = group
  }
  /** Pages that join a group by scan order alone: they speak for a group
   *  only while it has no name. */
  const silent = (group: WorkingGroup) => (group.weights.strong().length > 0 ? new Set<PageEvidence>() : undefined)
  /** The group a run belongs to by what is printed on it: a title read on it
   *  (the current group first), else the same footer. A trusted footer
   *  outweighs a strong title of its own: that is a few pages' noise (see
   *  `sharedFingerprints`). */
  const linkedGroup = (
    s: ReturnType<typeof describe>,
    current: WorkingGroup | undefined,
    earlier: boolean,
  ): WorkingGroup | undefined => {
    // Loose pages are no song: what one of them reads says nothing about
    // the ones lying next to it. Nor is a group whose pages all moved on.
    const songs = groups.filter((g) => !g.loose && g.pageIds.length > 0)
    const findGroup = (t: string) => {
      const arrangers = s.arrangersOf(t)
      return current && groupMatches(current, t, arrangers) ? current : songs.find((g) => groupMatches(g, t, arrangers))
    }
    const byTitle = s.ranked.map((t) => findGroup(t.title)).find((g) => g !== undefined)
    if (byTitle) return byTitle
    const samePrint = (g: WorkingGroup) =>
      earlier
        ? shareCatalogNumber(s.fingerprints, [...g.fingerprints, ...g.earlierCatalogs])
        : shareFingerprint(g.fingerprints, s.fingerprints) || shareCatalogNumber(s.fingerprints, g.earlierCatalogs)
    const byPrint = current && samePrint(current) ? current : songs.find(samePrint)
    if (byPrint) return byPrint
    // Last, a movement title the run reads that a song holds inside it.
    const holds = (g: WorkingGroup) =>
      s.ranked.some(
        ({ title }) =>
          g.movements.some((m) => titlesMatch(m, title)) && !arrangersConflict(g.arrangers, s.arrangersOf(title)),
      )
    return current && holds(current) ? current : songs.find(holds)
  }
  /**
   * The part of a run that itself says it belongs: from the first to the
   * last page reading one of `titles`, or printed with a footer of `prints`
   * (which grows with the footers of the pages that belong). The pages
   * before and after it are only there because they were scanned next to
   * it, and what lies on their other side decides whether that is enough.
   */
  const supportedSpan = (segment: PageEvidence[], titles: string[], prints: string[]) => {
    const core = [...prints]
    const supports = new Set<PageEvidence>()
    for (let grew = true; grew; ) {
      grew = false
      for (const page of segment) {
        if (supports.has(page)) continue
        const title = usableTitle(page.title)
        const own = trusted([page])
        const named = title !== null && titles.some((t) => titlesMatch(t, title))
        if (!named && !shareFingerprint(core, own)) continue
        supports.add(page)
        for (const fp of own) if (!core.includes(fp)) core.push(fp)
        grew = true
      }
    }
    const first = segment.findIndex((page) => supports.has(page))
    if (first < 0) return { head: [], body: segment, tail: [], supports }
    // A page in between that carries another footer is another piece, also
    // with pages of this one on both sides: the run ends before it.
    const foreign = segment.findIndex(
      (page, i) => i > first && !supports.has(page) && fingerprintsConflict(core, trusted([page])),
    )
    const end = foreign < 0 ? segment.length : foreign
    const last = segment.slice(0, end).reduce((at, page, i) => (supports.has(page) ? i : at), first)
    return {
      head: segment.slice(0, first),
      body: segment.slice(first, last + 1),
      tail: segment.slice(last + 1),
      supports,
    }
  }
  /**
   * Join the pages of a run's supported span to `group`, all but another
   * song's part scanned inside it: a part page that prints another title
   * than the group's with a credit (`creditedPartTitle`), sharing no
   * arranger with the pages that read the group's title, and the pages
   * after it up to the next page that speaks for the group. Those stay
   * loose; the loose pages' pass puts the whole stray with its song when
   * its credited page names one of the batch. On 2026-11-17 the first two pages of a Mambo part
   * and a Chicken Run page, scanned in the middle of the *Rail Riffs*
   * parts, were filed in *Rail Riffs* (set `D_W2--6-eCTW3Z5tDM7mq`). A
   * movement of a suite or medley credits the suite's arranger and stays.
   */
  /** Loose groups that are one stray part each (`joinSpan`): its first page
   *  names the song, and the untitled pages after it are that part's. */
  const strayParts = new Set<WorkingGroup>()
  const joinSpan = (
    group: WorkingGroup,
    pages: PageEvidence[],
    supports: Set<PageEvidence>,
    titles: string[],
    opts: { follow?: boolean; speaks?: Set<PageEvidence> },
  ) => {
    // Nothing in the span speaks for the group: there is no song yet to
    // tell another one from.
    if (!pages.some((p) => supports.has(p))) {
      join(group, pages, opts)
      return
    }
    const own = [...titles, ...matchingTitles(group)]
    const arrangers = normalizeNames([
      ...group.arrangers,
      ...pages.filter((p) => supports.has(p)).flatMap((p) => p.arrangers ?? []),
    ])
    // The order numbers the group and the pages that speak for it carry: a
    // page without one of them is a sheet from elsewhere in the pile
    // (`outsideOrder`), wherever in the span it lies.
    const orders = [...group.fingerprints, ...trusted(pages.filter((p) => supports.has(p)))].filter(isOrderNumber)
    const strays: PageEvidence[][] = []
    let stray: PageEvidence[] | null = null
    for (const page of pages) {
      if (supports.has(page)) {
        stray = null
        continue
      }
      if (orders.length > 0 && !shareFingerprint(orders, trusted([page]).filter(isOrderNumber))) {
        stray = [page]
        strays.push(stray)
        continue
      }
      const title = creditedPartTitle(page)
      // Each word of the credit as a name: OCR glues two credits into one
      // line ("Idar Torskangerpoll Gaute Tønder", a movement of *Musikk fra
      // TV-serien*), and any name in common keeps the page.
      const words = normalizeNames((page.arrangers ?? []).flatMap((name) => name.split(/\s+/)))
      const foreign = title !== null && !own.some((t) => titlesMatch(t, title)) && !arrangersAgree(arrangers, words)
      if (foreign) {
        stray = [page]
        strays.push(stray)
      } else stray?.push(page)
    }
    const out = new Set(strays.flat())
    join(group, pages.filter((p) => !out.has(p)), opts)
    // What lies between two pages that speak for the song is inside it.
    const first = pages.findIndex((p) => supports.has(p))
    const last = pages.reduce((at, p, i) => (supports.has(p) ? i : at), first)
    learnMovements(group, pages.slice(first, last + 1).filter((p) => !out.has(p)))
    for (const pagesOut of strays) {
      const loose = newGroup(true)
      join(loose, pagesOut, { follow: false })
      strayParts.add(loose)
    }
  }
  // The batch is grouped first, as it would be alone: file by file, each
  // file cut into runs (`splitSegments`), each run placed by what is printed
  // on it. A run that nothing places waits behind the song scanned before it.
  interface Run {
    pages: PageEvidence[]
    /** What is left of a run after the pages that say where they belong.
     *  Nothing printed on a page started it. */
    rest: boolean
    /** The run that opens its file. */
    first: boolean
  }
  interface WaitingRun {
    pages: PageEvidence[]
    /** The titles it starts a song of its own by, when the song before it
     *  does not come back: a title two of its pages agree on (`named`), or
     *  an unconfirmed title page's. Null: nothing, the pages stay loose. */
    own: { titles: string[]; named: boolean } | null
    rest: boolean
  }
  const batchPages = docs.filter((d) => !d.earlier).flatMap((d) => d.pages)
  // The batch pages that carry a catalog number, read once.
  const catalogPages = batchPages.flatMap((p) => {
    const catalogs = trusted([p]).filter(isPrintId)
    return catalogs.length > 0 ? [{ id: p.id, catalogs }] : []
  })
  /** Whether `catalogs` (of `pages`, joining or about to join `group`) are
   *  another piece's: `group` does not carry them, and batch pages outside
   *  it and outside `pages` do. */
  const anotherPiecesCatalog = (catalogs: string[], group: WorkingGroup, pages: PageEvidence[] = []) => {
    if (catalogs.length === 0) return false
    if (shareFingerprint([...group.fingerprints, ...group.earlierCatalogs], catalogs)) return false
    const inside = new Set([...group.pageIds, ...pages.map((p) => p.id)])
    return catalogPages.some((p) => !inside.has(p.id) && shareFingerprint(p.catalogs, catalogs))
  }
  /**
   * Whether `pages` lie outside the purchase `group` was printed for: the
   * group carries a store's order number and none of `pages` carries it.
   * The store prints that line up the margin of every page it sells, so a
   * sheet without it, scanned among the pages of one order, came from
   * elsewhere in the pile, and scan order must not put it in. On 2026-11-19
   * a printer batch of loose sheets put three Christmas parts into
   * *Stjernestøv* that way. OCR misses the line on a few pages (3 of 25
   * that day); such a page stays unsorted rather than lands wrong.
   */
  const outsideOrder = (group: WorkingGroup, pages: PageEvidence[]) => {
    const orders = group.fingerprints.filter(isOrderNumber)
    return orders.length > 0 && !shareFingerprint(orders, trusted(pages).filter(isOrderNumber))
  }
  const batchTitles = weigh(batchPages, confirmed)
    .ranked()
    .filter((t) => t.weight >= TITLE_PAGE_WEIGHT)
    .map((t) => t.title)
  /** The first title read in a file's opening run, when the batch reads it
   *  on three pages or on a confirmed title page: a new file is where a new
   *  song most often starts, so there one page is enough to say which. On
   *  2026-11-16 a file of *Goddess of Fire* that read its title once, on
   *  its first page, came after a file of another song. */
  const openingTitle = (segment: PageEvidence[]): string | null => {
    const title = segment.map((p) => usableTitle(p.title)).find((t) => t !== null) ?? null
    return title !== null && batchTitles.some((t) => titlesMatch(t, title)) ? title : null
  }
  /** Titles the batch reads where a title is printed as one: on a page with
   *  a credit, or a confirmed title page. Two part pages agreeing on a part
   *  label the parser does not know ("2e KLARINET Bb", 2026-11-16) are a
   *  strong title too, but no song's. */
  const songTitles = [
    ...new Set(
      batchPages.flatMap((p) => {
        const title = usableTitle(p.title)
        const printedAsTitle = p.credited === true || (p.arrangers?.length ?? 0) > 0 || confirmed.has(p.id)
        return title !== null && printedAsTitle ? [title] : []
      }),
    ),
  ]
  // The runs of the file being read that nothing has placed yet. They all
  // wait behind the same group, the one scanned before them.
  let waiting: WaitingRun[] = []
  /**
   * Whether a run that nothing placed carries a catalog number that `group`
   * does not, and that pages scanned elsewhere in the batch do: it is that
   * other piece's, wherever it was scanned, so it must not follow `group` by
   * scan order. It stays loose, and the loose pages' pass at the end puts it
   * with its song. On 2026-11-17 the *Goddess of Fire* cover, scanned alone
   * with its title art that OCR could not read, followed *A Home Alone
   * Christmas*, the song scanned before it; its catalog number is printed
   * on the *Goddess of Fire* parts scanned after it. Being a cover is no
   * sign on its own: the same band scanned three covers alone right after
   * their parts on 2026-10-29.
   */
  const printedForAnotherPiece = (run: WaitingRun, group: WorkingGroup) =>
    anotherPiecesCatalog(trusted(run.pages).filter(isPrintId), group, run.pages)
  const arrangersOfRun = (run: WaitingRun) => normalizeNames(run.pages.flatMap((p) => p.arrangers ?? []))
  /**
   * Whether a waiting run names another song than the one known by `titles`
   * and `arrangers`: by a title printed as one (`songTitles`), with no
   * arranger in common. Such a run says the pile between two runs of a song
   * was not one song scanned in one go: on 2026-11-17 the *Home for
   * Christmas* score opened a file of loose sheets and its parts closed it,
   * with *The Polar Express*, *Fairytale of New York* and *Deilig er Jorden*
   * in between. A movement of a medley shares the medley's arranger, or is
   * no song title at all, and stays inside it.
   */
  const namesOtherSong = (titles: string[], arrangers: string[], run: WaitingRun) =>
    run.own?.named === true &&
    run.own.titles.some(
      (t) => songTitles.some((s) => titlesMatch(s, t)) && !titles.some((own) => titlesMatch(own, t)),
    ) &&
    !arrangersAgree(arrangers, arrangersOfRun(run))
  /**
   * The pages before or after a song's span within one run, as a run of
   * their own, when they name another song: a title two of them agree on,
   * that the batch prints as a song's title (`songTitles`) and that is not
   * one of `titles`. Otherwise null, and they stay loose as before.
   *
   * A file cut into segments only where the next page repeats a title, so a
   * song that prints its title on the first page of each part only (page 2
   * reads none, or a dynamic) never got a segment of its own: on 2026-11-17
   * all 24 pages of *Highlights from Frozen* lay in the segment of *The
   * Polar Express*, after its last page, and went loose although ten
   * credited pages read their title. The demand for a song title keeps a
   * medley's movements and a repeated staff label out, as in
   * `namesOtherSong`.
   */
  const ownSong = (pages: PageEvidence[], titles: string[], arrangers: string[]): WaitingRun | null => {
    const readers = (t: string) =>
      pages.filter((p) => {
        const read = usableTitle(p.title)
        return read !== null && titlesMatch(read, t)
      })
    const title = weigh(pages, confirmed)
      .strong()
      .find(
        (t) =>
          // Two pages: one title page alone is strong too, but a song's
          // cover scanned on its own is no song of its own.
          readers(t).length >= 2 &&
          !titles.some((own) => titlesMatch(own, t)) &&
          songTitles.some((s) => titlesMatch(s, t)) &&
          // A movement credited to the song's own arranger is the song's.
          !arrangersAgree(arrangers, normalizeNames(readers(t).flatMap((p) => p.arrangers ?? []))),
      )
    return title === undefined ? null : { pages, own: { titles: [title], named: true }, rest: true }
  }
  /**
   * The same song coming back among the waiting runs: a run with a title of
   * its own, and a later run whose own title it is again. Everything between
   * lies inside that song, as when the song before them comes back (see
   * `resolve`), so the runs from the first to the last become one. On
   * 2026-11-17 a file of *A Home Alone Christmas* read its title on part
   * pages, then the medley's movements ("Christmas Star", "The Plaza
   * Hotel") on the next pages, then its title again: the movement pages
   * were left loose.
   */
  const joinComebacks = (runs: WaitingRun[]): WaitingRun[] => {
    const joined: WaitingRun[] = []
    for (let i = 0; i < runs.length; i++) {
      const run = runs[i]
      const titles = run.own?.named === true ? run.own.titles : []
      let last = i
      for (let k = i + 1; k < runs.length && titles.length > 0; k++) {
        if (namesOtherSong(titles, arrangersOfRun(run), runs[k])) break
        // Its own strong title, not one stray page reading it: that page
        // alone would pull every song scanned between into this one.
        const later = runs[k].own
        const reads = later?.named === true ? later.titles : []
        if (reads.some((title) => titles.some((own) => titlesMatch(own, title)))) last = k
      }
      const span = runs.slice(i, last + 1)
      // A title cut a later run of the span off what came before it, so
      // the span is no leftover of the song scanned before it.
      joined.push(last === i ? run : { ...run, pages: span.flatMap((r) => r.pages), rest: span.every((r) => r.rest) })
      i = last
    }
    return joined
  }
  /**
   * Decide the runs that wait, now that a later run of their file was
   * placed in `next`, or the file ended (`next` undefined).
   *
   * - `next` is the group they wait behind: the song came back, so
   *   everything between lies inside it. One song is scanned in one go, and
   *   what reads another title in the middle of it is a tempo mark, a part
   *   label or a movement.
   * - Otherwise the song ended somewhere among them. A run with a title of
   *   its own starts a song (or joins one a run before it just started). A
   *   run with none follows the song before it only when the file ended
   *   with it; in the middle of a file it lies between two songs, and
   *   nothing says which one it belongs to, so it stays loose.
   */
  const resolve = (next: WorkingGroup | undefined) => {
    if (waiting.length === 0 || lastJoined === undefined) return
    const runs = joinComebacks(waiting)
    waiting = []
    const base = lastJoined
    if (next === base && !runs.some((run) => namesOtherSong(matchingTitles(base), base.arrangers, run))) {
      // Not a run whose footer says another piece, that lacks the order
      // number of the song around it, or that carries the order number of
      // pages elsewhere in the batch: that one stays loose, and the loose
      // pages' pass puts it with its order.
      for (const run of runs) {
        const apart =
          fingerprintsConflict(base.fingerprints, trusted(run.pages)) ||
          outsideOrder(base, run.pages) ||
          anotherPiecesCatalog(trusted(run.pages).filter(isOrderNumber), base, run.pages)
        if (apart) join(newGroup(true), run.pages, { follow: false })
        else {
          join(base, run.pages, { speaks: silent(base) })
          learnMovements(base, run.pages)
        }
      }
      return
    }
    // From the back: what was left of a run starts a song by its title
    // unless the file ended with it. Nothing cut it off the song before.
    const starts = runs.map(() => false)
    const trails = runs.map(() => false)
    for (let i = runs.length - 1; i >= 0; i--) {
      trails[i] = next === undefined && !starts.some((start, j) => j > i && start)
      // A leftover the file ends with still starts the song it names, by
      // that song's title rather than whatever it reads most.
      const song = runs[i].rest && trails[i] ? ownSong(runs[i].pages, matchingTitles(base), base.arrangers) : null
      if (song) runs[i] = song
      starts[i] = runs[i].own !== null && (!(runs[i].rest && trails[i]) || song !== null)
    }
    let before = base
    const pending = runs.map((run, i) => ({ run, start: starts[i], trail: trails[i] }))
    while (pending.length > 0) {
      const { run, start, trail } = pending.shift() as (typeof pending)[number]
      // A song a run before it just started may be the one this run names.
      const s = describe(run.pages, false)
      const linked = linkedGroup(s, undefined, false)
      const own = start ? run.own : null
      if (!linked && own === null) {
        const follows = trail && !printedForAnotherPiece(run, before) && !outsideOrder(before, run.pages)
        if (follows) join(before, run.pages, { follow: false, speaks: silent(before) })
        else join(newGroup(true), run.pages, { follow: false })
        continue
      }
      const group = linked ?? newGroup()
      const titles = linked ? titlesInside(linked) : (own?.titles ?? [])
      const named = linked ? linked.weights.strong().length > 0 : own?.named === true
      const { head, body, tail, supports } = supportedSpan(run.pages, titles, linked ? linked.fingerprints : [])
      // Pages before or after the span that name a song of their own start
      // it, as a waiting run of their own would.
      const songs: typeof pending = []
      const songArrangers = normalizeNames([...group.arrangers, ...body.flatMap((p) => p.arrangers ?? [])])
      const startsOwnSong = (pages: PageEvidence[], trailing: boolean) => {
        // Always fewer pages than the run, so this loop ends.
        const song = pages.length < run.pages.length ? ownSong(pages, titles, songArrangers) : null
        if (song) songs.push({ run: song, start: true, trail: trailing })
        return song !== null
      }
      if (head.length > 0 && !startsOwnSong(head, false)) join(newGroup(true), head, { follow: false })
      joinSpan(group, body, supports, titles, { follow: false, speaks: named ? supports : undefined })
      if (tail.length > 0 && !startsOwnSong(tail, trail)) {
        if (trail && !outsideOrder(group, tail)) join(group, tail, { follow: false, speaks: silent(group) })
        else join(newGroup(true), tail, { follow: false })
      }
      before = group
      pending.unshift(...songs)
    }
    // Scan order goes on from where the file's last pages went.
    if (next === undefined) lastJoined = before
  }

  const pageById = new Map(batchPages.map((page) => [page.id, page]))
  /** Take pages out of a group that holds them by scan order only. What
   *  the group is known by is read again from the pages that stay, so a
   *  footer or a credit that left with a page is not matched on later. */
  const takeOut = (group: WorkingGroup, ids: Set<string>): PageEvidence[] => {
    const kept = group.pageIds.filter((id) => !ids.has(id)).flatMap((id) => pageById.get(id) ?? [])
    const taken = group.pageIds.filter((id) => ids.has(id)).flatMap((id) => pageById.get(id) ?? [])
    const s = describe(kept, false)
    group.pageIds = kept.map((page) => page.id)
    group.weights = weigh(kept, confirmed)
    group.known = new TitleWeights()
    group.fingerprints = s.fingerprints
    group.arrangers = s.arrangers
    group.unconfirmed = kept.some((p) => isTitlePage(p) && usableTitle(p.title) !== null && !confirmed.has(p.id))
    const read = kept.flatMap((p) => usableTitle(p.title) ?? [])
    group.movements = group.movements.filter((m) => read.some((t) => titlesMatch(t, m)))
    return taken
  }
  for (const doc of docs) {
    if (doc.earlier) continue
    touched = new Set()
    const queue: Run[] = splitSegments(doc).map((pages, i) => ({ pages, rest: false, first: i === 0 }))
    /** Place a run in `group`: the pages from the first to the last one that
     *  says so. What comes after goes back in the queue. What comes before
     *  lies between the song scanned before it and this one, unless the run
     *  opens the file: a file's first pages belong with the file. */
    const place = (group: WorkingGroup, run: Run, titles: string[], prints: string[], named: boolean) => {
      const { head, body, tail, supports } = supportedSpan(run.pages, titles, prints)
      // A file that opens with a title page the batch confirms, or with
      // pages that agree on a song title of their own, opens with that song,
      // whatever a page further down reads: the pages up to there are a run
      // of their own. On 2026-11-17 the *Home for Christmas* score (four
      // pages reading its title) opened a file of loose sheets and went into
      // *The Polar Express*, the first song further down whose title two
      // pages agreed on.
      const headSong = () =>
        weigh(head, confirmed)
          .strong()
          .some((t) => !titles.some((own) => titlesMatch(own, t)) && songTitles.some((s) => titlesMatch(s, t)))
      if (
        run.first &&
        (head.some((p) => isTitlePage(p) && confirmed.has(p.id) && usableTitle(p.title) !== null) || headSong())
      ) {
        queue.unshift({ pages: head, rest: false, first: true }, { pages: [...body, ...tail], rest: run.rest, first: false })
        return
      }
      if (tail.length > 0) queue.unshift({ pages: tail, rest: true, first: false })
      const between = head.length > 0 && lastJoined !== undefined && !run.first
      if (between) {
        // Two of them agreeing on a title start a song when this run is not
        // the song before them coming back.
        const title = weigh(head, confirmed).strong()[0]
        waiting.push({ pages: head, own: title === undefined ? null : { titles: [title], named: true }, rest: true })
      }
      resolve(group)
      const known = named || group.weights.strong().length > 0
      joinSpan(group, between ? body : [...head, ...body], supports, titles, { speaks: known ? supports : undefined })
    }

    while (queue.length > 0) {
      const run = queue.shift() as Run
      const segment = run.pages
      const s = describe(segment, false)
      const current = lastJoined
      // The current group's footer says another piece: scan order is wrong.
      const otherPrint = current !== undefined && fingerprintsConflict(current.fingerprints, s.fingerprints)

      const linked = linkedGroup(s, current, false)
      if (linked) {
        place(linked, run, titlesInside(linked), [...linked.fingerprints, ...linked.earlierCatalogs], false)
        continue
      }
      // Everything below is scan order.
      // A title page nothing confirms still says a new song starts here, so
      // it only joins a current group that has no title of any kind.
      if (s.unconfirmed && current && !otherPrint && current.weights.ranked().length === 0 && !current.hint) {
        resolve(current)
        join(current, segment)
        continue
      }
      const title = s.strongTitle ?? (run.first && current ? openingTitle(segment) : null)
      const ownTitles = title
        ? [title]
        : segment.flatMap((p) => {
            const read = isTitlePage(p) ? usableTitle(p.title) : null
            return read ? [read] : []
          })
      // A run with no title at all is known by its footer, the first one read.
      const ownPrints = ownTitles.length > 0 ? [] : trusted(segment.filter((p) => trusted([p]).length > 0).slice(0, 1))
      // A group started by untitled pages has no title yet: the first strong
      // title names it rather than splitting off from it. Not one started by
      // an unconfirmed title page: that is another song. Not loose pages
      // either: nothing says they belong to the song scanned after them.
      if (
        title &&
        current &&
        !otherPrint &&
        current.weights.strong().length === 0 &&
        !current.unconfirmed &&
        !current.loose
      ) {
        place(current, { ...run, first: true }, ownTitles, ownPrints, true)
        continue
      }
      // A group of its own, now: nothing was scanned before it, its footer
      // says another piece than the song before it, or it opens a file with
      // a title of its own.
      if (!current || otherPrint || (run.first && (title !== null || s.unconfirmed))) {
        place(newGroup(), run, ownTitles, ownPrints, title !== null)
        continue
      }
      // It waits for what comes after it (`resolve`).
      waiting.push({
        pages: segment,
        own: title !== null || s.unconfirmed ? { titles: ownTitles, named: title !== null } : null,
        rest: run.rest,
      })
    }
    // The end of a file: what still waits is decided without a next song.
    resolve(undefined)
    // A file's first pages belong with the file. When the whole file reads
    // one song, the pages before that song's first page that no title
    // placed are its own: a score's first page whose largest line is the
    // publisher's logo, the untitled pages after it. On 2026-11-16 that
    // logo ("MusicWorks", on an overview page) kept 16 pages of a one-song
    // file out of the song.
    const named = [...touched].filter((g) => !g.loose && g.weights.strong().length > 0)
    if (named.length === 1) {
      const [song] = named
      const first = doc.pages.findIndex((page) => song.pageIds.includes(page.id))
      const leading = new Set(doc.pages.slice(0, Math.max(first, 0)).map((page) => page.id))
      for (const group of touched) {
        // Not a stray part (`joinSpan`): its credit says another song.
        if (group === song || group.hint !== null || strayParts.has(group)) continue
        if (!group.loose && group.weights.strong().length > 0) continue
        const pages = takeOut(group, leading)
        if (pages.length > 0) join(song, pages, { follow: false, speaks: silent(song) })
      }
    }
    touched = null
  }

  // A loose page that itself names a song, by a title or a footer, goes to
  // that song, wherever in the batch the song was scanned. The others stay
  // loose, in the runs they were left in. A stray part goes whole when its
  // first page names the song: the pages after it are the rest of that part.
  for (const group of groups.filter((g) => g.loose)) {
    const pages = group.pageIds.flatMap((id) => pageById.get(id) ?? [])
    const lead = strayParts.has(group) && pages.length > 0 ? linkedGroup(describe([pages[0]], false), undefined, false) : undefined
    const named = lead
      ? pages.map((page) => ({ page, linked: lead }))
      : pages.flatMap((page) => {
          const linked = linkedGroup(describe([page], false), undefined, false)
          return linked ? [{ page, linked }] : []
        })
    takeOut(group, new Set(named.map(({ page }) => page.id)))
    for (const { page, linked } of named) join(linked, [page], { follow: false })
  }

  // A song whose every strong title is a movement title, when another song
  // of the batch holds that movement inside it, is a part of that song that
  // was scanned before the song taught it the movement: it joins it now.
  for (const group of groups) {
    const strong = group.weights.strong()
    if (group.loose || group.pageIds.length === 0 || strong.length === 0 || !strong.every(isMovement)) continue
    const parent = groups.find(
      (g) =>
        g !== group &&
        !g.loose &&
        g.weights.strong().some((t) => !isMovement(t)) &&
        !strong.some((t) => songTitles.some((song) => titlesMatch(song, t))) &&
        g.movements.some((m) => strong.some((t) => titlesMatch(m, t))) &&
        !arrangersConflict(g.arrangers, group.arrangers) &&
        !fingerprintsConflict(g.fingerprints, group.fingerprints),
    )
    if (!parent) continue
    const pages = takeOut(group, new Set(group.pageIds))
    join(parent, pages, { follow: false, speaks: silent(parent) })
  }

  /**
   * The title a group is shown by: its heaviest strong title that is no
   * movement title. A movement names one part of the piece: on 2026-11-19
   * the parts of a Christmas book became a set named "17. We Wish You A
   * Merry Christmas", though six of its pages read "18 Christmas Songs".
   * When every strong title is a movement, the piece's name is the heaviest
   * other title read on a page that prints a credit (the first page of a
   * part: "12 Easy Christmas Songs" over "Arr.: Jirka Kadlec"), and only
   * when no page reads one does the heaviest movement stand in.
   */
  const everyPage = new Map(allPages.map((page) => [page.id, page]))
  const nameOf = (g: WorkingGroup): string | null => {
    const strong = g.weights.strong()
    const real = strong.find((t) => !isMovement(t))
    if (real !== undefined || strong.length === 0) return real ?? null
    const credited = g.pageIds
      .flatMap((id) => everyPage.get(id) ?? [])
      .filter((p) => p.credited === true || (p.arrangers?.length ?? 0) > 0)
    const book = weigh(credited, confirmed)
      .ranked()
      .find((t) => !isMovement(t.title))
    return book?.title ?? strong[0]
  }

  /**
   * The one song a page's running titles name, or undefined when they name
   * none or two. A song is a group with a name: a strong title, or the
   * batch's title hint. The line is small print, the text OCR is least sure
   * of, so it only points at a song found by other means, and by that song's
   * name alone: the other titles a group is known by can be a mistake an
   * earlier rule made (two pages of another piece sitting inside it), and a
   * running title must not spread it. The numbers in the two must agree. It
   * says nothing when the page's own title names another song, when the page
   * credits another arranger, or when its footer says another piece.
   */
  const runningTitleSong = (page: PageEvidence): WorkingGroup | undefined => {
    const read = (page.runningTitles ?? []).flatMap((t) => usableTitle(t) ?? [])
    if (read.length === 0) return undefined
    const songs = groups.flatMap((g) => {
      const name = g.loose || g.pageIds.length === 0 ? null : (nameOf(g) ?? g.hint)
      return name === null ? [] : [{ group: g, name }]
    })
    const names = (title: string) =>
      songs.filter((song) => titlesMatch(song.name, title) && sameNumbers(song.name, title))
    const named = [...new Set(read.flatMap(names))]
    if (named.length !== 1) return undefined
    const [{ group }] = named
    const own = usableTitle(page.title)
    if (own !== null && names(own).some((song) => song.group !== group)) return undefined
    if (arrangersConflict(group.arrangers, normalizeNames(page.arrangers ?? []))) return undefined
    const prints = earlierIds.has(page.id) ? trusted([page]).filter(isPrintId) : trusted([page])
    if (fingerprintsConflict([...group.fingerprints, ...group.earlierCatalogs], prints)) return undefined
    return group
  }
  /** Whether something printed on `page` itself says it belongs to `group`:
   *  a title the group is known by, or a footer another page of it carries. */
  const placedByEvidence = (page: PageEvidence, group: WorkingGroup) => {
    const title = usableTitle(page.title)
    if (title !== null && titlesInside(group).some((t) => titlesMatch(t, title))) return true
    const prints = trusted([page])
    return (
      prints.length > 0 &&
      group.pageIds.some((id) => {
        const other = id === page.id ? undefined : pageById.get(id)
        return other !== undefined && shareFingerprint(prints, trusted([other]))
      })
    )
  }
  /** Take one page out of a group it is in by scan order: what it added to
   *  the group's titles, footers and arrangers leaves with it. */
  const leave = (group: WorkingGroup, page: PageEvidence) => {
    group.pageIds = group.pageIds.filter((id) => id !== page.id)
    const kept = group.pageIds.flatMap((id) => pageById.get(id) ?? [])
    group.weights.removePage(page, confirmed)
    const still = trusted(kept)
    group.fingerprints = group.fingerprints.filter((fp) => still.includes(fp))
    if ((page.arrangers?.length ?? 0) > 0) group.arrangers = normalizeNames(kept.flatMap((p) => p.arrangers ?? []))
    if (isTitlePage(page)) {
      group.unconfirmed = kept.some((p) => isTitlePage(p) && usableTitle(p.title) !== null && !confirmed.has(p.id))
    }
  }
  // Running titles (2026-12-10). A page that nothing printed on it placed
  // goes to the one song its running titles name: a loose page, a page of a
  // group that is no song, and a page that is in a song by scan order alone.
  // A page its own title or footer placed stays where it is. The page is
  // only added to the song's pages: its title, credit and footer teach the
  // song nothing, so a running title never names a group or ties another
  // page to it.
  const holderOf = new Map(groups.flatMap((g) => g.pageIds.map((id) => [id, g] as const)))
  for (const page of batchPages) {
    if ((page.runningTitles?.length ?? 0) === 0) continue
    const from = holderOf.get(page.id)
    const song = runningTitleSong(page)
    if (song === undefined || from === undefined || song === from) continue
    const isSong = !from.loose && (from.weights.strong().length > 0 || from.hint !== null)
    if (isSong && placedByEvidence(page, from)) continue
    leave(from, page)
    song.pageIds.push(page.id)
    holderOf.set(page.id, song)
  }

  // Then each page from an earlier batch is tried against the groups, alone:
  // the pages around it are not what was scanned around it. It has no scan
  // order, so no current group, and it joins by title or catalog number or
  // stays a group of its own. Pages with a title go before the ones a
  // catalog number alone can place, so a catalog number a titled page brings
  // into a group is there when its untitled pages ask.
  const earlierPages = docs.filter((d) => d.earlier).flatMap((d) => d.pages)
  const titled = (page: PageEvidence) => usableTitle(page.title) !== null
  for (const page of [...earlierPages.filter(titled), ...earlierPages.filter((p) => !titled(p))]) {
    const linked = linkedGroup(describe([page], true), undefined, true)
    // Last, by running title: the page then joins without speaking.
    const named = linked ? undefined : runningTitleSong(page)
    if (named) named.pageIds.push(page.id)
    else join(linked ?? newGroup(), [page], { earlier: true })
  }

  // Pages in scan order within each group: a run that waited was placed
  // after the pages that decided for it.
  const position = new Map(batchPages.map((page, i) => [page.id, i]))
  const scanOrder = (id: string) => position.get(id) ?? Number.MAX_SAFE_INTEGER

  return groups
    .filter((g) => g.pageIds.length > 0)
    .map((g): PageGroup => {
      // Loose pages are never a song, whatever two of them happen to read.
      const title = g.loose ? null : (nameOf(g) ?? g.hint)
      return {
        pageIds: [...g.pageIds].sort((a, b) => scanOrder(a) - scanOrder(b)),
        title,
        titles: g.weights.ranked().map((t) => t.title),
        arrangers: g.arrangers,
        unsure: title ? null : g.unconfirmed ? "unconfirmed-title" : "no-title",
      }
    })
}

/**
 * The pages of an unsure group that a weak title really speaks for: the ones
 * reading it, and the ones printed with the same catalog number as those. Scan
 * order put the rest in the group, and that is not enough to file a page in a
 * note set, where nobody would look for it again.
 */
export function pagesNamedBy(pages: PageEvidence[], title: string): string[] {
  const named = pages.filter((p) => {
    const own = usableTitle(p.title)
    return own !== null && titlesMatch(own, title)
  })
  const printIds = (ps: PageEvidence[]) => ps.flatMap((p) => (p.fingerprints ?? []).filter(isPrintId))
  const prints = new Set(printIds(named))
  return pages
    .filter((p) => named.includes(p) || printIds([p]).some((print) => prints.has(print)))
    .map((p) => p.id)
}

export interface ExistingSet extends EditionSet {
  /** The set's title, or the OCR title it was grouped under while analysis
   *  has not named it yet. */
  title: string | null
  arrangers: string[]
  composers?: string[]
}

export type SetMatch =
  | { kind: "match"; id: string }
  | { kind: "ambiguous"; ids: string[] }
  /** `sameTitle`: the title is the same and only the arranger is unread on
   *  a side. False for a near title (a possible misread). */
  | { kind: "similar"; ids: string[]; sameTitle: boolean }
  | { kind: "none" }

/**
 * The existing note set a group of pages (or an analyzed set) belongs to.
 * It only says how strong the evidence is. The web app asks before it
 * merges, also on a sure match; only printer scans over SFTP are merged
 * without asking (`unattendedMergeTarget`, docs/spec.md).
 *
 * - A candidate whose arranger is known on both sides and differs is
 *   dropped: two arrangements of one song are two note sets. An incompatible
 *   composer credit also rules out a candidate when both sides have one.
 * - One title match whose arranger is known on both sides and agrees: a
 *   sure match.
 * - One title match where either side's arranger is unknown: similar. It
 *   may be the same arrangement or another one, so a person decides.
 * - Several title matches: ambiguous. Two editions of one song that have a
 *   set each are told apart first, by `piece.numbered` (`setsOfEdition`).
 *   When comparing versions, also check numbers and rank by credit agreement.
 * - No title match, but sets with a similar title and the same arranger:
 *   similar, never sure, since a misread title is weak evidence.
 */
export function matchExistingSet(
  piece: { title: string | null; arrangers: string[]; numbered?: boolean; composers?: string[] },
  sets: ExistingSet[],
  { compareVersions = false }: { compareVersions?: boolean } = {},
): SetMatch {
  const pieceTitle = piece.title ? usableTitle(piece.title) : null
  if (!pieceTitle) return { kind: "none" }
  const pieceArrangers = normalizeNames(piece.arrangers)
  const pieceComposers = normalizeNames(piece.composers ?? [])
  const titled = sets.flatMap((set) => {
    const title = set.title ? usableTitle(set.title) : null
    const arrangers = normalizeNames(set.arrangers)
    const composers = normalizeNames(set.composers ?? [])
    if (!title || arrangersConflict(pieceArrangers, arrangers) || arrangersConflict(pieceComposers, composers)) return []
    const creditMatches = Number(arrangersAgree(pieceArrangers, arrangers)) + Number(arrangersAgree(pieceComposers, composers))
    return [{ ...set, title, arrangers, creditMatches }]
  })
  const numbersAgree = (title: string) => !compareVersions || sameNumbers(title, pieceTitle)
  const candidates = setsOfEdition(titled.filter((set) => numbersAgree(set.title) && titlesMatch(set.title, pieceTitle)), piece.numbered)
  if (compareVersions) {
    candidates.sort((a, b) => b.creditMatches - a.creditMatches || Number(b.title === pieceTitle) - Number(a.title === pieceTitle))
  }
  if (candidates.length === 1) {
    const [only] = candidates
    return arrangersAgree(pieceArrangers, only.arrangers)
      ? { kind: "match", id: only.id }
      : { kind: "similar", ids: [only.id], sameTitle: true }
  }
  if (candidates.length > 1) return { kind: "ambiguous", ids: candidates.map((c) => c.id) }
  const similar = titled.filter(
    (set) => numbersAgree(set.title) && titlesSimilar(set.title, pieceTitle) && arrangersAgree(pieceArrangers, set.arrangers),
  )
  if (similar.length > 0) return { kind: "similar", ids: similar.map((c) => c.id), sameTitle: false }
  return { kind: "none" }
}

/**
 * Cut a group in two when the song has a set for each of its editions and the
 * group holds pages of both: `numbered` then says which edition each part is
 * of. A page that does not say goes with the page before it. Every other group
 * stays as it is.
 */
export function separateEditions(
  groups: readonly PageGroup[],
  pages: ReadonlyMap<string, PageEvidence>,
  sets: ExistingSet[],
): Array<PageGroup & { numbered?: boolean }> {
  const editions = new Set(sets.filter((set) => set.editionOf).map((set) => set.id))
  return groups.flatMap((group): Array<PageGroup & { numbered?: boolean }> => {
    const match = matchExistingSet(group, sets)
    if (match.kind !== "ambiguous" || !match.ids.some((id) => editions.has(id))) return [group]
    const says = (id: string) => pages.get(id)?.numberedPart
    let numbered = group.pageIds.map(says).find((n) => n !== undefined)
    if (numbered === undefined) return [group]
    const parts = new Map<boolean, string[]>()
    for (const id of group.pageIds) {
      numbered = says(id) ?? numbered
      parts.set(numbered, [...(parts.get(numbered) ?? []), id])
    }
    return [...parts].map(([numbered, pageIds]) => ({ ...group, pageIds, numbered }))
  })
}

/**
 * The one set pages are added to without asking on a channel nobody
 * watches (printer scans over SFTP, where one song often arrives as several
 * scan jobs): a sure match, or the only set with the same title when the
 * arranger is unread on a side. Never a near title, never one of several,
 * never a set that names another arranger.
 */
export function unattendedMergeTarget(match: SetMatch): string | null {
  if (match.kind === "match") return match.id
  return match.kind === "similar" && match.sameTitle && match.ids.length === 1 ? match.ids[0] : null
}
