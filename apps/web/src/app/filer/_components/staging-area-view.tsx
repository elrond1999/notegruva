"use client"

import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react"
import { Button, Callout, DropdownMenu, Flex, IconButton, Text } from "@radix-ui/themes"
import { PageThumbnail } from "@/app/_components/page-thumbnail"
import { useMultiSelect } from "@/app/_components/use-multi-select"
import type { PageEntry } from "@/app/_components/types"
import type { LightboxSelection } from "@/app/_components/lightbox-selection"
import type { Gathered } from "@/app/_components/use-text-gather"
import { pageAfterRemoval } from "./staging-open-page"
import { NoteSetPicker, pickableSetLabel, type PickableSet } from "@/app/notesett/_components/note-set-picker"
import { ScanCutNotice } from "@/app/_components/scan-cut-notice"
import { errorMessage } from "@/lib/error-message"
import { CHANNEL_SOURCE, formatWhen } from "@/lib/batch-labels"
import type { StagingArea, StagingCluster, StagingPage, StagingSection, StagingSuggestion } from "@/lib/staging-area"
import { pagesText, suggestionReasonText, SUGGESTIONS_ANCHOR } from "@/lib/staging-suggestion-text"

export type PlaceTarget = { kind: "new" } | { kind: "existing"; noteSetId: string }

/** How a change that is saved behind the page ended. */
export interface SavedBehind {
  onSaved?: () => void
  onFailed?: () => void
}

/** "3 sider ble lagt i …": what the line at the top says. A new set can be
 *  opened once it is saved. */
interface Placed {
  noteSetId: string
  count: number
  isNew: boolean
  saved: boolean
}

/** What the host's lightbox gets when a page is opened. */
export interface StagingLightboxProps {
  pages: PageEntry[]
  index: number
  onClose: () => void
  onNavigate: (index: number) => void
  onMovePage: (pageId: string) => void
  /** The grid's tick, also in the lightbox. */
  selection: LightboxSelection
}

function toEntry(page: StagingPage, ignored: boolean, ocrTextByPageId: StagingArea["ocrTextByPageId"]): PageEntry {
  return {
    // The thumbnail shows both the way a set's page does (lib/page-verdict.ts).
    ignoredAt: ignored ? "ignored" : null,
    rescanRequestedAt: page.rescanRequested ? "requested" : null,
    id: page.id,
    name: page.name,
    jobId: "",
    cleanStatus:
      page.status === "done"
        ? "done"
        : page.status === "failed"
          ? "failed"
          : page.status === "processing"
            ? "cleaning"
            : "queued",
    activeStage: null,
    updatedAt: page.updatedAt ?? undefined,
    images: page.images,
    hasOriginal: page.hasOriginal,
    scanCut: page.scanCut ? true : null,
    ocrText: ocrTextByPageId[page.id],
    duplicates: page.duplicateIds.map((id) => ({
      id,
      name: page.name,
      jobId: "",
      cleanStatus: "done",
      activeStage: null,
      ocrText: ocrTextByPageId[id],
    })),
  }
}

type LinkLike = ComponentType<{ href: string; children: ReactNode }>
// The host passes next/link; stories use this plain anchor.
const PlainLink: LinkLike = ({ href, children }) => <a href={href}>{children}</a>

// At least two pages a row, also on a phone inside a suggestion's frame.
const gridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(min(150px, calc(50% - var(--space-3))), 1fr))",
  gap: "var(--space-3)",
} as const

/** A cluster's heading: only when there is more than one kind of page in
 *  the section to tell apart, or the pages share something. */
function clusterHeading(cluster: StagingCluster, clustersInSection: number): string | null {
  if (cluster.kind === "catalog") return `Samme katalognummer: ${cluster.label}`
  if (cluster.kind === "order") return `Samme ordrenummer: ${cluster.label}`
  if (cluster.kind === "title") return `Samme tittel: «${cluster.label}»`
  return clustersInSection > 1 ? "Løse ark" : null
}

