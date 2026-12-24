import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { SOLO_VOICE } from "@notegruva/parser"
import { runWithAi } from "@notegruva/vlm"
import { executeAnalyzeStage, detectVisualOutliers, buildUserMessage, parseLlmMetadataResponse, pickPageInstrument, foldPercussionSubInstruments, foldPartialSharedParts, separateEquipmentParts, dropStrayScoreVoices, trimStaffNoise, llmTitle } from "./analyze-stage.js"
import type { AnalyzeFileInput, AnalyzeStageOutput } from "./analyze-stage.js"
import type { ImageType } from "../../clean/types.js"

function makeFile(
  fileId: string,
  ocrText: string,
  opts: { isDuplicate?: boolean; imageHash?: string; imageType?: ImageType; detectedClef?: "treble" | "bass" | "c" | "percussion" } = {},
): AnalyzeFileInput {
  return {
    fileId,
    ocrText,
    lines: ocrText.split("\n").map((text, i) => ({
      text,
      centerY: i * 50,
      height: 12,
    })),
    pageHeight: 1000,
    isDuplicate: opts.isDuplicate ?? false,
    imageHash: opts.imageHash,
    imageType: opts.imageType,
    detectedClef: opts.detectedClef,
  }
}

describe("executeAnalyzeStage", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.ANTHROPIC_API_KEY
    delete process.env.NOTEGRUVA_ANALYZE_MODEL
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it("falls back to heuristics when no API key", async () => {
    const result = await executeAnalyzeStage({
      files: [
        makeFile("file-1", "Trumpet in Bb\nStar Spangled Banner"),
      ],
    })

    expect(result.source).toBe("heuristic")
    expect(result.pages).toHaveLength(1)
    expect(result.pages[0].fileId).toBe("file-1")
  })

  it("asks no model when the work may not use AI, and reports no failure", async () => {
    const before = process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_API_KEY = "sk-test-not-a-real-key"
    try {
      const result = await runWithAi(false, () =>
        executeAnalyzeStage({
          files: [makeFile("file-1", "Trumpet in Bb\nStar Spangled Banner")],
        }),
      )
      expect(result.source).toBe("heuristic")
      // A call with this key would fail and set llmError: none was made.
      expect(result.llmError).toBeUndefined()
    } finally {
      if (before === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = before
    }
  })

  it("returns empty title for no OCR text", async () => {
    const result = await executeAnalyzeStage({
      files: [makeFile("file-1", "")],
    })

    expect(result.source).toBe("heuristic")
    expect(result.title).toBe("")
  })

  it("respects NOTEGRUVA_ANALYZE_MODEL env var", async () => {
    process.env.NOTEGRUVA_ANALYZE_MODEL = "claude-sonnet-4-20250514"
    // Without API key, still falls back to heuristic regardless of model
    const result = await executeAnalyzeStage({
      files: [makeFile("file-1", "Trumpet")],
    })
    expect(result.source).toBe("heuristic")
  })

  it("rejects cover classification when visual signal says sheet", async () => {
    // OCR artifact on a sheet-music page ("G 42" = clef letter + rehearsal
    // mark) looks like a title to the parser, but the visual signal correctly
    // identifies the page as monochrome notation, not a cover.
    const result = await executeAnalyzeStage({
      files: [makeFile("file-1", "G 42", { imageType: "sheet" })],
    })

    expect(result.pages[0].pageType).not.toBe("cover")
  })

  it("preserves cover on a sheet-imageType page that self-labels as Full Score", async () => {
    // A printed title page ("Full Score / <Song>") has the visual geometry
    // of a sheet (white background, black text, no decoration), so the
    // visual classifier marks it as sheet. The score keyword in the OCR
    // is a strong positive signal that it's intentionally a cover — the
    // veto must not demote it.
    const result = await executeAnalyzeStage({
      files: [makeFile("title-page", "Full Score\nLoch Lomond", { imageType: "sheet" })],
    })

    expect(result.pages[0].pageType).toBe("cover")
    expect(result.title).toBe("Loch Lomond")
  })

  it("keeps cover classification when visual signal agrees", async () => {
    const result = await executeAnalyzeStage({
      files: [
        makeFile("file-1", "Den Store Stjerna\nArr: Idar Torskangerpoll", {
          imageType: "cover",
        }),
      ],
    })

    expect(result.pages[0].pageType).toBe("cover")
  })

  it("does not use a sheet page's OCR as the title even if parser calls it a cover", async () => {
    // Garbage OCR on a sheet page (e.g. "G 42" — a clef letter + rehearsal
    // mark) makes the parser classify the page as a cover (title, no
    // instruments), so merge-stage would pick it as the title source. The
    // visual veto (sheet != cover) must flow into merge so the real cover's
    // title wins.
    const result = await executeAnalyzeStage({
      files: [
        makeFile("garbage", "G 42", { imageType: "sheet" }),
        makeFile("cover", "Den Store Stjerna\nArr: Idar Torskangerpoll", {
          imageType: "cover",
        }),
      ],
    })

    expect(result.title).toBe("Den Store Stjerna")
  })

  it("keeps instrument classification when visual signal says cover but parser found a specific instrument", async () => {
    // A colorful scan of a part page ("1st & 2nd Horns in F - 2") can be
    // misclassified by the clean stage as imageType=cover. The parser
    // correctly identifies it as an instrument page; the visual signal
    // must not override that and promote the part page to cover.
    const result = await executeAnalyzeStage({
      files: [makeFile("horns", "1st & 2nd Horns in F - 2", { imageType: "cover" })],
    })

    expect(result.pages[0].pageType).toBe("instrument")
    expect(result.pages[0].instrument).toBe("horn")
  })

  it("promotes to cover when visual signal is cover and OCR has arranger-only credits, even when parser matched an instrument substring", async () => {
    // A real cover page can mention an instrument inside descriptive prose
    // ("Bb Trumpet Solo with Concert Band"). The parser will still match
    // "TRUMPET" as an instrument alias, which used to keep the page as an
    // instrument part — and put the title page into the "kornett-trompet"
    // group. The presence of a bare "Arranged by X" credit (no composer or
    // lyricist) alongside the imageType=cover signal disambiguates: real
    // part pages don't carry a bare arranger-only line, only covers do.
    const ocrText = [
      "Conductor",
      "LONDONDERRY AIR",
      "Bb TRUMPET SOLO WITH CONCERT BAND",
      "Arranged by Art Dedrick",
      "INSTRUMENTAL SOLO SERIES",
      "with Concert Band",
      "KENDOR MUSIC, INC.",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("cover", ocrText, { imageType: "cover" })],
    })

    expect(result.pages[0].pageType).toBe("cover")
  })

  it("keeps instrument classification on a sparse-staves part page with arranger-only header (English Kendor publisher)", async () => {
    // A percussion / bells & cymbals part can fall below the structural
    // staff-count threshold and get imageType=cover from the orient stage.
    // The publisher (Kendor) prints the same "Title / Arranged by X /
    // INSTRUMENT" header on every voice, so the page has imageType=cover
    // + matched instrument + only-arranger credits — the same triad as a
    // real English-language cover. The cover-prose check (ensemble
    // keyword, "Solo with", series label) is the only signal that
    // separates them: a real cover carries "Concert Band" / "Solo with"
    // prose; a music page's per-voice header doesn't.
    const ocrText = ["londonderry air", "arranged by art dedrick", "BELLS, CYMBALS"].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("part", ocrText, { imageType: "cover" })],
    })

    expect(result.pages[0].pageType).toBe("instrument")
    expect(result.pages[0].instrument).toBe("cymbals")
  })

  it("picks the real cover over a sparse-staves part page when both look cover-shaped", async () => {
    // Regression for note set GKjd9PgzGBp_xOGw37jcI: the bells/cymbals page
    // (sparse staves → imageType=cover, publisher header → only-arranger
    // credits + matched cymbals) was promoted to cover alongside the real
    // cover, then won the single-cover tiebreak by appearing earlier in
    // the input list. The cover-prose gate keeps the bells/cymbals page
    // as instrument so the real cover wins outright.
    const realCover = [
      "Conductor",
      "LONDONDERRY AIR",
      "Bb TRUMPET SOLO WITH CONCERT BAND",
      "Arranged by Art Dedrick",
      "INSTRUMENTAL SOLO SERIES",
      "with Concert Band",
      "KENDOR MUSIC, INC.",
    ].join("\n")
    const bellsCymbals = ["londonderry air", "arranged by art dedrick", "BELLS, CYMBALS"].join("\n")
    const result = await executeAnalyzeStage({
      files: [
        // The bells/cymbals page appears first so it would win an
        // index-tiebreak if both got promoted.
        makeFile("bells-cymbals", bellsCymbals, { imageType: "cover" }),
        makeFile("real-cover", realCover, { imageType: "cover" }),
      ],
    })

    const cover = result.pages.find((p) => p.fileId === "real-cover")
    const part = result.pages.find((p) => p.fileId === "bells-cymbals")
    expect(cover?.pageType).toBe("cover")
    expect(part?.pageType).toBe("instrument")
    expect(part?.instrument).toBe("cymbals")
  })

  it("keeps instrument classification on a publisher-header part page (Norwegian Musikk:/Tekst:/Arr:)", async () => {
    // Noteservice and similar Norwegian publishers print the full credit
    // block in colored ink at the top of every voice's first page. The
    // saturation analysis (imageType) flags these as visually-cover. The
    // older promote-to-cover rule fired whenever credits were present,
    // which hid 60+ instruments behind a single visual signal once
    // Latin-v5 OCR started decoding å/æ correctly and the credit phase
    // matched cleanly. Composer or lyricist credit + a specific voice
    // match must keep the page classified as instrument.
    const ocrText = [
      "Tekst:Grethe Myhre Skottene",
      "Alto Sax. 1",
      "Det går et festtog gjennom landet!",
      "Musikk: Carl-Andreas Næss",
      "Arr: Idar Torskangerpoll",
      "Jubileumssang for Grunnlovsjubileet 2014",
      "A la marcia = 112",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("part", ocrText, { imageType: "cover" })],
    })

    expect(result.pages[0].pageType).toBe("instrument")
    expect(result.pages[0].instrument).toBe("alto sax")
    expect(result.pages[0].voice).toBe(1)
  })

  it("keeps overview classification even when visual signal says cover", async () => {
    // A "Dear Director" / back-cover instrumentation page may look like a
    // title card visually (saturated colors, salutation banner up top), but
    // its content role is overview. When the parser finds ≥3 distinct
    // instruments we trust the text signal — the page should stay
    // overview so a real cover elsewhere in the set wins thumbnail
    // selection.
    const ocrText = [
      "Dear Director,",
      "1 Conductor",
      "1 C Piccolo",
      "6-1st & 2nd Flutes",
      "2-1st & 2nd Oboes",
      "2-1st & 2nd Bassoons",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("letter", ocrText, { imageType: "cover" })],
    })

    expect(result.pages[0].pageType).toBe("overview")
    expect(result.overviewInstruments.length).toBeGreaterThan(0)
  })

  it("reads a lone score-label digit as time-signature noise, not a voice", async () => {
    // Score page of "Den store stjerna" (set NfT2szZwPNfmlBYP4_iUp,
    // 2026-11-16): the OCR glued the 3/4 time signature onto some staff
    // labels. "Bass Trombone 3" and "Tuba 4" became voices 3 and 4 with no
    // voice 1 or 2 anywhere on the page, so the set showed them as missing.
    const ocrText = [
      "Score",
      "Den store stjerna",
      "Flute",
      "Clarinet in B 1",
      "Clarinet in B 2",
      "Clarinet in B 3",
      "Trumpet in Bb 1",
      "Trumpet in Bb 2",
      "Trumpet in Bb 3",
      "Trombone 1 A",
      "Trombone 2 2:",
      "Bass Trombone 3",
      "Tuba 4",
      "Timpani",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("score", ocrText, { imageType: "sheet" })],
    })

    expect(result.pages[0].pageType).toBe("score")
    const slots = result.overviewInstruments.map((i) => `${i.name} ${i.voice}`)
    expect(slots).toEqual(expect.arrayContaining([
      "trombone 1", "trombone 2", "bass trombone 1", "tuba 1",
      "clarinet 3", "trumpet 3",
    ]))
    expect(slots).not.toContain("bass trombone 3")
    expect(slots).not.toContain("tuba 4")
  })

  describe("score pages and the instrument list", () => {
    const score = [
      "Score",
      "Mambo",
      "Flute 1-2",
      "Clarinet in Bb 2,3",
      "Trumpet in Bb 1",
      "Trombone",
      "Tuba",
    ].join("\n")
    const list = [
      "INSTRUMENTATION",
      "1 - Conductor",
      "4 - Flute 1",
      "4 - Flute 2",
      "4 - Bb Clarinet 1",
      "4 - Bb Clarinet 2",
      "3 - Bb Trumpet 1",
      "3 - Trombone",
      "4 - Tuba",
    ].join("\n")

    it("files a score page as a score and an instrument list as an overview", async () => {
      const result = await executeAnalyzeStage({
        files: [makeFile("list", list, { imageType: "sheet" }), makeFile("score", score, { imageType: "sheet" })],
      })
      expect(result.pages.find((p) => p.fileId === "list")?.pageType).toBe("overview")
      expect(result.pages.find((p) => p.fileId === "score")?.pageType).toBe("score")
    })

    it("takes the expected voices from the list only when the set has one", async () => {
      const result = await executeAnalyzeStage({
        files: [makeFile("list", list, { imageType: "sheet" }), makeFile("score", score, { imageType: "sheet" })],
      })
      const slots = result.overviewInstruments.map((i) => `${i.name} ${i.voice}`)
      expect(slots).toEqual(expect.arrayContaining(["flute 1", "flute 2", "clarinet 2", "trombone 1", "tuba 1"]))
      // "Clarinet in Bb 2,3" is one staff on the score, no part of its own
      expect(slots).not.toContain("clarinet 3")
    })

    it("takes the expected voices from the score when the set has no list", async () => {
      const result = await executeAnalyzeStage({
        files: [makeFile("score", score, { imageType: "sheet" })],
      })
      const slots = result.overviewInstruments.map((i) => `${i.name} ${i.voice}`)
      expect(slots).toEqual(expect.arrayContaining(["flute 1", "trumpet 1", "trombone 1", "tuba 1", "clarinet 3"]))
    })

    describe("the info sheet of a flex series", () => {
      const sheet = [
        "FLEX-4",
        "Flex 4 - Quartet Series",
        "Instrumentation",
        "Part 1",
        "1. Flute, 2. Oboe",
        "Part 2",
        "Clarinet",
        "Part 3",
        "Alto Saxophone",
        "Part 4",
        "Bassoon",
      ].join("\n")

      it("expects no voices", async () => {
        const result = await executeAnalyzeStage({ files: [makeFile("sheet", sheet, { imageType: "sheet" })] })
        expect(result.pages[0].pageType).toBe("overview")
        expect(result.overviewInstruments).toEqual([])
      })

      it("does not keep a score from giving the expected voices", async () => {
        const result = await executeAnalyzeStage({
          files: [makeFile("sheet", sheet, { imageType: "sheet" }), makeFile("score", score, { imageType: "sheet" })],
        })
        expect(result.overviewInstruments.map((i) => i.name)).toEqual(expect.arrayContaining(["trumpet", "tuba"]))
        expect(result.overviewInstruments.map((i) => i.name)).not.toContain("bassoon")
      })
    })
  })

  it("strips the page-clef fallback from cover-page instrument contributions without OCR clef markers", async () => {
    // Londonderry Air regression: a Kendor cover page with "Bb TRUMPET SOLO
    // WITH CONCERT BAND" as descriptive title art makes the parser match a
    // lone trumpet entry. The template detector found a stray glyph and
    // reported clef "c" for the page; the parser's attachPageClef stamped
    // it onto the trumpet. That polluted the expected-instruments list and
    // dropped the actual trumpet-solo part page from the matcher (it has
    // clef=treble, not "c"). The fix: on a cover page, an entry's clef is
    // only trusted when the raw line carries an explicit OCR clef marker
    // (parenthetical, glyph token, or B.C./T.C.).
    const ocrText = [
      "LONDONDERRY AIR",
      "Bb TRUMPET SOLO WITH CONCERT BAND",
      "Arranged by Art Dedrick",
      "KENDOR MUSIC, INC.",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("cover", ocrText, { imageType: "cover", detectedClef: "c" })],
    })

    expect(result.pages[0].pageType).toBe("cover")
    const trumpetEntries = result.overviewInstruments.filter((i) => i.name === "trumpet")
    expect(trumpetEntries.length).toBe(1)
    expect(trumpetEntries[0].clef).toBeUndefined()
  })

  it("prefers an overview page's raw text over a cover page's prose for the same instrument", async () => {
    // Londonderry Air regression: the cover page carries the descriptive title
    // "Bb TRUMPET SOLO WITH CONCERT BAND" which parses as the trumpet solo
    // voice; the overview/conductor page carries the actual list entry "I Solo
    // Trumpet" that also parses as the trumpet solo voice. The cover-derived
    // raw is title art, not a list entry, and shouldn't surface as the UI
    // voice label.
    const coverText = [
      "LONDONDERRY AIR",
      "Bb TRUMPET SOLO WITH CONCERT BAND",
      "Arranged by Art Dedrick",
      "KENDOR MUSIC, INC.",
    ].join("\n")
    const overviewText = [
      "Conductor",
      "Londonderry Air",
      "Arranged by ART DEDRICK",
      "I Solo Trumpet",
      "I-lst Eb Alto Saxophone",
      "I Bb Tenor Saxophone",
      "I C Piccolo",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [
        makeFile("cover", coverText, { imageType: "cover" }),
        makeFile("overview", overviewText, { imageType: "sheet" }),
      ],
    })

    const trumpet = result.overviewInstruments.find(
      (i) => i.name === "trumpet" && i.voice === SOLO_VOICE,
    )
    expect(trumpet).toBeDefined()
    expect(trumpet!.raw).not.toMatch(/CONCERT BAND/i)
    expect(trumpet!.raw).toMatch(/Solo Trumpet/i)
  })

  it("prefers a list-style raw over a prose raw within a single overview page", async () => {
    // Londonderry Air regression #2: on the overview/conductor page itself,
    // groupParentheticalContinuations joins "Londonderry Air" with the next
    // "(Trumpet Solo with Concert Band)" line, and the parser surfaces that
    // joined string as a trumpet match before the real instrumentation entry
    // "I Solo Trumpet" later in the page. Both are the trumpet solo voice, so the
    // analyze-stage dedup must pick the clean list-style raw.
    const overviewText = [
      "Londonderry Air",
      "(Trumpet Solo with Concert Band)",
      "Arranged by ART DEDRICK",
      "I Solo Trumpet",
      "I-lst Eb Alto Saxophone",
      "I Bb Tenor Saxophone",
      "I C Piccolo",
      "I 1st Trombone",
      "I 1st Bb Cornet",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("overview", overviewText, { imageType: "sheet" })],
    })

    const trumpet = result.overviewInstruments.find(
      (i) => i.name === "trumpet" && i.voice === SOLO_VOICE,
    )
    expect(trumpet).toBeDefined()
    expect(trumpet!.raw).not.toMatch(/Concert Band/i)
    expect(trumpet!.raw).toMatch(/Solo Trumpet/i)
  })

  it("keeps an explicit OCR clef marker on a cover-page contribution", async () => {
    // Defensive check: a cover whose instrumentation list explicitly carries
    // "(B.C.)" or similar should retain that clef — it came from OCR text,
    // not from the template-detector fallback.
    const ocrText = [
      "Christmas Joy",
      "arr. by Sammy Nestico",
      "Baritone (B.C.) 1",
      "Tuba",
      "Drums",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("cover", ocrText, { imageType: "cover", detectedClef: "treble" })],
    })

    const baritone = result.overviewInstruments.find((i) => i.name === "baritone")
    expect(baritone?.clef).toBe("bass")
  })

  it("keeps cover classification when visual signal is absent", async () => {
    // Backwards compatibility: callers that don't pass imageType (e.g. CLI)
    // should get the text-only classification unchanged.
    const result = await executeAnalyzeStage({
      files: [
        makeFile("file-1", "Den Store Stjerna\nArr: Idar Torskangerpoll"),
      ],
    })

    expect(result.pages[0].pageType).toBe("cover")
  })

  it("keeps only the strongest cover when multiple cover candidates exist", async () => {
    // Loch Lomond regression (N5TW40Sr94SGb5f04J84k): a bleeding back-of-page
    // scan was visually flagged imageType=cover (saturated content from the
    // adjacent page bleed), and so was the actual title page. With both
    // tagged cover, the auto cover-file picker tie-broke on createdAt and
    // chose the noise page over the real title page. The noise has no
    // extractable title or credits — the real cover wins on parser
    // evidence regardless of visual signal strength.
    const bleedNoise = [
      "E", "b b4 4", "0 2", "0 e", ". 2", "dw", "du",
    ].join("\n")
    const realCover = [
      "Full Score",
      "Loch Lomond",
      "arranged by Sammy Nestico",
      "KENDOR concert band",
      "DEDRICK BROS. MUSIC CO.",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [
        makeFile("noise", bleedNoise, { imageType: "cover" }),
        makeFile("title-page", realCover, { imageType: "sheet" }),
      ],
    })

    const covers = result.pages.filter((p) => p.pageType === "cover")
    expect(covers).toHaveLength(1)
    expect(covers[0].fileId).toBe("title-page")

    const noise = result.pages.find((p) => p.fileId === "noise")
    expect(noise?.pageType).not.toBe("cover")
  })

  it("demotes a multi-cover loser to instrument when the parser matched one", async () => {
    // When the loser of multi-cover dedupe has an instrument match (e.g.
    // an English-language "Bb Trumpet Solo with Concert Band" cover that
    // the parser caught a trumpet alias on), it falls back to the matched
    // instrument classification rather than null — so a possibly-relevant
    // part page is not silently dropped if the dedupe is too aggressive.
    const ocrA = [
      "Full Score",
      "Loch Lomond",
      "arranged by Sammy Nestico",
      "Composed by Traditional",
    ].join("\n")
    const ocrB = [
      "LONDONDERRY AIR",
      "Bb TRUMPET SOLO WITH CONCERT BAND",
      "Arranged by Art Dedrick",
      "KENDOR MUSIC, INC.",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [
        makeFile("a", ocrA, { imageType: "sheet" }),
        makeFile("b", ocrB, { imageType: "cover" }),
      ],
    })

    const covers = result.pages.filter((p) => p.pageType === "cover")
    expect(covers).toHaveLength(1)
    expect(covers[0].fileId).toBe("a")
  })
})

