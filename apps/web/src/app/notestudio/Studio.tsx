"use client"
import { useCallback, useState, useRef, useEffect, useLayoutEffect, useMemo, type ChangeEvent } from "react"
import { Button, Link, TextField } from "@radix-ui/themes"
import { readScore, changeNote, lengths, steps, type Hit } from "./score"
import { savePdf } from "./pdf"
import { unpitched, previewKeys, adjust, clashes, metadata, shifts, withShift } from "./pitch"
import { correctedXML, percussionRepair } from "./corrections"
import { pageSubset } from "@/lib/studio/types"
import { instrument, sounds } from "./instruments"
import { seat } from "./mix"
import { dynamics, editMark, editSpan, marksAt, spans, type Mark, type Span } from "./expression"
import { sequence } from "./navigation"
import { tempoPlan } from "./tempo"
import { type Transport, warmBank, play, soloVoice, audition, type Track } from "./player"
import { engrave } from "./engrave"
import "./studio.css"
import { Shelf, send, type Item } from "./Library"
import type { Library } from "@/lib/studio/types"
import {
  unequalBars,
  parallelChecks,
  agreement,
  compareLine,
  joinParts,
  reviewKey,
  sounding,
  splitParts,
} from "./ensemble"

export type Source = {
  label: string
  xml: string
  summary?: string
  experiment?: {
    diff: number[]
    changed: number[]
    peers: string[][]
    mode: string
    reasons?: Record<number, string>
    baseline?: string
  }
  benchmark?: {
    bad?: number
    count: number
    aligned: number
    position: number
    uncertain: number
    total: number
  }
}
export type Part = {
  approval?: string | null
  auto?: string[]
  parent?: string
  voice?: string
  scans?: string[]
  showScore?: boolean
  name: string
  group?: number
  filename?: string
  image?: string
  unavailableModels?: string[]
  rows?: number[]
  ys?: number[]
  sources: Source[]
  sound: string
  transpose?: number
}
function key(p: Part, s: number) {
  return "notestudio.v1." + p.name + "." + s + "." + p.sources[s].xml.length
}
function instrumentOrder(name: string) {
  const groups = [
    /piccolo/i,
    /klarinett i Ess/i,
    /klarinett/i,
    /saksofon/i,
    /kornett i Ess/i,
    /kornett/i,
    /horn/i,
    /tenor/i,
    /bass/i,
    /slagverk/i,
  ]
  return groups.findIndex((pattern) => pattern.test(name))
}
const clamp = (n: number, max: number) => Math.min(max, Math.max(1, Math.floor(n) || 1))
function download(xml: string, name: string) {
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" }))
  a.download = name + ".musicxml"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
const samples: Part[] = []
function pageImage(id: string) {
  return "/api/files/" + encodeURIComponent(id) + "/image?variant=cleaned&inline=1"
}
function StudioTitle({ data, saved }: { data: Library; saved: (value: string) => void }) {
  const [draft, edit] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  if (draft === null)
    return (
      <div className="ns-row">
        <h1>{data.title}</h1>
        {data.admin && (
          <Button variant="soft" onClick={() => edit(data.title === "Uten tittel" ? "" : data.title)}>
            Rediger tittel
          </Button>
        )}
      </div>
    )
  function cancel() {
    if (busy) return
    edit(null)
    setMessage("")
  }
  return (
    <form
      className="ns-row"
      onKeyDown={(e) => {
        if (e.key === "Escape") cancel()
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        const title = draft.trim()
        if (busy || !title) return
        setBusy(true)
        setMessage("")
        try {
          await send(data.id, { action: "rename", title })
          saved(title)
          edit(null)
        } catch (error) {
          setMessage(error instanceof Error ? error.message : "Kunne ikke lagre tittelen.")
        } finally {
          setBusy(false)
        }
      }}
    >
      <TextField.Root
        autoFocus
        aria-label="Tittel på notesettet"
        value={draft}
        maxLength={300}
        disabled={busy}
        onChange={(e) => edit(e.target.value)}
        style={{ width: "min(420px, 100%)" }}
      />
      <Button type="submit" disabled={busy || !draft.trim()}>
        Lagre tittel
      </Button>
      <Button type="button" variant="soft" disabled={busy} onClick={cancel}>
        Avbryt
      </Button>
      {message && <span role="alert">{message}</span>}
    </form>
  )
}

export default function Studio({ initial }: { initial: Library | null }) {
  const [data, setData] = useState(initial)
  const [shelf, setShelf] = useState(true)
  const refreshId = useRef(0)
  const refresh = useCallback(async () => {
    if (!initial) return
    const id = ++refreshId.current
    const res = await fetch("/api/notestudio/read?set=" + encodeURIComponent(initial.id), {
      cache: "no-store",
    })
    if (!res.ok) throw Error("Kunne ikke oppdatere arkivet.")
    const next = await res.json()
    if (id === refreshId.current) setData(next)
  }, [initial])
  const [parts, setParts] = useState(samples),
    [index, setIndex] = useState(0),
    [source, setSource] = useState(0)
  const [error, setError] = useState(""),
    [title, setTitle] = useState("Notestudio")
  const part = parts[index]
  const group = useMemo(
    () => (part?.group === undefined ? samples : parts.filter((t) => t.group === part.group)),
    [part, parts, samples],
  )
  const cursor = useRef(1)
  const transport = useRef<Transport>({ tempos: new Map() }).current
  useEffect(() => () => transport.player?.stop(), [transport])
  const plan = useMemo(
    () =>
      group.length
        ? tempoPlan(
            group.map((p) => p.sources[0].xml),
            group[0].group === undefined,
          )
        : { initial: 108, factors: [] },
    [group],
  )
  const [panel, setPanel] = useState(false)
  const [mix, setMix] = useState(false)
  const [muted, setMuted] = useState<string[]>([])
  const [reviews, setReviews] = useState<Record<string, string>>({})
  const [imports] = useState(() => new Map<Part, string>())
  const [room, setRoom] = useState(0.52)
  const [omitted, omit] = useState(new Set<string>())
  const [preview, setPreview] = useState(false)
  const [tuning, setTuning] = useState<Map<Part, number>>(new Map())
  const [voices, setVoices] = useState<Record<string, string>>({})
  const [levels, setLevels] = useState<Record<string, { level: number; pan: number }>>({})
  function load(items: Item[], showScore = false) {
    const names = new Set<string>()
    const expanded = items.flatMap((item) => {
      const xmls = splitParts(item.xml)
      return xmls.map((xml, i) => {
        const score = readScore(xml)
        let name = xmls.length === 1 ? item.name : score.name || "Stemme " + (i + 1)
        if (names.has(name)) name += " (" + (i + 1) + ")"
        names.add(name)
        const voice =
          xmls.length === 1 ? item.voice : data?.voices.find((v) => v.name === name && !v.score)?.id
        return {
          group: parts.length,
          approval: data?.versions.find((v) => v.voice === voice && v.approved)?.id ?? null,
          auto: item.shortened
            ? ["homr · forkortet innledende pause med " + item.shortened + " takter"]
            : ([] as string[]),
          parent: xmls.length === 1 ? item.parent : undefined,
          voice: voice || "extra:" + crypto.randomUUID(),
          scans: item.pages,
          image: item.pages?.length ? pageImage(item.pages[0]) : undefined,
          name,
          showScore,
          filename: showScore ? data?.title || "Partitur" : name,
          pitchInfo: metadata(
            xml,
            item.voice?.startsWith("extra:") ? score.name || name : name,
            data?.voices.find((v) => v.id === voice)?.shift,
          ),
          sources: [{ label: "MusicXML", xml }],
          sound: instrument(
            item.voice?.startsWith("extra:") ? score.name || name : name,
            score.name,
            !!score.unpitched,
            score.description ?? "",
          ),
          count: score.bars.length,
        }
      })
    })
    const inferred = shifts(expanded.map((p) => p.pitchInfo))
    expanded.forEach((p, i) => {
      if (p.pitchInfo.explicit === undefined && inferred[i]) {
        p.sources[0].xml = withShift(p.sources[0].xml, inferred[i])
        p.auto.push("stemming " + (inferred[i] > 0 ? "+" : "") + inferred[i] + " halvtoner")
      }
      if (
        data?.versions.some((v) => v.id === p.parent && ["homr", "hybrid"].includes(v.source)) &&
        /^(percussion|slagverk)( |$)/i.test(p.name)
      ) {
        const repair = percussionRepair(p.sources[0].xml)
        if (repair.fixed.length) {
          p.sources[0].xml = repair.xml
          p.auto.push("homr · helnote til firedel i takt " + repair.fixed.join(", "))
        }
      }
    })
    if (expanded.some((p) => p.count !== expanded[0].count))
      throw Error("Stemmer med ulikt antall takter må kontrolleres før de kan spilles sammen.")
    cursor.current = 1
    setPreview(false)
    setMix(showScore && expanded.length > 1)
    setPanel(false)
    setMuted([])
    setParts([...parts, ...expanded])
    setIndex(parts.length)
    setSource(0)
    setTitle(expanded[0].filename)
    setShelf(false)
    window.scrollTo(0, 0)
    setError("")
  }
  async function open(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ""
    if (!f) return
    try {
      if (f.size > 3000000) throw Error("Maksimal størrelse er 3 MB.")
      const xml = await f.text()
      load([{ name: f.name, voice: "extra:" + crypto.randomUUID(), xml }], splitParts(xml).length > 1)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      {data && (
        <nav className="ns-row" aria-label="Navigasjon i Notestudio">
          {shelf ? (
            <Link size="2" href={"/notesett/" + encodeURIComponent(data.id)}>
              ← Tilbake til notesettet
            </Link>
          ) : (
            <Button
              variant="ghost"
              onClick={() => {
                setShelf(true)
                void refresh().catch(() => setError("Kunne ikke hente arkivet."))
                window.scrollTo(0, 0)
              }}
            >
              ← Tilbake til Notestudio
            </Button>
          )}
          {part && shelf && (
            <Button
              variant="soft"
              onClick={() => {
                setShelf(false)
                window.scrollTo(0, 0)
              }}
            >
              Fortsett i spilleren
            </Button>
          )}
        </nav>
      )}
      {data && (
        <div hidden={!shelf}>
          <header className="studio-heading">
            <div>
              <span className="editorial-eyebrow">Notestudio</span>
              <StudioTitle
                data={data}
                saved={(value) => {
                  refreshId.current++
                  setData((current) => current && { ...current, title: value })
                }}
              />
            </div>
            <label className="studio-file">
              Åpne MusicXML
              <input className="studio-input" type="file" accept=".musicxml,.xml" onChange={open} />
            </label>
          </header>
          <Shelf data={data} refresh={refresh} open={load} />
        </div>
      )}
      {(part || !data) && (
        <>
          <div className="ns" hidden={!!data && shelf}>
            <div className="ns-title">
              <div>
                <div className="ns-cap">Notestudio</div>
                <h1>{part?.showScore && data ? data.title : part ? title : "MusicXML"}</h1>
              </div>
              <div className="ns-row">
                {part && (
                  <select
                    aria-label="Stemme"
                    value={index}
                    onChange={(e) => {
                      const i = +e.target.value
                      if (parts[i].group !== part.group) {
                        cursor.current = 1
                        setMix(false)
                        setMuted([])
                        setPreview(false)
                        setPanel(false)
                      }
                      setIndex(i)
                      setSource(parts[i].sources[source]?.label === part?.sources[source]?.label ? source : 0)
                      setTitle(parts[i].filename || parts[i].name)
                      setError("")
                    }}
                  >
                    {parts.map((p, i) => (
                      <option value={i} key={i}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
                <label className="ns-file">
                  Åpne MusicXML
                  <input type="file" accept=".musicxml,.xml" onChange={open} />
                </label>
              </div>
            </div>
            {error && <p role="alert">{error}</p>}
            {part ? (
              <Workspace
                library={data}
                refresh={refresh}
                key={index + "-" + source}
                part={part}
                cursor={cursor}
                source={source}
                choose={setSource}
                session={{
                  omitted,
                  omit,
                  replace: (updates) => {
                    setParts((old) => old.map((p) => updates.get(p) ?? p))
                    setTuning((old) => {
                      const next = new Map(old)
                      for (const p of updates.keys()) next.delete(p)
                      return next
                    })
                  },
                  transport,
                  plan,
                  room,
                  setRoom,
                  preview,
                  setPreview,
                  tuning,
                  setTuning,
                  voices,
                  setVoices,
                  levels,
                  setLevels,
                  panel,
                  setPanel,
                  mix,
                  setMix,
                  muted,
                  setMuted,
                  reviews,
                  setReviews,
                  imports,
                }}
                switchPart={(i) => {
                  setIndex(parts.indexOf(group[i]))
                  setSource(0)
                }}
                samples={group}
              />
            ) : (
              <p>Åpne en lokal .musicxml- eller .xml-fil. Filen behandles i fanen til du velger å lagre.</p>
            )}
          </div>
        </>
      )}
      {shelf && data && error && <p role="alert">{error}</p>}
    </>
  )
}
function Workspace({
  library,
  refresh,
  part,
  source,
  choose,
  samples,
  cursor,
  session,
  switchPart,
}: {
  library: Library | null
  refresh: () => Promise<void>
  switchPart: (i: number) => void
  session: {
    omitted: Set<string>
    omit: (v: Set<string>) => void
    replace: (updates: Map<Part, Part>) => void
    transport: Transport
    plan: ReturnType<typeof tempoPlan>
    room: number
    setRoom: (value: number) => void
    preview: boolean
    setPreview: (v: boolean) => void
    tuning: Map<Part, number>
    setTuning: (t: Map<Part, number>) => void
    levels: Record<string, { level: number; pan: number }>
    voices: Record<string, string>
    setVoices: (v: Record<string, string>) => void
    setLevels: (v: Record<string, { level: number; pan: number }>) => void
    panel: boolean
    setPanel: (v: boolean) => void
    mix: boolean
    setMix: (v: boolean) => void
    muted: string[]
    setMuted: (v: string[]) => void
    reviews: Record<string, string>
    setReviews: (v: Record<string, string>) => void
    imports: Map<Part, string>
  }
  cursor: { current: number }
  part: Part
  source: number
  choose: (i: number) => void
  samples: Part[]
}) {
  const { panel, setPanel, mix, setMix, muted, setMuted, reviews, setReviews, imports } = session
  const { transport, plan } = session
  const prefs = transport.group === part.group ? transport.settings : undefined
  const input = part.sources[source]
  const trial = input.experiment
  const [solo, setSolo] = useState("")
  const [xml, setXml] = useState(() => imports.get(part) || input.xml)
  const score = useMemo(() => readScore(xml), [xml])
  const [full, setFull] = useState(
    !!part.showScore && samples.length > 1 && part === samples[0] && transport.group !== part.group,
  )
  const [target, setTarget] = useState(part.voice || "")
  const [saving, setSaving] = useState(false)
  const [pdf, setPdf] = useState("")
  const [bank, setBank] = useState("Laster instrumenter …")
  const { levels, setLevels } = session
  const [fit, setFit] = useState(false)
  useEffect(() => {
    void warmBank()
      .then((ok) => setBank(ok ? "FluidR3" : "Syntetisk lyd"))
      .catch(() => setBank("Syntetisk lyd"))
  }, [])
  const [svg, setSvg] = useState(""),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("")
  const [bar, setBar] = useState(() => clamp(cursor.current, score.bars.length)),
    [selected, setSelected] = useState(""),
    [playing, setPlaying] = useState(!!transport.player)
  const [span, setSpan] = useState<Span | null>(null)
  const [systems, setSystems] = useState(true)
  const [image, setImage] = useState(part.image),
    [compare, setCompare] = useState(!!image),
    [zoom, setZoom] = useState(100)
  const [tempo, setTempo] = useState(() => transport.tempos.get(part.group) ?? plan.initial),
    [from, setFrom] = useState(Math.min(prefs?.from ?? 1, score.bars.length)),
    [to, setTo] = useState(Math.min(prefs?.to ?? score.bars.length, score.bars.length))
  const [loop, setLoop] = useState(prefs?.loop ?? false),
    [written, setWritten] = useState(prefs?.written ?? false),
    [repeats, setRepeats] = useState(prefs?.repeats ?? true),
    [ds, setDs] = useState(prefs?.ds ?? true)
  const minTempo = Math.min(40, plan.initial),
    maxTempo = Math.max(208, plan.initial)
  const soundKey = (p: Part) => JSON.stringify([p.group, p.name])
  const soundFor = (p: Part) => session.voices[soundKey(p)] ?? p.sound
  const changeSound = (p: Part, v: string) => session.setVoices({ ...session.voices, [soundKey(p)]: v })
  const sound = soundFor(part)
  const beforePause = useRef(new Map<string, Partial<Hit>>())
  const [undo, setUndo] = useState<string[]>([]),
    [redo, setRedo] = useState<string[]>([])
  const paper = useRef<HTMLDivElement>(null),
    scan = useRef<HTMLDivElement>(null),
    lastToken = useRef("")
  useEffect(() => {
    cursor.current = bar
  }, [cursor, bar])
  const n = score.bars.length,
    current = score.bars[bar - 1],
    hit = selected
      ? score.bars.find((b) => b.hits.some((h) => h.id === selected))?.hits.find((h) => h.id === selected)
      : undefined
  const marksHere = useMemo(() => hit && marksAt(score, hit), [score, hit])
  const { tuning, setTuning } = session
  const offset = tuning.get(part) ?? 0
  const track = {
    score,
    sound,
    manualSound: sound !== part.sound,
    transpose: part.transpose === undefined ? undefined : part.transpose + offset,
  }

  const pilot = samples.length > 1 && source === 0
  const arrangement = pilot && (part.group === undefined || (score.title === "Congratulations" && n === 62))
  const otherScores = useMemo(
    () =>
      pilot ? samples.map((p) => (p === part ? null : readScore(imports.get(p) || p.sources[0].xml))) : [],
    [part, samples, pilot],
  )
  const ensemble = useMemo(
    () =>
      pilot
        ? samples.map((p, i) => ({
            name: p.name,
            score: adjust(otherScores[i] ?? score, tuning.get(p) ?? 0),
            sound: soundFor(p),
            manualSound: soundFor(p) !== p.sound,
            transpose: p.transpose === undefined ? undefined : p.transpose + (tuning.get(p) ?? 0),
          }))
        : [],
    [samples, otherScores, score, pilot, session.voices, part, tuning],
  )
  // Use one roadmap for every instrument, even when the marked part is muted.
  const marks = useMemo(
    () =>
      score.bars.map((b, i) =>
        ensemble.length ? Object.assign({}, ...ensemble.map((t) => t.score.bars[i]?.signs)) : (b.signs ?? {}),
      ),
    [ensemble, score],
  )
  const hasRepeats = marks.some((m) => m.times)
  const hasJumps = arrangement || marks.some((m) => m.ds || m.dc)
  const order = useMemo(() => {
    const visits = sequence(marks, from, to, repeats, ds, arrangement)
    // Some homr system breaks insert an empty measure just before |:.
    // Keep printed numbers intact, and never drop a rest or another line's music.
    const audible = visits.filter(
      ({ bar }) =>
        !marks[bar]?.start ||
        score.bars[bar - 1].hits.length ||
        ensemble.some((line) => line.score.bars[bar - 1]?.hits.length),
    )
    return audible.length ? audible : visits
  }, [marks, from, to, repeats, ds, arrangement, score, ensemble])
  const homr = useMemo(() => {
    const raw = part.sources.find((s) => s.label.startsWith("homr"))
    return pilot && raw ? readScore(raw.xml) : undefined
  }, [part, pilot])
  const reviewId = (i: number) =>
    (part.group === undefined ? "" : "import." + part.group + ".") + key(part, 0) + "." + i
  const confirmed = (i: number) => pilot && reviews[reviewId(i)] === reviewKey(score.bars[i - 1])
  const results = useMemo(() => score.bars.map((b, i) => agreement(b, homr, i, n)), [score, homr, n])
  const suggestions = useMemo(() => previewKeys(ensemble), [ensemble])
  const { omitted, omit } = session
  const [result, report] = useState("")
  const proposals = useMemo(
    () =>
      suggestions.corrected.flatMap((l, i) =>
        l.score.bars.flatMap((b, j) =>
          b.hits.flatMap((h, k) =>
            h === ensemble[i].score.bars[j].hits[k] ? [] : [{ i, h, key: part.group + "-" + i + "-" + h.id }],
          ),
        ),
      ),
    [suggestions, ensemble],
  )
  const picked = proposals.filter((p) => !omitted.has(p.key))
  const audibleLines = useMemo(
    () =>
      session.preview
        ? suggestions.corrected.map((l, i) => ({
            ...l,
            score: {
              ...l.score,
              bars: l.score.bars.map((b, j) => ({
                ...b,
                hits: b.hits.map((h, k) =>
                  omitted.has(part.group + "-" + i + "-" + h.id) ? ensemble[i].score.bars[j].hits[k] : h,
                ),
              })),
            },
          }))
        : ensemble,
    [suggestions, session.preview, ensemble, omitted],
  )
  const activeParts = pilot ? samples : [part]
  const canStore = (p: Part) =>
    !!library?.admin &&
    !!p.parent &&
    !!library.voices.some((v) => v.id === p.voice && !v.score && pageSubset(v.pages, p.scans))
  async function approve(indices: number[], includeNotes: boolean) {
    if (!library || saving) return
    setSaving(true)
    report("")
    try {
      const items = indices.map((i) => {
        const p = activeParts[i]
        const base = pilot ? ensemble[i].score : score
        const changes = includeNotes ? picked.filter((c) => c.i === i).map((c) => c.h) : []
        const next = correctedXML(base.xml, tuning.get(p) ?? 0, changes)
        return { voice: p.voice, parent: p.parent, approved: p.approval, xml: next }
      })
      const response = await send(library.id, { action: "correct", items })
      const { ids } = await response.json()
      const replacements = new Map<Part, Part>()
      indices.forEach((i, j) => {
        const p = activeParts[i]
        const next = items[j].xml
        replacements.set(p, {
          ...p,
          parent: ids[j],
          approval: ids[j],
          auto: [],
          sources: [{ label: "MusicXML", xml: next }],
        })
        if (p === part) {
          setXml(next)
          setUndo([])
          setRedo([])
        }
      })
      session.replace(replacements)
      session.setPreview(false)
      report("Ny godkjent versjon lagret · " + indices.map((i) => activeParts[i].name).join(", "))
      await refresh()
    } catch (e) {
      report((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const pendingAuto = activeParts.flatMap((p, i) => (p.auto?.length && canStore(p) ? [i] : []))

  const conflicts = useMemo(
    () => clashes(audibleLines, session.preview ? undefined : suggestions),
    [audibleLines, session.preview, suggestions],
  )
  const conflict = conflicts.find((c) => c.bar === bar) ?? conflicts.find((c) => c.bar > bar) ?? conflicts[0]
  const uneven = useMemo(() => unequalBars(ensemble), [ensemble])
  const peerIssues = useMemo(() => parallelChecks(ensemble, part.name), [ensemble, part])
  const issues = useMemo(
    () =>
      score.bars.flatMap((b, i) =>
        b.issue || ((b.check || peerIssues[i]?.length || results[i] === false) && !confirmed(i + 1))
          ? [i + 1]
          : [],
      ),
    [score, results, reviews, peerIssues],
  )
  const playingLines = audibleLines.filter((t) => !muted.includes(t.name))
  function review() {
    const next = { ...reviews }
    if (confirmed(bar)) delete next[reviewId(bar)]
    else next[reviewId(bar)] = reviewKey(current)
    setReviews(next)
  }
  const row = part.rows ? part.rows.filter((b) => b <= bar).length - 1 : 0
  const percent = part.ys?.[row] ?? ((bar - 1) / n) * 100
  const ordered = useMemo(
    () =>
      part.group === undefined
        ? ensemble.slice().sort((a, b) => instrumentOrder(a.name) - instrumentOrder(b.name))
        : ensemble,
    [ensemble, part],
  )
  const combined = useMemo(() => (full ? joinParts(ordered) : ""), [full, ordered])
  const partIndex = ordered.findIndex((t) => t.name === part.name)

  async function save(items: Item[]) {
    if (!library || saving) return
    setSaving(true)
    try {
      await send(
        library.id,
        library.admin ? { action: "save", items } : { action: "suggest", parent: part.parent, xml },
      )
      setSaved(!library.admin ? "Forslag lagret" : items.length > 1 ? "Stemmer lagret" : "Ny versjon lagret")
      await refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  async function exportPdf() {
    setPdf("Lager PDF …")
    try {
      await savePdf(
        svg,
        score.title || part.filename || part.name,
        full ? "Partitur · " + ensemble.length + " stemmer" : part.name,
        (i, n) => setPdf("PDF " + i + " / " + n),
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPdf("")
    }
  }
  const markup = useMemo(() => ({ __html: svg }), [svg])
  function stop() {
    transport.player?.stop()
    transport.player = undefined
    lastToken.current = ""
    setPlaying(false)
    paper.current?.querySelectorAll(".ns-now").forEach((e) => e.classList.remove("ns-now"))
  }

  useEffect(() => {
    let gone = false
    lastToken.current = ""
    setSvg("")
    engrave(combined ? { xml: combined } : score, full, systems)
      .then((s) => {
        if (!gone) {
          lastToken.current = ""
          setSvg(s)
          setError("")
        }
      })
      .catch((e) => {
        if (!gone) setError(e.message)
      })
    return () => {
      gone = true
    }
  }, [score, combined, full, systems])
  useEffect(() => {
    imports.set(part, xml)
    setSaved(xml === input.xml ? "" : "Endringer bare i fanen")
  }, [xml, part, source, input, samples.length])
  useEffect(() => {
    const root = paper.current
    if (!root) return
    root
      .querySelectorAll(".ns-active,.ns-selected")
      .forEach((e) => e.classList.remove("ns-active", "ns-selected"))
    const measure =
      root.querySelector((full ? "#s1-bar" : "#bar") + bar) ??
      root.querySelectorAll(".measure:not(.bounding-box)")[bar - 1]
    measure?.classList.add("ns-active")
    if (selected) root.querySelector("#" + selected)?.classList.add("ns-selected")
    if (measure) {
      const box = measure.getBoundingClientRect(),
        view = root.getBoundingClientRect()
      if (full) {
        const staff = measure.querySelectorAll(".staff:not(.bounding-box)")[partIndex]
        const rect = staff?.getBoundingClientRect() ?? box
        if (rect.bottom > view.bottom || rect.top < view.top)
          root.scrollTop += rect.top - view.top - view.height * 0.4
      } else if (box.bottom > view.bottom - 15 || box.top < view.top + 5)
        root.scrollTop += box.top - view.top - 60
      if (box.right > view.right || box.left < view.left) root.scrollLeft += box.left - view.left - 30
    }
  }, [svg, bar, selected, zoom, compare, full, partIndex, fit])
  useEffect(() => {
    const el = scan.current
    if (el && compare && image) el.scrollTop = (el.scrollHeight * percent) / 100 - el.clientHeight * 0.4
  }, [row, percent, compare, image, zoom])
  useEffect(
    () => () => {
      if (image !== part.image && image?.startsWith("blob:")) URL.revokeObjectURL(image)
    },
    [image],
  )
  const splitDrums = useMemo(() => {
    const voices = new Set(score.bars.flatMap((b) => b.hits.filter((h) => h.drum).map((h) => h.voice)))
    return voices.size === 2 && voices.has("1") && voices.has("2")
  }, [score])
  useLayoutEffect(() => {
    const newPiece = transport.group !== part.group
    transport.group = part.group
    transport.settings = { from, to, loop, written, ds, repeats }
    transport.tempos.set(part.group, tempo)
    const listening = soloVoice(score, splitDrums && !(mix && pilot) ? solo : "")
    const tracks: Track[] =
      mix && pilot
        ? playingLines.map((t) => ({ ...t, ...(levels[t.name] ?? seat(t.name, t.sound)) }))
        : [{ ...track, score: adjust(listening, offset) }]
    transport.plan = {
      tracks,
      from,
      to,
      bpm: tempo,
      room: session.room,
      factors: plan.factors,
      loop,
      order,
      written: written && !(mix && pilot),
      progress: (i, beat) => {
        if (!listening.bars[i - 1]) return
        const hits = listening.bars[i - 1].hits.filter((h) => h.beat <= beat && h.beat + h.duration > beat)
        const token = i + "." + (full ? Math.floor(beat * 8) : hits.map((h) => h.id).join())
        if (token === lastToken.current) return
        lastToken.current = token
        setBar(i)
        paper.current?.querySelectorAll(".ns-now").forEach((e) => e.classList.remove("ns-now"))
        if (full) {
          ordered.forEach((line, idx) => {
            if (mix ? muted.includes(line.name) : idx !== partIndex) return
            for (const h of line.score.bars[i - 1]?.hits ?? [])
              if (h.beat <= beat && beat < h.beat + h.duration)
                paper.current?.querySelector("#s" + (idx + 1) + "-" + h.id)?.classList.add("ns-now")
          })
        } else for (const h of hits) paper.current?.querySelector("#" + h.id)?.classList.add("ns-now")
      },
      done: () => {
        stop()
        setBar(from)
      },
    }
    if (newPiece) {
      transport.resume = undefined
      transport.player?.seek(1)
    }
  })
  function start() {
    setError("")
    setSpan(null)
    setSelected("")
    setPlaying(true)
    transport.player = play(transport, bar < from || bar > to ? from : bar)
  }
  function go(i: number) {
    const target = clamp(i, n)
    setBar(target)
    setSpan(null)
    setSelected("")
    transport.resume = undefined
    transport.player?.seek(target)
  }
  function update(next: string) {
    setSpan(null)
    setUndo([...undo.slice(-39), xml])
    setRedo([])
    setXml(next)
  }
  function edit(patch: Partial<Hit>) {
    if (!hit) return
    try {
      if (patch.rest === true) {
        const { step, octave, alter, accent, staccato } = hit
        beforePause.current.set(hit.id, { step, octave, alter, accent, staccato })
      } else if (patch.rest === false) {
        patch = { ...beforePause.current.get(hit.id), ...patch }
      }
      const next = changeNote(score, hit, patch)
      update(next)
      if (!playing) audition(track, { ...hit, ...patch, shift: hit.shift + offset }, written)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function mark(kind: Mark, value: string) {
    if (!hit) return
    try {
      update(editMark(score, hit, kind, value))
      if (kind === "system") setSystems(true)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function select(h: Hit) {
    if (span && hit) {
      try {
        update(editSpan(score, hit, h, span))
        setSpan(null)
      } catch (e) {
        setError((e as Error).message)
        return
      }
    }
    if (!playing) setBar(h.bar)
    setSelected(h.id)
    if (!playing) audition(track, { ...h, shift: h.shift + offset }, written)
  }
  function click(e: React.MouseEvent) {
    const target = e.target as Element
    const measure = target.closest(".measure:not(.bounding-box)")
    if (!measure) return
    const i = Number(measure.id.split("bar").pop())
    if (full) {
      if (i) go(i)
      return
    }
    const b = score.bars[i - 1]
    if (!b) return
    const id = target.closest(":is(.note,.rest,.mRest):not(.bounding-box)")?.id
    const found = b.hits.find((h) => h.id === id)
    if (found) select(found)
    else go(i)
  }
  return (
    <>
      <div className="ns-transport">
        <div className="ns-row">
          <button className="ns-play" onClick={() => (playing ? stop() : start())}>
            {playing ? "Ⅱ  Pause" : "▶︎  Spill av"}
          </button>
          {splitDrums && !(mix && pilot) && (
            <select
              aria-label="Lytt til slagverk"
              value={solo}
              onChange={(e) => {
                setSolo(e.target.value)
              }}
            >
              <option value="">Begge trommer</option>
              <option value="1">Kun øvre</option>
              <option value="2">Kun nedre</option>
            </select>
          )}
          <button
            aria-label="Stopp"
            onClick={() => {
              stop()
              go(from)
            }}
          >
            ■
          </button>
          <label>
            Takt{" "}
            <select aria-label="Takt" value={bar} onChange={(e) => go(+e.target.value)}>
              {score.bars.map((b, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                  {b.check || b.issue ? " ?" : ""}
                </option>
              ))}
            </select>{" "}
            / {n}
          </label>
          <div className="ns-tempo" role="group" aria-label="Tempokontroll">
            <button
              aria-label="Senk tempo"
              disabled={tempo <= minTempo}
              onClick={() => setTempo((t) => t - 1)}
            >
              −
            </button>
            <button
              className="ns-bpm"
              aria-label={"Tilbakestill tempo til " + plan.initial}
              title={"Tilbakestill til " + plan.initial + " BPM"}
              onClick={() => setTempo(plan.initial)}
            >
              {tempo} BPM
            </button>
            <button aria-label="Øk tempo" disabled={tempo >= maxTempo} onClick={() => setTempo((t) => t + 1)}>
              +
            </button>
            <input
              aria-label="Tempo"
              aria-valuetext={tempo + " BPM"}
              type="range"
              min={minTempo}
              max={maxTempo}
              step={1}
              value={tempo}
              onChange={(e) => setTempo(Number(e.target.value))}
            />
            {plan.factors[bar - 1] && plan.factors[bar - 1] !== 1 && (
              <small>Nå {Math.round(tempo * plan.factors[bar - 1])}</small>
            )}
          </div>
        </div>
        <div className="ns-row">
          <label>
            Fra{" "}
            <input
              type="number"
              min="1"
              max={to}
              value={from}
              onChange={(e) => {
                const i = clamp(+e.target.value, n)
                if (i > to) setTo(i)
                setFrom(i)
                if (!playing || bar < i) setBar(i)
              }}
            />
          </label>
          <label>
            til{" "}
            <input
              type="number"
              min={from}
              max={n}
              value={to}
              onChange={(e) => {
                const end = clamp(+e.target.value, n)
                setTo(end)
                if (end < from) setFrom(end)
                if (end < bar) setBar(Math.min(from, end))
              }}
            />
          </label>
          <button
            aria-pressed={loop}
            onClick={() => {
              setLoop(!loop)
            }}
          >
            ↻ Sløyfe
          </button>
          <button
            disabled={!hasRepeats}
            title={hasRepeats ? "Følg repetisjonstegn i notene" : "Ingen repetisjonstegn funnet"}
            aria-pressed={hasRepeats && repeats}
            onClick={() => setRepeats(!repeats)}
          >
            Repetisjoner
          </button>
          <button
            disabled={!hasJumps}
            title={hasJumps ? "Følg D.S., D.C., Fine og Coda" : "Ingen D.S. eller D.C. funnet"}
            aria-pressed={hasJumps && ds}
            onClick={() => setDs(!ds)}
          >
            D.S. / Coda
          </button>
          {pilot && (
            <button
              aria-pressed={mix}
              onClick={() => {
                setMix(!mix)
              }}
            >
              Samspill · {playingLines.length}
            </button>
          )}
        </div>
      </div>
      {pilot && (
        <div className="ns-row ns-review">
          <button
            aria-pressed={full}
            onClick={() => {
              setSpan(null)
              setSelected("")
              setFull(!full)
              setZoom(100)
              setFit(false)
              if (!full) setMix(true)
            }}
          >
            {full ? "Tilbake til stemme" : "Vis partitur"}
          </button>
          <button aria-expanded={panel} aria-pressed={panel} onClick={() => setPanel(!panel)}>
            Mikser og kontroll {panel ? "▴" : "▾"}
          </button>
          <span>
            Takt {bar} ·{" "}
            {confirmed(bar)
              ? "Kontrollert"
              : results[bar - 1] === null
                ? "Sjekk manuelt"
                : results[bar - 1]
                  ? "Samsvar med homr"
                  : "Avvik fra homr"}
          </span>
          {!!peerIssues[bar - 1]?.length && (
            <strong className="ns-cross">Avvik fra parallellstemme · {peerIssues[bar - 1].join(", ")}</strong>
          )}
          <button aria-pressed={confirmed(bar)} disabled={current.issue} onClick={review}>
            {confirmed(bar) ? "Fjern godkjenning" : "Godkjenn takt"}
          </button>
          <span className="ns-grow" />
          <button onClick={() => download(joinParts(ordered), part.filename || "partitur")}>
            ↓ Partitur · {ensemble.length} stemmer
          </button>
        </div>
      )}
      {result && (
        <div role="status" className="ns-row ns-review">
          {result}
        </div>
      )}
      {activeParts.some((p) => p.auto?.length) && (
        <div className="ns-row ns-review">
          <details>
            <summary>
              Automatiske justeringer · {activeParts.filter((p) => p.auto?.length).length}{" "}
              {activeParts.filter((p) => p.auto?.length).length === 1 ? "stemme" : "stemmer"}
            </summary>
            {activeParts.map((p) =>
              p.auto?.length ? (
                <p key={p.name}>
                  {p.name} · {p.auto.join(", ")}
                </p>
              ) : null,
            )}
          </details>
          {pendingAuto.length > 0 && (
            <span>
              Lagrer nye godkjente versjoner med stemming og åpne endringer. Foreslåtte fortegn godkjennes
              separat.
            </span>
          )}
          {pendingAuto.length > 0 && (
            <button disabled={saving} onClick={() => approve(pendingAuto, false)}>
              Lagre justeringer på {pendingAuto.length} {pendingAuto.length === 1 ? "stemme" : "stemmer"}
            </button>
          )}
        </div>
      )}
      {pilot && suggestions.count > 0 && (panel || full) && (
        <div className="ns-row ns-review">
          <button
            aria-pressed={session.preview}
            onClick={() => {
              setMix(true)
              session.setPreview(!session.preview)
            }}
          >
            {session.preview ? "Hør originalen" : "Prøv foreslåtte fortegn"} ({suggestions.count})
          </button>
          <span>Lytt i samspill. Forslagene følger tonearten og minst én annen stemme.</span>
          <details style={{ width: "100%" }}>
            <summary>Gjennomgå enkeltvis · {picked.length} valgt</summary>
            {proposals.map(({ i, h, key }) => (
              <div className="ns-row" key={key}>
                <label>
                  <input
                    type="checkbox"
                    checked={!omitted.has(key)}
                    disabled={saving}
                    onChange={() => {
                      const next = new Set(omitted)
                      if (!next.delete(key)) next.add(key)
                      omit(next)
                    }}
                  />
                  {samples[i].name} · takt {h.bar}, slag {Number((h.beat + 1).toFixed(2))} · {h.step}
                  {h.octave} → {h.step}
                  {h.alter === -1 ? "♭" : "♯"}
                  {h.octave}
                </label>
                <button onClick={() => go(h.bar)}>Gå til takt {h.bar}</button>
              </div>
            ))}
          </details>
          {library?.admin && picked.length > 0 && (
            <>
              <span>
                Godkjenning lagrer nye standardversjoner med valgte fortegn, stemming og åpne endringer på de
                berørte stemmene.
              </span>
              {picked.every((c) => canStore(samples[c.i])) ? (
                <button
                  className="ns-play"
                  disabled={saving}
                  onClick={() => approve([...new Set(picked.map((c) => c.i))], true)}
                >
                  {saving
                    ? "Lagrer …"
                    : picked.length === proposals.length
                      ? "Godkjenn alle og lagre"
                      : "Godkjenn valgte og lagre"}{" "}
                  ({picked.length})
                </button>
              ) : (
                <span>Åpne lagrede stemmer med gjeldende arkvalg for å godkjenne.</span>
              )}
            </>
          )}
        </div>
      )}
      {pilot && conflict && (panel || full) && (
        <div className="ns-row ns-review">
          <span>
            Sjekk tonehøyden i {conflicts.length} {conflicts.length === 1 ? "takt" : "takter"}. Takt{" "}
            {conflict.bar} · {conflict.names.join(", ")}
          </span>
          <button
            onClick={() =>
              go(
                bar === conflict.bar
                  ? (conflicts.find((c) => c.bar > bar) ?? conflicts[0]).bar
                  : conflict.bar,
              )
            }
          >
            {bar === conflict.bar && conflicts.length > 1
              ? "Neste takt å sjekke"
              : "Gå til takt " + conflict.bar}
          </button>
        </div>
      )}
      {full && uneven.length > 0 && (
        <div className="ns-row ns-review">
          <span>
            Stemmene har ulik taktlengde i {uneven.length === 1 ? "én takt" : `${uneven.length} takter`}.
          </span>
          {uneven.length <= 3 ? (
            uneven.map((i) => (
              <button key={i} aria-current={bar === i ? "location" : undefined} onClick={() => go(i)}>
                Takt {i}
              </button>
            ))
          ) : (
            <button onClick={() => go(uneven.find((i) => i > bar) ?? uneven[0])}>Gå til neste avvik</button>
          )}
        </div>
      )}
      {pilot && panel && (
        <section className="ns-mixer">
          <div className="ns-row">
            <strong>Klingende toner · takt {bar}</strong>
            <label>
              Romklang{" "}
              <input
                type="range"
                aria-label="Romklang"
                min="0"
                max="1"
                step=".01"
                value={session.room}
                onChange={(e) => session.setRoom(+e.target.value)}
              />
              {Math.round(session.room * 100)} %
            </label>
            <button
              onClick={() => {
                session.setPreview(false)
                setTuning(new Map())
                session.setVoices({})
                setLevels({})
                session.setRoom(0.52)
              }}
            >
              Tilbakestill lyd
            </button>
            <span className="ns-grow" />
            <button
              onClick={() => {
                setMix(true)
                setMuted([])
              }}
            >
              Velg alle
            </button>
            <button
              onClick={() => {
                setMix(true)
                setMuted(samples.filter((t) => t !== part).map((t) => t.name))
              }}
            >
              Solo
            </button>
            <button
              onClick={() => {
                setFrom(bar)
                setTo(bar)
                setLoop(true)
              }}
            >
              Gjenta takt {bar}
            </button>
            <button
              onClick={() => {
                setFrom(1)
                setTo(n)
                setLoop(false)
              }}
            >
              Hele stykket
            </button>
          </div>
          <p>
            Klangvalget gjelder i denne fanen. Effektslagverk bruker plasseringen i notesystemet når
            instrumentnavn mangler. Tonehøyde i halvtoner fra skrevet til klingende tone. Justeringer gjelder
            i denne fanen til du lagrer en ny godkjent versjon.
          </p>
          <div className="ns-grid">
            {audibleLines.map((t, i) => {
              const b = t.score.bars[bar - 1]
              const on = !muted.includes(t.name)
              const base = samples[i].transpose ?? (otherScores[i] ?? score).bars[0]?.hits[0]?.shift ?? 0
              const delta = tuning.get(samples[i]) ?? 0
              const settings = levels[t.name] ?? seat(t.name, t.sound)
              return (
                <div key={t.name} className={part === samples[i] ? "ns-here" : ""}>
                  <input
                    type="checkbox"
                    aria-label={"Spill " + t.name}
                    checked={on}
                    onChange={() => {
                      setMix(true)
                      setMuted(on ? [...muted, t.name] : muted.filter((s) => s !== t.name))
                    }}
                  />
                  <button
                    onClick={() => {
                      switchPart(i)
                    }}
                  >
                    {t.name}
                  </button>
                  <select
                    className="ns-timbre"
                    aria-label={"Klang for " + t.name}
                    value={t.sound}
                    onChange={(e) => changeSound(samples[i], e.target.value)}
                  >
                    {sounds.map((v) => (
                      <option key={v} value={v}>
                        {v}
                        {v === samples[i].sound ? " (auto)" : ""}
                      </option>
                    ))}
                  </select>
                  <label title="Volum">
                    V
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.05}
                      aria-label={"Volum " + t.name}
                      value={settings.level}
                      onChange={(e) => {
                        setLevels({ ...levels, [t.name]: { ...settings, level: +e.target.value } })
                      }}
                    />
                  </label>
                  <label title="Panorering">
                    P
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      aria-label={"Panorering " + t.name}
                      value={settings.pan}
                      onChange={(e) => {
                        setLevels({ ...levels, [t.name]: { ...settings, pan: +e.target.value } })
                      }}
                    />
                  </label>
                  {!unpitched(t) && (
                    <label className="ns-pitch">
                      Tone
                      <select
                        aria-label={"Tonehøyde " + t.name}
                        value={delta}
                        onChange={(e) => setTuning(new Map(tuning).set(samples[i], Number(e.target.value)))}
                      >
                        {Array.from({ length: 73 }, (_, i) => i - 36).map((v) => (
                          <option key={v} value={v - base}>
                            {v > 0 ? "+" : ""}
                            {v}
                            {v === base ? " (auto)" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {canStore(samples[i]) &&
                    (delta !== 0 || samples[i].auto?.some((v) => v.startsWith("stemming"))) && (
                      <button
                        className="ns-store-tuning"
                        aria-label={"Lagre stemming på " + t.name}
                        disabled={saving}
                        onClick={() => approve([i], false)}
                      >
                        Lagre stemming
                      </button>
                    )}
                  <span>{b ? sounding(b, t.transpose) : "Mangler"}</span>
                  <small>
                    {!b || b.beats !== current.beats || b.issue
                      ? "Sjekk slag"
                      : samples[i] === part
                        ? "Valgt"
                        : compareLine(
                            audibleLines[samples.indexOf(part)].score.bars[bar - 1],
                            b,
                            track.transpose,
                            t.transpose,
                          )}
                  </small>
                </div>
              )
            })}
          </div>
          <p>
            ¹ Samme rytme og toner på tvers av oktaver. Velg en stemme for å se den i samme takt.
            Avkryssingene styrer samspill med klingende toner.
          </p>
          <p>
            {results[bar - 1] === null
              ? "Ingen sikker homr-sammenligning. Kontroller manuelt."
              : results.filter(Boolean).length +
                " av " +
                n +
                " takter samsvarer med homr i tonehøyde, pauser og varighet."}{" "}
            {score.bars.filter((_, i) => confirmed(i + 1)).length} takter godkjent lokalt.
          </p>
          <div className="ns-bars">
            {score.bars.map((b, i) => (
              <button
                key={i}
                aria-label={"Gå til takt " + (i + 1)}
                aria-pressed={bar === i + 1}
                className={confirmed(i + 1) ? "ns-good" : issues.includes(i + 1) ? "ns-warning" : ""}
                onClick={() => go(i + 1)}
              >
                {i + 1}
              </button>
            ))}
          </div>
        </section>
      )}
      {part.sources.some((s) => s.benchmark) && (
        <details className="ns-models" key={part.name} open={!!input.benchmark}>
          <summary>Sammenlign AI-modeller · {part.name}</summary>
          <table>
            <thead>
              <tr>
                <th>Åpne utkast</th>
                <th>Takter funnet</th>
                <th>Samme taktnr.</th>
                <th>I rekkefølge</th>
                <th>Merket usikre</th>
                <th>Feil taktlengde</th>
              </tr>
            </thead>
            <tbody>
              {part.sources.map(
                ({ benchmark: b, label }, i) =>
                  b && (
                    <tr key={label}>
                      <td>
                        <button aria-pressed={source === i} onClick={() => choose(i)}>
                          {label.replace("OpenAI ", "")}
                        </button>
                      </td>
                      <td>{b.count}</td>
                      <td>
                        {b.position} / {b.total}
                      </td>
                      <td>
                        {b.aligned} / {b.total}
                      </td>
                      <td>{b.uncertain}</td>
                      <td>{b.bad ?? "–"}</td>
                    </tr>
                  ),
              )}
            </tbody>
          </table>
          {part.unavailableModels?.map((label) => (
            <p key={label}>{label} ga ingen spillbar avskrift.</p>
          ))}
          <p>
            Før redigering, sammenlignet med direkte avskrift. «I rekkefølge» tillater forskjøvne taktnumre.
            Vi sammenligner toner, pauser og varighet eller tidspunkt og tromme for slagverk. Usikkerhet er
            modellens egen vurdering eller uenighet mellom lesingene. Transponering og toneartsskiftet ved
            takt 39 i utkast med 62 takter er hentet fra avskriften. Dynamikk og artikulasjon er ikke vurdert.
          </p>
          {part.sources.some((s) => s.experiment) && (
            <p>
              Sol bruker kjente linjeskift og tonearter i linjetesten. «Kombinert» velger flertallet fra
              helsiden og to linjelesinger når taktlengden stemmer. «Forsiktig» beholder også helsiden ved
              usikkerhet hvis rytmen går opp.
            </p>
          )}
          <button onClick={() => choose(0)}>Vis direkte avskrift</button>
        </details>
      )}
      <div className="ns-options ns-row">
        {!full && /new-(?:system|page)="yes"/.test(score.xml) && (
          <label>
            <input type="checkbox" checked={systems} onChange={(e) => setSystems(e.target.checked)} /> Følg
            linjeskift i noten
          </label>
        )}
        {part.sources.length > 1 && (
          <select aria-label="Lesemetode" value={source} onChange={(e) => choose(+e.target.value)}>
            {part.sources.map((s, i) => (
              <option key={i} value={i}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Klang"
          value={sound}
          onChange={(e) => {
            changeSound(part, e.target.value)
          }}
        >
          {sounds.map((s) => (
            <option key={s} value={s}>
              {s}
              {s === part.sound ? " (auto)" : ""}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            disabled={mix && pilot}
            checked={written && !(mix && pilot)}
            onChange={() => {
              setWritten(!written)
            }}
          />
          Skrevet tonehøyde
        </label>
        <span className="ns-grow" />
        {full ? null : image ? (
          <button aria-pressed={compare} onClick={() => setCompare(!compare)}>
            Vis original
          </button>
        ) : (
          <label className="ns-file">
            Legg til bilde
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) {
                  setImage(URL.createObjectURL(f))
                  setCompare(true)
                }
              }}
            />
          </label>
        )}
        {full && (
          <button aria-pressed={fit} onClick={() => setFit(!fit)}>
            Hele siden
          </button>
        )}
        <button
          aria-label="Zoom ut"
          disabled={zoom <= 75}
          onClick={() => {
            setFit(false)
            setZoom(zoom - 25)
          }}
        >
          −
        </button>
        {zoom} %
        <button
          aria-label="Zoom inn"
          disabled={zoom >= 300}
          onClick={() => {
            setFit(false)
            setZoom(zoom + 25)
          }}
        >
          +
        </button>
        <button disabled={!svg || !!pdf} onClick={exportPdf}>
          {pdf || "↓ PDF"}
        </button>
        {library && !library.admin && part.parent && part.voice !== "score" && !full && (
          <>
            <button disabled={saving || xml === input.xml} onClick={() => save([])}>
              Foreslå rettelse
            </button>
            <span role="status">{saved}</span>
          </>
        )}
        {library?.admin && (
          <>
            {!full && (
              <select aria-label="Lagre på stemme" value={target} onChange={(e) => setTarget(e.target.value)}>
                {!library.voices.some((v) => v.id === part.voice) && (
                  <option value={part.voice}>Egen stemme · {part.name}</option>
                )}
                {library.voices
                  .filter((v) => !v.score)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
            )}
            <button
              disabled={saving}
              className="ns-play"
              onClick={() =>
                save([
                  full
                    ? { name: "Partitur", voice: "score", xml: combined }
                    : { name: part.name, voice: target, xml },
                ])
              }
            >
              {full ? "Lagre partitur" : "Lagre ny versjon"}
            </button>
            {full && (
              <button
                disabled={saving}
                onClick={() =>
                  save(
                    ordered.map((line, i) => ({
                      voice: samples[i].voice!,
                      name: line.name,
                      xml: line.score.xml,
                    })),
                  )
                }
              >
                Lagre separate stemmer
              </button>
            )}
            <span role="status">{saved}</span>
          </>
        )}
        {part.scans && part.scans.length > 1 && !full && (
          <select aria-label="Skannet side" onChange={(e) => setImage(pageImage(e.target.value))}>
            {part.scans.map((id, i) => (
              <option key={id} value={id}>
                Side {i + 1}
              </option>
            ))}
          </select>
        )}
        {!full && <button onClick={() => download(xml, part.name + "-" + input.label)}>↓ MusicXML</button>}
      </div>
      {trial && (
        <section className="ns-trial" aria-label="Taktkontroll">
          <div className="ns-row">
            <strong>
              {input.label.replace("OpenAI ", "")} · takt {bar}
            </strong>
            <span>{trial.diff.length} avvik på samme taktnummer før redigering</span>
            {trial.baseline && trial.changed.length > 0 && (
              <button onClick={() => go(trial.changed.find((i) => i > bar) ?? trial.changed[0])}>
                Neste endring ({trial.changed.length})
              </button>
            )}
            {trial.diff.length > 0 && (
              <button onClick={() => go(trial.diff.find((i) => i > bar) ?? trial.diff[0])}>
                Neste avvik
              </button>
            )}
          </div>
          {trial.mode === "arrange" && (
            <p>
              {splitDrums
                ? "Delt slagverk er sammenlignet med to helsidelesinger og rytmene i blåserstemmene."
                : "Kornett og klarinett i Ess er brukt til å foreslå rettelser. De var også grunnlag for takt 44 i avskriften. Kontroller alle endringer mot skanningen."}
            </p>
          )}
          <div className="ns-bars">
            {score.bars.map((_, i) => (
              <button
                key={i}
                aria-label={"Kontroller takt " + (i + 1)}
                aria-pressed={bar === i + 1}
                className={trial.diff.includes(i + 1) ? "ns-warning" : ""}
                onClick={() => go(i + 1)}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <div>
            {trial.diff.includes(bar) ? "Avviker fra avskriften. " : "Samsvar med avskriften. "}
            {trial.changed.includes(bar) ? "Endret fra " + (trial.baseline ?? "helsiden") + ". " : ""}
            {trial.reasons?.[bar] && <strong>{trial.reasons[bar]} </strong>}
            {trial.peers[bar - 1]?.length
              ? "Samme innsatser i originalutkastet som " + trial.peers[bar - 1].join(", ") + "."
              : "Ingen sammenfallende innsatser i andre stemmer."}
          </div>
          {input.benchmark?.count !== input.benchmark?.total && (
            <div>Ulikt taktantall kan forskyve sammenligningen.</div>
          )}
        </section>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="ns-edit ns-row">
        {full ? (
          <span>Partitur · Velg en takt for å starte der. Bytt til stemme for å redigere.</span>
        ) : hit ? (
          span ? (
            <>
              <span role="status">
                {spans[span]} fra takt {hit.bar} · Velg sluttnoten for å legge til eller fjerne.
              </span>
              <button
                onClick={() => {
                  setSpan(null)
                  setError("")
                }}
              >
                Avbryt
              </button>
            </>
          ) : (
            <>
              <Editor hit={hit} edit={edit} drums={score.bars.some((b) => b.hits.some((h) => h.drum))} />
              {marksHere && (
                <details className="ns-expression">
                  <summary>Buer, dynamikk og takt</summary>
                  <div className="ns-row">
                    {!hit.rest && !hit.grace && (
                      <>
                        {(Object.keys(spans) as Span[]).map((k) => (
                          <button key={k} disabled={hit.drum && k === "tie"} onClick={() => setSpan(k)}>
                            {spans[k]}
                          </button>
                        ))}
                        <label>
                          Dynamikk{" "}
                          <select value={marksHere.dynamic} onChange={(e) => mark("dynamic", e.target.value)}>
                            <option value="">Ingen ny</option>
                            {dynamics.map((d) => (
                              <option key={d}>{d}</option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}
                    <label>
                      Øvingsmerke{" "}
                      <input
                        key={hit.id + "-" + marksHere.rehearsal}
                        type="text"
                        maxLength={16}
                        size={5}
                        placeholder={String(hit.bar)}
                        defaultValue={marksHere.rehearsal}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur()
                        }}
                        onBlur={(e) => {
                          const label = e.target.value.trim()
                          if (label !== marksHere.rehearsal) mark("rehearsal", label)
                        }}
                      />
                    </label>
                    <button
                      aria-pressed={marksHere.system}
                      disabled={hit.bar === 1}
                      onClick={() => mark("system", marksHere.system ? "" : "yes")}
                    >
                      Ny linje før takten
                    </button>
                  </div>
                </details>
              )}
            </>
          )
        ) : (
          <span>Velg en note eller pause i avskriften for å redigere.</span>
        )}
        <span className="ns-grow" />
        <button
          disabled={!undo.length || !!span}
          onClick={() => {
            setRedo([xml, ...redo])
            setXml(undo.at(-1)!)
            setUndo(undo.slice(0, -1))
          }}
        >
          ↶ Angre
        </button>
        <button
          disabled={!redo.length || !!span}
          onClick={() => {
            setUndo([...undo, xml])
            setXml(redo[0])
            setRedo(redo.slice(1))
          }}
        >
          ↷ Gjenta
        </button>
        <button
          disabled={xml === input.xml}
          onClick={() => {
            update(input.xml)
            if (!playing) go(1)
          }}
        >
          Nullstill
        </button>
      </div>
      <div className="ns-sheets">
        {!full && compare && image && (
          <div>
            <div className="ns-label">
              Original {part.rows && " · linje " + (row + 1)}
              <span>Skanning</span>
            </div>
            <div className="ns-pane" ref={scan}>
              <div className="ns-scan" style={{ width: zoom + "%" }}>
                <img src={image} alt={"Original av " + part.name} />
                {part.ys && <div className="ns-line" style={{ top: percent + "%" }} />}
              </div>
            </div>
          </div>
        )}
        <div>
          <div className="ns-label">
            {full ? "Partitur" : input.label} · takt {bar} · {bank}
            <span>Kontroller mot skanningen</span>
          </div>
          <div className="ns-pane" ref={paper}>
            {svg ? (
              <div
                className={full ? "ns-paper ns-full" + (fit ? " ns-fit" : "") : "ns-paper"}
                style={{ width: zoom + "%" }}
                onClick={click}
                dangerouslySetInnerHTML={markup}
              />
            ) : (
              <p>Setter noter …</p>
            )}
          </div>
        </div>
      </div>
      <div className="ns-status ns-row">
        {issues.length > 0 && (
          <button onClick={() => go(issues.find((i) => i > bar) || issues[0])}>
            Neste kontrollpunkt · {issues.length}
          </button>
        )}
        <span>
          {current?.issue
            ? "Sjekk antall slag i takt " + bar + ". "
            : current?.check
              ? "Usikker avskrift. "
              : ""}
          {input.summary}
        </span>
      </div>
      <details>
        <summary>Om avspilling og lagring</summary>
        <p>
          Blåserne og piano bruker utdrag av FluidR3 GM av Frank Wen fra{" "}
          <a href="https://github.com/gleitz/midi-js-soundfonts" target="_blank" rel="noreferrer">
            MIDI.js Soundfonts
          </a>{" "}
          (<a href="https://creativecommons.org/licenses/by/3.0/us/">CC BY 3.0</a>), med tilpasset tonehøyde
          og volum.{" "}
          <a href="/fluid-winds.txt" target="_blank" rel="noreferrer">
            Utvidet lydbank og slagverk fra FluidR3 GM (MIT)
          </a>
          . Orgel og reservelyder er syntetiske. Tempoet er fast. Forslag, triller og fermater tolkes ikke i
          avspillingen. Pause fortsetter fra starten av takten. Ved samspill følger stemmene en felles
          taktplan. Skanningen følger omtrent riktig linje. Utslag i taktlengde og usikre lesninger er
          kontrollpunkter.
        </p>
        <p>
          Last ned MusicXML for en egen kopi. Ulagrede endringer finnes bare i denne fanen. Notene settes med
          Verovio (LGPL-3.0).
        </p>
      </details>
    </>
  )
}

function Editor({ hit: h, edit, drums }: { hit: Hit; edit: (p: Partial<Hit>) => void; drums: boolean }) {
  return (
    <>
      <strong>Takt {h.bar}</strong>
      {drums ? (
        <span>Stemme {h.voice}</span>
      ) : (
        !h.rest && (
          <>
            <select aria-label="Tone" value={h.step} onChange={(e) => edit({ step: e.target.value })}>
              {steps.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select aria-label="Fortegn" value={h.alter} onChange={(e) => edit({ alter: +e.target.value })}>
              {["♭♭", "♭", "♮", "♯", "𝄪"].map((s, i) => (
                <option key={s} value={i - 2}>
                  {s}
                </option>
              ))}
            </select>
            <select aria-label="Oktav" value={h.octave} onChange={(e) => edit({ octave: +e.target.value })}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
          </>
        )
      )}
      {!h.grace && (
        <>
          <select aria-label="Varighet" value={h.type} onChange={(e) => edit({ type: e.target.value })}>
            {lengths.map(([t, , label]) => (
              <option key={t} value={t}>
                {label}
              </option>
            ))}
          </select>
          <button aria-pressed={h.dot} onClick={() => edit({ dot: !h.dot })}>
            Punkt
          </button>
          <button aria-pressed={h.rest} onClick={() => edit({ rest: !h.rest, drum: drums })}>
            Pause
          </button>
        </>
      )}
      {!h.rest && (
        <>
          <button aria-pressed={h.accent} onClick={() => edit({ accent: !h.accent })}>
            Aksent
          </button>
          <button aria-pressed={h.staccato} onClick={() => edit({ staccato: !h.staccato })}>
            Stakkato
          </button>
        </>
      )}
    </>
  )
}
