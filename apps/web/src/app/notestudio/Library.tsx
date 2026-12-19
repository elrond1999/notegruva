"use client"
import { useState, useEffect } from "react"
import { Badge, Button, Card, Checkbox, Dialog, Flex, Heading, Text } from "@radix-ui/themes"
import { pageSubset, estimate, type Library, type Revision, type Voice } from "@/lib/studio/types"
import { alignRest, consensus } from "@/lib/studio/align"
import { matchParts } from "./match-parts"
import { readScore } from "./score"

const endpoint = "/api/notestudio/read"
export type Item = {
  shortened?: number
  parent?: string
  voice: string
  name: string
  xml: string
  pages?: string[]
}
type Reading = Voice & { parent?: string; version?: number }
type Review = {
  token: string
  source: string
  target?: number
  force: boolean
  voices: Reading[]
  quote: string
  summary: { id: string; reused: number; complete: boolean }[]
}
export async function send(set: string, action: object) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Notegruva-Reader": "studio" },
    body: JSON.stringify({ set, ...action }),
  })
  if (response.status === 423) throw Error("Vent til synkroniseringen med Styreportalen er ferdig.")
  if (!response.ok || response.redirected)
    throw Error(
      response.status === 409
        ? "Sidene er endret eller bestillingen er allerede registrert. Oppdater listen."
        : response.status === 403
          ? "Kontroller rolle og organisasjonens tillatelser."
          : "Kunne ikke lagre. Kontroller filen og tilgangen.",
    )
  return response
}
async function load(set: string, version: Revision) {
  const response = await fetch(endpoint + "?" + new URLSearchParams({ set, version: version.id }), {
    cache: "no-store",
  })
  if (!response.ok) throw Error("Kunne ikke åpne versjonen.")
  return {
    parent: version.id,
    voice: version.voice,
    name: version.name,
    pages: version.pages,
    xml: await response.text(),
  }
}
function pending(v: Revision) {
  return v.status === "queued" || v.status === "reading"
}
function method(source: string) {
  if (source === "hybrid") return "Homr + OpenAI"
  return source === "openai"
    ? "OpenAI"
    : source === "homr"
      ? "homr"
      : source === "suggestion"
        ? "Forslag"
        : "Lagret"
}
export function Shelf({
  data,
  refresh,
  open,
}: {
  data: Library
  refresh: () => Promise<void>
  open: (items: Item[], score: boolean) => void
}) {
  const [chosen, choose] = useState<string[]>([])
  const [source, select] = useState(data.ai && !data.homr ? "homr" : "openai")
  const [review, confirm] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [message, notify] = useState("")
  const [history, pick] = useState<Record<string, string>>({})
  const [preview, show] = useState("")
  const approvals = data.versions
    .filter((r) => r.approved)
    .map((r) => r.id)
    .join(",")
  useEffect(() => pick({}), [approvals])
  const active = data.versions.some(pending)
  useEffect(() => {
    if (!active) return
    const t = setInterval(
      () => void refresh().catch(() => setError("Kunne ikke oppdatere fremdriften.")),
      3500,
    )
    return () => clearInterval(t)
  }, [active, refresh])
  const homr = source === "homr",
    hybrid = source === "hybrid"
  const rows = [...data.voices]
  for (const rev of data.versions)
    if (!rows.some((v) => v.id === rev.voice))
      rows.push({ name: rev.name, id: rev.voice, pages: [], score: rev.voice === "score", shift: 0 })
  const ready = (v: Voice) => data.versions.filter((r) => r.voice === v.id && r.status === "ready")
  function current(v: Voice) {
    const versions = ready(v)
    return (
      versions.find((r) => r.id === history[v.id]) ??
      versions.find((r) => r.approved) ??
      versions.find((r) => r.source !== "suggestion") ??
      versions[0]
    )
  }
  const selectable = data.voices.filter((v) => !data.versions.some((r) => r.voice === v.id && pending(r)))
  const selected = rows.filter((v) => chosen.includes(v.id))
  function existing(v: Voice, r: Revision): Reading {
    return {
      ...v,
      pages: r.pages,
      parent: r.id,
      version: ready(v).length - ready(v).findIndex((x) => x.id === r.id),
    }
  }
  const toRead: Reading[] = selected
    .filter((v) => selectable.includes(v))
    .map((v) => (hybrid && current(v)?.source === "homr" ? existing(v, current(v)) : v))
  const block = homr
    ? data.homr
    : data.ai ||
      (hybrid && toRead.some((v) => v.score)
        ? "Velg bare enkeltstemmer for Homr + OpenAI."
        : hybrid &&
            toRead.some(
              (v) => v.parent && !pageSubset(data.voices.find((x) => x.id === v.id)!.pages, v.pages),
            )
          ? "Arkene til den valgte Homr-versjonen er endret."
          : hybrid && toRead.some((v) => !v.parent)
            ? data.homr
            : "")
  const pages = toRead.flatMap((v) => v.pages)
  const cost = estimate(pages.length, homr, toRead.filter((v) => v.score).flatMap((v) => v.pages).length)
  const snapshot = JSON.stringify([source, toRead.map((v) => [v.id, v.pages, v.parent])])
  useEffect(() => {
    confirm(null)
  }, [snapshot])
  // Match only the score. Keep the separate reading order and its estimate intact.
  const parts = selected.filter((v) => !v.score && current(v))
  const { bars, ensemble, skipped, switched } = matchParts(
    parts.map((v) => ({ current: current(v), versions: ready(v) })),
  )
  async function act(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError("")
    notify("")
    try {
      await task()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const excluded = parts.filter((v) => selectable.includes(v) && !ready(v).some((r) => r.bars === bars))
  const assigned = (v: Voice) => data.voices.find((x) => x.id === v.id)?.pages ?? v.pages
  const minimum = Math.min(...data.voices.filter((v) => !v.score).map((v) => v.pages.length))
  const extra = review?.voices.filter((v) => !v.score && v.pages.length > minimum) ?? []
  const selection = (voices: Reading[]) =>
    voices.map((v) => ({ id: v.id, pages: assigned(v), include: v.pages, parent: v.parent }))
  const enhancing = review?.source === "hybrid"
  const local = review?.source === "homr"
  const reused = review?.summary.reduce((n, r) => n + r.reused, 0) ?? 0
  const fresh = review?.voices.map((v, i) => v.pages.length - review.summary[i].reused) ?? []
  const count = fresh.reduce((n, x) => n + x, 0)
  const total = estimate(
    count,
    local,
    fresh.reduce((n, x, i) => n + (review?.voices[i].score ? x : 0), 0),
  )
  const allSaved = review?.summary.every((r) => r.complete)
  async function reviewOrder(voices: Reading[], provider: string, force = false, target?: number) {
    const token = crypto.randomUUID()
    const response = await send(data.id, {
      action: "quote",
      token,
      source: provider,
      force,
      target,
      selection: selection(voices),
    })
    const { quote, summary } = await response.json()
    confirm({ token, source: provider, voices, force, target, quote, summary })
  }
  async function order() {
    if (!review || allSaved) return
    const { token, source, force, target, quote, voices } = review
    await send(data.id, {
      action: "order",
      token,
      confirmed: true,
      source,
      force,
      target,
      quote,
      selection: selection(voices),
    })
    confirm(null)
    if (!target) choose([])
    notify(
      target
        ? "Kontrollen er bestilt. Du kan lage partituret når lesingen er ferdig."
        : "Bestillingen er registrert. Du kan lukke fanen og komme tilbake senere.",
    )
    await refresh()
  }
  async function compose() {
    if (ensemble.length > 40) throw Error("Velg inntil 40 stemmer.")
    const items: Item[] = await Promise.all(ensemble.map((version) => load(data.id, version)))
    if (items.some((item) => readScore(item.xml).bars.length !== bars))
      throw Error("Taktantallet i MusicXML stemmer ikke med arkivet.")
    const ref = bars && items.length >= 3 ? consensus(items.map((v) => v.xml)) : undefined
    if (ref && bars) {
      for (const v of parts) {
        const r = current(v)
        if (
          !["homr", "hybrid"].includes(r.source) ||
          r.approved ||
          !r.bars ||
          r.bars <= bars ||
          r.bars > bars + 8 ||
          JSON.stringify(v.pages) !== JSON.stringify(r.pages)
        )
          continue
        const i = items.findIndex((item) => item.voice === r.voice)
        if ((i < 0 && items.length >= 40) || ensemble.find((x) => x.voice === r.voice)?.approved) continue
        const raw = await load(data.id, r)
        const fixed = alignRest(raw.xml, bars, ref)
        if (fixed) items[i < 0 ? items.length : i] = { ...raw, xml: fixed, shortened: r.bars - bars }
      }
    }
    open(items, true)
  }
  return (
    <Card size="3" className="studio-shelf">
      <Flex direction="column" gap="3">
        <Flex align="center" wrap="wrap" justify="between" gap="2">
          <Heading size="5">Stemmer og partitur</Heading>
          <Badge color="gray">
            {data.voices.filter((v) => current(v)).length} av {data.voices.length} med MusicXML
          </Badge>
        </Flex>
        <Text size="2" color="gray">
          Åpne en lagret versjon, eller velg stemmer for ny lesing. Velg minst to lagrede stemmer for å lage
          partitur. Tidligere versjoner beholdes.
        </Text>
        <Flex gap="2" wrap="wrap">
          <Button size="1" variant="soft" disabled={busy} onClick={() => choose(rows.map((v) => v.id))}>
            Velg alle
          </Button>
          <Button
            size="1"
            variant="soft"
            disabled={busy}
            onClick={() => choose(selectable.filter((v) => !current(v)).map((v) => v.id))}
          >
            Mangler MusicXML
          </Button>
          <Button
            size="1"
            variant="soft"
            disabled={busy}
            onClick={() => choose(rows.filter((v) => !v.score && current(v)).map((v) => v.id))}
          >
            Alle med noter
          </Button>
          <Button
            size="1"
            variant="ghost"
            ml="2"
            disabled={busy || !chosen.length}
            onClick={() => choose([])}
          >
            Fjern valg
          </Button>
        </Flex>
        <div className="studio-order">
          {" "}
          <Flex gap="3" wrap="wrap" align="center" justify="between">
            <Text size="2" weight="medium">
              {chosen.length} valgt · {pages.length} sider til lesing
            </Text>
            <Button
              title="Bruk versjoner med samme antall takter"
              variant="soft"
              disabled={busy || ensemble.length < 2}
              onClick={() => act(compose)}
            >
              Lag partitur ({ensemble.length})
            </Button>
          </Flex>
          {parts.length >= 2 && ensemble.length < 2 ? (
            <Text size="2" role="status">
              Ingen av de valgte stemmene har samme taktantall.
            </Text>
          ) : ensemble.length >= 2 && (skipped.length > 0 || switched.length > 0) ? (
            <Text size="2" role="status">
              Partituret får {bars} takter. Flertaktspauser fra homr sjekkes først.{" "}
              {switched.map((r) => `${method(r.source)} er reserve for ${r.name}. `)}
              {skipped.length > 0 && `${skipped.join(", ")} er utelatt fordi taktantallet er ulikt.`}
            </Text>
          ) : (
            ensemble.length > 0 &&
            ensemble.length < chosen.length && (
              <Text size="1">Partituret bruker bare valgte stemmer med MusicXML.</Text>
            )
          )}
          {data.admin && toRead.some((v) => !v.score && v.pages.length > minimum) && (
            <Text size="2" color="amber" role="status">
              Flere ark enn andre stemmer ·{" "}
              {toRead
                .filter((v) => !v.score && v.pages.length > minimum)
                .map((v) => v.name + " (" + v.pages.length + ")")
                .join(", ")}
              . Sjekk arkene før bestilling.
            </Text>
          )}
          {data.admin && !data.ai && bars && excluded.length > 0 && (
            <Button
              size="2"
              variant="soft"
              disabled={busy}
              onClick={() => act(() => reviewOrder(excluded, "openai", false, bars))}
            >
              Sjekk mot {bars} takter med AI ({excluded.length})
            </Button>
          )}
          {data.admin ? (
            <Flex gap="2" direction="column">
              <Flex gap="2" wrap="wrap" align="center">
                <select
                  disabled={busy}
                  aria-label="Lesemetode"
                  value={source}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="openai">OpenAI · håndskrift og trykk</option>
                  <option value="homr">Homr · tydelig trykk</option>
                  {!data.ai && <option value="hybrid">Homr + OpenAI · legg til uttrykk</option>}
                </select>
                {!!pages.length && (
                  <Text size="2" aria-live="polite">
                    {cost}
                  </Text>
                )}
                <Button
                  disabled={busy || !!block || !pages.length}
                  onClick={() => act(() => reviewOrder(toRead, source))}
                >
                  Se over bestillingen
                </Button>
              </Flex>
              <Text color="gray" size="2">
                {block ||
                  (hybrid
                    ? "Velg en lagret Homr-versjon per stemme for å forbedre den. For andre stemmer leser Homr på nytt. OpenAI ser etter instrumentbytter i slagverk, dynamikk og artikulasjon."
                    : homr
                      ? "Homr passer best for skarpe, trykte noter. Håndskrift og svak kontrast kan gi flere feil. Vi leser på egen server uten OpenAI-kostnad."
                      : "OpenAI kan også lese håndskrift og utydelige skanninger. Anslaget er før gjenbruk. Du ser et oppdatert anslag før vi sender sider.")}
              </Text>
            </Flex>
          ) : (
            <Text size="2">En administrator kan bestille lesing og lagre versjoner i arkivet.</Text>
          )}
          {busy && !review && (
            <Text size="2" role="status">
              Henter noter …
            </Text>
          )}
          {active && (
            <Text role="status" size="2">
              Pågår i bakgrunnen · {data.versions.filter(pending).length} igjen
            </Text>
          )}
          {message && (
            <Text role="status" color="green" size="2">
              {message}
            </Text>
          )}
          {error && !review && (
            <Text role="alert" color="red" size="2">
              {error}
            </Text>
          )}
        </div>
        {!rows.length && (
          <Text>Ingen behandlede stemmer ennå. Fordel sidene i notesettet eller åpne en MusicXML-fil.</Text>
        )}
        <div>
          {rows.map((v) => {
            const versions = ready(v),
              rev = current(v),
              latest = data.versions.find((r) => r.voice === v.id)
            return (
              <div className="studio-line" key={v.id}>
                <Flex align="center" gap="2" asChild>
                  <label>
                    <Checkbox
                      aria-label={v.name}
                      disabled={busy}
                      checked={chosen.includes(v.id)}
                      onCheckedChange={(on) =>
                        choose(on ? [...chosen, v.id] : chosen.filter((id) => id !== v.id))
                      }
                    />
                    <Text weight="medium" size="2">
                      {v.name}
                    </Text>
                  </label>
                </Flex>
                <Flex align="center" wrap="wrap" gap="2">
                  {!!v.pages.length && (
                    <Button variant="ghost" size="1" onClick={() => show(preview === v.id ? "" : v.id)}>
                      {v.pages.length} {v.pages.length === 1 ? "side" : "sider"}
                    </Button>
                  )}
                  {latest && pending(latest) ? (
                    <Badge color="blue">
                      {latest.status === "queued"
                        ? "I kø"
                        : "Leser " + (latest.progress + 1) + " av " + latest.pages.length}
                    </Badge>
                  ) : latest?.status === "failed" ? (
                    <Badge color="red">Lesing feilet</Badge>
                  ) : !rev ? (
                    <Badge color="gray">Mangler</Badge>
                  ) : null}
                  {latest?.target && latest.status === "ready" && (
                    <Badge color={latest.bars === latest.target ? "green" : "amber"}>
                      {latest.bars === latest.target
                        ? `Kontrollert lengde · ${latest.bars} takter`
                        : `Fortsatt avvik · ${latest.bars} av forventet ${latest.target} takter`}
                    </Badge>
                  )}
                  {latest?.source === "suggestion" && !latest.approved && <Badge color="blue">Forslag</Badge>}
                  {rev && JSON.stringify(rev.pages) !== JSON.stringify(v.pages) && (
                    <Badge color="amber">
                      Annet arkvalg · lest fra {rev.pages.length} ark, nå {v.pages.length}
                    </Badge>
                  )}
                  {rev && (
                    <Badge color={rev.approved ? "green" : "amber"}>
                      {rev.approved ? "Godkjent" : "Utkast"}
                    </Badge>
                  )}
                </Flex>
                {rev && (
                  <Flex gap="2" align="center" wrap="wrap" className="studio-actions">
                    <select
                      aria-label={"Versjon av " + v.name}
                      value={rev.id}
                      onChange={(e) => pick({ ...history, [v.id]: e.target.value })}
                    >
                      {versions.map((r, i) => (
                        <option key={r.id} value={r.id}>
                          v{versions.length - i} · {method(r.source)}
                          {r.target ? " (taktkontroll)" : ""} · {r.bars ? r.bars + " takter · " : ""}
                          {new Date(r.date).toLocaleDateString("nb-NO")}
                          {r.approved ? " ✓" : ""}
                        </option>
                      ))}
                    </select>
                    {data.admin && rev.cost != null && rev.cost > 0 && (
                      <Text size="1" color="gray">
                        ≈ {rev.cost.toFixed(2).replace(".", ",")} kr
                      </Text>
                    )}
                    <Button
                      size="1"
                      variant="soft"
                      disabled={busy}
                      onClick={() => act(async () => open([await load(data.id, rev)], v.score))}
                    >
                      Åpne
                    </Button>
                    {data.admin &&
                      !data.ai &&
                      !v.score &&
                      rev.source === "homr" &&
                      selectable.includes(v) &&
                      pageSubset(v.pages, rev.pages) && (
                        <Button
                          size="1"
                          variant="soft"
                          disabled={busy}
                          onClick={() => act(() => reviewOrder([existing(v, rev)], "hybrid"))}
                        >
                          Forbedre med OpenAI
                        </Button>
                      )}
                    {data.admin && !rev.approved && (
                      <Button
                        size="1"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          act(async () => {
                            await send(data.id, { action: "approve", id: rev.id })
                            await refresh()
                            notify("Godkjent versjon av " + v.name)
                          })
                        }
                      >
                        Godkjenn
                      </Button>
                    )}
                  </Flex>
                )}
                {rev?.source === "hybrid" && rev.reason && (
                  <Text size="1" color="gray" style={{ gridColumn: "1/-1" }}>
                    {rev.reason}
                  </Text>
                )}
                {latest?.status === "failed" && (
                  <Text size="1" color="red" style={{ gridColumn: "1/-1" }}>
                    {latest.reason || "Kontroller sidene før nytt forsøk."}
                  </Text>
                )}
                {preview === v.id && (
                  <div className="studio-preview">
                    {v.pages.map((id) => (
                      <img
                        loading="lazy"
                        key={id}
                        alt={v.name}
                        src={"/api/files/" + encodeURIComponent(id) + "/image?variant=cleaned&inline=1"}
                      />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Flex>
      {review && (
        <Dialog.Root
          open
          onOpenChange={(value) => {
            if (!value && !busy) confirm(null)
          }}
        >
          <Dialog.Content maxWidth="510px">
            <Dialog.Title>
              {allSaved
                ? "Alle sidene er lest"
                : local
                  ? "Bekreft lokal lesing"
                  : count
                    ? "Bekreft betalt AI-lesing"
                    : "Bruk lagrede sider"}
            </Dialog.Title>
            <Dialog.Description size="2">
              {data.title} · {reused} {reused === 1 ? "side" : "sider"} gjenbrukes · {count} til lesing ·{" "}
              {count ? total : "0 kr"}
            </Dialog.Description>
            {review.target && (
              <Text as="p" my="2" size="2">
                OpenAI leser de behandlede sidene på nytt og kontrollerer taktstreker og pauser mot{" "}
                {review.target} takter. Resultatet blir et eget utkast. Antall takter kan fortsatt avvike.
              </Text>
            )}
            {!!reused && (
              <Text as="p" size="2" my="2">
                Gjenbruk sparer{" "}
                {estimate(
                  reused,
                  false,
                  review.summary.reduce((n, r, i) => n + (review.voices[i].score ? r.reused : 0), 0),
                )}
                . Lagrede sider sendes ikke på nytt.
              </Text>
            )}
            {!local &&
              !enhancing &&
              !review.force &&
              !review.target &&
              review.voices.some((v, i) => fresh[i] > 0 && ready(v).some((r) => r.source === "openai")) && (
                <Text as="p" size="2" my="2">
                  Noen sider er lest før, men vi kan ikke bekrefte at sidene og leseinnstillingene er uendret.
                  Ny lesing av disse sidene koster penger.
                </Text>
              )}
            {review.voices.some((v) => v.score) && (
              <Text size="2" as="p" my="2">
                Partiturlesing er eksperimentell. Kontroller instrumenter, flerstemte systemer og taktgrenser
                før bruk.
              </Text>
            )}
            {extra.length > 0 && (
              <Text as="p" color="amber" weight="bold" my="2" role="status">
                Ulikt antall ark. Sjekk om samme side er med flere ganger. Flere ark enn de korteste stemmene
                ({minimum}) · {extra.map((v) => v.name + " (" + v.pages.length + ")").join(", ")}
              </Text>
            )}
            <Text as="p" size="2">
              Kontroller arkene før lesing. Fjern haken på dubletter. Valget gjelder bare denne bestillingen.
            </Text>
            <ul>
              {review.voices.map((v, i) => (
                <li key={v.id}>
                  {v.name} ·{" "}
                  {enhancing ? (v.parent ? "Homr v" + v.version + " · " : "Ny Homr-lesing · ") : ""}{" "}
                  {fresh[i]
                    ? v.pages.length === 1
                      ? "1 side til lesing"
                      : fresh[i] + " av " + v.pages.length + " sider til lesing"
                    : "gjenbruk"}
                  {fresh[i] && current(v) ? " · ny versjon" : ""}
                  <Flex wrap="wrap" gap="2" my="2">
                    {assigned(v).map((page, j) => {
                      const on = v.pages.includes(page)
                      const url = "/api/files/" + encodeURIComponent(page) + "/image?variant=cleaned&inline=1"
                      return (
                        <div key={page} style={{ opacity: on ? 1 : 0.55 }}>
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={"Forstørr " + v.name + " ark " + (j + 1)}
                          >
                            <img
                              loading="lazy"
                              src={url}
                              width={84}
                              height={112}
                              style={{ objectFit: "contain", display: "block" }}
                              alt=""
                            />
                          </a>
                          <label>
                            <input
                              type="checkbox"
                              aria-label={v.name + " ark " + (j + 1)}
                              checked={on}
                              disabled={busy || !!v.parent || (on && v.pages.length === 1)}
                              onChange={() => {
                                const changed = review.voices.map((x) =>
                                  x === v
                                    ? {
                                        ...v,
                                        pages: assigned(v).filter((p) =>
                                          p === page ? !on : v.pages.includes(p),
                                        ),
                                      }
                                    : x,
                                )
                                void act(() =>
                                  reviewOrder(changed, review.source, review.force, review.target),
                                )
                              }}
                            />{" "}
                            Ark {j + 1}
                          </label>
                        </div>
                      )
                    })}
                  </Flex>
                </li>
              ))}
            </ul>
            {!local && !review.target && (!!reused || review.force) && (
              <Button
                size="1"
                variant="soft"
                disabled={busy}
                onClick={() => act(() => reviewOrder(review.voices, review.source, !review.force))}
              >
                {review.force ? "Bruk lagrede sider" : "Vis pris for å lese alt på nytt"}
              </Button>
            )}
            {count > 0 && (
              <>
                {enhancing && (
                  <Text as="p" size="2" mt="3">
                    OpenAI får de valgte notebildene og en oversikt over notene i Homr. Nye markeringer lagres
                    i et eget utkast. Tonehøyder og rytme beholdes. Sjekk resultatet før godkjenning.
                  </Text>
                )}
                <Text as="p" size="2" mt="3">
                  {local
                    ? "homr behandler sidene på vår maskin. Ingen bilder sendes til OpenAI. Maskintid kan koste penger."
                    : "Sidene til lesing sendes til OpenAI (GPT-6.2 Sol). Med store: false lagrer OpenAI ikke svaret for senere henting via API-et. Dette utelukker ikke midlertidige sikkerhetslogger hos OpenAI. Beløpet er et anslag. Det kan bli høyere, og mislykkede forsøk kan koste penger."}
                </Text>
                <Text as="p" my="3" size="2">
                  MusicXML lagres på notesettet. Ved å bestille bekrefter du at du har rett til å behandle
                  disse sidene{local ? "" : " hos OpenAI"}.
                </Text>
              </>
            )}
            {error && (
              <Text role="alert" color="red">
                {error}
              </Text>
            )}
            <Flex gap="3" mt="3" justify="end" wrap="wrap">
              <Dialog.Close>
                <Button variant="soft" color="gray" disabled={busy}>
                  {allSaved ? "Ferdig" : "Avbryt"}
                </Button>
              </Dialog.Close>
              {!allSaved && (
                <Button disabled={busy} onClick={() => act(order)}>
                  {busy
                    ? "Sender …"
                    : local
                      ? "Start homr"
                      : count
                        ? "Bestill og godta kostnad"
                        : "Sett sammen"}
                </Button>
              )}
            </Flex>
          </Dialog.Content>
        </Dialog.Root>
      )}
    </Card>
  )
}
