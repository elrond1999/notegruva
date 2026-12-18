import { describe, expect, it } from "vitest"
import {
  arrangersAgree,
  arrangersConflict,
  groupPages,
  matchExistingSet,
  normalizeTitle,
  pagesNamedBy,
  sameTitle,
  splitSegments,
  titlesMatch,
  titlesSimilar,
  unattendedMergeTarget,
  usableTitle,
  type DocumentEvidence,
  type ExistingSet,
  type PageEvidence,
  type PageGroup,
} from "./group-pages.js"

type Kind = "cover" | "overview" | "instrument" | null

let pageCounter = 0
/** A page as the parser reads it. A "cover" here is a real one: it carries
 *  a credit. Use `bareCover` for a part page that only looks like one. */
function page(title: string, pageType: Kind = "instrument", arrangers: string[] = []) {
  return {
    id: `p${++pageCounter}`,
    title,
    pageType,
    arrangers,
    credited: pageType === "cover" || arrangers.length > 0,
  }
}

/** A page `classifyPage` calls a cover only because it has a title and no
 *  instrument: a part page whose largest line is a tempo mark or noise. */
function bareCover(title: string) {
  return { id: `p${++pageCounter}`, title, pageType: "cover" as const, arrangers: [], credited: false }
}

/** A page with footer fingerprints. */
function printed<P extends ReturnType<typeof page>>(p: P, ...fingerprints: string[]): P & { fingerprints: string[] } {
  return { ...p, fingerprints }
}

function doc(id: string, ...pages: ReturnType<typeof page>[]): DocumentEvidence {
  return { id, pages }
}

/** Group titles, for compact assertions. */
function titles(groups: PageGroup[]): Array<string | null> {
  return groups.map((g) => g.title)
}

describe("normalizeTitle", () => {
  it("folds case, punctuation and Norwegian letters", () => {
    expect(normalizeTitle("DET GÅR ET FESTTOG!")).toBe("det gar et festtog")
    expect(normalizeTitle("Blåbærsyltetøy")).toBe("blabaersyltetoy")
    expect(normalizeTitle("  Loch   Lomond -- ")).toBe("loch lomond")
  })
})

describe("usableTitle", () => {
  it("rejects tempo and expression marks, cue labels and dynamics", () => {
    // Largest lines on part pages of a real printer scan (2026-10-25).
    for (const noise of [
      "Slower",
      "Allegro",
      "N Not too fast",
      "56 Gently",
      "70 Richly",
      "231 Calmly",
      // Two unrelated parts agreed on it and made a set (2026-11-30).
      "81 Slightly Slower",
      "86 Slightly Faster",
      "Somewhat slower",
      "70 Rolig",
      "Langsomt med følelse",
      "12 Høytidelig",
      "Marsjtempo",
      "Rustig",
      "8 Levendig",
      "Zeer langzaam",
      "54 Wistfully",
      "54 Easy Three (= 62",
      "Easy Swing(+ = )",
      "8 Bright and joyous",
      "24 Maestoso",
      "Slowly with tender emotion",
      "Light and delicate",
      "K 3rd Trb.",
      "K 1st Trb.",
      "rit. mf",
      "mp mf",
      "fp= f f",
      "div.",
      "sim.",
      // Part labels and instrumentation-list lines (2026-10-29).
      "2-Bb Tenor Saxophone",
      "3-1st Bb Cornet/Trumpet",
      "1-Conductor's Score",
      "Trumpet in Bb",
      "Mallet Percussion - 2",
      "Trad.",
      "Aggressive! J= 144+ J= 96",
      // Credits, ownership stamps and store watermarks (2026-10-29).
      "By ROBERT W. SMITH (ASCAP)",
      "Music by John Doe (BMI)",
      "TILHØRER",
      "STORE BERGAN SKOLEKORPS",
      "Property of Lincoln High School",
      "Order 5779807 | 3 copies purchased by Jane Doe",
    ]) {
      expect(usableTitle(noise), noise).toBeNull()
    }
  })

  it("keeps real titles, including ones that contain such words", () => {
    expect(usableTitle("The First Noel")).toBe("the first noel")
    expect(usableTitle("Et lys imot mørketida")).toBe("et lys imot morketida")
    expect(usableTitle("Yuletide Festival")).toBe("yuletide festival")
    expect(usableTitle("Gently Falls the Snow")).toBe("gently falls the snow")
    expect(usableTitle("Trumpet Voluntary")).toBe("trumpet voluntary")
    expect(usableTitle("Clarinet Candy")).toBe("clarinet candy")
    expect(usableTitle("12 Easy Christmas Songs")).toBe("12 easy christmas songs")
    expect(usableTitle("Holly")).toBe("holly")
  })
})

describe("usableTitle: marks read as titles on 2026-11-16", () => {
  it("rejects tempo marks behind a bar number and saxophone abbreviations", () => {
    for (const title of ["Moderately Fast", "44 86 Moderately", "19 Sonore", "156 Mysterioso", "Eb Asx 2/", "Solemn"]) {
      expect(usableTitle(title), title).toBeNull()
    }
  })

  it("rejects flex-band part labels, chord lines and a phone's status bar", () => {
    for (const title of [
      "PART 3",
      "Part 4 in Bb",
      "Eb Bb7 Eb",
      "Eb Ebsus Eb",
      "Fm7 Bb7 Eb/G Cmaj7",
      "Filer 20:44 søn. 26. okt.",
      "I nc zu.44 s0n. 26. okt.",
      "Tuesday 14:05 3 Dec",
    ]) {
      expect(usableTitle(title), title).toBeNull()
    }
  })

  it("rejects a copyright notice, a publisher's note and a cut credit (2026-11-17)", () => {
    for (const title of [
      "Thi arsangement Capyrighi O  Fun Film Music Corpareion Stage & Senun Mlusie, Led. lohn Hughe Sangs and Marer Fublishing",
      "Noen steder i stykket kan man tynne ut instrumentasjonen og gjøre partier som små soloer. Musikk fra TV-serien Stjernestøv",
      "nged by PAUL LAVENDER",
      "A unged by PAUL LAVENDER",
      "Arranged by Paul Lavender",
      "Music by John Williams",
    ]) {
      expect(usableTitle(title), title).toBeNull()
    }
    expect(usableTitle("Stand by Me")).toBe("stand by me")
    expect(usableTitle("It's Beginning to Look a Lot Like Christmas")).toBe("it s beginning to look a lot like christmas")
  })

  it("keeps titles with a part number, a month or a lone date", () => {
    expect(usableTitle("Part of Your World")).toBe("part of your world")
    expect(usableTitle("Hjem til jul")).toBe("hjem til jul")
    expect(usableTitle("17. mai")).toBe("17 mai")
    expect(usableTitle("9. april 1940")).toBe("9 april 1940")
    expect(usableTitle("Mitt hjerte alltid vanker")).toBe("mitt hjerte alltid vanker")
    expect(usableTitle("Deck the Halls")).toBe("deck the halls")
  })
})

describe("sameTitle", () => {
  it("ignores spelling and missing titles, notices another piece", () => {
    expect(sameTitle("Theme From SPIDER-MAN", "Theme From Spider-Man")).toBe(true)
    expect(sameTitle(null, "")).toBe(true)
    expect(sameTitle("56 Gently", null)).toBe(true)
    expect(sameTitle("56 Gently", "Yuletide Festival")).toBe(false)
    expect(sameTitle(null, "Yuletide Festival")).toBe(false)
  })
})

describe("titlesMatch", () => {
  it("accepts small OCR differences and containment", () => {
    expect(titlesMatch("loch lomond", "loch lornond")).toBe(true)
    expect(titlesMatch("a christmas suite", "a christmas suite for band")).toBe(true)
  })

  it("contains fuzzily: glued words, a misread letter, noise after the title", () => {
    // 2026-11-18, one printer batch: the instrument list and the cover.
    expect(titlesMatch("the hunchback of notredame", "the hunchback of notre dame fre dme")).toBe(true)
    expect(titlesMatch("a christmas suite", "a chrlstmas suite for band")).toBe(true)
    // Short titles still need an exact match inside the longer one.
    expect(titlesMatch("go hame", "go home tonight my dear")).toBe(false)
    expect(titlesMatch("silent night", "the holy night of bethlehem")).toBe(false)
  })

  it("rejects different songs, and short words swallowing long titles", () => {
    expect(titlesMatch("loch lomond", "amazing grace")).toBe(false)
    expect(titlesMatch("fine", "fine young cannibals")).toBe(false)
    // One long word is not enough either: a stamp read inside a title.
    expect(titlesMatch("rockin", "rockin around the christmas tree")).toBe(false)
  })
})