describe("parseLlmMetadataResponse", () => {
  const sample = `{
  "title": "Det går et festtog gjennom landet!",
  "credits": {"composers": ["Carl-Andreas Næss"], "lyricists": [], "arrangers": [], "recordingArtists": []},
  "metadata": {},
  "confidence": 0.9
}`

  it("parses bare JSON", () => {
    const r = parseLlmMetadataResponse(sample)
    expect(r?.title).toBe("Det går et festtog gjennom landet!")
    expect(r?.credits.composers).toEqual(["Carl-Andreas Næss"])
    expect(r?.confidence).toBe(0.9)
  })

  it("strips a ```json code fence (Haiku occasionally adds one)", () => {
    const r = parseLlmMetadataResponse("```json\n" + sample + "\n```")
    expect(r?.title).toBe("Det går et festtog gjennom landet!")
  })

  it("strips a plain ``` code fence", () => {
    const r = parseLlmMetadataResponse("```\n" + sample + "\n```")
    expect(r?.title).toBe("Det går et festtog gjennom landet!")
  })

  it("returns null for unparseable text", () => {
    expect(parseLlmMetadataResponse("not json")).toBeNull()
  })
})

describe("parseLlmResponse (via grouping)", () => {
  it("groups instruments correctly from LLM-shaped output", async () => {
    // Test the heuristic path with multiple instrument pages
    const result = await executeAnalyzeStage({
      files: [
        makeFile("f1", "Trumpet in Bb\nStar Spangled Banner"),
        makeFile("f2", "Trumpet in Bb\nStar Spangled Banner"),
        makeFile("f3", "Tuba\nStar Spangled Banner"),
      ],
    })

    expect(result.source).toBe("heuristic")
    // Should have instrument summaries
    expect(result.instruments.length).toBeGreaterThanOrEqual(0)
    expect(result.pages).toHaveLength(3)
  })

  it("skips duplicate files in heuristic output", async () => {
    const result = await executeAnalyzeStage({
      files: [
        makeFile("f1", "Trumpet in Bb"),
        makeFile("f2", "Trumpet in Bb", { isDuplicate: true }),
      ],
    })

    expect(result.source).toBe("heuristic")
    expect(result.pages).toHaveLength(1)
    expect(result.pages[0].fileId).toBe("f1")
  })

  it("includes metadata field in heuristic output", async () => {
    const result = await executeAnalyzeStage({
      files: [makeFile("f1", "Trumpet in Bb")],
    })

    expect(result.metadata).toEqual({})
  })
})

