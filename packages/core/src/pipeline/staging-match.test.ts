import { describe, expect, it } from "vitest"
import {
  clusterStagedPages,
  groupSuggestions,
  suggestSetsForStagedPages,
  type StagedPageEvidence,
  type SuggestableSet,
} from "./staging-match.js"

const page = (id: string, title = "", fingerprints: string[] = [], arrangers: string[] = []): StagedPageEvidence => ({
  id,
  title,
  arrangers,
  fingerprints,
})
const set = (id: string, title: string | null, printIds: string[] = [], arrangers: string[] = []): SuggestableSet => ({
  id,
  title,
  arrangers,
  printIds,
})

describe("suggestSetsForStagedPages", () => {
  const sets = [
    set("frozen", "Highlights from Frozen"),
    set("loch", "Loch Lomond", ["cat:BDM00030"], ["Frank Ticheli"]),
    set("mambo", "Mambo", ["cat:EMR40049"]),
  ]

  it("suggests the set whose title the page reads", () => {
    expect(suggestSetsForStagedPages([page("a", "HIGHLIGHTS FROM FROZEN")], sets)).toEqual([
      { pageId: "a", setIds: ["frozen"], reason: { kind: "title", title: "HIGHLIGHTS FROM FROZEN" } },
    ])
  })

  it("suggests the set that has the page's catalog number, also with no title on the page", () => {
    expect(suggestSetsForStagedPages([page("a", "", ["cat:BDM00030"])], sets)).toEqual([
      { pageId: "a", setIds: ["loch"], reason: { kind: "catalog", catalog: "BDM00030" } },
    ])
  })

  it("prefers the catalog number over a title naming another set", () => {
    // A medley's part prints the song it is in as its title.
    const [suggestion] = suggestSetsForStagedPages([page("a", "Loch Lomond", ["cat:EMR40049"])], sets)
    expect(suggestion.setIds).toEqual(["mambo"])
  })

  it("never suggests a neighbouring catalog number or a copyright line", () => {
    const pages = [page("a", "", ["cat:BDM00031"]), page("b", "", ["c:2000 belwin"])]
    expect(suggestSetsForStagedPages(pages, [...sets, set("x", "X", ["c:2000 belwin"])])).toEqual([])
  })

  it("requires more than a near title", () => {
    expect(suggestSetsForStagedPages([page("a", "Highlights from Tangled")], sets)).toEqual([])
  })

  it("does not rescue a near title with a composer and voice", () => {
    const voiceIds = ["clarinet|Bb|2|"]
    const incoming = { ...page("p", "Wonca's Wondreful Wrold"), composers: ["Alex Rivera"], voiceIds }
    const versions = [
      { ...set("preferred", "Wonka's Wonderful World"), composers: ["Alex Rivera"], voiceIds },
      { ...set("wrong-credit", "Wonka's Wonderful World"), composers: ["Jane Smith"], voiceIds },
      { ...set("wrong-voice", "Wonka's Wonderful World"), composers: ["Alex Rivera"], voiceIds: ["clarinet|Bb|1|"] },
    ]
    expect(suggestSetsForStagedPages([incoming], versions)).toEqual([])
  })

  it("preserves the existing title match with an archive number and competing header", () => {
    const voiceIds = ["clarinet|Bb|2|"]
    const incoming = {...page("p","239 Snow White Fantasy"), voiceIds, headerLines:["Another Festival"]}
    const sets = [set("right","Snow White Fantasy"), {...set("wrong","Another Festival"),voiceIds}]
    expect(suggestSetsForStagedPages([incoming],sets)[0]?.setIds).toEqual(["right"])
    expect(suggestSetsForStagedPages([{...incoming,title:"",runningTitles:["Snow White Fantasy"]}],sets)[0]?.setIds).toEqual(["right"])
  })

  it("does not suggest a set that names another arranger", () => {
    expect(suggestSetsForStagedPages([page("a", "Loch Lomond", [], ["Jay Bocook"])], sets)).toEqual([])
    expect(suggestSetsForStagedPages([page("a", "Loch Lomond", [], ["Frank Ticheli"])], sets)).toHaveLength(1)
  })

  it("names every set when two have the title", () => {
    const two = [set("a1", "Loch Lomond", [], ["Frank Ticheli"]), set("a2", "Loch Lomond", [], ["Jay Bocook"])]
    expect(suggestSetsForStagedPages([page("p", "Loch Lomond")], two)[0].setIds).toEqual(["a1", "a2"])
  })

  it("offers both editions when the header and part agree even though OCR picked the subtitle", () => {
    const incoming = {
      ...page("p", "March from the annual festival 1985", [], ["AlexRivera"]),
      headerLines: ["March from the annual festival 1985", "Second Clarinet", "Harbour Festival"],
      voiceIds: ["clarinet||2|"],
    }
    const versions = [
      { ...set("current", "Harbour Festival", [], ["Alex Rivera"]), voiceIds: ["clarinet|B♭|2|treble"] },
      { ...set("earlier", "Harbour Festival v2", [], ["Alex Rivera"]), voiceIds: ["clarinet|Bb|2|"] },
      { ...set("wrong-credit", "Harbour Festival", [], ["Jane Smith"]), voiceIds: ["clarinet|Bb|2|"] },
      { ...set("wrong-part", "Harbour Festival"), voiceIds: ["clarinet|Bb|1|"] },
      { ...set("different-number", "Harbour Festival 2"), voiceIds: ["clarinet|Bb|2|"] },
    ]
    expect(suggestSetsForStagedPages([incoming], versions)).toEqual([{
      pageId: "p",
      setIds: ["current", "earlier"],
      reason: { kind: "credits-and-voice", title: "Harbour Festival" },
    }])
    expect(suggestSetsForStagedPages([incoming], versions, (_, id) => id === "current")[0]?.setIds).toEqual(["earlier"])
    expect(suggestSetsForStagedPages([{ ...incoming, voiceIds: ["clarinet|Eb|2|"] }], versions)).toEqual([])
    expect(suggestSetsForStagedPages([{ ...incoming, voiceIds: [] }], versions)).toEqual([])
    expect(suggestSetsForStagedPages([
      { ...incoming, headerLines: ["Harbour Festival v2"] },
    ], versions)[0]?.setIds).toEqual(["earlier"])
  })

  it("respects the part, key, clef, edition, composer and exclusions", () => {
    const voice = "horn|F|1|treble|3"
    const incoming = {
      ...page("p"), composers: ["Alex Rivera"], headerLines: ["Festival No 2"], voiceIds: [voice],
    }
    const target = { ...set("a", "Festival No 2 versjon 2"), voiceIds: [voice] }
    const match = (changes: Partial<StagedPageEvidence>) =>
      suggestSetsForStagedPages([{ ...incoming, ...changes }], [target])
    expect(match({})).toHaveLength(1)
    expect(match({ voiceIds: ["horn||1||3"] })).toHaveLength(1)
    for (const other of ["horn|F|1|treble|2", "horn|F|1|bass|3", "horn|Eb|1|treble|3", "flute||1||3"]) {
      expect(match({ voiceIds: [other] })).toEqual([])
    }
    expect(match({ voiceIds: [voice, voice] })).toEqual([])
    expect(match({ headerLines: ["Festival No 2 versjon 3"] })).toEqual([])
    expect(match({ headerLines: ["Festival No 3"] })).toEqual([])
    expect(suggestSetsForStagedPages([incoming], [{ ...target, composers: ["Jane Smith"] }])).toEqual([])
    expect(suggestSetsForStagedPages([incoming], [target], () => true)).toEqual([])
  })

  it("keeps print matches ahead of the header even when dismissed", () => {
    const voiceIds = ["clarinet||2|"]
    const incoming = { ...page("p", "", ["cat:123"]), headerLines: ["Harbour Festival"], voiceIds }
    const library = [set("a", "Other Work", ["cat:123"]), { ...set("b", "Harbour Festival"), voiceIds }]
    expect(suggestSetsForStagedPages([incoming], library)[0].setIds).toEqual(["a"])
    expect(suggestSetsForStagedPages([incoming], library, (_, id) => id === "a")).toEqual([])
  })

  it("leaves a page unsorted when secondary headers name two different works", () => {
    const voiceIds = ["clarinet|Bb|2|"]
    const titles = ["A Winter Parade", "Harbour Festival"]
    const incoming = { ...page("p", "March for school band"), headerLines: titles, voiceIds }
    const library = titles.map((title, i) => ({ ...set(String(i), title), voiceIds }))
    expect(suggestSetsForStagedPages([incoming], library)).toEqual([])
    expect(suggestSetsForStagedPages([incoming], library, (_, id) => id === "0")).toEqual([])
  })

  it("skips a set the page is excluded from, and falls back to the title", () => {
    const pages = [page("a", "Mambo", ["cat:BDM00030"])]
    const result = suggestSetsForStagedPages(pages, sets, (pageId, setId) => pageId === "a" && setId === "loch")
    expect(result).toEqual([{ pageId: "a", setIds: ["mambo"], reason: { kind: "title", title: "Mambo" } }])
  })

  it("ignores sets with no usable title for the title rule", () => {
    expect(suggestSetsForStagedPages([page("a", "Mambo")], [set("x", null), set("y", "")])).toEqual([])
  })
})

