"use client"
import { useState, useEffect } from "react"
import { Badge, Button, Card, Checkbox, Dialog, Flex, Heading, Text } from "@radix-ui/themes"
import { estimate, type Library, type Revision, type Voice } from "@/lib/studio/types"
import { matchParts } from "./match-parts"
import { readScore } from "./score"

const endpoint = "/api/notestudio/read"
export type Item = { parent?: string; voice: string; name: string; xml: string; pages?: string[] }
export async function send(set: string, action: object) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Notegruva-Reader": "studio" },
    body: JSON.stringify({ set, ...action }),
  })
  if (!response.ok || response.redirected)
    throw Error(
      response.status === 409
        ? "Sidene er endret eller bestillingen er allerede registrert. Oppdater listen."
        : response.status === 403
          ? "Kontroller rolle og organisasjonens tillatelser."
          : "Kunne ikke lagre. Kontroller filen og tilgangen.",
    )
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
  const [token, confirm] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [message, notify] = useState("")
  const [history, pick] = useState<Record<string, string>>({})
  const [preview, show] = useState("")
  const active = data.versions.some(pending)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => void refresh().catch(() => setError("Kunne ikke oppdatere fremdriften.")), 3500)
    return () => clearInterval(t)
  }, [active, refresh])
  const homr = source === "homr",
    block = homr ? data.homr : data.ai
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
  const toRead = selected.filter((v) => selectable.includes(v))
  const pages = toRead.flatMap((v) => v.pages)
  const cost = estimate(pages.length, homr, toRead.filter((v) => v.score).flatMap((v) => v.pages).length)
  const snapshot = JSON.stringify([source, toRead.map((v) => [v.id, v.pages])])
  useEffect(() => {
    confirm("")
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
  async function order() {
    await send(data.id, {
      action: "order",
      token,
      confirmed: true,
      source,
      selection: toRead.map(({ id, pages }) => ({ id, pages })),
    })
    confirm("")
    choose([])
    notify("Bestillingen er registrert. Du kan lukke fanen og komme tilbake senere.")
    await refresh()
  }
  async function compose() {
    if (ensemble.length > 40) throw Error("Velg inntil 40 stemmer.")
    const items = await Promise.all(ensemble.map((version) => load(data.id, version)))
    const lines = items.map((item) => ({ name: item.name, score: readScore(item.xml), sound: "Piano" }))
    if (lines.some((line) => line.score.bars.length !== bars))
      throw Error("Taktantallet i MusicXML stemmer ikke med arkivet.")
    const mismatches = lines[0].score.bars.flatMap((bar, i) =>
      lines.some((l) => Math.abs(l.score.bars[i].beats - bar.beats) > 0.01) ? [i + 1] : [],
    )
    if (
      mismatches.length &&
      !window.confirm(
        "Ulik taktlengde i takt " + mismatches.slice(0, 10).join(", ") + ". Åpne som kontrollutkast likevel?",
      )
    )
      return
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
          <Button size="1" variant="soft" onClick={() => choose(rows.map((v) => v.id))}>
            Velg alle
          </Button>
          <Button
            size="1"
            variant="soft"
            onClick={() => choose(selectable.filter((v) => !current(v)).map((v) => v.id))}
          >
            Mangler MusicXML
          </Button>
          <Button
            size="1"
            variant="soft"
            onClick={() => choose(rows.filter((v) => !v.score && current(v)).map((v) => v.id))}
          >
            Alle med noter
          </Button>
          <Button size="1" variant="ghost" ml="2" disabled={!chosen.length} onClick={() => choose([])}>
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
            <Text size="2" role="status">Ingen av de valgte stemmene har samme taktantall.</Text>
          ) : ensemble.length >= 2 && (skipped.length > 0 || switched.length > 0) ? (
            <Text size="2" role="status">
              Partituret får {bars} takter.{" "}
              {switched.map((r) => `Bruker ${method(r.source)}-versjonen av ${r.name}. `)}
              {skipped.length > 0 && `${skipped.join(", ")} er utelatt fordi taktantallet er ulikt.`}
            </Text>
          ) : ensemble.length > 0 && ensemble.length < chosen.length && (
            <Text size="1">Partituret bruker bare valgte stemmer med MusicXML.</Text>
          )}
          {data.admin ? (
            <Flex gap="2" direction="column">
              <Flex gap="2" wrap="wrap" align="center">
                <select aria-label="Lesemetode" value={source} onChange={(e) => select(e.target.value)}>
                  <option value="openai">OpenAI · håndskrift og trykk</option>
                  <option value="homr">homr · tydelig trykk</option>
                </select>
                {!!pages.length && (
                  <Text size="2" aria-live="polite">
                    {cost}
                  </Text>
                )}
                <Button
                  disabled={busy || !!block || !pages.length}
                  onClick={() => {
                    setError("")
                    confirm(crypto.randomUUID())
                  }}
                >
                  Se over bestillingen
                </Button>
              </Flex>
              <Text color="gray" size="2">
                {block ||
                  (homr
                    ? "homr kjører på egen maskin. Maskintid kan koste penger."
                    : "Én forespørsel per side. Du bekrefter før noe sendes.")}
              </Text>
            </Flex>
          ) : (
            <Text size="2">En administrator kan bestille lesing og lagre versjoner i arkivet.</Text>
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
          {error && !token && (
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
                      checked={chosen.includes(v.id)}
                      onCheckedChange={(on) => choose(on ? [...chosen, v.id] : chosen.filter((id) => id !== v.id))}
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
                  {latest?.source === "suggestion" && !latest.approved && <Badge color="blue">Forslag</Badge>}
                  {rev && (
                    <Badge color={rev.approved ? "green" : "amber"}>{rev.approved ? "Godkjent" : "Utkast"}</Badge>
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
                          v{versions.length - i} · {method(r.source)} · {r.bars ? r.bars + " takter · " : ""}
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
      <Dialog.Root
        open={!!token}
        onOpenChange={(value) => {
          if (!value && !busy) confirm("")
        }}
      >
        <Dialog.Content maxWidth="510px">
          <Dialog.Title>Bekreft {homr ? "lokal lesing" : "betalt AI-lesing"}</Dialog.Title>
          <Dialog.Description size="2">
            {data.title} · {pages.length} sider · {cost}
          </Dialog.Description>
          {toRead.some((v) => v.score) && (
            <Text size="2" as="p" my="2">
              Partiturlesing er eksperimentell. Kontroller instrumenter, flerstemte systemer og taktgrenser før
              bruk.
            </Text>
          )}
          <ul>
            {toRead.map((v) => (
              <li key={v.id}>
                {v.name} ({v.pages.length}){current(v) ? " · ny versjon" : ""}
              </li>
            ))}
          </ul>
          <Text as="p" size="2">
            {homr
              ? "homr behandler sidene på vår maskin. Ingen bilder sendes til OpenAI. Maskintid kan koste penger."
              : "De valgte notesidene sendes til OpenAI (GPT-6.2 Sol). Med store: false lagrer OpenAI ikke svaret for senere henting via API-et. Dette utelukker ikke midlertidige sikkerhetslogger hos OpenAI. Beløpet er et anslag. Det kan bli høyere, og mislykkede forsøk kan koste penger."}
          </Text>
          <Text as="p" my="3" size="2">
            MusicXML lagres på notesettet. Ved å bestille bekrefter du at du har rett til å behandle disse sidene
            {homr ? "" : " hos OpenAI"}.
          </Text>
          {error && (
            <Text role="alert" color="red">
              {error}
            </Text>
          )}
          <Flex gap="3" justify="end" wrap="wrap">
            <Dialog.Close>
              <Button variant="soft" color="gray" disabled={busy}>
                Avbryt
              </Button>
            </Dialog.Close>
            <Button disabled={busy || !!block || !pages.length} onClick={() => act(order)}>
              {busy ? "Sender …" : homr ? "Start homr" : "Bestill og godta kostnad"}
            </Button>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
    </Card>
  )
}