describe("detectVisualOutliers", () => {
  it("flags a single outlier in a set of similar pages", () => {
    const files = [
      { fileId: "p1", imageHash: "0000000000000000" },
      { fileId: "p2", imageHash: "0000000000000001" },
      { fileId: "p3", imageHash: "0000000000000002" },
      { fileId: "p4", imageHash: "0000000000000003" },
      { fileId: "outlier", imageHash: "ffffffffffffffff" },
    ]
    const results = detectVisualOutliers(files)
    const outlier = results.find((r) => r.fileId === "outlier")
    expect(outlier?.isOutlier).toBe(true)
    const normals = results.filter((r) => r.fileId !== "outlier")
    expect(normals.every((r) => !r.isOutlier)).toBe(true)
  })

  it("returns no outliers for all-identical hashes", () => {
    const files = [
      { fileId: "p1", imageHash: "0000000000000000" },
      { fileId: "p2", imageHash: "0000000000000000" },
      { fileId: "p3", imageHash: "0000000000000000" },
      { fileId: "p4", imageHash: "0000000000000000" },
    ]
    const results = detectVisualOutliers(files)
    expect(results.every((r) => !r.isOutlier)).toBe(true)
  })

  it("returns no outliers for fewer than 3 pages", () => {
    const files = [
      { fileId: "p1", imageHash: "0000000000000000" },
      { fileId: "p2", imageHash: "ffffffffffffffff" },
    ]
    const results = detectVisualOutliers(files)
    expect(results.every((r) => !r.isOutlier)).toBe(true)
    expect(results).toHaveLength(2)
  })

  it("handles missing imageHash gracefully", () => {
    const files = [
      { fileId: "p1" },
      { fileId: "p2" },
      { fileId: "p3" },
    ]
    const results = detectVisualOutliers(files)
    expect(results.every((r) => !r.isOutlier)).toBe(true)
    expect(results).toHaveLength(3)
  })

  it("flags multiple outliers in a set", () => {
    const files = [
      { fileId: "p1", imageHash: "0000000000000000" },
      { fileId: "p2", imageHash: "0000000000000001" },
      { fileId: "p3", imageHash: "0000000000000002" },
      { fileId: "p4", imageHash: "0000000000000003" },
      { fileId: "ov1", imageHash: "ffffffffffffffff" },
      { fileId: "ov2", imageHash: "fffffffffffffffe" },
    ]
    const results = detectVisualOutliers(files)
    expect(results.find((r) => r.fileId === "ov1")?.isOutlier).toBe(true)
    expect(results.find((r) => r.fileId === "ov2")?.isOutlier).toBe(true)
    expect(results.filter((r) => r.fileId.startsWith("p")).every((r) => !r.isOutlier)).toBe(true)
  })
})