describe("suggestSetsForStagedPages: running titles", () => {
  // A part prints the song's name small beside the page number ("Mambo - 2").
  const sets = [
    set("frozen", "Highlights from Frozen"),
    set("loch", "Loch Lomond", ["cat:BDM00030"], ["Frank Ticheli"]),
    set("mambo", "Mambo", ["cat:EMR40049"]),
  ]
  const running = (id: string, runningTitles: string[], title = "", arrangers: string[] = []): StagedPageEvidence => ({
    ...page(id, title, [], arrangers),
    runningTitles,
  })

  it("suggests the set a running title names, and says what was read", () => {
    expect(suggestSetsForStagedPages([running("a", ["Mambo"])], sets)).toEqual([
      { pageId: "a", setIds: ["mambo"], reason: { kind: "title", title: "Mambo" } },
    ])
  })

  it("reads past running titles that name no set", () => {
    const [suggestion] = suggestSetsForStagedPages([running("a", ["Hal Leonard Corporation", "HIGHLIGHTS FROM FROZEN"])], sets)
    expect(suggestion).toEqual({ pageId: "a", setIds: ["frozen"], reason: { kind: "title", title: "HIGHLIGHTS FROM FROZEN" } })
  })

  it("says nothing when the running titles match two sets", () => {
    expect(suggestSetsForStagedPages([running("a", ["Mambo", "Loch Lomond"])], sets)).toEqual([])
    // Two arrangements of one title: the parsed title would name both, the
    // small line names neither.
    const two = [set("one", "Loch Lomond"), set("two", "Loch Lomond")]
    expect(suggestSetsForStagedPages([running("a", ["Loch Lomond"])], two)).toEqual([])
  })

  it("lets the page's own title go first", () => {
    const [suggestion] = suggestSetsForStagedPages([running("a", ["Mambo"], "Highlights from Frozen")], sets)
    expect(suggestion.setIds).toEqual(["frozen"])
  })

  it("lets a catalog number go first", () => {
    const pages = [{ ...running("a", ["Mambo"]), fingerprints: ["cat:BDM00030"] }]
    expect(suggestSetsForStagedPages(pages, sets)[0].setIds).toEqual(["loch"])
  })

  it("does not suggest a set that names another arranger", () => {
    expect(suggestSetsForStagedPages([running("a", ["Loch Lomond"], "", ["Jay Bocook"])], sets)).toEqual([])
  })

  it("does not suggest a set a person said no to, nor fall back to another", () => {
    const no = (pageId: string, setId: string) => pageId === "a" && setId === "mambo"
    expect(suggestSetsForStagedPages([running("a", ["Mambo"])], sets, no)).toEqual([])
  })

  it("never suggests by a near running title", () => {
    expect(suggestSetsForStagedPages([running("a", ["Highlights from Tangled"])], sets)).toEqual([])
  })

  it("does not take another number for a misread letter", () => {
    const book = [set("one", "Flexibility 1")]
    expect(suggestSetsForStagedPages([running("a", ["Flexibility 3"])], book)).toEqual([])
    expect(suggestSetsForStagedPages([running("a", ["Flexibility 1"])], book)[0].setIds).toEqual(["one"])
  })
})

