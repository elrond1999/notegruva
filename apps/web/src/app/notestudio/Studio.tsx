"use client"
import { useState, useRef, useEffect, useLayoutEffect, useMemo, type ChangeEvent } from "react"
import { readScore, changeNote, lengths, steps, type Hit } from "./score"
import { savePdf } from "./pdf"
import { seat } from "./mix"
import { tempoPlan } from "./tempo"
import { type Transport, warmBank, play, soloVoice, audition, type Track } from "./player"
import { engrave } from "./engrave"
import "./studio.css"
import { parallelChecks, agreement, compareLine, joinParts, reviewKey, sounding, splitParts } from "./ensemble"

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
export default function Studio({ pages, blocked }: { pages: { id: string; name: string }[]; blocked: string }) {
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
  const [reading, setReading] = useState(false)
  const [readerPanel, setReaderPanel] = useState(false)
  const [selected, setSelected] = useState(0)
  const photo = pages[selected]
  const [consent, setConsent] = useState(false)
  const [room, setRoom] = useState(0.52)
  const [levels, setLevels] = useState<Record<string, { level: number; pan: number }>>({})
  async function scanPage() {
    if (!photo || !consent || blocked || reading) return
    setConsent(false)
    setReading(true)
    setError("")
    try {
      const res = await fetch("/api/notestudio/read", {
        method: "POST",
        headers: { "X-Notegruva-Reader": "paid", "Content-Type": "application/json" },
        body: JSON.stringify({ id: photo.id, confirmed: true }),
      })
      if (res.status === 403)
        throw Error("Mangler tilgang til AI-lesing. Last inn siden på nytt og sjekk organisasjon og rolle.")
      if (res.status === 503) throw Error("OpenAI er ikke konfigurert på serveren.")
      if (res.status === 429) throw Error("Leseren jobber med en annen side. Prøv igjen om litt.")
      if (res.status === 502)
        throw Error("Lesingen feilet eller ga et ugyldig utkast. Forsøket kan ha kostet penger.")
      if (!res.ok) throw Error("Kunne ikke tyde én stemme fra dette bildet. Kontroller at riktig side er valgt.")
      const xml = await res.text()
      const score = readScore(xml)
      const image = pageImage(photo.id)
      const name = photo.name + " · AI-utkast"
      const next: Part = {
        name,
        group: parts.length,
        filename: name,
        image,
        sound: xml.includes("<unpitched>") ? "Slagverk" : "Piano",
        sources: [
          {
            label: "OpenAI",
            xml,
            summary:
              score.bars.length + " takter funnet. Kontroller gjentakelser, fortegn og taktantall før bruk.",
          },
        ],
      }
      cursor.current = 1
      setMix(false)
      setPanel(false)
      setMuted([])
      setParts([...parts, next])
      setIndex(parts.length)
      setSource(0)
      setTitle(name)
      setReaderPanel(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setReading(false)
    }
  }
  async function open(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    e.target.value = ""
    if (!f) return
    try {
      if (f.size > 3000000) throw Error("Maksimal størrelse er 3 MB.")
      const files = splitParts(await f.text())
      let measureCount = 0
      const names = new Set<string>()
      const next = files.map((xml, i) => {
        const score = readScore(xml)
        if (i && measureCount !== score.bars.length)
          throw Error("Partituret må ha samme antall takter i hver stemme.")
        measureCount = score.bars.length
        let name = files.length > 1 ? score.name || "Stemme " + (i + 1) : f.name
        if (names.has(name)) name += " (" + (i + 1) + ")"
        names.add(name)
        return {
          group: parts.length,
          filename: f.name,
          name,
          transpose: score.bars.flatMap((b) => b.hits)[0]?.shift ?? 0,
          sources: [{ label: "Importert", xml }],
          sound: score.bars.some((b) => b.hits.some((h) => h.drum)) ? "Slagverk" : "Piano",
        }
      })
      cursor.current = 1
      setMix(false)
      setMuted([])
      setPanel(false)
      setParts([...parts, ...next])
      setIndex(parts.length)
      setSource(0)
      setTitle(f.name)
      setError("")
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="ns">
      <div className="ns-title">
        <div>
          <div className="ns-cap">Notegruva / MusicXML</div>
          <h1>{title}</h1>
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
          {pages.length > 0 && (
            <button
              aria-expanded={readerPanel}
              onClick={() => {
                setConsent(false)
                setReaderPanel(!readerPanel)
              }}
            >
              {reading ? "Leser noter …" : "AI-lesing · betalt"}
            </button>
          )}
          <label className="ns-file">
            Åpne MusicXML
            <input type="file" disabled={reading} accept=".musicxml,.xml" onChange={open} />
          </label>
        </div>
      </div>
      {readerPanel && (
        <div className="ns-reader">
          <strong>Les én skannet stemme</strong>
          {blocked ? (
            <p role="status">{blocked}</p>
          ) : (
            photo && (
              <>
                <p>
                  Én side sendes til OpenAI (GPT-6.2 Sol) med lagring av svaret slått av. Anslag 0,25–0,60 kr per
                  forsøk. Prisen kan bli høyere, også hvis resultatet ikke kan brukes. Utkastet finnes bare i denne
                  fanen.
                </p>
                <select
                  aria-label="Skannet side"
                  style={{ maxWidth: "100%" }}
                  disabled={reading}
                  value={selected}
                  onChange={(e) => {
                    setConsent(false)
                    setSelected(+e.target.value)
                  }}
                >
                  {pages.map((page, i) => (
                    <option key={page.id} value={i}>
                      {page.name}
                    </option>
                  ))}
                </select>
                <img
                  key={photo.id}
                  src={pageImage(photo.id)}
                  alt="Valgt noteside"
                  style={{ display: "block", maxHeight: 380, maxWidth: "100%", marginBlock: 12 }}
                />
                <div className="ns-row">
                  <label>
                    <input
                      type="checkbox"
                      disabled={reading}
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />{" "}
                    Jeg har rett til å dele denne siden med OpenAI og godtar kostnaden.
                  </label>
                  <button className="ns-play" disabled={reading || !consent} onClick={scanPage}>
                    {reading ? "Leser …" : "Bestill AI-lesing av én side"}
                  </button>
                  {reading && <span role="status">Dette kan ta noen minutter.</span>}
                </div>
              </>
            )
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {part ? (
        <Workspace
          key={index + "-" + source}
          part={part}
          cursor={cursor}
          source={source}
          choose={setSource}
          session={{
            transport,
            plan,
            room,
            setRoom,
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
        <div className="ns-welcome">
          <h2>Åpne en stemme for å begynne</h2>
          <p>
            Velg en ukomprimert .musicxml- eller .xml-fil med én eller flere stemmer. MusicXML-filer behandles i
            nettleseren.{" "}
            {pages.length
              ? "Velg AI-lesing for å lage et nytt utkast fra en side i notesettet."
              : "Åpne Notestudio fra et notesett med ferdigbehandlede sider for AI-lesing."}
          </p>
        </div>
      )}
    </div>
  )
}
function Workspace({
  part,
  source,
  choose,
  samples,
  cursor,
  session,
  switchPart,
}: {
  switchPart: (i: number) => void
  session: {
    transport: Transport
    plan: ReturnType<typeof tempoPlan>
    room: number
    setRoom: (value: number) => void
    levels: Record<string, { level: number; pan: number }>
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
  const [full, setFull] = useState(false)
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
  const [image, setImage] = useState(part.image),
    [compare, setCompare] = useState(!!image),
    [zoom, setZoom] = useState(100)
  const [tempo, setTempo] = useState(() => transport.tempos.get(part.group) ?? plan.initial),
    [from, setFrom] = useState(Math.min(prefs?.from ?? 1, score.bars.length)),
    [to, setTo] = useState(Math.min(prefs?.to ?? score.bars.length, score.bars.length))
  const [loop, setLoop] = useState(prefs?.loop ?? false),
    [written, setWritten] = useState(prefs?.written ?? false),
    [ds, setDs] = useState(prefs?.ds ?? true)
  const minTempo = Math.min(40, plan.initial),
    maxTempo = Math.max(208, plan.initial)
  const [sound, setSound] = useState(part.sound)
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
  const track = { score, sound, transpose: part.transpose }

  const pilot = samples.length > 1 && source === 0
  const arrangement = pilot && (part.group === undefined || (score.title === "Congratulations" && n === 62))
  const otherScores = useMemo(
    () => (pilot ? samples.map((p) => (p === part ? null : readScore(imports.get(p) || p.sources[0].xml))) : []),
    [part, samples, pilot],
  )
  const ensemble = useMemo(
    () =>
      pilot
        ? samples.map((p, i) => ({
            name: p.name,
            score: otherScores[i] ?? score,
            sound: p === part ? sound : p.sound,
            transpose: p.transpose,
          }))
        : [],
    [samples, otherScores, score, pilot, sound, part],
  )
  const homr = useMemo(() => {
    const raw = part.sources.find((s) => s.label.startsWith("homr"))
    return pilot && raw ? readScore(raw.xml) : undefined
  }, [part, pilot])
  const reviewId = (i: number) =>
    (part.group === undefined ? "" : "import." + part.group + ".") + key(part, 0) + "." + i
  const confirmed = (i: number) => pilot && reviews[reviewId(i)] === reviewKey(score.bars[i - 1])
  const results = useMemo(() => score.bars.map((b, i) => agreement(b, homr, i, n)), [score, homr, n])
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
  const playingLines = ensemble.filter((t) => !muted.includes(t.name))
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
    engrave(combined ? { xml: combined } : score, full)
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
  }, [score, combined, full])
  useEffect(() => {
    imports.set(part, xml)
    setSaved("Bare i denne fanen")
  }, [xml, part, source, input, samples.length])
  useEffect(() => {
    const root = paper.current
    if (!root) return
    root.querySelectorAll(".ns-active,.ns-selected").forEach((e) => e.classList.remove("ns-active", "ns-selected"))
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
      } else if (box.bottom > view.bottom - 15 || box.top < view.top + 5) root.scrollTop += box.top - view.top - 60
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
    transport.settings = { from, to, loop, written, ds }
    transport.tempos.set(part.group, tempo)
    const listening = soloVoice(score, splitDrums && !(mix && pilot) ? solo : "")
    const tracks: Track[] =
      mix && pilot
        ? playingLines.map((t) => ({ ...t, ...(levels[t.name] ?? seat(t.name, t.sound)) }))
        : [{ ...track, score: listening }]
    transport.plan = {
      tracks,
      from,
      to,
      bpm: tempo,
      room: session.room,
      factors: plan.factors,
      loop,
      ds: arrangement && ds,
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
    if (newPiece) transport.player?.seek(1)
  })
  function start() {
    setError("")
    setSelected("")
    setPlaying(true)
    transport.player = play(transport, bar < from || bar > to ? from : bar)
  }
  function go(i: number) {
    const target = clamp(i, n)
    setBar(target)
    setSelected("")
    transport.player?.seek(target)
  }
  function update(next: string) {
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
      if (!playing) audition(track, { ...hit, ...patch }, written)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  function select(h: Hit) {
    if (!playing) setBar(h.bar)
    setSelected(h.id)
    if (!playing) audition(track, h, written)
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
            <button aria-label="Senk tempo" disabled={tempo <= minTempo} onClick={() => setTempo((t) => t - 1)}>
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
          <div className="ns-grid">
            {ensemble.map((t, i) => {
              const b = t.score.bars[bar - 1]
              const on = !muted.includes(t.name)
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
                  <span>{b ? sounding(b, t.transpose ?? 0) : "Mangler"}</span>
                  <small>
                    {!b || b.beats !== current.beats || b.issue
                      ? "Sjekk slag"
                      : samples[i] === part
                        ? "Valgt"
                        : compareLine(current, b, part.transpose ?? 0, t.transpose ?? 0)}
                  </small>
                </div>
              )
            })}
          </div>
          <p>
            ¹ Samme rytme og toner på tvers av oktaver. Velg en stemme for å se den i samme takt. Avkryssingene
            styrer samspill med klingende toner.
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
          {part.unavailableModels?.map((label) => <p key={label}>{label} ga ingen spillbar avskrift.</p>)}
          <p>
            Før redigering, sammenlignet med direkte avskrift. «I rekkefølge» tillater forskjøvne taktnumre. Vi
            sammenligner toner, pauser og varighet eller tidspunkt og tromme for slagverk. Usikkerhet er modellens
            egen vurdering eller uenighet mellom lesingene. Transponering og toneartsskiftet ved takt 39 i utkast
            med 62 takter er hentet fra avskriften. Dynamikk og artikulasjon er ikke vurdert.
          </p>
          {part.sources.some((s) => s.experiment) && (
            <p>
              Sol bruker kjente linjeskift og tonearter i linjetesten. «Kombinert» velger flertallet fra helsiden
              og to linjelesinger når taktlengden stemmer. «Forsiktig» beholder også helsiden ved usikkerhet hvis
              rytmen går opp.
            </p>
          )}
          <button onClick={() => choose(0)}>Vis direkte avskrift</button>
        </details>
      )}
      <div className="ns-options ns-row">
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
            setSound(e.target.value)
          }}
        >
          {[
            "Kornett",
            "Fløyte",
            "Horn",
            "Trombone",
            "Klarinett",
            "Saksofon",
            "Bass",
            "Orgel",
            "Slagverk",
            "Piano",
          ].map((s) => (
            <option key={s}>{s}</option>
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
        {arrangement && (
          <label>
            <input
              type="checkbox"
              checked={ds}
              onChange={() => {
                setDs(!ds)
              }}
            />
            D.S. og coda
          </label>
        )}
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
              <button onClick={() => go(trial.diff.find((i) => i > bar) ?? trial.diff[0])}>Neste avvik</button>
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
          <Editor hit={hit} edit={edit} drums={score.bars.some((b) => b.hits.some((h) => h.drum))} />
        ) : (
          <span>Velg en note eller pause i avskriften for å redigere.</span>
        )}
        <span className="ns-grow" />
        <button
          disabled={!undo.length}
          onClick={() => {
            setRedo([xml, ...redo])
            setXml(undo.at(-1)!)
            setUndo(undo.slice(0, -1))
          }}
        >
          ↶ Angre
        </button>
        <button
          disabled={!redo.length}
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
            <span>{saved || "Lokalt utkast"}</span>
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
          {current?.issue ? "Sjekk antall slag i takt " + bar + ". " : current?.check ? "Usikker avskrift. " : ""}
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
          (<a href="https://creativecommons.org/licenses/by/3.0/us/">CC BY 3.0</a>), med tilpasset tonehøyde og
          volum. Slagverk og orgel er syntetiske. Tempoet er fast. Forslag, triller og fermater tolkes ikke i
          avspillingen. Pause fortsetter fra starten av takten. Ved samspill følger stemmene en felles taktplan.
          Skanningen følger omtrent riktig linje. Utslag i taktlengde og usikre lesninger er kontrollpunkter.
        </p>
        <p>
          Last ned MusicXML for å beholde en kopi. Egne importerte filer ligger bare i den åpne fanen. Notene
          settes med Verovio (LGPL-3.0).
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