describe("visual outlier integration with heuristic path", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.ANTHROPIC_API_KEY
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it("does not promote empty visual outlier to overview", async () => {
    // Empty pages should stay null even when they're visual outliers —
    // rawLines now handles conductor-score instrument detection, so
    // promoting blank/continuation pages causes false positives.
    const result = await executeAnalyzeStage({
      files: [
        makeFile("p1", "Trumpet in Bb\nStar Spangled Banner", { imageHash: "0000000000000000" }),
        makeFile("p2", "Trombone\nStar Spangled Banner", { imageHash: "0000000000000001" }),
        makeFile("p3", "Tuba\nStar Spangled Banner", { imageHash: "0000000000000002" }),
        makeFile("p4", "Flute\nStar Spangled Banner", { imageHash: "0000000000000003" }),
        makeFile("empty-outlier", "", { imageHash: "ffffffffffffffff" }),
      ],
    })

    const outlierPage = result.pages.find((p) => p.fileId === "empty-outlier")
    expect(outlierPage?.pageType).toBeNull()
  })
})

describe("overview instrument dedup by clef", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.ANTHROPIC_API_KEY
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it("keeps baritone bass clef and baritone treble clef as separate entries", async () => {
    const ocrText = [
      "Dear Director,",
      "1 Conductor",
      "1 C Piccolo",
      "6-1st & 2nd Flutes",
      "2-1st & 2nd Oboes",
      "2 Baritone (Bass Clef)",
      "2 Baritone (Treble Clef)",
      "2-1st & 2nd Bassoons",
    ].join("\n")
    const result = await executeAnalyzeStage({
      files: [makeFile("overview", ocrText, { imageType: "cover" })],
    })

    const baritones = result.overviewInstruments.filter((i) => i.name === "baritone")
    expect(baritones).toHaveLength(2)
    const clefs = new Set(baritones.map((b) => b.clef))
    expect(clefs).toEqual(new Set(["bass", "treble"]))
  })

  // "World Parts" list of The Great Locomotive Chase (set
  // 4AiMZ2mamfd97EJ2UltwG): the plain part has no clef on the list, the
  // treble-clef editions spell "Treble Clef" out. They had merged into one
  // "Tuba (Eb)", one "Trombone (Bb)" and one "Baritone".
  const worldPartsList = [
    "INSTRUMENTATION",
    "4 Horn in F",
    "4 Trombone",
    "8 C Flute",
    "2 Baritone",
    "2 Oboe",
    "2 Baritone Treble Clef",
    "4 Tuba",
    "4 2nd Bb Clarinet",
    "WORLD PARTS",
    "4 Horn in Eb",
    "3 Trombone in Bb Treble Clef",
    "2 Tuba in Eb Treble Clef",
    "2 Tuba in Bb Treble Clef",
  ].join("\n")

  it("keeps a list's plain part apart from its written-out Treble Clef editions", async () => {
    const result = await executeAnalyzeStage({ files: [makeFile("overview", worldPartsList)] })
    const of = (name: string) =>
      result.overviewInstruments
        .filter((i) => i.name === name)
        .map((i) => `${i.key}|${i.clef ?? ""}|${i.raw}`)
        .sort()
    expect(of("tuba")).toEqual(["Bb|treble|Tuba in Bb Treble Clef", "Eb|treble|Tuba in Eb Treble Clef", "||Tuba"].sort())
    expect(of("trombone")).toEqual(["Bb|treble|Trombone in Bb Treble Clef", "||Trombone"].sort())
    expect(of("baritone")).toEqual(["|treble|Baritone Treble Clef", "||Baritone"].sort())
  })

  it("keeps a plain Tuba apart from a Tuba T.C. listed on another page", async () => {
    // Tuba is always in bass clef unless the label says otherwise, so the
    // two never merge, even when they come from different pages.
    const result = await executeAnalyzeStage({
      files: [
        makeFile("overview-1", "INSTRUMENTATION\n4 Horn in F\n8 C Flute\n2 Oboe\n4 Tuba"),
        makeFile("overview-2", "WORLD PARTS\n4 Horn in Eb\n2 Eb Alto Saxophone\n2 Bb Clarinet\n2 Tuba in Eb Treble Clef"),
      ],
    })
    expect(result.pages.map((p) => p.pageType)).toEqual(["overview", "overview"])
    const tubas = result.overviewInstruments.filter((i) => i.name === "tuba")
    expect(tubas.map((t) => `${t.key}|${t.clef ?? ""}`).sort()).toEqual(["Eb|treble", "|"])
  })
})

describe("buildUserMessage", () => {
  it("appends rawLines below-the-fold section when ocrText is much shorter than rawLines", () => {
    const message = buildUserMessage([
      {
        fileId: "thin",
        ocrText: "Title",
        lines: [],
        rawLines: [
          { text: "Title", centerY: 0, height: 12 },
          { text: "1 Conductor", centerY: 50, height: 12 },
          { text: "1 C Piccolo", centerY: 100, height: 12 },
          { text: "6-1st & 2nd Flutes", centerY: 150, height: 12 },
          { text: "2-1st & 2nd Oboes", centerY: 200, height: 12 },
        ],
        pageHeight: 1000,
        isDuplicate: false,
      },
    ])

    expect(message).toContain("=== FILE: thin ===")
    expect(message).toContain("--- additional OCR lines (below-the-fold) ---")
    expect(message).toContain("1 Conductor")
    expect(message).toContain("6-1st & 2nd Flutes")
  })

  it("omits rawLines section when ocrText already carries the content", () => {
    const body = "Title\n1 Conductor\n1 C Piccolo\n6-1st & 2nd Flutes"
    const message = buildUserMessage([
      {
        fileId: "full",
        ocrText: body,
        lines: [],
        rawLines: [
          { text: "Title", centerY: 0, height: 12 },
          { text: "1 Conductor", centerY: 50, height: 12 },
          { text: "1 C Piccolo", centerY: 100, height: 12 },
          { text: "6-1st & 2nd Flutes", centerY: 150, height: 12 },
        ],
        pageHeight: 1000,
        isDuplicate: false,
      },
    ])

    expect(message).toContain(body)
    expect(message).not.toContain("below-the-fold")
  })

  it("skips duplicate files", () => {
    const message = buildUserMessage([
      {
        fileId: "dup",
        ocrText: "duplicate content",
        lines: [],
        pageHeight: 1000,
        isDuplicate: true,
      },
    ])
    expect(message).toBe("")
  })
})