describe("splitSegments", () => {
  it("keeps a one-song file whole, including untitled pages", () => {
    const d = doc("a", page("Loch Lomond", "cover"), page(""), page("Loch Lomond"), page("Allegro"))
    expect(splitSegments(d)).toHaveLength(1)
  })

  it("cuts a long scan at a cover page with a new title", () => {
    const d = doc(
      "a",
      page("Loch Lomond", "cover"),
      page("Loch Lomond"),
      page("Amazing Grace", "cover"),
      page("Amazing Grace"),
    )
    expect(splitSegments(d).map((s) => s.length)).toEqual([2, 2])
  })

  it("keeps the info sheet of a flex series, an overview with no title, with the song around it", () => {
    const d = doc(
      "a",
      page("Loch Lomond", "cover"),
      page("Loch Lomond"),
      page("Amazing Grace", "cover"),
      page("", "overview"),
      page("Amazing Grace"),
    )
    expect(splitSegments(d).map((s) => s.length)).toEqual([2, 3])
  })

  it("cuts when two part pages in a row agree on a new title", () => {
    const d = doc("a", page("Loch Lomond"), page("Loch Lomond"), page("Amazing Grace"), page("AMAZING GRACE"))
    expect(splitSegments(d).map((s) => s.length)).toEqual([2, 2])
  })

  it("does not cut on dynamics, rehearsal letters or playing instructions", () => {
    // A real printer scan of "Et lys imot mørketida" (2026-10-19): OCR's
    // largest line on several part pages in a row was "mp mp" or "soli".
    const segments = splitSegments(
      doc(
        "a",
        page("Et lys imot mørketida"),
        page("mp mp"),
        page("mp mp"),
        page("m m"),
        page("B C"),
        page("p mf"),
        page("soli"),
        page("soli"),
        page("J. = c. 40"),
        page("β sh 4 1"),
        page("Et lys imot mørketida"),
      ),
    )
    expect(segments).toHaveLength(1)
  })

  it("does not cut on one stray part-page title", () => {
    const d = doc("a", page("Loch Lomond"), page("Allegro moderato"), page("Loch Lomond"))
    expect(splitSegments(d)).toHaveLength(1)
  })

  it("does not cut on a cover without a credit: that is a part page", () => {
    // The first file of a real batch (2026-10-25): no instrument was read
    // on three part pages, so their largest line made each a "cover", and
    // 8 pages of one song became three.
    const d = doc(
      "a",
      page("rit.="),
      bareCover("slower"),
      bareCover("Allegro"),
      page(""),
      bareCover("I WIINVIY"),
      page(""),
      page(""),
      page(""),
    )
    expect(splitSegments(d)).toHaveLength(1)
  })

  it("cuts where a new catalog number starts and the next page repeats it", () => {
    const d = doc(
      "a",
      printed(page(""), "cat:BDM00030"),
      printed(page(""), "cat:BDM00030"),
      printed(page(""), "cat:TN37219"),
      printed(page(""), "cat:TN37219"),
    )
    expect(splitSegments(d).map((s) => s.length)).toEqual([2, 2])
  })

  it("does not cut on one misread or one stray catalog number", () => {
    const misread = doc("a", printed(page(""), "cat:BDM00030"), printed(page(""), "cat:BDN00030"), printed(page(""), "cat:BDN00030"))
    expect(splitSegments(misread)).toHaveLength(1)
    const stray = doc("a", printed(page(""), "cat:BDM00030"), printed(page(""), "cat:TN37219"), printed(page(""), "cat:BDM00030"))
    expect(splitSegments(stray)).toHaveLength(1)
  })

  it("still cuts on a cover with a credit", () => {
    const d = doc("a", page("Loch Lomond"), page("Loch Lomond"), page("Amazing Grace", "cover", ["Ralph Ford"]))
    expect(splitSegments(d).map((s) => s.length)).toEqual([2, 1])
  })

  it("does not cut at a part page credited to the song's own title", () => {
    const d = doc("a", page("Loch Lomond"), page(""), page("LOCH LOMOND", "instrument", ["Ralph Ford"]), page(""))
    expect(splitSegments(d)).toHaveLength(1)
  })
})

describe("groupPages", () => {
  it("groups consecutive files with the same title", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover")),
      doc("2", page("Loch Lomond"), page("Loch Lomond")),
      doc("3", page("Amazing Grace", "overview")),
      doc("4", page("Amazing Grace")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([3, 2])
    expect(groups.every((g) => g.unsure === null)).toBe(true)
  })

  it("puts an untitled file with the one before it", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover")),
      doc("2", page("")),
      doc("3", page("Amazing Grace", "cover")),
    ])
    expect(groups.map((g) => g.pageIds.length)).toEqual([2, 1])
  })

  it("lets the first titled file name a group started by untitled ones", () => {
    const groups = groupPages([doc("1", page("", null)), doc("2", page("Loch Lomond")), doc("3", page("Loch Lomond"))])
    expect(titles(groups)).toEqual(["loch lomond"])
    expect(groups[0].pageIds).toHaveLength(3)
  })

  it("rejoins an earlier group when a file matches it again", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover")),
      doc("2", page("Amazing Grace"), page("Amazing Grace")),
      doc("3", page("Loch Lomond")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace"])
    expect(groups[0].pageIds).toHaveLength(2)
  })

  it("puts an untitled file after a rejoined song with that song, not the newest one", () => {
    // Shape of a real batch (2026-10-29): a scan ends with a second song,
    // then more files of the first song, then an untitled page of it.
    const groups = groupPages([
      doc("1", page("A Snowy Christmas Day", "cover"), page("A Snowy Christmas Day"), bareCover("Rockin' Around the Christmas Tree"), bareCover("Rockin' Around the Christmas Tree")),
      doc("2", page("A Snowy Christmas Day")),
      doc("3", page("")),
    ])
    expect(titles(groups)).toEqual(["a snowy christmas day", "rockin around the christmas tree"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 2])
  })

  it("does not start a song from an instrumentation list that prints no title", () => {
    // An overview page whose top line is the list's first entry (2026-10-29).
    const groups = groupPages([
      doc("1", page("A Christmas Suite", "cover"), page("A Christmas Suite")),
      doc("2", page("2-Bb Tenor Saxophone", "overview")),
    ])
    expect(titles(groups)).toEqual(["a christmas suite"])
    expect(groups[0].pageIds).toHaveLength(3)
  })

  it("sorts a multi-song scan into songs across files", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond"), page("Amazing Grace", "cover")),
      doc("2", page("Amazing Grace"), page("Loch Lornond"), page("Loch Lomond")),
    ])
    // The tail of file 2 is Loch Lomond again (two pages agree), so it
    // rejoins the first song instead of staying with Amazing Grace.
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 2])
  })

  it("joins a group named by any page, not only the heaviest title", () => {
    const groups = groupPages([
      doc("a", page("Loch Lomond", "cover")),
      doc("b", page("Trumpet in Bb"), page("Trumpet in Bb"), page("Loch Lomond")),
    ])
    expect(titles(groups)).toEqual(["loch lomond"])
  })

  it("does not let one part page's largest line start a song", () => {
    // Shape of a real batch (2026-10-25): one scan job per file, most of
    // them a page or two, each with a different piece of noise as its
    // largest line. Eight sets were made of two songs.
    const groups = groupPages([
      doc("1", page("rit.="), bareCover("slower"), bareCover("Allegro"), bareCover("I WIINVIY"), page("")),
      doc("2", page("K 3rd Trb."), page("K 3rd Trb."), page(""), page("LJé"), bareCover("mp mf")),
      doc("3", page("")),
      doc("4", bareCover("N Not toofast")),
      doc("5", page(""), page("SNOW WHITE FANTASY 13")),
      doc("6", page("o SNUW WHIIE FANIASY"), page("SNOW WHITE FANTASY 13"), page("Hvn."), page("Eb Baritone Saxophone")),
      doc("7", page("Yuletide Festival", "cover", ["John Moss"])),
      doc("8", page("Yuletide . Festival", "overview", ["John Moss"])),
    ])
    expect(titles(groups)).toEqual(["snow white fantasy 13", "yuletide festival"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([18, 2])
    expect(groups[0].unsure).toBeNull()
  })

  it("names a group when two part pages in different files agree", () => {
    const groups = groupPages([doc("1", page("Loch Lomond")), doc("2", page("")), doc("3", page("Loch Lornond"))])
    expect(titles(groups)).toEqual(["loch lomond"])
    expect(groups[0].pageIds).toHaveLength(3)
  })

  it("keeps a weak title out of the way of a later strong one", () => {
    // One page misread as "Trumpet in Bb" must not name the group that the
    // cover after it names properly.
    const groups = groupPages([
      doc("1", page("Trumpet in Bb")),
      doc("2", page("Loch Lomond", "cover"), page("Loch Lomond")),
    ])
    expect(titles(groups)).toEqual(["loch lomond"])
    expect(groups[0].pageIds).toHaveLength(3)
  })

  it("does not start a song from a title page nothing confirms", () => {
    // Batch Y2eOgXa-REIbQVn-u2Yiy (2026-10-29): the overview's top line read
    // "3 YOUNG BAND", no other page said so, and it became a one-page set.
    // It was that song's own overview page. A file that reads one song is
    // that song from its first page on (2026-11-16).
    const groups = groupPages([
      doc("1", page("3 YOUNG BAND", "overview"), page("The Great Locomotive Chase"), page("The Great Locomotive Chase")),
    ])
    expect(titles(groups)).toEqual(["the great locomotive chase"])
    expect(groups[0].pageIds).toHaveLength(3)
  })

  it("leaves a title page nothing confirms unsorted when its file reads no song", () => {
    const groups = groupPages([doc("1", page("3 YOUNG BAND", "overview"), page(""), page(""))])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ title: null, unsure: "unconfirmed-title", titles: ["3 young band"] })
  })

  it("keeps an unconfirmed title page and the pages after it out of the song before", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond")),
      doc("2", page("Amazing Grace", "cover", ["Ralph Ford"]), page(""), page("")),
      doc("3", page("")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null])
    expect(groups.map((g) => g.pageIds.length)).toEqual([2, 4])
    expect(groups[1]).toMatchObject({ unsure: "unconfirmed-title", titles: ["amazing grace"], arrangers: ["ralph ford"] })
  })

  it("lets a later strong title confirm an earlier group that only had weak ones", () => {
    // Files of one batch. For an earlier batch's unsorted pages, see
    // "pages from earlier batches" below.
    const groups = groupPages([
      doc("old1", bareCover("LOCOMOTIVE CHASE"), page("")),
      doc("old2", page("3 YOUNG BAND", "overview"), page("")),
      doc("new", page("The Great Locomotive Chase"), page("The Great Locomotive Chase")),
    ])
    expect(titles(groups)).toEqual(["locomotive chase", null])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 2])
  })

  it("joins an untitled file to the group its footer names, over scan order", () => {
    // Batch Y2eOgXa-REIbQVn-u2Yiy (2026-10-29): 12 pages of a song, an
    // overview read as "3 YOUNG BAND", then 12 more pages of the same song,
    // all with catalog number BDM00030 and no readable title.
    const groups = groupPages([
      doc("1", printed(page(""), "cat:BDM00030"), printed(page("Winter Wonderland"), "cat:BDM00030")),
      doc("2", page("3 YOUNG BAND", "overview")),
      doc("3", page(""), printed(page(""), "cat:BDM00030")),
    ])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 1])
    expect(groups.map((g) => g.unsure)).toEqual(["no-title", "unconfirmed-title"])
  })

  it("does not join by scan order when the footer says another piece", () => {
    const groups = groupPages([
      doc("1", printed(page("Loch Lomond", "cover"), "cat:BDM00030"), printed(page("Loch Lomond"), "cat:BDM00030")),
      doc("2", printed(page(""), "cat:TN37219"), page("")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null])
    expect(groups.map((g) => g.pageIds.length)).toEqual([2, 2])
    expect(groups[1].unsure).toBe("no-title")
  })

  it("puts a cover scanned alone with the piece its catalog number names, not the song before", () => {
    // Batch Tb2YiwFYBQ5oRkIZvLkTS (2026-11-17): the *Goddess of Fire* cover
    // was scanned alone between *A Home Alone Christmas* and the Goddess
    // parts. OCR read no title in its art, only the catalog number the parts
    // print under their title. The song before carries no catalog number, so
    // nothing said "another piece" when the cover was read.
    const homeAlone = (title: string) => printed(page(title), "c:2013 halleonard")
    const goddess = () => printed(page("Goddess of Fire"), "cat:012-3564-00", "c:2006 birchislan")
    const cover = printed(bareCover("SS"), "cat:012-3564-00")
    const groups = groupPages([
      doc("1", homeAlone("A Home Alone Christmas"), homeAlone("A Home Alone Christmas"), homeAlone("")),
      doc("2", cover),
      doc("3", goddess(), goddess(), page("")),
    ])
    expect(titles(groups)).toEqual(["a home alone christmas", "goddess of fire"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([3, 4])
    expect(groups[1].pageIds[0]).toBe(cover.id)
  })

  it("does not let a stray cover at the end of a song's file pull its piece into that song", () => {
    // The Goddess cover scanned as the last page of the Home Alone file:
    // where it goes is unclear, but its catalog number must not make the
    // Goddess parts join Home Alone.
    const homeAlone = (title: string) => printed(page(title), "c:2013 halleonard")
    const goddess = () => printed(page("Goddess of Fire"), "cat:012-3564-00", "c:2006 birchislan")
    const groups = groupPages([
      doc("1", homeAlone("A Home Alone Christmas"), homeAlone("A Home Alone Christmas"), printed(bareCover("SS"), "cat:012-3564-00")),
      doc("2", goddess(), goddess()),
    ])
    expect(titles(groups)).toEqual(["a home alone christmas", "goddess of fire"])
    expect(groups[1].pageIds.length).toBeGreaterThanOrEqual(2)
  })

  it("still puts a lone file after the song before when its catalog number is printed nowhere else", () => {
    // The same band scanned three covers alone right after their parts on
    // 2026-10-29 (batch Lw52REMaX2R8GdZEHhexR); scan order stays the rule.
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond"), page("")),
      doc("2", printed(bareCover("Series"), "cat:012-3564-00")),
      doc("3", page("Amazing Grace", "cover"), page("Amazing Grace")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 2])
  })

  it("confirms a title page by a footer it shares with another page", () => {
    const groups = groupPages([
      doc("1", printed(page("Amazing Grace", "cover", ["Ralph Ford"]), "cat:CB1234"), printed(page(""), "cat:CB1234")),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ title: "amazing grace", unsure: null })
  })

  it("does not trust a footer read under two songs", () => {
    // One publisher's copyright line on two different songs: an untitled
    // page carrying it is placed by scan order, not by the footer.
    const belwin = "c:2000 belwinmill"
    const groups = groupPages([
      doc("1", printed(page("Loch Lomond", "cover"), belwin), printed(page("Loch Lomond"), belwin)),
      doc("2", printed(page("Amazing Grace", "cover"), belwin), printed(page("Amazing Grace"), belwin)),
      doc("3", printed(page("Yuletide Festival", "cover"), "c:1994 ryesongs"), page("Yuletide Festival")),
      doc("4", printed(page(""), belwin)),
    ])
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace", "yuletide festival"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([2, 2, 3])
  })

  it("trusts a footer that carries a noise title on a few pages only", () => {
    const cat = "cat:BDM00030"
    const groups = groupPages([
      doc("1", ...Array.from({ length: 8 }, () => printed(page("The Great Locomotive Chase"), cat))),
      doc("2", printed(page("Sweet Nothing"), cat), printed(page("Sweet Nothing"), cat)),
      doc("3", page("Amazing Grace", "cover"), page("Amazing Grace")),
      doc("4", printed(page(""), cat)),
    ])
    expect(groups[0].pageIds).toHaveLength(11)
  })

  it("confirms a title page by another page in another file, or by the hint", () => {
    const later = groupPages([doc("1", page("Loch Lomond", "cover"), page("")), doc("2", page("Loch Lornond"))])
    expect(later).toHaveLength(1)
    expect(later[0]).toMatchObject({ title: "loch lomond", unsure: null })
    const hinted = groupPages([doc("1", page("Loch Lomond", "cover"), page(""))], { titleHint: "Loch Lomond" })
    expect(hinted[0]).toMatchObject({ title: "loch lomond", unsure: null })
    const otherHint = groupPages([doc("1", page("Loch Lomond", "cover"))], { titleHint: "Amazing Grace" })
    expect(otherHint[0]).toMatchObject({ title: null, unsure: "unconfirmed-title" })
  })

  it("lets a part page with a weak title join the song it names", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover")),
      doc("2", page("Amazing Grace", "cover")),
      doc("3", page("Loch Lomond")),
    ])
    expect(groups.map((g) => g.pageIds.length)).toEqual([2, 1])
  })

  it("marks a group with no readable title as unsure", () => {
    const groups = groupPages([doc("1", page(""), page("7"))])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ title: null, unsure: "no-title" })
  })

  it("marks a group with only weak titles as unsure, but keeps the titles", () => {
    const groups = groupPages([doc("1", page("Winter Wonderland")), doc("2", page("Hvn."))])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ title: null, unsure: "no-title", titles: ["winter wonderland", "hvn"] })
  })

  it("uses the title hint where no strong title can be read", () => {
    const groups = groupPages([doc("1", page(""))], { titleHint: "Loch Lomond" })
    expect(groups[0]).toMatchObject({ title: "loch lomond", unsure: null })
    const weak = groupPages([doc("1", page("Trumpet in Bb"))], { titleHint: "Loch Lomond" })
    expect(weak[0]).toMatchObject({ title: "loch lomond", unsure: null })
  })

  it("collects arranger names per group", () => {
    const groups = groupPages([doc("1", page("Loch Lomond", "cover", ["Ralph Ford"]), page("Loch Lomond"))])
    expect(groups[0].arrangers).toEqual(["ralph ford"])
  })

  it("keeps two arrangements of one title in a batch apart", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover", ["Ralph Ford"]), page("Loch Lomond")),
      doc("2", page("Loch Lomond", "cover", ["Frank Ticheli"]), page("Loch Lomond")),
      doc("3", page("Loch Lomond", "instrument", ["R Ford"])),
    ])
    expect(groups.map((g) => [g.arrangers, g.pageIds.length])).toEqual([
      [["ralph ford", "r ford"], 3],
      [["frank ticheli"], 2],
    ])
  })

  it("returns no groups for no documents", () => {
    expect(groupPages([])).toEqual([])
  })
})