/**
 * The staging area's pages and the bar that places them (docs/use-cases.md,
 * UC-7). Pages that may belong to a note set come first, one group per set,
 * with that set one click away. One selection (`useMultiSelect`) spans every
 * group and section, so a range or the arrow keys cross from one to the
 * next. What a member decides (`onPlace`, `onAccept`, `onDismiss`,
 * `onIgnore`, `onRescan`) shows at once: the host changes `area` and saves it
 * behind the page. The others are waited for. The lightbox comes from the
 * host too, since it calls server actions a story cannot load.
 */
export function StagingAreaView({
  area,
  pickable,
  onPlace,
  onAccept,
  onDismiss,
  onRerunOcr,
  onResort,
  onRotate,
  onIgnore,
  onRescan,
  lightbox,
  LinkComponent: Link = PlainLink,
}: {
  area: StagingArea
  pickable: PickableSet[]
  /** Answers with the set they go to: also a new one has its id at once. */
  onPlace: (fileIds: string[], target: PlaceTarget, then: SavedBehind) => string
  /** "Legg i notesettet" on a suggestion. */
  onAccept: (fileIds: string[], noteSetId: string, then: SavedBehind) => void
  /** "Ikke her": never suggest these pages for these sets again. */
  onDismiss: (fileIds: string[], noteSetIds: string[]) => void
  /** "Kjør OCR på nytt" in the bar's menu: read the pages again from the raw scan. */
  onRerunOcr: (fileIds: string[]) => Promise<{ queued: number }>
  /** "Sorter på nytt": the batch grouping runs again on the pages. */
  onResort: (fileIds: string[]) => Promise<{ noteSetIds: string[]; sorted: number }>
  /** "Roter": turn the pages' images, then read them again. */
  onRotate: (
    pages: Array<{ id: string; updatedAt: number | null }>,
    rotation: 90 | 180 | 270,
  ) => Promise<{ turned: number; failed: number }>
  /** "Ignorer" (true) or "Ta med igjen" (false). */
  onIgnore: (fileIds: string[], ignored: boolean, then: SavedBehind) => void
  /** "Trenger ny skann" (true) or "Fjern merket" (false). */
  onRescan: (fileIds: string[], requested: boolean, then: SavedBehind) => void
  /** `onGathered` is for pages gathered in the lightbox by a line of text. */
  lightbox?: (props: StagingLightboxProps, onGathered: (result: Gathered) => void) => ReactNode
  LinkComponent?: LinkLike
}) {
  const { suggestions, sections, ocrTextByPageId } = area
  const [showIgnored, setShowIgnored] = useState(false)
  const active = [...suggestions.flatMap((s) => s.pages), ...sections.flatMap((s) => s.pages)]
  const ignoredIds = new Set(area.ignored.map((p) => p.id))
  // Ignored pages join the selection only while their section is open.
  const pages = showIgnored ? [...active, ...area.ignored] : active
  const entries = pages.map((p) => toEntry(p, ignoredIds.has(p.id), ocrTextByPageId))
  const ids = pages.map((p) => p.id)
  // The open page by id, not by place: pages leave the list while the
  // lightbox is open (the picker opens over it), and it goes on to the next.
  const [openId, setOpenId] = useState<string | null>(null)
  const shownIds = useRef(ids)
  const openNow = openId === null ? null : pageAfterRemoval(shownIds.current, ids, openId)
  const idsKey = ids.join(" ")
  useEffect(() => {
    shownIds.current = idsKey ? idsKey.split(" ") : []
    if (openNow !== openId) setOpenId(openNow)
  }, [idsKey, openNow, openId])
  const open = openNow === null ? null : ids.indexOf(openNow)
  const [pickerFor, setPickerFor] = useState<{ ids: string[]; candidateIds: string[] } | null>(null)
  // Pages being sorted, read or turned again. Only the server knows how that
  // ends, so nothing else is done to those pages meanwhile; the rest are free.
  const [working, setWorking] = useState<ReadonlySet<string>>(() => new Set())
  const [error, setError] = useState<string | null>(null)
  const [placed, setPlaced] = useState<Placed | null>(null)
  const [notice, setNotice] = useState<ReactNode>(null)

  const multi = useMultiSelect({
    ids,
    onOpen: setOpenId,
  })

  const setLabel = (id: string) => {
    const set = pickable.find((s) => s.id === id)
    return set ? pickableSetLabel(set) : "notesettet"
  }

  const chooseSet = (ids: string[]) => {
    const candidates = ids.map((id) => suggestions.find((group) => group.pages.some((page) => page.id === id))?.setIds ?? [])
    setPickerFor({ ids, candidateIds: (candidates[0] ?? []).filter((id) => candidates.every((list) => list.includes(id))) })
  }

  // A decision about pages: they move at once, the bar and the picker close,
  // and the host saves it behind. When that fails the pages are back, the host
  // says so, and what was said here is taken away again.
  const say = (said: ReactNode, where: Placed | null = null) => {
    setPlaced(where)
    setNotice(said)
    setError(null)
    setPickerFor(null)
    multi.clear()
  }
  const place = (fileIds: string[], target: PlaceTarget) => {
    const now: Placed = { noteSetId: "", count: fileIds.length, isNew: target.kind === "new", saved: false }
    now.noteSetId = onPlace(fileIds, target, thenFor(now))
    say(null, now)
  }
  const accept = (fileIds: string[], noteSetId: string) => {
    const now: Placed = { noteSetId, count: fileIds.length, isNew: false, saved: false }
    onAccept(fileIds, noteSetId, thenFor(now))
    say(null, now)
  }
  const thenFor = (now: Placed): SavedBehind => ({
    onSaved: () => setPlaced((shown) => (shown === now ? { ...now, saved: true } : shown)),
    onFailed: () => setPlaced((shown) => (shown === now ? null : shown)),
  })
  const takeBack = (said: string): SavedBehind => ({
    onFailed: () => setNotice((shown: ReactNode) => (shown === said ? null : shown)),
  })
  const picked = () => [...multi.selected]
  const pickedPages = () => pages.filter((p) => multi.isSelected(p.id))
  const ignore = (ignored: boolean) => {
    const ids = picked().filter((id) => ignoredIds.has(id) !== ignored)
    const said = ignored
      ? `${pagesText(ids.length)} er ignorert. De ligger under «Ignorerte sider» nederst.`
      : `${pagesText(ids.length)} er tatt med igjen.`
    onIgnore(ids, ignored, takeBack(said))
    say(said)
  }
  const rescan = (requested: boolean) => {
    const ids = picked()
    const said = requested
      ? `${pagesText(ids.length)} er merket: trenger ny skann. De står på listen over sider som skal skannes på nytt.`
      : `Merket er fjernet fra ${pagesText(ids.length)}.`
    onRescan(ids, requested, takeBack(said))
    say(said)
  }
  const dismiss = (suggestion: StagingSuggestion) => {
    const ids = suggestion.pages.map((p) => p.id)
    onDismiss(ids, suggestion.setIds)
    setError(null)
    multi.set([...multi.selected].filter((id) => !ids.includes(id)))
  }

  // Work the member waits for: says that it started, then how it went.
  const start = async (ids: string[], started: string, work: () => Promise<ReactNode>) => {
    const without = (set: ReadonlySet<string>) => new Set([...set].filter((id) => !ids.includes(id)))
    setWorking((now) => new Set([...now, ...ids]))
    say(started)
    try {
      const said = await work()
      setPlaced(null)
      setNotice(said)
    } catch (err) {
      setNotice((shown: ReactNode) => (shown === started ? null : shown))
      setError(errorMessage(err, "Noe gikk galt"))
    } finally {
      setWorking(without)
    }
  }
  const rerunOcr = () => {
    const ids = picked()
    return start(ids, `${pagesText(ids.length)} settes i kø for å leses på nytt …`, async () => {
      const { queued } = await onRerunOcr(ids)
      return queued === 0
        ? "Ingen av sidene kunne leses på nytt nå. Sider som allerede behandles, hoppes over."
        : `${pagesText(queued)} leses på nytt. Gruppene og forslagene oppdateres når de er ferdige.`
    })
  }
  const resort = () => {
    const ids = picked().filter((id) => !ignoredIds.has(id))
    return start(ids, `Sorterer ${pagesText(ids.length)} på nytt …`, async () => {
      const { noteSetIds, sorted } = await onResort(ids)
      if (noteSetIds.length === 0) {
        return "Ingen av sidene ble sortert. De leser ikke tydelig nok som én sang; legg dem i et notesett for hånd."
      }
      return (
        <>
          {pagesText(sorted)} ble {noteSetIds.length === 1 ? "et nytt notesett" : `${noteSetIds.length} nye notesett`}
          , som analyseres nå.{" "}
          {noteSetIds.length === 1 && <Link href={`/notesett/${noteSetIds[0]}`}>Åpne det</Link>}
        </>
      )
    })
  }
  const rotate = (rotation: 90 | 180 | 270) => {
    const all = pickedPages()
    // Only a page that has been read has an image to turn.
    const ready = all.filter((p) => p.status === "done" || p.status === "failed")
    return start(all.map((p) => p.id), `Roterer ${pagesText(ready.length)} …`, async () => {
      const { turned, failed } = await onRotate(
        ready.map((p) => ({ id: p.id, updatedAt: p.updatedAt })),
        rotation,
      )
      const skipped = all.length - ready.length + failed
      return `${pagesText(turned)} er rotert og leses på nytt.${skipped > 0 ? ` ${pagesText(skipped)} kunne ikke roteres.` : ""}`
    })
  }

  const count = multi.count
  const anyIgnored = pages.some((p) => multi.isSelected(p.id) && ignoredIds.has(p.id))
  const anyActive = pages.some((p) => multi.isSelected(p.id) && !ignoredIds.has(p.id))
  const allRescan = count > 0 && pages.every((p) => !multi.isSelected(p.id) || p.rescanRequested === true)
  const noun = count === 1 ? "side" : "sider"
  const anyWorking = [...multi.selected].some((id) => working.has(id))

  const toggleAll = (ids: string[]) => {
    const allTicked = ids.every((id) => multi.isSelected(id))
    multi.set(allTicked ? [...multi.selected].filter((id) => !ids.includes(id)) : [...multi.selected, ...ids])
  }
  const thumbnails = (shown: StagingPage[]) => (
    <div style={gridStyle}>
      {shown.map((page) => (
        <div key={page.id} style={{ opacity: working.has(page.id) ? 0.5 : undefined }}>
          <PageThumbnail
            page={toEntry(page, ignoredIds.has(page.id), ocrTextByPageId)}
            onClick={() => undefined}
            showCategory={false}
            selection={{
              item: multi.itemProps(page.id),
              checkbox: multi.checkboxProps(page.id),
              selecting: multi.selecting,
            }}
          />
        </div>
      ))}
    </div>
  )

  return (
    // Room under the last row for the bar, so it never covers a page.
    <Flex direction="column" gap="5" style={{ paddingBottom: count > 0 ? 96 : undefined }}>
      {placed && (
        <Callout.Root color="green" size="1">
          <Callout.Text>
            <strong>{pagesText(placed.count)}</strong>{" "}
            {placed.isNew ? "ble et nytt notesett." : `ble lagt i «${setLabel(placed.noteSetId)}».`}{" "}
            {(placed.saved || !placed.isNew) && <Link href={`/notesett/${placed.noteSetId}`}>Åpne det</Link>}
          </Callout.Text>
        </Callout.Root>
      )}
      {notice && (
        <Callout.Root color="blue" size="1">
          <Callout.Text>{notice}</Callout.Text>
        </Callout.Root>
      )}
      {error && count === 0 && (
        <Callout.Root color="red" size="1">
          <Callout.Text>{error}</Callout.Text>
        </Callout.Root>
      )}

      {active.length === 0 ? (
        <Flex direction="column" align="center" gap="2" py="8">
          <Text size="3" color="gray" style={{ fontStyle: "italic" }}>
            Ingen usorterte sider.
          </Text>
          <Text size="2" color="gray">
            Alt som er lastet opp, ligger i et notesett.
          </Text>
        </Flex>
      ) : (
        <Flex direction="column" gap="6" {...multi.containerProps} aria-label="Usorterte sider">
          {suggestions.length > 0 && (
            <Flex id={SUGGESTIONS_ANCHOR} direction="column" gap="4" role="group" aria-label="Kan høre til et notesett">
              <Flex direction="column" gap="0">
                <Text size="3" weight="medium">
                  Kan høre til et notesett
                </Text>
                <Text size="1" color="gray">
                  Se hvorfor en side kan høre til et notesett. Velg riktig utgave når flere passer.
                </Text>
              </Flex>
              {suggestions.map((suggestion) => {
                const ids = suggestion.pages.map((p) => p.id)
                const one = suggestion.setIds.length === 1 ? suggestion.setIds[0] : null
                return (
                  <Flex
                    key={suggestion.setIds.join(" ")}
                    direction="column"
                    gap="3"
                    p="3"
                    role="group"
                    aria-label={`Kan høre til ${suggestion.setIds.map(setLabel).join(" eller ")}`}
                    style={{
                      background: "var(--gray-1)",
                      border: "1px solid var(--amber-a6)",
                      borderRadius: "var(--radius-4)",
                    }}
                  >
                    <Flex align="center" justify="between" gap="3" wrap="wrap">
                      <Flex direction="column" gap="0" style={{ minWidth: 220, flex: 1 }}>
                        <Text size="2" weight="medium">
                          {"Kan høre til "}
                          {suggestion.setIds.map((id, i) => (
                            <span key={id}>
                              {i > 0 && " eller "}
                              <Link href={`/notesett/${id}`}>{`«${setLabel(id)}»`}</Link>
                            </span>
                          ))}
                        </Text>
                        <Text size="1" color="gray">
                          {pagesText(suggestion.pages.length)} · {suggestionReasonText(suggestion.reasons)}
                          {!one && " · Flere mulige versjoner"}
                        </Text>
                      </Flex>
                      <Flex gap="2" align="center" wrap="wrap">
                        <Button size="1" variant="ghost" color="gray" onClick={() => toggleAll(ids)}>
                          {ids.every((id) => multi.isSelected(id)) ? "Fjern valg" : "Velg gruppen"}
                        </Button>
                        <Button
                          size="1"
                          variant="soft"
                          color="gray"
                          disabled={ids.some((id) => working.has(id))}
                          onClick={() => dismiss(suggestion)}
                          title={one
                            ? "Sidene blir liggende her, og blir ikke foreslått for dette notesettet igjen"
                            : "Sidene blir liggende her, og blir ikke foreslått for disse notesettene igjen"}
                        >
                          {one ? "Ikke her" : "Ingen av disse"}
                        </Button>
                        <Button
                          size="1"
                          variant="soft"
                          disabled={ids.some((id) => working.has(id))}
                          onClick={() =>
                            one ? accept(ids, one) : setPickerFor({ ids, candidateIds: suggestion.setIds })
                          }
                          title="Sidene legges i notesettet, som blir analysert på nytt"
                        >
                          {one ? "Legg i notesettet" : "Velg notesett…"}
                        </Button>
                      </Flex>
                    </Flex>
                    {thumbnails(suggestion.pages)}
                  </Flex>
                )
              })}
            </Flex>
          )}

          {sections.map((section: StagingSection) => {
            const ids = section.pages.map((p) => p.id)
            const allTicked = ids.every((id) => multi.isSelected(id))
            return (
              <Flex key={section.batchId} direction="column" gap="3" role="group" aria-label={section.label}>
                <Flex align="baseline" justify="between" gap="3" wrap="wrap">
                  <Flex direction="column" gap="0">
                    <Text size="3" weight="medium">
                      {section.label}
                    </Text>
                    <Text size="1" color="gray">
                      {pagesText(section.pages.length)} {CHANNEL_SOURCE[section.channel] ?? ""}{" "}
                      {formatWhen(section.createdAt)}
                      {section.movedFrom && (
                        <>
                          {" · fra "}
                          <Link href={`/notesett/${section.movedFrom.id}`}>
                            {section.movedFrom.title ?? "notesettet"}
                          </Link>
                        </>
                      )}
                    </Text>
                  </Flex>
                  <Button size="1" variant="ghost" color="gray" onClick={() => toggleAll(ids)}>
                    {allTicked ? "Fjern valg" : "Velg alle her"}
                  </Button>
                </Flex>
                {section.scanCutPages > 0 && <ScanCutNotice pages={section.scanCutPages} />}
                {section.clusters.map((cluster) => {
                  const clusterIds = cluster.pages.map((p) => p.id)
                  const heading = clusterHeading(cluster, section.clusters.length)
                  return (
                    <Flex
                      key={`${cluster.kind}:${cluster.label ?? ""}`}
                      direction="column"
                      gap="2"
                      role={heading ? "group" : undefined}
                      aria-label={heading ?? undefined}
                    >
                      {heading && (
                        <Flex align="center" gap="3" wrap="wrap">
                          <Text size="2" weight="medium">
                            {heading}
                          </Text>
                          <Text size="1" color="gray">
                            {cluster.pages.length} ark
                          </Text>
                          {cluster.kind !== "loose" && (
                            <Button size="1" variant="ghost" color="gray" onClick={() => toggleAll(clusterIds)}>
                              {clusterIds.every((id) => multi.isSelected(id)) ? "Fjern valg" : "Velg gruppen"}
                            </Button>
                          )}
                        </Flex>
                      )}
                      {thumbnails(cluster.pages)}
                    </Flex>
                  )
                })}
              </Flex>
            )
          })}
        </Flex>
      )}

      {area.ignored.length > 0 && (
        <Flex direction="column" gap="3" role="group" aria-label="Ignorerte sider">
          <Flex align="center" justify="between" gap="3" wrap="wrap">
            <Flex direction="column" gap="0">
              <Text size="3" weight="medium" color="gray">
                Ignorerte sider
              </Text>
              <Text size="1" color="gray">
                {pagesText(area.ignored.length)} som ikke venter på noe. De telles ikke og sorteres aldri inn i et
                notesett. Velg dem og «Ta med igjen» for å angre.
              </Text>
            </Flex>
            <Button size="1" variant="ghost" color="gray" onClick={() => setShowIgnored((v) => !v)}>
              {showIgnored ? "Skjul" : "Vis"}
            </Button>
          </Flex>
          {showIgnored && thumbnails(area.ignored)}
        </Flex>
      )}

      {count > 0 && (
        <div
          role="region"
          aria-label="Valgte sider"
          style={{
            position: "fixed",
            left: "50%",
            bottom: "var(--space-5)",
            transform: "translateX(-50%)",
            zIndex: 50,
            maxWidth: "calc(100vw - 32px)",
            background: "var(--color-panel-solid)",
            border: "var(--hairline)",
            borderRadius: "var(--radius-3)",
            boxShadow: "0 12px 32px -12px var(--gray-a8)",
            padding: "var(--space-3) var(--space-4)",
          }}
        >
          <Flex align="center" gap="4" wrap="wrap">
            <Flex direction="column" gap="0">
              <Text size="2" weight="medium">
                {count} {noun} valgt
              </Text>
              {anyWorking && (
                <Text size="1" color="gray">
                  Noen av sidene behandles nå
                </Text>
              )}
              {error && (
                <Text size="1" color="red">
                  {error}
                </Text>
              )}
            </Flex>
            <Flex gap="2" wrap="wrap">
              <Button variant="soft" color="gray" onClick={multi.clear}>
                Avbryt
              </Button>
              <Button
                variant="soft"
                onClick={() => chooseSet([...multi.selected])}
                disabled={anyWorking}
                title="Legg sidene i et notesett som finnes"
              >
                Legg i notesett…
              </Button>
              <Button
                variant="solid"
                color="bronze"
                onClick={() => place([...multi.selected], { kind: "new" })}
                disabled={anyWorking}
                title="Sidene blir et nytt notesett, som analyseres for seg"
              >
                Nytt notesett
              </Button>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger disabled={anyWorking}>
                  <IconButton variant="soft" color="gray" aria-label="Flere handlinger" title="Flere handlinger">
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
                      <circle cx="3.25" cy="8" r="1.25" fill="currentColor" />
                      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
                      <circle cx="12.75" cy="8" r="1.25" fill="currentColor" />
                    </svg>
                  </IconButton>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content align="end">
                  <DropdownMenu.Item onSelect={() => void resort()} disabled={!anyActive}>
                    Sorter på nytt
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => void rerunOcr()}>Kjør OCR på nytt</DropdownMenu.Item>
                  <DropdownMenu.Sub>
                    <DropdownMenu.SubTrigger>Roter</DropdownMenu.SubTrigger>
                    <DropdownMenu.SubContent>
                      <DropdownMenu.Item onSelect={() => void rotate(90)}>90° med klokka</DropdownMenu.Item>
                      <DropdownMenu.Item onSelect={() => void rotate(270)}>90° mot klokka</DropdownMenu.Item>
                      <DropdownMenu.Item onSelect={() => void rotate(180)}>180°</DropdownMenu.Item>
                    </DropdownMenu.SubContent>
                  </DropdownMenu.Sub>
                  <DropdownMenu.Separator />
                  {allRescan ? (
                    <DropdownMenu.Item onSelect={() => rescan(false)}>Fjern merket for ny skann</DropdownMenu.Item>
                  ) : (
                    <DropdownMenu.Item onSelect={() => rescan(true)} disabled={!anyActive}>
                      Trenger ny skann
                    </DropdownMenu.Item>
                  )}
                  {anyActive && <DropdownMenu.Item onSelect={() => ignore(true)}>Ignorer</DropdownMenu.Item>}
                  {anyIgnored && (
                    <DropdownMenu.Item onSelect={() => ignore(false)}>Ta med igjen</DropdownMenu.Item>
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            </Flex>
          </Flex>
        </div>
      )}

      {open !== null &&
        open >= 0 &&
        lightbox?.(
          {
            pages: entries,
            index: open,
            onClose: () => setOpenId(null),
            onNavigate: (i) => setOpenId(ids[i] ?? null),
            onMovePage: (id) => chooseSet([id]),
            moveOverLightbox: true,
            selection: {
              isSelected: multi.isSelected,
              toggle: (id) => multi.toggle(id),
              count,
              onMoveSelected: () => chooseSet([...multi.selected]),
            },
          },
          ({ noteSetId, moved, isNew }) => say(null, { noteSetId, count: moved, isNew, saved: true }),
        )}

      <NoteSetPicker
        open={pickerFor !== null}
        onOpenChange={(o) => {
          if (!o) setPickerFor(null)
        }}
        title={pickerFor?.ids.length === 1 ? "Hvor hører siden til?" : `Hvor hører ${pickerFor?.ids.length ?? 0} sider til?`}
        description="Sidene legges dit, og notesettet blir analysert på nytt."
        sets={pickable}
        excludeId=""
        candidateIds={pickerFor?.candidateIds ?? []}
        onPick={async (set) => {
          if (pickerFor?.candidateIds.includes(set.id)) accept(pickerFor.ids, set.id)
          else place(pickerFor?.ids ?? [], { kind: "existing", noteSetId: set.id })
        }}
        onPickNew={async () => place(pickerFor?.ids ?? [], { kind: "new" })}
      />
    </Flex>
  )
}