describe("groupSuggestions", () => {
  it("puts the pages for one set together, catalog reasons first", () => {
    const groups = groupSuggestions([
      { pageId: "a", setIds: ["loch"], reason: { kind: "title", title: "Loch Lomond" } },
      { pageId: "b", setIds: ["frozen"], reason: { kind: "title", title: "Frozen" } },
      { pageId: "c", setIds: ["loch"], reason: { kind: "catalog", catalog: "BDM00030" } },
      { pageId: "d", setIds: ["loch"], reason: { kind: "title", title: "LOCH LOMOND" } },
    ])
    expect(groups).toEqual([
      {
        setIds: ["loch"],
        pageIds: ["a", "c", "d"],
        reasons: [
          { kind: "catalog", catalog: "BDM00030" },
          { kind: "title", title: "Loch Lomond" },
        ],
      },
      { setIds: ["frozen"], pageIds: ["b"], reasons: [{ kind: "title", title: "Frozen" }] },
    ])
  })

  it("puts pages matched by their music with the set's other pages, the music reason once and last", () => {
    const groups = groupSuggestions([
      { pageId: "a", setIds: ["loch"], reason: { kind: "music" } },
      { pageId: "b", setIds: ["loch"], reason: { kind: "title", title: "Loch Lomond" } },
      { pageId: "c", setIds: ["loch"], reason: { kind: "music" } },
    ])
    expect(groups).toEqual([
      {
        setIds: ["loch"],
        pageIds: ["a", "b", "c"],
        reasons: [{ kind: "title", title: "Loch Lomond" }, { kind: "music" }],
      },
    ])
  })

  it("keeps pages for several sets apart from pages for one of them", () => {
    const groups = groupSuggestions([
      { pageId: "a", setIds: ["a1", "a2"], reason: { kind: "title", title: "Loch Lomond" } },
      { pageId: "b", setIds: ["a2", "a1"], reason: { kind: "title", title: "Loch Lomond" } },
      { pageId: "c", setIds: ["a1"], reason: { kind: "catalog", catalog: "X1" } },
    ])
    expect(groups.map((g) => g.pageIds)).toEqual([["a", "b"], ["c"]])
  })
})