describe("percussion part pages (multi-song suite layout)", () => {
  const originalEnv = process.env

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.ANTHROPIC_API_KEY
  })

  afterEach(() => {
    process.env = originalEnv
  })

  function entry(name: string, voice = 1, raw = name) {
    return { name, key: "", voice, raw }
  }

  describe("pickPageInstrument", () => {
    it("prefers the Percussion umbrella when every entry is percussion-family", () => {
      const picked = pickPageInstrument([
        entry("cymbals", 1, "Finger Cymbals"),
        entry("percussion", 2, "Percussion II:"),
        entry("bells", 1, "Bells"),
      ])
      expect(picked).toMatchObject({ name: "percussion", voice: 2 })
    })

    it("keeps the first entry when the page spans other groups", () => {
      const picked = pickPageInstrument([
        entry("flute", 1, "1st Flute"),
        entry("percussion", 1, "Percussion I:"),
      ])
      expect(picked).toMatchObject({ name: "flute" })
    })

    it("returns undefined for no entries", () => {
      expect(pickPageInstrument([])).toBeUndefined()
    })
  })

  describe("foldPercussionSubInstruments", () => {
    it("folds equipment lines under a 'Percussion N:' list header into the umbrella", () => {
      const folded = foldPercussionSubInstruments([
        entry("percussion", 2, "Percussion II:"),
        entry("cymbals", 1, "Finger Cymbals"),
        entry("bells", 1, "Bells"),
        entry("percussion", 1, "Percussion I:"),
        entry("snare drum", 1, "Snare Drum"),
        entry("bass drum", 1, "Bass Drum"),
      ])
      expect(folded).toHaveLength(2)
      expect(folded[0]).toMatchObject({
        name: "percussion",
        voice: 2,
        raw: "Percussion II: Finger Cymbals, Bells",
      })
      expect(folded[1]).toMatchObject({
        name: "percussion",
        voice: 1,
        raw: "Percussion I: Snare Drum, Bass Drum",
      })
    })

    it("ends the absorption run at a non-percussion entry", () => {
      const folded = foldPercussionSubInstruments([
        entry("percussion", 1, "Percussion I:"),
        entry("snare drum", 1, "Snare Drum"),
        entry("flute", 1, "3-1st Flute"),
        entry("bells", 1, "4-Bells"),
      ])
      expect(folded.map((f) => f.name)).toEqual(["percussion", "flute", "bells"])
    })

    it("leaves conductor-score staff labels (no colon) as separate voices", () => {
      const entries = [
        entry("timpani", 1, "Timpani"),
        entry("bells", 1, "Bells"),
        entry("percussion", 1, "Percussion"),
      ]
      expect(foldPercussionSubInstruments(entries)).toEqual(entries)
    })
  })

  it("classifies a percussion part page listing its equipment as instrument, assigned to the umbrella", async () => {
    // Real header layout from A Christmas Suite (Kjos West): the part label
    // is a left-margin caption naming the equipment, and each movement has
    // its own title. Previously classified "overview" with no instrument.
    const result = await executeAnalyzeStage({
      files: [
        makeFile(
          "perc-1",
          "A CHRISTMAS SUITE\nPercussion I:\nO Come, Little Children\nSnare Drum\nBass Drum\nJ. A. P. Schulz\nFinger Cymbals\narr. Eugene Magill",
        ),
      ],
    })

    const page = result.pages.find((p) => p.fileId === "perc-1")
    expect(page?.pageType).toBe("instrument")
    expect(page).toMatchObject({ instrument: "percussion", voice: 1, group: "slagverk" })
  })

  it("names a drumline part by its own label, not by the credit for the percussion writer", async () => {
    // Uprising (2026-12-10): "Percussion by ..." stands on the first page of
    // every part. Read as a label it was the umbrella on each percussion
    // page, so Snare, Cymbals and Quint Toms were one voice, "Percussion 1",
    // and voice dedupe hid most of them.
    const header = (label: string) =>
      `Words and Music by MATTHEW BELLAMY\nUPRISING\n${label}\nArranged by TOM WALLACE\nPercussion by TONY McCUTCHEN`
    const result = await executeAnalyzeStage({
      files: [
        makeFile("snare", header("Snare")),
        makeFile("cymbals", header("Cymbals")),
        makeFile("toms", header("Quint Toms")),
        makeFile("aux", header("Aux. Perc. 1")),
      ],
    })

    const voice = (fileId: string) => {
      const page = result.pages.find((p) => p.fileId === fileId)
      return `${page?.pageType}: ${page?.instrument} ${page?.voice}`
    }
    expect(voice("snare")).toBe("instrument: snare drum 1")
    expect(voice("cymbals")).toBe("instrument: cymbals 1")
    // No name was known for this label, so with the credit gone it would be a cover.
    expect(voice("toms")).toBe("instrument: tenor drums 1")
    expect(voice("aux")).toBe("instrument: percussion 1")
  })

  it("assigns voice 2 on a Percussion II page with the 'Il' OCR misread", async () => {
    const result = await executeAnalyzeStage({
      files: [
        makeFile(
          "perc-2",
          "Percussion Il:\nO Come, Little Children\nFinger Cymbals\nBells\nScale Skill",
        ),
      ],
    })

    const page = result.pages.find((p) => p.fileId === "perc-2")
    expect(page?.pageType).toBe("instrument")
    expect(page).toMatchObject({ instrument: "percussion", voice: 2 })
  })

  it("folds percussion equipment rows on an overview page into the part's expected entry", async () => {
    const result = await executeAnalyzeStage({
      files: [
        makeFile(
          "overview-1",
          "INSTRUMENTATION LIST\n3-1st Flute\n2-Oboe\nPercussion I:\nSnare Drum\nBass Drum",
        ),
      ],
    })

    const page = result.pages.find((p) => p.fileId === "overview-1")
    expect(page?.pageType).toBe("overview")

    const percussionEntries = result.overviewInstruments.filter(
      (i) => i.group === "slagverk",
    )
    expect(percussionEntries).toHaveLength(1)
    expect(percussionEntries[0]).toMatchObject({
      name: "percussion",
      voice: 1,
      raw: "Percussion I: Snare Drum, Bass Drum",
    })
  })
})

describe("llmTitle", () => {
  const heuristic = (title: string, titleSource: AnalyzeStageOutput["titleSource"]): AnalyzeStageOutput => ({
    title,
    titleSource,
    credits: { composers: [], lyricists: [], arrangers: [], recordingArtists: [] },
    metadata: {},
    pages: [],
    instruments: [],
    overviewInstruments: [],
    source: "heuristic",
    confidence: 0,
  })

  it("keeps a clear header vote over a different LLM title", () => {
    expect(llmTitle(heuristic("A CHRISTMAS SUITE", "headers"), "Kjos Concert Band"))
      .toEqual({ title: "A CHRISTMAS SUITE", titleSource: "headers" })
  })

  it("takes the LLM's spelling when it names the header title", () => {
    expect(llmTitle(heuristic("Theme From SPIDER-MAN", "headers"), "Theme From Spider-Man"))
      .toEqual({ title: "Theme From Spider-Man", titleSource: "headers" })
  })

  it("uses the LLM title when the header vote was not clear", () => {
    expect(llmTitle(heuristic("β SH 4 1", "heuristic"), "Loch Lomond"))
      .toEqual({ title: "Loch Lomond", titleSource: "llm" })
  })

  it("keeps the heuristic title when the LLM found none", () => {
    expect(llmTitle(heuristic("Loch Lomond", "heuristic"), ""))
      .toEqual({ title: "Loch Lomond", titleSource: "heuristic" })
  })
})