describe("groupPages: scan order counts inside one song only", () => {
  // The printer session of 2026-11-16: a pile of stray sheets of a dozen
  // Christmas songs in one file. Every untitled page followed the titled
  // page before it, so two note sets swallowed about eight songs each.
  const ids = (groups: PageGroup[], title: string | null) => groups.filter((g) => g.title === title).map((g) => g.pageIds)

  it("leaves the untitled pages between two different songs loose", () => {
    const a = [page("Loch Lomond", "cover"), page("Loch Lomond")]
    const between = [page(""), page("")]
    const b = [page("Amazing Grace", "cover"), page("Amazing Grace")]
    const groups = groupPages([doc("1", ...a, ...between, ...b)])
    expect(ids(groups, "loch lomond")).toEqual([a.map((p) => p.id)])
    expect(ids(groups, "amazing grace")).toEqual([b.map((p) => p.id)])
    expect(ids(groups, null)).toEqual([between.map((p) => p.id)])
    expect(groups.find((g) => g.title === null)).toMatchObject({ unsure: "no-title" })
  })

  it("leaves a part of another song, scanned inside a song, out of it", () => {
    // Set D_W2--6-eCTW3Z5tDM7mq (2026-11-17): the first page of a Mambo
    // part reads its title and arranger, its page 2 reads nothing. The
    // credited page goes to Mambo, scanned in the next file; the rest stays
    // loose rather than inside Rail Riffs.
    const mambo = page("Mambo", "instrument", ["Michael Sweeney"])
    const mamboPage2 = page("")
    const chicken = page("Chicken Run", "instrument", ["Roland Smeets"])
    const railRiffs = [page("Rail Riffs"), page(""), page("Rail Riffs"), page("")]
    const groups = groupPages([
      doc("1", railRiffs[0], railRiffs[1], mambo, mamboPage2, chicken, railRiffs[2], railRiffs[3]),
      doc("2", page("Mambo", "overview"), page("Mambo", "instrument", ["Michael Sweeney"]), page("")),
    ])
    expect(ids(groups, "rail riffs")).toEqual([railRiffs.map((p) => p.id)])
    expect(ids(groups, "mambo")[0]).toEqual(expect.arrayContaining([mambo.id, mamboPage2.id]))
    expect(ids(groups, null)).toEqual([[chicken.id]])
  })

  it("keeps a credited movement of a medley that shares the medley's arranger", () => {
    const groups = groupPages([
      doc(
        "1",
        page("Home Alone Christmas", "cover", ["John Moss"]),
        page("Home Alone Christmas"),
        page("Christmas Star", "instrument", ["John Moss"]),
        page(""),
        page("Home Alone Christmas"),
      ),
    ])
    expect(titles(groups)).toEqual(["home alone christmas"])
    expect(groups[0].pageIds).toHaveLength(5)
  })

  it("does not split a run that nothing speaks for at a credited part page", () => {
    const groups = groupPages([doc("1", page(""), page("Mambo", "instrument", ["Michael Sweeney"]), page(""))])
    expect(groups).toHaveLength(1)
    expect(groups[0].pageIds).toHaveLength(3)
  })

  it("keeps a credited movement whose credit line glues two names", () => {
    // Musikk fra TV-serien (2026-11-16): OCR read "Idar Torskangerpoll
    // Gaute Tønder" as one arranger on a movement's first page.
    const groups = groupPages([
      doc(
        "1",
        page("Musikk fra TV-serien", "instrument", ["Idar Torskangerpoll"]),
        page(""),
        page("Music from the TV-series Stardust", "instrument", ["Idar Torskangerpoll Gaute Tønder"]),
        page(""),
        page("Musikk fra TV-serien", "instrument", ["Idar Torskangerpoll"]),
      ),
    ])
    expect(titles(groups)).toEqual(["musikk fra tv serien"])
    expect(groups[0].pageIds).toHaveLength(5)
  })

  it("keeps the untitled pages between two pages of the same song", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page(""), page(""), page("Loch Lomond"), page("")),
    ])
    expect(titles(groups)).toEqual(["loch lomond"])
    expect(groups[0].pageIds).toHaveLength(5)
  })

  it("lets the untitled pages at the end of a file follow the song before them", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond"), page(""), page("")),
      doc("2", page("Amazing Grace", "cover"), page("Amazing Grace"), page("")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 3])
  })

  it("puts a stray titled page with its song and leaves the pages around it loose", () => {
    const stray = page("Loch Lomond")
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond")),
      doc("2", page("Amazing Grace", "cover"), page("Amazing Grace"), page(""), stray, page(""), page("Deilig er Jorden"), page("Deilig er Jorden")),
    ])
    expect(titles(groups).filter((t) => t !== null)).toEqual(["loch lomond", "amazing grace", "deilig er jorden"])
    expect(groups[0].pageIds).toContain(stray.id)
    expect(groups.map((g) => g.pageIds.length)).toEqual([3, 2, 1, 1, 2])
  })

  it("keeps a run with a title of its own inside the song around it", () => {
    // A movement of a suite, or a tempo mark OCR could not tell from a
    // title, read on two pages in a row in the middle of a song.
    const groups = groupPages([
      doc(
        "1",
        page("A Home Alone Christmas", "cover"),
        page("A Home Alone Christmas"),
        page("Somewhere In My Memory"),
        page("Somewhere In My Memory"),
        page(""),
        page("A Home Alone Christmas"),
      ),
    ])
    expect(titles(groups)).toEqual(["a home alone christmas"])
    expect(groups[0].pageIds).toHaveLength(6)
  })

  it("starts a song from such a run when the song around it does not come back", () => {
    const groups = groupPages([
      doc(
        "1",
        page("A Home Alone Christmas", "cover"),
        page("A Home Alone Christmas"),
        page("Fairytale of New York"),
        page("Fairytale of New York"),
        page("Deilig er Jorden"),
        page("Deilig er Jorden"),
      ),
    ])
    expect(titles(groups)).toEqual(["a home alone christmas", "fairytale of new york", "deilig er jorden"])
  })

  // 2026-11-17, batch Tb2YiwFYBQ5oRkIZvLkTS: a file of loose sheets opened
  // with the score of Home for Christmas and closed with its parts.
  const hfcScore = () => [
    page("", "overview"),
    page("Home for Christmas", "overview"),
    page("A. Sx.", "overview"),
    page("Home for Christmas", "overview"),
    page("Home for Christmas", "overview"),
  ]
  const hfcPart = () => page("Home for Christmas", "instrument", ["John Philip Hannevik"])

  it("keeps a song's score that opens a file out of the song scanned after it", () => {
    // "The Polar Express" on every second page never cut the file, so the
    // score was read as the first pages of that song.
    const score = hfcScore()
    const polar = [page("The Polar Express"), page(""), page("The Polar Express"), page(""), page("The Polar Express"), page(""), page("The Polar Express")]
    const groups = groupPages([doc("1", ...score, ...polar), doc("2", hfcPart(), hfcPart())])
    const hfc = groups.find((g) => g.title === "home for christmas")
    expect(hfc?.pageIds).toEqual(expect.arrayContaining(score.map((p) => p.id)))
    expect(groups.find((g) => g.title === "the polar express")?.pageIds).toEqual(polar.map((p) => p.id))
  })

  it("does not split off a file's first pages that only agree on a part label", () => {
    // A Dutch part label the parser does not know ("2e KLARINET Bb") is read
    // as the title of two pages of the part: no song's title.
    const groups = groupPages([
      doc("1", page("Kleine Speelmuziek", "cover", ["Henk van Lijnschooten"]), page("Kleine Speelmuziek")),
      doc("2", bareCover("2e KLARINET Bb"), page(""), bareCover("2e KLARINET Bb"), page("Kleine Speelmuziek"), page("")),
    ])
    expect(titles(groups)).toEqual(["kleine speelmuziek"])
    expect(groups[0].pageIds).toHaveLength(7)
  })

  it("does not take in other songs when a song comes back after them", () => {
    const score = hfcScore()
    const polar = [page("The Polar Express", "instrument", ["Johnnie Vinson"]), page("The Polar Express", "instrument", ["Johnnie Vinson"])]
    const fairytale = [page("Fairytale of New York", "cover"), page("Fairytale of New York")]
    const parts = [hfcPart(), page(""), hfcPart()]
    const groups = groupPages([doc("1", ...score, ...polar, ...fairytale, ...parts)])
    expect(titles(groups)).toEqual(["home for christmas", "the polar express", "fairytale of new york"])
    expect(groups[0].pageIds).toEqual([...score, ...parts].map((p) => p.id))
  })

  // 2026-11-17, same batch: Highlights from Frozen prints its title on the
  // first page of each part only, so no two pages in a row read it and the
  // file was never cut there. Its pages lay after The Polar Express in that
  // song's segment and went loose.
  const frozenPart = () => [page("Highlights from FROZEN", "instrument", ["Sean O'Loughlin"]), page(">mf")]

  it("starts a song from the pages after another song's last page when they agree on its title", () => {
    const polar = [page("The Polar Express"), page("The Polar Express", "cover", ["Paul Lavender"])]
    const frozen = [...frozenPart(), ...frozenPart(), ...frozenPart()]
    const groups = groupPages([doc("1", hfcPart(), ...polar, ...frozen, hfcPart())])
    expect(titles(groups)).toEqual(["home for christmas", "the polar express", "highlights from frozen", null])
    // The last page lies between Frozen and Home for Christmas: loose.
    expect(groups[2].pageIds).toEqual(frozen.slice(0, -1).map((p) => p.id))
    expect(groups[3].pageIds).toEqual([frozen.at(-1)?.id])
  })

  it("starts such a song also when the file ends with it", () => {
    const polar = [page("The Polar Express"), page("The Polar Express", "cover", ["Paul Lavender"])]
    const frozen = [...frozenPart(), ...frozenPart()]
    const groups = groupPages([doc("1", ...polar, ...frozen)])
    expect(titles(groups)).toEqual(["the polar express", "highlights from frozen"])
    expect(groups[1].pageIds).toEqual(frozen.map((p) => p.id))
  })

  it("keeps a movement credited to the song's own arranger out of a song of its own", () => {
    // A medley prints a movement's title, with the medley's arranger, after
    // its last page that reads the medley's title.
    const medley = [page("A Home Alone Christmas", "instrument", ["Paul Lavender"]), page("A Home Alone Christmas")]
    const movement = [page("Christmas Star", "instrument", ["Paul Lavender"]), page(""), page("Christmas Star", "instrument", ["Paul Lavender"])]
    const groups = groupPages([doc("1", hfcPart(), ...medley, ...movement, hfcPart())])
    expect(titles(groups)).not.toContain("christmas star")
  })

  it("starts a song from the pages before a song's first page when they agree on its title", () => {
    // The song coming back names the run, so Frozen lies before its span.
    const frozen = [...frozenPart(), ...frozenPart()]
    const polar = [page("The Polar Express", "instrument", ["Paul Lavender"]), page("The Polar Express", "instrument", ["Paul Lavender"])]
    const blank = page("")
    const groups = groupPages([doc("1", ...polar), doc("2", blank, ...frozen, ...polar)])
    // The file's blank first page goes with the song the file opens with.
    expect(groups.find((g) => g.title === "highlights from frozen")?.pageIds).toEqual(
      [blank, ...frozen.slice(0, -1)].map((p) => p.id),
    )
  })

  it("names a song the file ends with by its song title, not by a tempo mark it reads more", () => {
    const polar = [page("The Polar Express"), page("The Polar Express", "cover", ["Paul Lavender"])]
    const end = [page("Slower"), page("Slower"), page("Slower"), ...frozenPart(), ...frozenPart()]
    const groups = groupPages([doc("1", ...polar, ...end)])
    expect(titles(groups)).toContain("highlights from frozen")
    expect(titles(groups)).not.toContain("slower")
  })

  it("leaves pages after a song loose when what they agree on is no song's title", () => {
    // A tempo mark or a staff label on two uncredited pages names no song.
    const polar = [page("The Polar Express"), page("The Polar Express", "cover", ["Paul Lavender"])]
    const stray = [page("Gently Rocking"), page(""), page("Gently Rocking")]
    const groups = groupPages([doc("1", hfcPart(), ...polar, ...stray, hfcPart())])
    expect(titles(groups)).toEqual(["home for christmas", "the polar express", null])
    expect(groups[2].pageIds).toEqual(stray.map((p) => p.id))
  })

  it("links a title by the arranger printed beside it, not by a stray page's", () => {
    // The second copy of the score was scanned right before a stray page of
    // A Home Alone Christmas, credited to its arranger.
    const copy = page("Home for Christmas", "overview")
    const groups = groupPages([
      doc("1", hfcPart(), hfcPart(), hfcPart()),
      doc("2", copy, page("", "instrument", ["Paul Lavender"])),
    ])
    expect(groups.find((g) => g.title === "home for christmas")?.pageIds).toContain(copy.id)
  })

  it("keeps a medley's movements inside it when its title comes back later in the file", () => {
    // The parts of A Home Alone Christmas print the medley's title on the
    // first page and a movement's on the next ones.
    const medley = [
      page("A Home Alone Christmas"),
      page("7Joyously \"The Plaza Hotel\""),
      page(""),
      page("A Home Alone Christmas"),
      page("201 Gently \"Christmas Star\""),
      page("201 Gently \"Christmas Star\""),
      page(""),
      page("A Home Alone Christmas"),
      page("A Home Alone Christmas"),
    ]
    const groups = groupPages([
      doc("1", page("Mitt hjerte alltid vanker", "cover"), page("Mitt hjerte alltid vanker"), ...medley),
    ])
    expect(titles(groups)).toEqual(["mitt hjerte alltid vanker", "a home alone christmas"])
    expect(groups[1].pageIds).toEqual(medley.map((p) => p.id))
  })

  it("cuts a page with another footer out of a song, also between two of its pages", () => {
    const stray = printed(page(""), "c:2020 jobanalamu")
    const groups = groupPages([
      doc(
        "1",
        printed(page("The Polar Express"), "c:2004 universalm"),
        printed(page("The Polar Express"), "c:2004 universalm"),
        stray,
        printed(page("The Polar Express"), "c:2004 universalm"),
      ),
    ])
    expect(groups.map((g) => g.title)).toEqual(["the polar express", null])
    expect(groups[1].pageIds).toEqual([stray.id])
  })

  it("gathers the pages another footer cut out with the other pages of that print", () => {
    const deilig = () => printed(page("Deilig er Jorden"), "c:2008 norsknotes")
    const stray = printed(page(""), "c:2004 hazenmusic")
    const groups = groupPages([
      doc("1", deilig(), deilig(), stray, deilig()),
      doc("2", printed(page(""), "c:2004 hazenmusic"), printed(page(""), "c:2004 hazenmusic")),
    ])
    expect(groups.map((g) => g.title)).toEqual(["deilig er jorden", null])
    expect(groups[0].pageIds).toHaveLength(3)
    // No title, so they stay unsorted, but together.
    expect(groups[1].pageIds).toHaveLength(3)
    expect(groups[1].pageIds).toContain(stray.id)
  })

  it("does not match a song by a label two of its untitled pages agree on", () => {
    // 2026-11-16: "Picc." heads every page of a full score and was read as
    // "Pice." on two score pages of one song and one of the next.
    const groups = groupPages([
      doc("1", page("Rail Riffs", "overview"), page("Pice."), page("Pice."), page("Rail Riffs")),
      doc("2", page("Mambo", "overview"), page("Pice."), page("Mambo")),
    ])
    expect(titles(groups)).toEqual(["rail riffs", "mambo"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 3])
  })

  it("reads the pages of a full score as one run, whatever heads them", () => {
    // Overview pages in a row: only the first is a title page.
    const groups = groupPages([
      doc(
        "1",
        page("Rail Riffs", "overview"),
        page("Xyl Vib", "overview"),
        page("Jiser klannet", "overview"),
        page("Fis", "overview"),
      ),
      doc("2", page("Rail Riffs"), page("Rail Riffs")),
    ])
    expect(titles(groups)).toEqual(["rail riffs"])
    expect(groups[0].pageIds).toHaveLength(6)
  })

  it("starts a new file's song from one page when the batch reads that title often", () => {
    // 2026-11-16: a file of Goddess of Fire read its title once, on its
    // first page, and came right after a file of another song.
    const groups = groupPages([
      doc("1", page("A Home Alone Christmas", "cover"), page("A Home Alone Christmas")),
      doc("2", page("Goddess of Fire"), page(""), page("")),
      doc("3", page("Goddess of Fire"), page("Goddess of Fire"), page("")),
    ])
    expect(titles(groups)).toEqual(["a home alone christmas", "goddess of fire"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([2, 6])
  })

  it("still lets a file with one weak title follow the song before it", () => {
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond")),
      doc("2", page("Slower Still"), page("")),
    ])
    expect(titles(groups)).toEqual(["loch lomond"])
    expect(groups[0].pageIds).toHaveLength(4)
  })

  it("sends a loose page to a song scanned later in the batch", () => {
    const stray = page("Deilig er Jorden")
    const groups = groupPages([
      doc("1", page("Loch Lomond", "cover"), page("Loch Lomond"), page(""), stray, page("Amazing Grace", "cover"), page("Amazing Grace")),
      doc("2", page("Deilig er Jorden", "cover"), page("Deilig er Jorden")),
    ])
    expect(groups.find((g) => g.title === "deilig er jorden")?.pageIds).toContain(stray.id)
    expect(groups.filter((g) => g.title === null).flatMap((g) => g.pageIds)).toHaveLength(1)
  })

  it("never names loose pages, by the title hint or by what two of them read", () => {
    const loose = [page("Slower Still"), page("Slower Still"), page("")]
    const groups = groupPages(
      [
        doc(
          "1",
          page("Loch Lomond", "cover"),
          page("Loch Lomond"),
          page(""),
          page("Amazing Grace", "cover"),
          page("Amazing Grace"),
          ...loose,
          page("Deilig er Jorden", "cover"),
          page("Deilig er Jorden"),
        ),
      ],
      { titleHint: "Julekonsert" },
    )
    expect(titles(groups).filter((t) => t !== null)).toEqual(["loch lomond", "amazing grace", "slower still", "deilig er jorden"])
    expect(groups.filter((g) => g.title === null).every((g) => g.unsure === "no-title")).toBe(true)
  })

  it("treats copyright lines one misread apart as the same footer", () => {
    const groups = groupPages([
      doc(
        "1",
        printed(page("Kleine Speelmuziek"), "c:1968 molenaarnv"),
        printed(page("Kleine Speelmuziek"), "c:1968 molenaarnv"),
        page(""),
        printed(page(""), "c:1968 molenaarnw"),
      ),
      doc("2", printed(page("Deilig er Jorden"), "c:2008 norsknotes"), printed(page("Deilig er Jorden"), "c:2008 norsknotes")),
    ])
    expect(titles(groups)).toEqual(["kleine speelmuziek", "deilig er jorden"])
    expect(groups.map((g) => g.pageIds.length)).toEqual([4, 2])
  })
})

