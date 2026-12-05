import { describe, it, expect } from "vitest"
import { composeBatchEmail, type ReadySet } from "./batch-notify.js"

const APP = "https://app.notegruva.no"

function set(overrides: Partial<ReadySet>): ReadySet {
  return {
    id: "s1",
    title: "Loch Lomond",
    pipelineStatus: "done",
    kind: "new",
    status: "voices_complete",
    statusDetail: "14 av 14 stemmer",
    statusWarning: null,
    ...overrides,
  }
}

describe("composeBatchEmail", () => {
  it("leads with a scan the scanner cut off", () => {
    const { subject, text, html } = composeBatchEmail([set({})], APP, "Bergen Brass", 0, 44)
    expect(subject).toBe("Skanningene er behandlet, 44 sider ser avskåret ut")
    expect(text.indexOf("44 sider ser avskåret ut")).toBeLessThan(text.indexOf("ferdig behandlet"))
    expect(text).toContain("Velg A3")
    expect(html).toContain("Velg A3")
  })

  it("says nothing about cutting when the scan is fine", () => {
    const { subject, text } = composeBatchEmail([set({})], APP, "Bergen Brass")
    expect(subject).not.toContain("avskåret")
    expect(text).not.toContain("avskåret")
  })

  it("wraps the html in the branded layout with a link per set", () => {
    const { subject, html } = composeBatchEmail([set({})], APP, "Bergen Brass")
    expect(subject).toBe("1 notesett er klart for gjennomgang")
    expect(html).toContain("<!doctype html>")
    expect(html).toContain(">Note<span")
    expect(html).toContain(`href="${APP}/notesett/s1"`)
    expect(html).toContain("Åpne Notegruva")
    expect(html).toContain("medlem av Bergen Brass i Notegruva")
  })

  it("escapes a set title in the html", () => {
    const { html } = composeBatchEmail([set({ title: `<b>"Marsj" & co</b>` })], APP, "A & B")
    expect(html).toContain("&lt;b&gt;&quot;Marsj&quot; &amp; co&lt;/b&gt;")
    expect(html).not.toContain("<b>")
    expect(html).toContain("medlem av A &amp; B i")
  })

  it("marks a failed set in both text and html", () => {
    const { subject, text, html } = composeBatchEmail(
      [set({ pipelineStatus: "failed", status: "failed", statusDetail: null })],
      APP,
      "Bergen Brass",
    )
    expect(subject).toBe("Skanningene kunne ikke behandles")
    expect(text).toContain("Loch Lomond (Feilet): ")
    expect(html).toContain(">Feilet</span>")
  })

  it("gives every set its workflow status and detail", () => {
    const { text, html } = composeBatchEmail(
      [
        set({}),
        set({
          id: "s2",
          title: "Kongesangen",
          kind: "added",
          status: "missing_voices",
          statusDetail: "mangler Tuba, Horn 2",
        }),
      ],
      APP,
      "Bergen Brass",
    )
    expect(text).toContain("- Loch Lomond (Klar til godkjenning: 14 av 14 stemmer): https://app.notegruva.no/notesett/s1")
    expect(text).toContain("- Kongesangen (Mangler stemmer: mangler Tuba, Horn 2): https://app.notegruva.no/notesett/s2")
    expect(html).toContain(">Klar til godkjenning</span>")
    expect(html).toContain(": 14 av 14 stemmer</span>")
    expect(html).toContain(">Mangler stemmer</span>")
    expect(html).toContain(": mangler Tuba, Horn 2</span>")
  })

  it("says after the status that a set has pages with no voice", () => {
    const { subject, text, html } = composeBatchEmail(
      [
        set({ statusDetail: "22 av 22 stemmer", statusWarning: "5 sider uten stemme" }),
        set({ id: "s2", title: "Kongesangen", status: "approved", statusDetail: null, statusWarning: "1 side uten stemme" }),
      ],
      APP,
      "Bergen Brass",
    )
    // A warning only: the set still counts as ready.
    expect(subject).toBe("2 notesett er klare for gjennomgang")
    expect(text).toContain("- Loch Lomond (Klar til godkjenning: 22 av 22 stemmer, 5 sider uten stemme): ")
    expect(text).toContain("- Kongesangen (Godkjent, 1 side uten stemme): ")
    expect(html).toContain(">5 sider uten stemme</span>")
    expect(html).toContain(">1 side uten stemme</span>")
  })

  it("leaves the warning out when every page has a voice", () => {
    const { text, html } = composeBatchEmail([set({})], APP, "Bergen Brass")
    expect(text).not.toContain("uten stemme")
    expect(html).not.toContain("uten stemme")
  })

  it("opens with how many sets stand at each stage", () => {
    const { text } = composeBatchEmail(
      [
        set({}),
        set({ id: "s2", status: "missing_voices", statusDetail: "mangler Tuba" }),
        set({ id: "s3", status: "missing_voices", statusDetail: "mangler Horn 2" }),
        set({ id: "s4", pipelineStatus: "failed", status: "failed", statusDetail: null }),
      ],
      APP,
      "Bergen Brass",
    )
    expect(text).toContain("Skanningene er ferdig behandlet: 1 feilet, 2 mangler stemmer, 1 klar til godkjenning.")
  })

  it("lists unsorted pages with a link to Filer", () => {
    const { subject, text, html } = composeBatchEmail([set({})], APP, "Bergen Brass", 9)
    expect(subject).toBe("Skanningene er behandlet, 9 sider er usortert")
    expect(text).toContain("Usorterte sider")
    expect(text).toContain(`9 sider ligger under Filer`)
    expect(html).toContain(`href="${APP}/filer"`)
  })

  it("mails a batch that holds only unsorted pages", () => {
    const { subject, text } = composeBatchEmail([], APP, "Bergen Brass", 3)
    expect(subject).toBe("Skanningene kunne ikke sorteres")
    expect(text).toContain("ingen av sidene hadde en tittel")
    expect(text).toContain("3 sider ligger under Filer")
  })
})