describe("shared parts (one sheet for several instruments)", () => {
  const originalEnv = process.env
  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.ANTHROPIC_API_KEY
  })
  afterEach(() => {
    process.env = originalEnv
  })

  /** A page whose lines sit right under each other, as a printed label does. */
  function page(fileId: string, lines: string[]): AnalyzeFileInput {
    return {
      fileId,
      ocrText: lines.join("\n"),
      lines: lines.map((text, i) => ({ text, centerY: 100 + i * 30, height: 24 })),
      pageHeight: 2000,
      isDuplicate: false,
      imageType: "sheet",
    }
  }

  const LIST = [
    "Instrumentation",
    "C Flute-Piccolo. . .. . .",
    "Bb Clarinet I . . .",
    "Oboe (opt.)....",
    "Bassoon (opt.)*",
    "Eb Alto Sax I . . .",
    "Bb Trumpet I ...",
    "F Horns (opt.)",
    "Trombones*",
    "Baritone B.C.*",
    "Tuba*",
    "Percussion......",
  ]

  it("files a page whose label names three instruments as one voice named by the label", async () => {
    const result = await executeAnalyzeStage({
      files: [
        page("list", LIST),
        page("shared", ["Trombones", "Baritone BC", "Bassoon", "A Snowy Christmas Day"]),
        page("trombone", ["1st Trombone", "A Snowy Christmas Day"]),
      ],
    })
    const shared = result.pages.find((p) => p.fileId === "shared")
    expect(shared).toMatchObject({
      pageType: "instrument",
      instrument: "trombone+baritone+bassoon",
      label: "Trombones / Baritone BC / Bassoon",
      voice: 1,
      group: "trombone",
    })
    // Its own identity: not the plain trombone part of the same set.
    const plain = result.pages.find((p) => p.fileId === "trombone")
    expect(plain).toMatchObject({ pageType: "instrument", instrument: "trombone", voice: 1 })
    expect(plain?.label).toBeUndefined()
    // The list is still the overview and still names the three instruments.
    expect(result.pages.find((p) => p.fileId === "list")?.pageType).toBe("overview")
    const listed = result.overviewInstruments.map((o) => o.name)
    expect(listed).toEqual(expect.arrayContaining(["trombone", "baritone", "bassoon"]))
  })

  it("keeps a list line that names two instruments as one expected voice with its label", async () => {
    const result = await executeAnalyzeStage({ files: [page("list", LIST), page("oboe", ["Oboe-Bells", "A Snowy Christmas Day"])] })
    expect(result.overviewInstruments[0]).toMatchObject({
      name: "flute+piccolo",
      key: "C",
      voice: 1,
      group: "floyte",
      label: "C Flute-Piccolo",
    })
    expect(result.overviewInstruments.map((o) => o.name)).not.toContain("piccolo")
    expect(result.pages.find((p) => p.fileId === "oboe")).toMatchObject({
      instrument: "oboe+bells",
      group: "obo",
      label: "Oboe-Bells",
    })
  })

  it("gives a scan that lost a line of the label the voice of the full label", async () => {
    const result = await executeAnalyzeStage({
      files: [
        page("full", ["Trombones", "Baritone BC", "Bassoon", "A Snowy Christmas Day"]),
        page("partial", ["7ombones", "Baritone BC", "Bassoon", "A Snowy Christmas Day"]),
        page("other", ["Bb Bass Clarinet", "Bb Baritone TC", "A Snowy Christmas Day"]),
      ],
    })
    expect(result.pages.find((p) => p.fileId === "partial")).toMatchObject({
      instrument: "trombone+baritone+bassoon",
      label: "Trombones / Baritone BC / Bassoon",
      group: "trombone",
    })
    // Another shared part of the set is not touched.
    expect(result.pages.find((p) => p.fileId === "other")).toMatchObject({
      instrument: "bass clarinet+baritone",
      key: "Bb",
      group: "bass-klarinett",
    })
  })

  it("leaves a plain part alone when a shared part names its instrument", () => {
    const base = { key: "", voice: 1, pageType: "instrument" as const, title: "", arrangers: [] }
    const pages = [
      { ...base, fileId: "a", instrument: "trombone+baritone+bassoon", group: "trombone" as const, label: "T / B / B" },
      { ...base, fileId: "b", instrument: "bassoon", group: "fagott" as const },
      { ...base, fileId: "c", instrument: "baritone+bassoon", group: "baryton-euphonium" as const, voice: 2 },
    ]
    const folded = foldPartialSharedParts(pages)
    expect(folded[1]).toEqual(pages[1])
    // Another voice number is another part.
    expect(folded[2]).toEqual(pages[2])
  })

  it("keeps two shared parts apart when they print different flex parts", async () => {
    const result = await executeAnalyzeStage({
      files: [
        page("part-1", ["Eb Alto Sax 1", "Part 1 in Eb", "New Kids"]),
        page("part-3", ["C Trombone", "Baritone 1", "Part 3 in C", "New Kids"]),
        page("part-4", ["C Trombone", "Baritone 2, String Bass", "Part 4 in C", "New Kids"]),
        // A scan of Part 4 that lost the end of its label is still folded.
        page("part-4-cut", ["Baritone 2, String Bass", "Part 4 in C", "New Kids"]),
      ],
    })
    const of = (id: string) => result.pages.find((p) => p.fileId === id)
    expect(of("part-3")).toMatchObject({ instrument: "trombone+baritone", part: "3" })
    expect(of("part-4")).toMatchObject({ instrument: "trombone+baritone+string bass", part: "4" })
  })

  it("files every scan of a percussion page with a stacked equipment label under percussion", async () => {
    const result = await executeAnalyzeStage({
      files: [
        page("scan-1", ["Snare Drum", "Cymbals", "Bass Drum", "Sleigh Bells", "Temple Blocks", "A Snowy Christmas Day"]),
        page("scan-2", ["uare Drum", "Cymbals", "Bass Drum", "Sleigh Bells Temple Blocks", "A Snowy Christmas Day"]),
        page("scan-3", ["re Drum", "Bass Drum", "Sleigh Bells", "Temple Blocks", "A Snowy Christmas Day"]),
        page("page-2", ["Page 2 - Percussion - A Snowy Christmas Day"]),
      ],
    })
    for (const id of ["scan-1", "scan-2", "scan-3"]) {
      expect(result.pages.find((p) => p.fileId === id)).toMatchObject({
        pageType: "instrument",
        instrument: "percussion",
        voice: 1,
        group: "slagverk",
      })
    }
    const second = result.pages.find((p) => p.fileId === "page-2")
    expect(second).toMatchObject({ instrument: "percussion", voice: 1, pageIndex: 2 })
  })

  it("gives a part labelled by its equipment its own voice next to a printed Percussion part", async () => {
    // "Little Drummer Boy": one sheet labelled "Percussion", one labelled
    // "Snare Drum" / "Bass Drum". Both open with the title: two parts.
    const result = await executeAnalyzeStage({
      files: [
        page("percussion", ["Percussion", "Little Drummer Boy"]),
        page("drums-scan-1", ["Snare Drum", "Bass Drum", "Little Drummer Boy"]),
        page("drums-scan-2", ["nare Drum", "Bass Drum", "Cymbals", "Little Drummer Boy"]),
        page("timpani", ["Timpani", "Little Drummer Boy"]),
      ],
    })
    const voiceOf = (id: string) => {
      const p = result.pages.find((x) => x.fileId === id)
      return `${p?.instrument} ${p?.voice}`
    }
    expect(voiceOf("percussion")).toBe("percussion 1")
    // Both scans of the drums sheet land in one voice, whatever lines were read.
    expect(voiceOf("drums-scan-1")).toBe("percussion 2")
    expect(voiceOf("drums-scan-2")).toBe("percussion 2")
    expect(voiceOf("timpani")).toBe("timpani 1")
  })

  it("takes the first free number for the equipment part", () => {
    const base = { key: "", pageType: "instrument" as const, instrument: "percussion", group: "slagverk" as const, title: "Song", arrangers: [] }
    const pages = [
      { ...base, fileId: "p1", voice: 1 },
      { ...base, fileId: "p2", voice: 2 },
      { ...base, fileId: "drums", voice: 1 },
    ]
    const labels = new Map([
      ["p1", { equipmentOnly: false, names: [] }],
      ["p2", { equipmentOnly: false, names: [] }],
      ["drums", { equipmentOnly: true, names: ["snare drum", "bass drum"] }],
    ])
    expect(separateEquipmentParts(pages, labels).map((p) => p.voice)).toEqual([1, 2, 3])
  })

  it("keeps the equipment part in the printed part's voice when they may be one sheet", () => {
    const base = { key: "", voice: 1, pageType: "instrument" as const, instrument: "percussion", group: "slagverk" as const, title: "Song", arrangers: [] }
    const drums = { equipmentOnly: true, names: ["snare drum", "bass drum"] }
    const unchanged = (pages: Parameters<typeof separateEquipmentParts>[0], labels: Parameters<typeof separateEquipmentParts>[1]) =>
      expect(separateEquipmentParts(pages, labels)).toEqual(pages)

    // "Percussion" over the same equipment: a scan that lost its first line.
    unchanged(
      [{ ...base, fileId: "full" }, { ...base, fileId: "cut" }],
      new Map([["full", { equipmentOnly: false, names: ["snare drum", "bass drum"] }], ["cut", drums]]),
    )
    // The printed page is a later page of the part.
    unchanged(
      [{ ...base, fileId: "page-2", pageIndex: 2 }, { ...base, fileId: "drums" }],
      new Map([["page-2", { equipmentOnly: false, names: [] }], ["drums", drums]]),
    )
    // The equipment page has no title or credit: it may be a later page that opens with staff labels.
    unchanged(
      [{ ...base, fileId: "first" }, { ...base, fileId: "drums", title: "" }],
      new Map([["first", { equipmentOnly: false, names: [] }], ["drums", drums]]),
    )
    // No printed Percussion part in the set.
    unchanged([{ ...base, fileId: "drums" }], new Map([["drums", drums]]))
  })

  it("still files a percussion page with an umbrella label by the umbrella", async () => {
    const result = await executeAnalyzeStage({
      files: [page("perc-2", ["Percussion II:", "Finger Cymbals", "Bells", "A Christmas Suite"])],
    })
    expect(result.pages[0]).toMatchObject({ pageType: "instrument", instrument: "percussion", voice: 2 })
  })

  it("still calls a conductor score page an overview", async () => {
    const labels = ["Flute", "Oboe", "Bassoon", "Clarinet in Bb 1", "Alto Saxophone", "Trumpet in Bb 1", "Horn in F", "Trombone", "Tuba"]
    const score: AnalyzeFileInput = {
      fileId: "score",
      ocrText: "In The Bleak Midwinter\nScore",
      lines: [
        { text: "In The Bleak Midwinter", centerY: 100, height: 60 },
        { text: "Score", centerY: 160, height: 30 },
      ],
      rawLines: labels.map((text, i) => ({ text, centerX: 300, centerY: 400 + i * 170, height: 46 })),
      pageHeight: 2200,
      isDuplicate: false,
      imageType: "sheet",
    }
    const result = await executeAnalyzeStage({ files: [score] })
    expect(result.pages[0].pageType).toBe("overview")
    expect(result.overviewInstruments).toHaveLength(9)
    expect(result.overviewInstruments.every((o) => !o.name.includes("+"))).toBe(true)
  })
})