describe("groupPages: pages from earlier batches", () => {
  /** Unsorted pages of an earlier batch, or pages a person moved to the
   *  staging area. */
  function earlier(id: string, ...pages: ReturnType<typeof page>[]): DocumentEvidence {
    return { id, pages, earlier: true }
  }
  const sizes = (groups: PageGroup[]) => groups.map((g) => g.pageIds.length)

  it("does not put untitled earlier pages in a song because it was scanned next", () => {
    // Production, 2026-11-02: four pages a person had moved to the staging
    // area became a set when a printer scan of another song was grouped.
    const groups = groupPages([
      earlier("old", page(""), page("")),
      doc("new", page("Loch Lomond", "cover"), page("Loch Lomond"), page("")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null, null])
    expect(sizes(groups)).toEqual([3, 1, 1])
  })

  it("does not let a batch's title name an earlier page, or its pages follow one", () => {
    const [old] = [page("Amazing Grace")]
    const groups = groupPages([
      earlier("old", old),
      doc("new1", page(""), page("")),
      doc("new2", page("Loch Lomond", "cover"), page("Loch Lomond")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null])
    expect(sizes(groups)).toEqual([4, 1])
    expect(groups[1]).toMatchObject({ pageIds: [old.id], unsure: "no-title", titles: ["amazing grace"] })
  })

  it("groups the batch as it would be alone, whatever earlier pages there are", () => {
    // The untitled pages scanned before the cover still get its title, also
    // when an earlier page reads that title.
    const batch = [doc("new1", page(""), page("")), doc("new2", page("Loch Lomond", "cover"), page("Loch Lomond"))]
    const groups = groupPages([earlier("old", page("Loch Lomond"), page("")), ...batch])
    expect(titles(groups)).toEqual(["loch lomond", null])
    expect(sizes(groups)).toEqual([5, 1])
    expect(groups[0].pageIds.slice(0, 4)).toEqual(groupPages(batch)[0].pageIds)
  })

  it("joins an earlier page to the song its title names, and leaves its neighbours", () => {
    // 2026-10-29: a lone uncredited "LOCOMOTIVE CHASE" cover left unsorted,
    // and the next batch read "The Great Locomotive Chase" throughout.
    const groups = groupPages([
      earlier("old1", bareCover("LOCOMOTIVE CHASE"), page("")),
      earlier("old2", page("3 YOUNG BAND", "overview"), page("")),
      doc("new", page("The Great Locomotive Chase"), page("The Great Locomotive Chase")),
    ])
    expect(titles(groups)).toEqual(["the great locomotive chase", null, null, null])
    expect(sizes(groups)).toEqual([3, 1, 1, 1])
    expect(groups[1].unsure).toBe("unconfirmed-title")
  })

  it("lets an earlier weak title and one weak title in the batch name a song together", () => {
    const groups = groupPages([earlier("old", page("Loch Lomond")), doc("new", page("Loch Lornond"), page(""))])
    expect(titles(groups)).toEqual(["loch lornond"])
    expect(sizes(groups)).toEqual([3])
  })

  it("joins an earlier page to the song with the same catalog number, title or not", () => {
    const groups = groupPages([
      earlier("old", printed(page(""), "cat:BDM00030"), printed(page("Slowly"), "cat:BDM00030"), page("")),
      doc("new", printed(page("Loch Lomond", "cover"), "cat:BDM00030"), page("Loch Lomond")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null])
    expect(sizes(groups)).toEqual([4, 1])
  })

  it("does not join on a neighbouring catalog number or a copyright line", () => {
    const belwin = "c:2000 belwinmill"
    const groups = groupPages([
      earlier("old", printed(page(""), "cat:BDM00031"), printed(page(""), belwin)),
      doc("new", printed(page("Loch Lomond", "cover"), "cat:BDM00030", belwin), printed(page("Loch Lomond"), belwin)),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null, null])
    expect(sizes(groups)).toEqual([2, 1, 1])
  })

  it("does not confirm an earlier title page by a copyright line", () => {
    // The instrument list of another piece from the same publisher.
    const belwin = "c:2000 belwinmill"
    const groups = groupPages([
      earlier("old", printed(page("Winter Wonderland", "overview"), belwin)),
      doc("new", printed(page("Loch Lomond", "cover"), belwin), printed(page("Loch Lomond"), belwin)),
    ])
    expect(titles(groups)).toEqual(["loch lomond", null])
    expect(groups[1]).toMatchObject({ unsure: "unconfirmed-title" })
  })

  it("makes a song of earlier pages that agree on a title, without their untitled neighbour", () => {
    // Three pages a person moved that read one title, and a fourth that
    // reads none: the three are a song, the fourth stays loose.
    const loose = page("")
    const groups = groupPages([
      earlier("moved", page("Amazing Grace"), page("Amazing Grace"), loose, page("Amazing Grace")),
      doc("new", page("Loch Lomond", "cover"), page("Loch Lomond")),
    ])
    expect(titles(groups)).toEqual(["loch lomond", "amazing grace", null])
    expect(sizes(groups)).toEqual([2, 3, 1])
    expect(groups[2].pageIds).toEqual([loose.id])
  })

  it("lets pages of two earlier holders agree on a title, but not sit together untitled", () => {
    const groups = groupPages([
      earlier("old1", page("Amazing Grace"), page("")),
      earlier("old2", page(""), page("Amazing Grace")),
      doc("new", page("")),
    ])
    expect(titles(groups)).toEqual([null, "amazing grace", null, null])
    expect(sizes(groups)).toEqual([1, 2, 1, 1])
  })

  it("places an untitled earlier page by a catalog number another earlier page brings", () => {
    const groups = groupPages([
      earlier("old", printed(page(""), "cat:TN37219"), printed(page("Loch Lomond"), "cat:TN37219")),
      doc("new", page("Loch Lomond", "cover"), page("Loch Lomond")),
    ])
    expect(sizes(groups)).toEqual([4])
  })

  it("does not name earlier pages by the batch's title hint", () => {
    const groups = groupPages([earlier("old", page(""), page("Hvn.")), doc("new", page(""))], {
      titleHint: "Loch Lomond",
    })
    expect(titles(groups)).toEqual(["loch lomond", null, null])
    expect(sizes(groups)).toEqual([1, 1, 1])
  })
})

describe("matchExistingSet", () => {
  it("ranks the known credit first and retains other plausible versions", () => {
    const incoming = { title: "Wonka 2", arrangers: ["John Moss"], composers: ["Alex Rivera"] }
    const match = matchExistingSet(incoming, [
      { id: "unknown", ...incoming, composers: [] },
      { id: "confirmed", ...incoming },
      { id: "other composer", ...incoming, composers: ["Jane Smith"] },
      { id: "other number", ...incoming, title: "Wonka 1" },
    ], { compareVersions: true })
    expect(match).toEqual({ kind: "ambiguous", ids: ["confirmed", "unknown"] })
    expect(unattendedMergeTarget(match)).toBeNull()
  })

  const group = (title: string | null, arrangers: string[] = []): PageGroup => ({
    pageIds: ["x"],
    title,
    titles: title ? [title] : [],
    arrangers,
    unsure: title ? null : "no-title",
  })

  it("matches the one set with the same title and the same arranger", () => {
    const sets = [
      { id: "a", title: "Loch Lomond", arrangers: ["Ralph Ford"] },
      { id: "b", title: "Amazing Grace", arrangers: ["Ralph Ford"] },
    ]
    expect(matchExistingSet(group("loch lornond", ["Ralph Ford"]), sets)).toEqual({ kind: "match", id: "a" })
  })

  it("asks when the title is the same but the arranger is unknown on either side", () => {
    // It may be the same arrangement or another one: never merged unasked.
    const similar = { kind: "similar", ids: ["a"], sameTitle: true }
    const named = [{ id: "a", title: "Loch Lomond", arrangers: ["Ralph Ford"] }]
    const unnamed = [{ id: "a", title: "Loch Lomond", arrangers: [] }]
    expect(matchExistingSet(group("loch lomond"), named)).toEqual(similar)
    expect(matchExistingSet(group("loch lomond", ["Ralph Ford"]), unnamed)).toEqual(similar)
    expect(matchExistingSet(group("loch lomond"), unnamed)).toEqual(similar)
    // A fragment of a credit is no arranger.
    expect(matchExistingSet(group("loch lomond", ["John M"]), named)).toEqual(similar)
  })

  it("makes a new set for another arrangement of the same title", () => {
    const sets = [{ id: "a", title: "Loch Lomond", arrangers: ["Ralph Ford"] }]
    expect(matchExistingSet(group("loch lomond", ["Frank Ticheli"]), sets)).toEqual({ kind: "none" })
  })

  it("is ambiguous when several sets share the title", () => {
    const sets = [
      { id: "a", title: "Loch Lomond", arrangers: [] },
      { id: "b", title: "Loch Lomond", arrangers: [] },
    ]
    expect(matchExistingSet(group("loch lomond"), sets)).toEqual({ kind: "ambiguous", ids: ["a", "b"] })
  })

  it("tells two arrangements apart by arranger", () => {
    const sets = [
      { id: "a", title: "Loch Lomond", arrangers: ["Ralph Ford"] },
      { id: "b", title: "Loch Lomond", arrangers: ["Frank Ticheli"] },
    ]
    expect(matchExistingSet(group("loch lomond", ["r ford"]), sets)).toEqual({ kind: "match", id: "a" })
  })

  it("matches through a misread arranger", () => {
    // Real OCR of "Arranged by JOHN MOSS" across one batch (2026-10-25).
    const sets = [{ id: "a", title: "Yuletide Festival", arrangers: ["John Moss"] }]
    expect(matchExistingSet(group("yuletide festival", ["john m", "john mo", "john", "john mosd"]), sets)).toEqual({
      kind: "match",
      id: "a",
    })
    expect(matchExistingSet(group("yuletide festival", ["John Mos"]), sets)).toEqual({ kind: "match", id: "a" })
  })

  it("calls a misread title with the same arranger similar, never sure", () => {
    const sets = [{ id: "a", title: "Eliot Morketida", arrangers: ["Haukson Esplo"] }]
    expect(matchExistingSet(group("et lys imot morketida", [": Haakon Esplo"]), sets)).toEqual({
      kind: "similar",
      ids: ["a"],
      sameTitle: false,
    })
    // Without an arranger on both sides a similar title is not enough.
    expect(matchExistingSet(group("et lys imot morketida"), sets)).toEqual({ kind: "none" })
  })

  it("adds printer scans to one same-title set, never to a near title or one of several", () => {
    const named = [{ id: "a", title: "Loch Lomond", arrangers: ["Ralph Ford"] }]
    const target = (title: string, arrangers: string[], sets: ExistingSet[]) =>
      unattendedMergeTarget(matchExistingSet(group(title, arrangers), sets))
    expect(target("loch lomond", ["Ralph Ford"], named)).toBe("a")
    expect(target("loch lomond", [], named)).toBe("a")
    expect(target("loch lomond", ["Frank Ticheli"], named)).toBeNull()
    expect(target("loch lomond", [], [...named, { id: "b", title: "Loch Lomond", arrangers: [] }])).toBeNull()
    const misread = [{ id: "a", title: "Eliot Morketida", arrangers: ["Haukson Esplo"] }]
    expect(target("et lys imot morketida", [": Haakon Esplo"], misread)).toBeNull()
  })

  it("finds nothing for a new song or an untitled group", () => {
    const sets = [{ id: "a", title: "Loch Lomond", arrangers: [] }]
    expect(matchExistingSet(group("amazing grace"), sets)).toEqual({ kind: "none" })
    expect(matchExistingSet(group(null), sets)).toEqual({ kind: "none" })
  })
})

describe("arrangersConflict", () => {
  it("only conflicts when both sides name someone different", () => {
    expect(arrangersConflict([], ["ralph ford"])).toBe(false)
    expect(arrangersConflict(["r ford"], ["ralph ford"])).toBe(false)
    expect(arrangersConflict(["frank ticheli"], ["ralph ford"])).toBe(true)
  })

  it("treats fragments and one-letter misreads as the same name", () => {
    expect(arrangersConflict(["john m"], ["john moss"])).toBe(false)
    expect(arrangersConflict(["john mos"], ["john moss"])).toBe(false)
    expect(arrangersConflict(["john mosd"], ["john moss"])).toBe(false)
    expect(arrangersConflict(["juhn muss"], ["john moss"])).toBe(false)
    expect(arrangersConflict(["john moss"], ["john ross"])).toBe(true)
    expect(arrangersConflict(["john mo"], ["ralph ford"])).toBe(false)
  })

  it("reads OCR variants of one surname as the same person", () => {
    expect(arrangersConflict(["john moss"], ["juhn muss"])).toBe(false)
    expect(arrangersConflict(["john moss"], ["john mos"])).toBe(false)
    expect(arrangersAgree(["john moss"], ["juhn muss"])).toBe(true)
    expect(arrangersConflict(["ralph ford"], ["michael korb"])).toBe(true)
  })
})

describe("titlesSimilar", () => {
  it("accepts a misread title sharing a long word, rejects unrelated ones", () => {
    expect(titlesSimilar("eliot morketida", "et lys imot morketida")).toBe(true)
    expect(titlesSimilar("loch lomond", "amazing grace")).toBe(false)
  })
})

describe("arrangersAgree", () => {
  it("needs a shared surname on both sides", () => {
    expect(arrangersAgree(["haakon esplo"], ["haukson esplo"])).toBe(true)
    expect(arrangersAgree([], ["haukson esplo"])).toBe(false)
    expect(arrangersAgree(["frank ticheli"], ["ralph ford"])).toBe(false)
    // A fragment is no name: it neither agrees nor conflicts.
    expect(arrangersAgree(["john m"], ["john moss"])).toBe(false)
  })
})

describe("pagesNamedBy", () => {
  const page = (id: string, title: string, fingerprints: string[] = []): PageEvidence => ({
    id,
    title,
    pageType: null,
    fingerprints,
  })

  it("keeps the pages reading the title and leaves scan-order neighbours behind", () => {
    const pages = [page("a", "Loch Lomond"), page("b", ""), page("c", "Allegro")]
    expect(pagesNamedBy(pages, "loch lomond")).toEqual(["a"])
  })

  it("brings pages printed with the same catalog number", () => {
    const pages = [page("a", "Loch Lomond", ["cat:BDM00030"]), page("b", "", ["cat:BDM00030"]), page("c", "", ["cat:BDM00031"])]
    expect(pagesNamedBy(pages, "loch lomond")).toEqual(["a", "b"])
  })

  it("does not treat a copyright line as the same print", () => {
    const pages = [page("a", "Loch Lomond", ["c:2000 belwin"]), page("b", "", ["c:2000 belwin"])]
    expect(pagesNamedBy(pages, "loch lomond")).toEqual(["a"])
  })
})

describe("groupPages: a store's order number in the margin", () => {
  const sizes = (groups: PageGroup[]) => groups.map((g) => g.pageIds.length)
  const groupOf = (groups: PageGroup[], id: string) => groups.findIndex((g) => g.pageIds.includes(id))

  it("puts the untitled pages of one order with their song, wherever they were scanned", () => {
    // Printer batch of 2026-11-19: the parts of one download sat in two
    // files, among loose sheets of other songs.
    const a = printed(page("Stjernestøv", "instrument", ["Idar Torskangerpoll"]), "order:100105458")
    const b = printed(page("Stjernestøv", "instrument", ["Idar Torskangerpoll"]), "order:100105458")
    const loose = printed(page(""), "order:100105458")
    const groups = groupPages([
      doc("1", a, b),
      doc("2", page("Loch Lomond", "cover", ["Ralph Ford"]), page("Loch Lomond"), loose, page("Loch Lomond")),
    ])
    expect(groupOf(groups, loose.id)).toBe(groupOf(groups, a.id))
  })

  it("matches an order number OCR read with a digit lost", () => {
    const a = printed(page("Stjernestøv", "instrument", ["Idar Torskangerpoll"]), "order:100105458")
    const misread = printed(page(""), "order:10010558")
    const groups = groupPages([
      doc("1", a, page("Stjernestøv")),
      doc("2", page("Loch Lomond", "cover", ["Ralph Ford"]), page("Loch Lomond"), misread, page("Loch Lomond")),
    ])
    expect(groupOf(groups, misread.id)).toBe(groupOf(groups, a.id))
  })

  it("keeps a sheet without the order number out of the order's song", () => {
    // The store prints the line on every page it sells: a page without it,
    // scanned between two pages of the order, is a sheet from elsewhere.
    const first = printed(page("Stjernestøv", "instrument", ["Idar Torskangerpoll"]), "order:100105458")
    const stray = page("Knask for aspiranter")
    const last = printed(page(""), "order:100105458")
    const groups = groupPages([doc("1", first, page("Stjernestøv"), stray, last)])
    expect(groupOf(groups, last.id)).toBe(groupOf(groups, first.id))
    expect(groupOf(groups, stray.id)).not.toBe(groupOf(groups, first.id))
  })

  it("never parts two orders of one song", () => {
    // A band buys a part more of a piece a year later: two orders, one song.
    const groups = groupPages([
      doc(
        "1",
        printed(page("Stjernestøv", "cover", ["Idar Torskangerpoll"]), "order:100105458"),
        printed(page("Stjernestøv"), "order:100105458"),
        printed(page("Stjernestøv"), "order:49457"),
        printed(page(""), "order:49457"),
      ),
    ])
    expect(titles(groups)).toEqual(["stjernestov"])
    expect(sizes(groups)).toEqual([4])
  })

  it("leaves pages without an order number as they were", () => {
    const groups = groupPages([doc("1", page("Loch Lomond", "cover", ["Ralph Ford"]), page(""), page("Loch Lomond"))])
    expect(sizes(groups)).toEqual([3])
  })

  it("places a page of an earlier batch by its order number", () => {
    const old = printed(page(""), "order:49457")
    const groups = groupPages([
      { id: "old", pages: [old], earlier: true },
      doc("new", printed(page("Nordstjerna", "cover", ["Idar Torskangerpoll"]), "order:49457"), printed(page("Nordstjerna"), "order:49457")),
    ])
    expect(titles(groups)).toEqual(["nordstjerna"])
    expect(groups[0].pageIds).toContain(old.id)
  })
})

describe("movement titles", () => {
  const withFooter = <P extends PageEvidence>(p: P, footer: string) => ({ ...p, fingerprints: [footer] })

  it("does not take a book's page headed by one of its songs for a title page", () => {
    // 12 Easy Christmas Songs, 2026-11-24: the splitter cut a page in two. Its
    // lower half has no part label, so the parser calls it a cover, and its
    // upper half was left out of the book.
    const kadlec = [": Jirka Kadlec"]
    const song = (title: string, type: Kind = "instrument") => ({
      ...page(title, type, kadlec),
      fingerprints: ["cat:EMR56751"],
    })
    const upperHalf = page("7. Silent Night", "instrument", kadlec)
    const groups = groupPages([
      doc(
        "1",
        page("A Home Alone Christmas", "cover", ["Paul Lavender"]),
        page("A Home Alone Christmas", "instrument", ["Paul Lavender"]),
        page("Songs and Marer Fubishing", "cover"),
        song("12 Easy Christmas Songs"),
        song("4. Il est né le divin enfant"),
        upperHalf,
        song("9. Jingle Bells", "cover"),
        song("10. In dulci jubilo"),
        song("4. Il est né le divin enfant"),
      ),
    ])
    const book = groups.find((g) => g.title === "12 easy christmas songs")
    expect(book?.pageIds).toContain(upperHalf.id)
    expect(book?.pageIds).toHaveLength(6)
    expect(titles(groups)).not.toContain("9 jingle bells")
  })

  it("puts a file that reads only a movement of a suite with the suite", () => {
    // Cirque Du Soleil, 2026-11-20: the fronts read the suite's title, the
    // backs only the movement, and the backs of some parts were scanned as
    // files of their own, one of them after another song.
    const movement = "“O (from O)\" - Composed by BENOIT JUTRAS"
    const front = () => page("Cirque Du Soleil", "instrument", ["Victor Lopez"])
    const parts = doc("1", front(), page(movement), front(), page(movement), front())
    const other = doc("2", page("New Kids on the Block", "instrument", ["John Higgins"]), page("New Kids on the Block"))
    const backs = doc("3", page(movement), page(""), page(movement), page(""))
    const groups = groupPages([parts, other, backs])
    expect(groups.map((g) => g.title)).toEqual(["cirque du soleil", "new kids on the block"])
    expect(groups[0].pageIds).toEqual([...parts.pages, ...backs.pages].map((p) => p.id))
  })

  it("joins a movement scanned before the suite taught it", () => {
    const movement = "VI More Like a Canon"
    const backs = doc("1", page(movement), page(movement))
    const parts = doc("2", page("PLAY (warm-ups)"), page(movement), page("PLAY (warm-ups)"), page("PLAY (warm-ups)"))
    const groups = groupPages([backs, parts])
    expect(groups).toHaveLength(1)
    expect(groups[0].title).toBe("play warm ups")
    expect(groups[0].pageIds).toHaveLength(6)
  })

  it("names a song book by its own title, not by the song most pages read", () => {
    const song = (title: string) => withFooter(page(title, "instrument", ["Jérôme Naulais"]), "cat:EMR21244")
    const book = doc(
      "1",
      song("18 Christmas Songs"),
      song("3. In Dulci Jubilo"),
      song("17. We Wish You A Merry Christmas"),
      song("18 Christmas Songs"),
      song("3. In Dulci Jubilo"),
      song("17. We Wish You A Merry Christmas"),
      song("17. We Wish You A Merry Christmas"),
    )
    const groups = groupPages([book])
    expect(groups).toHaveLength(1)
    expect(groups[0].title).toBe("18 christmas songs")
  })

  it("names a book whose songs are all it reads twice by the title on a credited page", () => {
    const song = (title: string) => withFooter(page(title, "instrument", ["Jirka Kadlec"]), "cat:EMR56751")
    const book = doc(
      "1",
      song("12 Easy Christmas Songs"),
      song("4. Il est né le divin enfant"),
      song("7. Silent Night"),
      song("4. Il est né le divin enfant"),
    )
    const groups = groupPages([book])
    expect(groups).toHaveLength(1)
    expect(groups[0].title).toBe("12 easy christmas songs")
  })

  it("lets a movement name the group when no page reads anything else", () => {
    const groups = groupPages([doc("1", page("4. Sangen fra Nord"), page("4. Sangen fra Nord"))])
    expect(groups.map((g) => g.title)).toEqual(["4 sangen fra nord"])
  })

  it("keeps another arrangement of a song a medley quotes out of the medley", () => {
    // The Polar Express prints "When Christmas Comes To Town" over a passage;
    // the same batch held Haakon Esplo's arrangement of that song.
    const quoted = "\"When Christmas Comes To Town\""
    const express = () => page("The Polar Express", "instrument", ["Paul Lavender"])
    const medley = doc("1", express(), page(quoted), express(), page(quoted), express())
    const own = () => page("When Christmas Comes to Town", "instrument", ["Haakon Esplo"])
    const song = doc("2", own(), page("When Christmas Comes to Town"), own())
    const groups = groupPages([medley, song])
    expect(groups.map((g) => [g.title, g.pageIds.length])).toEqual([
      ["the polar express", 5],
      ["when christmas comes to town", 3],
    ])
  })
})

// Batch of 2026-11-22: two arrangements, one letter apart in the title, lay
// sheet by sheet in one pile.
describe("two arrangements mixed in one file", () => {
  const lavender = (name = "Paul Lavender") => page("HOLIDAY CHEER", "instrument", [name])
  const lopez = (title = "HOLIDAY CHEERS") => page(title, "instrument", ["Victor Lopez"])
  const doc = (id: string, pages: PageEvidence[]): DocumentEvidence => ({ id, pages })
  const grouped = (docs: DocumentEvidence[]) =>
    groupPages(docs)
      .map((g) => ({ title: g.title, pages: new Set(g.pageIds) }))
      .sort((a, b) => b.pages.size - a.pages.size)

  it("makes a set of each, page 2 with its page 1", () => {
    const own = [lopez(), page(""), lopez(), page(""), lopez("HULIDAY CHEERS"), page("")]
    const other = [lavender(), page(""), lavender("Paul Lavend"), page(""), lavender("Paul Lavenl"), page(""), lavender("Paul Lavendi"), page("")]
    const pile = [own[0], own[1], ...other.slice(0, 4), own[2], own[3], ...other.slice(4, 6), own[4], own[5], ...other.slice(6)]
    const first = [lavender(), lavender(), lavender()]
    const [big, small] = grouped([doc("a", first), doc("b", pile)])
    expect(big.title).toBe("holiday cheer")
    expect(big.pages).toEqual(new Set([...first, ...other].map((p) => p.id)))
    expect(small.title).toBe("holiday cheers")
    expect(small.pages).toEqual(new Set(own.map((p) => p.id)))
  })

  it("keeps them apart when both print the same copyright line", () => {
    const prints = ["c:1997 wbmusiccor"]
    const withPrint = (p: PageEvidence): PageEvidence => ({ ...p, fingerprints: prints })
    const own = [lopez(), lopez(), lopez()].map(withPrint)
    const other = [lavender(), lavender(), lavender(), lavender()].map(withPrint)
    const pile = [own[0], other[0], other[1], own[1], other[2], own[2], other[3]]
    const groups = grouped([doc("a", pile)])
    expect(groups.map((g) => g.pages)).toEqual([new Set(other.map((p) => p.id)), new Set(own.map((p) => p.id))])
  })

  it("does not split a song over a credit read wrong on a page or two", () => {
    const pile = [lavender(), lavender(), lopez("HOLIDAY CHEER"), lavender(), lopez("HOLIDAY CHEER"), lavender()]
    expect(grouped([doc("a", pile)])).toHaveLength(1)
  })
})

describe("groupPages: running titles", () => {
  // Many parts print the song's name on every page in a small line beside
  // the page number ("Mambo - 2"). The parser does not pick it as the title.
  const ids = (groups: PageGroup[], title: string | null) => groups.filter((g) => g.title === title).flatMap((g) => g.pageIds)
  /** A page that prints running titles (page number already removed). */
  const running = <P extends ReturnType<typeof page>>(p: P, ...runningTitles: string[]) => ({ ...p, runningTitles })
  const lochLomond = () => [page("Loch Lomond", "cover"), page("Loch Lomond")]
  const amazingGrace = () => [page("Amazing Grace", "cover"), page("Amazing Grace")]
  function earlier(id: string, ...pages: ReturnType<typeof page>[]): DocumentEvidence {
    return { id, pages, earlier: true }
  }

  it("puts a loose page in the song its running title names", () => {
    const a = lochLomond()
    const b = amazingGrace()
    const between = [running(page(""), "Amazing Grace"), page("")]
    const groups = groupPages([doc("1", ...a, ...between, ...b)])
    expect(ids(groups, "amazing grace")).toEqual(expect.arrayContaining([between[0].id]))
    expect(ids(groups, "amazing grace")).toHaveLength(3)
    expect(ids(groups, "loch lomond")).toEqual(a.map((p) => p.id))
    expect(ids(groups, null)).toEqual([between[1].id])
  })

  it("reads the running title as loosely as a title: case and a misread letter", () => {
    const stray = running(page(""), "LOCH LORNOND")
    const groups = groupPages([doc("1", ...lochLomond(), stray, page(""), ...amazingGrace())])
    expect(ids(groups, "loch lomond")).toContain(stray.id)
  })

  it("says nothing when the running titles name two songs, or none", () => {
    const two = running(page(""), "Loch Lomond", "Amazing Grace")
    const none = running(page(""), "Danny Boy")
    const groups = groupPages([doc("1", ...lochLomond(), two, none, ...amazingGrace())])
    expect(ids(groups, null)).toEqual([two.id, none.id])
  })

  it("takes a page that scan order alone put in a song to the song its running title names", () => {
    // The file ends with an untitled page: it follows the song before it.
    const a = lochLomond()
    const b = amazingGrace()
    const tail = running(page(""), "Loch Lomond")
    const groups = groupPages([doc("1", ...a), doc("2", ...b, tail)])
    expect(ids(groups, "loch lomond")).toEqual([...a.map((p) => p.id), tail.id])
    expect(ids(groups, "amazing grace")).toEqual(b.map((p) => p.id))
  })

  it("takes a page out from between two pages of another song", () => {
    const b = amazingGrace()
    const inside = running(page(""), "Loch Lomond")
    const groups = groupPages([doc("1", ...lochLomond()), doc("2", b[0], inside, b[1])])
    expect(ids(groups, "loch lomond")).toContain(inside.id)
    expect(ids(groups, "amazing grace")).toEqual(b.map((p) => p.id))
  })

  it("leaves a page where its own title put it", () => {
    const titled = running(page("Amazing Grace"), "Loch Lomond")
    const groups = groupPages([doc("1", ...lochLomond()), doc("2", ...amazingGrace(), titled)])
    expect(ids(groups, "amazing grace")).toContain(titled.id)
  })

  it("leaves a page where its own footer put it", () => {
    const b = amazingGrace().map((p) => printed(p, "cat:BDM00030"))
    const footed = running(printed(page(""), "cat:BDM00030"), "Loch Lomond")
    const groups = groupPages([doc("1", ...lochLomond()), doc("2", ...b, footed)])
    expect(ids(groups, "amazing grace")).toContain(footed.id)
  })

  it("does not move a page whose footer says another piece than the song named", () => {
    const a = lochLomond().map((p) => printed(p, "cat:AB1234"))
    const stray = running(printed(page(""), "cat:ZZ9999"), "Loch Lomond")
    const groups = groupPages([doc("1", ...a), doc("2", ...amazingGrace(), page(""), stray)])
    expect(ids(groups, "loch lomond")).not.toContain(stray.id)
  })

  it("does not move a page that credits another arranger than the song named", () => {
    const a = [page("Loch Lomond", "cover", ["Ralph Ford"]), page("Loch Lomond")]
    const stray = running(page("", "instrument", ["John Moss"]), "Loch Lomond")
    const groups = groupPages([doc("1", ...a, stray, page(""), ...amazingGrace())])
    expect(ids(groups, "loch lomond")).not.toContain(stray.id)
  })

  it("does not move a page whose own title names another song", () => {
    // Its title did not place it (a third song follows), and its running
    // title names another song than its title does: nothing is sure.
    const c = [page("Danny Boy", "cover"), page("Danny Boy")]
    const torn = running(page("Danny Boy"), "Loch Lomond")
    const groups = groupPages([doc("1", ...lochLomond()), doc("2", ...amazingGrace()), doc("3", ...c, torn)])
    expect(ids(groups, "loch lomond")).not.toContain(torn.id)
  })

  it("does not take another number for a misread letter", () => {
    // One letter in five may differ, and in a book of exercises that letter
    // is the number: another piece.
    const book = [page("Flexibility 1", "cover"), page("Flexibility 1")]
    const other = running(page(""), "Flexibility 3")
    const same = running(page(""), "Flexibility 1")
    const groups = groupPages([doc("1", ...book, other, same, page(""), ...amazingGrace())])
    expect(ids(groups, "flexibility 1")).toContain(same.id)
    expect(ids(groups, "flexibility 1")).not.toContain(other.id)
  })

  it("does not follow pages of another piece that sit inside a song", () => {
    // Two "Danny Boy" pages sit inside the Loch Lomond file, so the group
    // answers to that title too. That can be a mistake, and a running title
    // must not carry more pages along with it.
    const file = [...lochLomond(), page("Danny Boy"), page("Danny Boy"), page("Loch Lomond"), page("Loch Lomond")]
    const stray = running(page(""), "Danny Boy")
    const groups = groupPages([doc("1", ...file), doc("2", ...amazingGrace(), page(""), stray)])
    // The file's pages and no more: the stray stays where scan order put it.
    expect(ids(groups, "loch lomond")).toEqual(file.map((p) => p.id))
    expect(ids(groups, "amazing grace")).toContain(stray.id)
  })

  it("never starts a song: pages agreeing on a running title that no song has stay loose", () => {
    const strays = [running(page(""), "Danny Boy"), running(page(""), "Danny Boy")]
    const groups = groupPages([doc("1", ...lochLomond(), ...strays, ...amazingGrace())])
    expect(titles(groups)).toEqual(["loch lomond", null, "amazing grace"])
    expect(ids(groups, null)).toEqual(strays.map((p) => p.id))
  })

  it("never names a group: a file known only by running titles has no title", () => {
    const groups = groupPages([doc("1", running(page(""), "Loch Lomond"), running(page(""), "Loch Lomond"))])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ title: null, unsure: "no-title", titles: [] })
  })

  it("never points at a group that is no song: one part page's weak title", () => {
    // Two pages from earlier batches: one reads "Danny Boy" as its title, a
    // weak title that names no song. The other's running title says the
    // same, and still does not join it.
    const weak = page("Danny Boy")
    const stray = running(page(""), "Danny Boy")
    const groups = groupPages([earlier("old", weak, stray), doc("new", ...lochLomond())])
    expect(groups.find((g) => g.pageIds.includes(stray.id))?.pageIds).toEqual([stray.id])
  })

  it("never confirms a title page", () => {
    // One title page alone names no song (2026-10-29), and a running title
    // on another page does not change that.
    const cover = page("Danny Boy", "cover")
    const groups = groupPages([doc("1", cover, running(page(""), "Danny Boy"))])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ title: null, unsure: "unconfirmed-title" })
  })

  it("never cuts a file: two pages with another running title stay in their segment", () => {
    const pages = [...lochLomond(), running(page(""), "Danny Boy"), running(page(""), "Danny Boy"), page("Loch Lomond")]
    expect(splitSegments(doc("1", ...pages))).toHaveLength(1)
    const groups = groupPages([doc("1", ...pages)])
    expect(titles(groups)).toEqual(["loch lomond"])
    expect(groups[0].pageIds).toHaveLength(5)
  })

  it("never widens the span a run is placed by", () => {
    // The pages after the last titled page of Loch Lomond lie between two
    // songs. One prints the running title and joins; the one after it has
    // nothing and stays loose, though it lies before a page that joined.
    const a = lochLomond()
    const named = running(page(""), "Loch Lomond")
    const groups = groupPages([doc("1", ...a, page(""), named, page(""), ...amazingGrace())])
    expect(ids(groups, "loch lomond")).toEqual([...a.map((p) => p.id), named.id])
    expect(ids(groups, null)).toHaveLength(2)
  })

  it("teaches the song nothing: the page's own title stays its own", () => {
    // Two loose pages join Loch Lomond by running title. Both read "Danny
    // Boy" as their title. An earlier batch's page reading "Danny Boy" must
    // not follow them in: two pages that agree would else be a title the
    // song is matched by.
    const first = running(page("Danny Boy"), "Loch Lomond")
    const second = running(page("Danny Boy"), "Loch Lomond")
    const other = page("Danny Boy")
    const groups = groupPages([
      earlier("old", other),
      doc("1", ...lochLomond(), first, page(""), ...amazingGrace()),
      doc("2", page("Rail Riffs", "cover"), page("Rail Riffs"), second, page(""), page("Mambo", "cover"), page("Mambo")),
    ])
    expect(ids(groups, "loch lomond")).toEqual(expect.arrayContaining([first.id, second.id]))
    expect(ids(groups, "loch lomond")).not.toContain(other.id)
  })

  it("puts an earlier batch's page in the song its running title names", () => {
    const old = running(page(""), "Loch Lomond")
    const other = page("")
    const groups = groupPages([earlier("old", old, other), doc("new", ...lochLomond())])
    expect(ids(groups, "loch lomond")).toContain(old.id)
    expect(ids(groups, "loch lomond")).not.toContain(other.id)
  })

  it("leaves an earlier page whose own title names another group", () => {
    const old = running(page("Amazing Grace"), "Loch Lomond")
    const groups = groupPages([earlier("old", old), doc("1", ...lochLomond()), doc("2", ...amazingGrace())])
    expect(ids(groups, "amazing grace")).toContain(old.id)
  })

  it("leaves an earlier page whose running titles name two groups", () => {
    const old = running(page(""), "Loch Lomond", "Amazing Grace")
    const groups = groupPages([earlier("old", old), doc("1", ...lochLomond()), doc("2", ...amazingGrace())])
    expect(groups.find((g) => g.pageIds.includes(old.id))?.pageIds).toEqual([old.id])
  })

  it("groups a batch with no running titles exactly as before", () => {
    const docs = () => {
      pageCounter = 0
      return [doc("1", ...lochLomond(), page(""), page(""), ...amazingGrace(), page(""))]
    }
    const plain = groupPages(docs())
    const withEmpty = groupPages(docs().map((d) => ({ ...d, pages: d.pages.map((p) => ({ ...p, runningTitles: [] })) })))
    expect(withEmpty).toEqual(plain)
  })
})