describe("clusterStagedPages", () => {
  const staged = (id: string, fingerprints: string[] = [], title = "", arrangers: string[] = []) => ({
    id,
    fingerprints,
    title,
    arrangers,
  })

  it("leaves everything loose without a catalog number or a shared title", () => {
    expect(
      clusterStagedPages([staged("a"), staged("b", ["c:2000 belwin"]), staged("c", ["c:2000 belwin"], "Mambo")]),
    ).toEqual([{ kind: "loose", pageIds: ["a", "b", "c"] }])
  })

  it("groups a shared number ahead of the loose pages, and keeps a neighbouring number apart", () => {
    const clusters = clusterStagedPages([
      staged("a"),
      staged("b", ["cat:BDM00030"]),
      staged("c", ["cat:XY1234"]),
      staged("d", ["cat:BDM00030"]),
      staged("e", ["cat:BDM00031"]),
    ])
    expect(clusters).toEqual([
      { kind: "catalog", catalog: "BDM00030", pageIds: ["b", "d"] },
      { kind: "loose", pageIds: ["a", "c", "e"] },
    ])
  })

  it("has no loose cluster when every page is in a group", () => {
    expect(clusterStagedPages([staged("a", ["cat:AB1234"]), staged("b", ["cat:AB1234"])])).toEqual([
      { kind: "catalog", catalog: "AB1234", pageIds: ["a", "b"] },
    ])
  })

  it("groups pages that share any of the catalog numbers they read", () => {
    // A Barnhouse part reads the dashed number under its title and the
    // footer's number; another page of the piece reads only the footer's.
    for (const order of [
      ["a", "b"],
      ["b", "a"],
    ]) {
      const pages = {
        a: staged("a", ["cat:012-3564-00", "cat:BDM00030"]),
        b: staged("b", ["cat:BDM00030"]),
      }
      const [cluster] = clusterStagedPages(order.map((id) => pages[id as "a" | "b"]))
      expect(cluster).toMatchObject({ kind: "catalog", pageIds: order })
    }
  })

  it("does not call one page a group", () => {
    expect(clusterStagedPages([staged("a", ["cat:AB1234"], "Mambo")])).toEqual([{ kind: "loose", pageIds: ["a"] }])
  })

  it("groups pages reading the same title after the catalog groups, named as most pages read it", () => {
    const clusters = clusterStagedPages([
      staged("a", [], "HIGHLIGHTS FROM FROZEN"),
      staged("b", ["cat:AB1234"]),
      staged("c", [], "Highlights from Frozen"),
      staged("d", ["cat:AB1234"]),
      staged("e", [], "HIGHLIGHTS FROM FROZEN"),
      staged("f", [], "Musikk fra Snøfall"),
    ])
    expect(clusters).toEqual([
      { kind: "catalog", catalog: "AB1234", pageIds: ["b", "d"] },
      { kind: "title", title: "HIGHLIGHTS FROM FROZEN", pageIds: ["a", "c", "e"] },
      { kind: "loose", pageIds: ["f"] },
    ])
  })

  it("lets a page whose catalog number no other page shares join a title group", () => {
    const clusters = clusterStagedPages([staged("a", ["cat:EMR40049"], "Mambo"), staged("b", [], "Mambo")])
    expect(clusters).toEqual([{ kind: "title", title: "Mambo", pageIds: ["a", "b"] }])
  })

  it("keeps two arrangers of one title apart", () => {
    const clusters = clusterStagedPages([
      staged("a", [], "Loch Lomond", ["Frank Ticheli"]),
      staged("b", [], "Loch Lomond", ["Jay Bocook"]),
    ])
    expect(clusters).toEqual([{ kind: "loose", pageIds: ["a", "b"] }])
  })
})