describe("page within the part", () => {
  it("reads the page within the part from a running footer", async () => {
    // "Themes from Jurassic Park" (set 6Spjdm79JVYYfehz3Iy9q, 2026-11-11):
    // page 2 of every part prints only its name at the top and "<title> - 2"
    // at the bottom, and was scanned before page 1 in several files.
    const withFooter = (fileId: string, top: string[], footer: string[]): AnalyzeFileInput => {
      const lines = top.map((text, i) => ({ text, centerY: 100 + i * 30, height: 24 }))
      const base: AnalyzeFileInput = { fileId, ocrText: top.join("\n"), lines, pageHeight: 2000, isDuplicate: false, imageType: "sheet" }
      const rawLines = [
        ...lines,
        ...footer.map((text, i) => ({ text, centerY: 1960 + i * 12, height: 20 })),
      ]
      return { ...base, rawLines }
    }
    const result = await executeAnalyzeStage({
      files: [
        withFooter("second", ["Bb CLARINET 1"], ["Themes from Jurassic Park - 2"]),
        withFooter(
          "first",
          ["Themes from", "JURASSIC PARK", "Bb CLARINET 1", "Arranged by MICHAEL SWEENEY"],
          ["Copyright © 1993 U.P.G. MUSIC PUBLISHING", "All Rights Reserved Used by Permission"],
        ),
        // The label's own marker wins over the footer.
        withFooter("labelled", ["Bb Tuba T. C. - 3"], ["Themes from Jurassic Park - 2"]),
        // A page with no voice stores no page number.
        withFooter("no-voice", ["RHYTHM GUIDE"], ["Themes from Jurassic Park - 2"]),
        // A part named by its label is a voice like any other.
        withFooter("named", ["BASS LINE REINFORCEMENT"], ["Themes from Jurassic Park - 2"]),
      ],
    })
    const byId = (id: string) => result.pages.find((p) => p.fileId === id)
    expect(byId("second")).toMatchObject({ instrument: "clarinet", voice: 1, pageIndex: 2 })
    expect(byId("first")).toMatchObject({ instrument: "clarinet", voice: 1 })
    expect(byId("first")?.pageIndex).toBeUndefined()
    expect(byId("labelled")).toMatchObject({ instrument: "tuba", pageIndex: 3 })
    expect(byId("no-voice")?.pageIndex).toBeUndefined()
    expect(byId("named")).toMatchObject({
      instrument: "bass line reinforcement",
      voice: 1,
      group: "tuba-bass",
      label: "Bass Line Reinforcement",
      pageIndex: 2,
    })

    // The order hints are read on every page, with or without a voice.
    expect(byId("second")?.pageOrder).toEqual({ page: 2 })
    expect(byId("first")?.pageOrder).toEqual({ first: true })
    expect(byId("no-voice")?.pageOrder).toEqual({ page: 2 })
  })

  it("gives order hints from a margin number and from bar numbers, but no page index", async () => {
    const file = (fileId: string, texts: Array<[string, number]>): AnalyzeFileInput => {
      const rawLines = texts.map(([text, centerY]) => ({ text, centerY, height: 24 }))
      const top = rawLines.filter((l) => l.centerY < 300)
      return { fileId, ocrText: top.map((l) => l.text).join("\n"), lines: top, rawLines, pageHeight: 2000, isDuplicate: false, imageType: "sheet" }
    }
    const result = await executeAnalyzeStage({
      files: [
        file("p1", [["OBOE", 100], ["18", 600], ["26 mf", 900], ["42 Majestically", 1400]]),
        file("p2", [["OBOE", 100], ["60", 500], ["68", 900], ["86 Moderately", 1300], ["- 2 -", 1960]]),
      ],
    })
    const byId = (id: string) => result.pages.find((p) => p.fileId === id)
    expect(byId("p1")).toMatchObject({ instrument: "oboe", pageOrder: { bar: 26 } })
    expect(byId("p2")).toMatchObject({ instrument: "oboe", pageOrder: { page: 2, bar: 68 } })
    // A lone margin number orders pages; it does not keep two scans apart.
    expect(byId("p2")?.pageIndex).toBeUndefined()
  })

  it("reads the song numbers of a song book page, and no tempo mark as a bar number", async () => {
    const rawLines = [
      ["18 Christmas Songs", 60],
      ["Flute", 120],
      ["5. Stille Nacht", 400],
      ["Arr.: Jan Petter Hansen", 440],
      ["= 92", 480],
      ["6. Det kimer nå til julefest", 1200],
      ["Andante = 84", 1260],
    ].map(([text, centerY]) => ({ text: String(text), centerY: Number(centerY), height: 24 }))
    const top = rawLines.filter((l) => l.centerY < 300)
    const result = await executeAnalyzeStage({
      files: [
        {
          fileId: "book",
          ocrText: top.map((l) => l.text).join("\n"),
          lines: top,
          rawLines,
          pageHeight: 2000,
          isDuplicate: false,
          imageType: "sheet",
        },
      ],
    })
    const page = result.pages.find((p) => p.fileId === "book")
    expect(page?.pageOrder?.songs).toEqual([5, 6])
    expect(page?.pageOrder?.bar).toBeUndefined()
  })
})

describe("a label the scanner cut at the left edge", () => {
  const originalKey = process.env.ANTHROPIC_API_KEY
  beforeEach(() => {
    delete process.env.ANTHROPIC_API_KEY
  })
  afterEach(() => {
    if (originalKey !== undefined) process.env.ANTHROPIC_API_KEY = originalKey
  })

  /** A part page: the title, the credit and the label in the header, as the
   *  unfiltered OCR holds them. The label sits in the left margin, so the
   *  filtered header text often lacks it. */
  function part(fileId: string, label: string, title = "Theme From SPIDER-MAN"): AnalyzeFileInput {
    const header = [title, "Arranged by JAY BOCOOK", label, "Driving"]
    const rawLines = header.map((text, i) => ({ text, centerY: 200 + i * 70, height: 60 }))
    return {
      fileId,
      ocrText: "",
      lines: [],
      rawLines,
      pageHeight: 4600,
      isDuplicate: false,
      imageType: "sheet",
    }
  }
  const voiceOf = (result: AnalyzeStageOutput, fileId: string) => {
    const p = result.pages.find((x) => x.fileId === fileId)
    return p?.pageType === "instrument" ? `${p.instrument} ${p.voice}${p.key ? ` ${p.key}` : ""}` : null
  }

  it("gives the page the one voice of the set that fits (set rgvFSS4Ao0BPPYCjjuIaz)", async () => {
    const result = await executeAnalyzeStage({
      files: [
        part("cl1", "B CLARINET 1"),
        part("cl3", "B CLARINET 3"),
        part("alto", "E ALTO CLARINET"),
        part("bass", "B BASS CLARINET"),
        part("cut", "LARINET 3"),
      ],
    })
    expect(voiceOf(result, "cut")).toBe("clarinet 3 Bb")
    expect(result.pages.find((p) => p.fileId === "cut")).toMatchObject({ group: "klarinett" })
  })

  it("names a page read only as a saxophone by its cut word (Highlights From GREASE)", async () => {
    const result = await executeAnalyzeStage({
      files: [
        part("alto", "E ALTO SAXOPHONE 1"),
        part("tenor", "B TENOR SAXOPHONE"),
        part("bari", "E BARITONE SAXOPHONE"),
        part("cut", "ARITONE SAXOPHONE"),
      ],
    })
    expect(result.pages.find((p) => p.fileId === "cut")).toMatchObject({ instrument: "baritone sax", key: "Eb" })
  })

  it("keeps a plain saxophone when its cut word fits no voice of the set", async () => {
    const result = await executeAnalyzeStage({
      files: [part("alto", "E ALTO SAXOPHONE 1"), part("cut", "ARITONE SAXOPHONE")],
    })
    expect(result.pages.find((p) => p.fileId === "cut")).toMatchObject({ instrument: "saxophone" })
  })

  it("leaves the page alone when two voices fit", async () => {
    // No number: the clarinets print theirs, but in front of the name it
    // would be cut off too, and the alto and the bass clarinet print none.
    const result = await executeAnalyzeStage({
      files: [part("cl1", "B CLARINET 1"), part("alto", "E ALTO CLARINET"), part("cut", "LARINET")],
    })
    expect(voiceOf(result, "cut")).toBeNull()
  })

  it("leaves the page alone when no voice of the set fits", async () => {
    const result = await executeAnalyzeStage({
      files: [part("ob", "OBOE"), part("fl", "FLUTE"), part("cut", "LARINET 3")],
    })
    expect(voiceOf(result, "cut")).toBeNull()
  })

  it("takes the voice from the instrument list when no other page has it", async () => {
    const list: AnalyzeFileInput = {
      fileId: "list",
      ocrText: "",
      lines: [],
      rawLines: ["Instrumentation", "1 - Oboe", "2 - Bassoon", "4 - 1st Bb Trumpet", "4 - 2nd Bb Trumpet", "2 - Tuba"].map(
        (text, i) => ({ text, centerY: 400 + i * 120, height: 50 }),
      ),
      pageHeight: 4600,
      isDuplicate: false,
      imageType: "sheet",
    }
    const result = await executeAnalyzeStage({ files: [list, part("ob", "OBOE"), part("cut", "ASSOON")] })
    expect(result.pages.find((p) => p.fileId === "list")?.pageType).toBe("overview")
    expect(voiceOf(result, "cut")).toBe("bassoon 1")
  })

  it("does not read a line that pages with a voice print too", async () => {
    // "Soon" ends "Bassoon", but here it is the piece's title.
    const result = await executeAnalyzeStage({
      files: [part("bsn", "BASSOON", "Soon"), part("ob", "OBOE", "Soon"), part("cut", "E", "Soon")],
    })
    expect(voiceOf(result, "cut")).toBeNull()
  })

  it("keeps two editions of one part apart by the clef the line prints", async () => {
    const files = [part("tc", "BARITONE T.C."), part("bc", "BARITONE B.C.")]
    const treble = await executeAnalyzeStage({ files: [...files, part("cut", "ARITONE T.C.")] })
    expect(treble.pages.find((p) => p.fileId === "cut")).toMatchObject({ instrument: "baritone", clef: "treble" })
    const unknown = await executeAnalyzeStage({ files: [...files, part("cut", "ARITONE")] })
    expect(voiceOf(unknown, "cut")).toBeNull()
  })

  it("leaves the page alone when the set has the part in two editions", async () => {
    // A clef on a trombone label is another edition, so the cut line fits
    // two voices and says nothing about which.
    const result = await executeAnalyzeStage({
      files: [part("plain", "TROMBONE 1"), part("tc", "B TROMBONE 1 Treble Clef"), part("cut", "ROMBONE 1")],
    })
    expect(result.pages.find((p) => p.fileId === "tc")).toMatchObject({ instrument: "trombone", clef: "treble" })
    expect(voiceOf(result, "cut")).toBeNull()
  })

  it("takes the page number from the label's marker", async () => {
    const result = await executeAnalyzeStage({
      files: [part("tb2", "TROMBONE 2"), part("cut", "ROMBONE 2 - 2")],
    })
    expect(result.pages.find((p) => p.fileId === "cut")).toMatchObject({
      instrument: "trombone",
      voice: 2,
      pageIndex: 2,
      pageOrder: { page: 2 },
    })
  })

  it("only looks at the top of the page", async () => {
    const cut = part("cut", "E")
    const low = { ...cut, rawLines: [...(cut.rawLines ?? []), { text: "LARINET 3", centerY: 2300, height: 60 }] }
    const result = await executeAnalyzeStage({ files: [part("cl3", "B CLARINET 3"), low] })
    expect(voiceOf(result, "cut")).toBeNull()
  })
})

describe("trimStaffNoise", () => {
  const e = (name: string, voice: number, raw: string, key = "") => ({ name, key, voice, raw })
  const labels = (...entries: ReturnType<typeof e>[]) => trimStaffNoise(entries).map((x) => x.raw)

  it("drops what OCR read off the staff after the label", () => {
    expect(labels(
      e("flute", 1, "Flute O"), e("horn", 1, "Horn in F 6", "F"), e("cornet", 1, "Cornet in Bb 6", "Bb"),
      e("percussion", 1, "Percussion HH"), e("tuba", 2, "Tuba 2 25"), e("trombone", 2, "Trombone 2 2:"),
    )).toEqual(["Flute", "Horn in F", "Cornet in Bb", "Percussion", "Tuba 2", "Trombone 2"])
  })

  it("keeps voice numbers, printed keys and Roman numerals", () => {
    const kept = [
      e("horn", 1, "Horn in F", "F"), e("tuba", 1, "Tuba in C", "C"), e("trombone", 2, "Trombone 2"),
      e("horn", 3, "F Horn 3 & 4", "F"), e("horn", 4, "F Horn 3 & 4", "F"), e("alto sax", 1, "Alto Sax. I"),
      e("percussion", 2, "Percussion 2:"), e("trombone", 1, "C Trombone 1", "C"),
    ]
    expect(trimStaffNoise(kept)).toEqual(kept)
  })

  it("drops a key read off the staff of an instrument at concert pitch", () => {
    expect(trimStaffNoise([e("flute", 1, "Fl. D e", "D")])).toEqual([e("flute", 1, "Fl.")])
  })
})

describe("dropStrayScoreVoices", () => {
  const e = (name: string, voice: number, raw: string) => ({ name, key: "", voice, raw })
  const voices = (entries: ReturnType<typeof e>[], isScore = false) =>
    dropStrayScoreVoices(entries, isScore).map((x) => `${x.name} ${x.voice}`)

  it("reads a lone bare digit with no lower voice as voice 1", () => {
    expect(voices([e("tuba", 4, "Tuba 4"), e("bass trombone", 3, "Bass Trombone 3")]))
      .toEqual(["tuba 1", "bass trombone 1"])
  })

  it("keeps a numbered voice when a lower voice is on the page", () => {
    expect(voices([e("horn", 1, "Horn in F 1"), e("horn", 3, "Horn in F 3")]))
      .toEqual(["horn 1", "horn 3"])
  })

  it("counts a solo voice as a lower voice", () => {
    expect(voices([e("cornet", SOLO_VOICE, "Solo Cornet"), e("cornet", 2, "Cornet 2")]))
      .toEqual(["cornet 0", "cornet 2"])
  })

  it("keeps a digit glued to the label", () => {
    expect(voices([e("clarinet", 3, "Clarinet in B3")])).toEqual(["clarinet 3"])
  })

  it("keeps ordinals and Roman numerals", () => {
    expect(voices([e("cornet", 3, "3rd Cornet"), e("trombone", 3, "Trombone III")]))
      .toEqual(["cornet 3", "trombone 3"])
  })

  it("does not count the same staff in the page's other row as a lower voice", () => {
    expect(voices([
      e("flute", 1, "Fl. 6 b  0"), e("trombone", 2, "Tbn.  2"), e("percussion", 1, "Perc. H"),
      e("flute", 2, "Fl. O 2 2 : 2"), e("trombone", 1, "Tbn.  6 D"), e("percussion", 1, "Perc. H"),
    ], true)).toEqual(["flute 1", "trombone 1", "percussion 1", "flute 1", "trombone 1", "percussion 1"])
  })

  it("keeps real voices in both rows", () => {
    const row = [e("flute", 1, "Fl."), e("trombone", 1, "Tbn. 1"), e("trombone", 2, "Tbn. 2")]
    expect(voices([...row, e("tuba", 1, "Tuba"), ...row, e("tuba", 1, "Tuba")], true)).toEqual([
      "flute 1", "trombone 1", "trombone 2", "tuba 1", "flute 1", "trombone 1", "trombone 2", "tuba 1",
    ])
  })

  it("keeps a second voice on a list whose columns are read across", () => {
    // *The hunchback of notre dame*: "F Horn 1 & 2 | Flute 1", "F Horn 3 & 4 | Flute 2".
    const list = [
      e("horn", 1, "F Horn 1 & 2"), e("flute", 1, "Flute 1"), e("trombone", 1, "Trombone 1"),
      e("horn", 3, "F Horn 3 & 4"), e("flute", 2, "Flute 2"), e("trombone", 2, "Trombone 2"),
    ]
    expect(voices(list)).toEqual(["horn 1", "flute 1", "trombone 1", "horn 3", "flute 2", "trombone 2"])
  })

  it("keeps a second voice on a score where only two instruments come back", () => {
    expect(voices([
      e("horn", 1, "Horn 1"), e("flute", 1, "Flute 1"), e("horn", 2, "Horn 2"), e("flute", 2, "Flute 2"),
    ], true)).toEqual(["horn 1", "flute 1", "horn 2", "flute 2"])
  })

  it("reads a bass clef after the label as no voice, but not a list's colon or a digit before the clef", () => {
    expect(voices([e("trombone", 2, "Tbn. 2:52 b")])).toEqual(["trombone 1"])
    expect(voices([e("percussion", 2, "Percussion 2: Snare Drum")])).toEqual(["percussion 2"])
    expect(voices([e("trombone", 2, "Trombone 2 2:")])).toEqual(["trombone 2"])
  })
})

describe("the back of a sheet (Chicken Run, 2026-12-10)", () => {
  const front = (label: string) => `Chicken Run\n${label}\nTempo di Marcia`
  const BACK = "Tempo di Valse\nAllegro = 152"
  const scan = (...texts: string[]): AnalyzeFileInput[] =>
    texts.map((text, i) => ({
      ...makeFile(`p${i + 1}`, text, { imageType: "sheet" }),
      sheet: { sourceId: "scan", pageNumber: i + 1 },
    }))
  const voices = async (files: AnalyzeFileInput[]) => {
    const { pages } = await executeAnalyzeStage({ files })
    return Object.fromEntries(pages.map((p) => [p.fileId, p.instrument ? `${p.instrument} ${p.voice}` : null]))
  }
  const SIX = [BACK, front("Oboe"), BACK, front("1st Bb Trumpet"), BACK, front("Bassoon")]

  it("gets the part its front prints, as page 2 of it", async () => {
    const { pages } = await executeAnalyzeStage({ files: scan(...SIX) })
    const back = pages.find((p) => p.fileId === "p3")
    expect(back).toMatchObject({ instrument: "trumpet", key: "Bb", voice: 1, pageType: "instrument", pageIndex: 2 })
  })

  it("follows a front that is a hidden copy", async () => {
    const files = scan(...SIX)
    files[1].isDuplicate = true
    expect(await voices(files)).toMatchObject({ p1: "oboe 1" })
  })

  it("follows the voice a person put the front on", async () => {
    const files = scan(...SIX)
    files[1].placedOn = { name: "flute", key: "", voice: 2 }
    expect(await voices(files)).toMatchObject({ p1: "flute 2" })
  })

  it("stays without a voice when the page's place in its file is not known", async () => {
    const files = scan(...SIX).map(({ sheet: _sheet, ...file }) => file)
    expect(await voices(files)).toMatchObject({ p1: null, p3: null, p5: null })
  })
})