describe("store order numbers", () => {
  it("suggests the set whose pages carry the page's order number, printed with its zeros", () => {
    const sets = [set("star", "Stjernestøv", ["order:49457"]), set("loch", "Loch Lomond")]
    expect(suggestSetsForStagedPages([page("a", "Loch Lomond", ["order:49457"])], sets)).toEqual([
      { pageId: "a", setIds: ["star"], reason: { kind: "order", order: "000049457" } },
    ])
  })

  it("puts staged pages of one order together, with no title read", () => {
    const clusters = clusterStagedPages([
      page("a", "", ["order:13966"]),
      page("b", ""),
      page("c", "2. Andante", ["order:13966"]),
    ])
    expect(clusters).toEqual([
      { kind: "order", order: "000013966", pageIds: ["a", "c"] },
      { kind: "loose", pageIds: ["b"] },
    ])
  })

  it("names reasons catalog first, then order, then title", () => {
    const groups = groupSuggestions([
      { pageId: "a", setIds: ["s"], reason: { kind: "title", title: "Stjernestøv" } },
      { pageId: "b", setIds: ["s"], reason: { kind: "order", order: "000049457" } },
      { pageId: "c", setIds: ["s"], reason: { kind: "catalog", catalog: "BDM00030" } },
    ])
    expect(groups[0].reasons.map((r) => r.kind)).toEqual(["catalog", "order", "title"])
  })
})
