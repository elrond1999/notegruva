"use client"

import type { ComponentType, CSSProperties, ReactNode } from "react"
import { Badge, Progress, Text } from "@radix-ui/themes"
import { cleanCreditNames } from "@notegruva/core/credit-names"
import { displayTitle } from "@/lib/display-title"
import { fallBackToImageRoute, fileImageUrl } from "@/lib/file-image"
import { NEW_MARKER_TEXT } from "@/lib/new-marker"
import type { NoteSetCardViewProps } from "./note-set-card-view"
import { NoteSetStatusBadge } from "./note-set-status-badge"

export interface NoteSetRowViewProps extends Omit<NoteSetCardViewProps, "footerAction" | "LinkComponent"> {
  /** Voices with a scan, and voices on the overview page (0 when there is none). */
  voicesFound: number
  edition?: string
  voicesTotal: number
  /** Tick box before the thumbnail. */
  checkbox?: ReactNode
  /** An action after the badges, e.g. "Sorter nå" on an open batch. */
  rowAction?: ReactNode
  LinkComponent?: ComponentType<{
    href: string
    className?: string
    style?: CSSProperties
    children: ReactNode
  }>
}

function PlainLink({
  href,
  className,
  style,
  children,
}: {
  href: string
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  return (
    <a href={href} className={className} style={style}>
      {children}
    </a>
  )
}

/** Why a set with no overview page sits low in the list (lib/note-set-ranking.ts). */
const NO_OVERVIEW_WHY =
  "Uten oversiktsside kan ikke Notegruva sjekke at alle stemmene er med. Derfor ligger notesettet under de som har en."

/** Past this many voices the squares get too thin, so the bar is one fill. */
const MAX_SQUARES = 40

/** One square per voice: found ones filled, missing ones empty. */
function VoiceBar({ found, total }: { found: number; total: number }) {
  const shown = Math.min(found, total)
  if (total > MAX_SQUARES) {
    return <Progress value={(shown / total) * 100} size="1" color="green" radius="full" aria-hidden />
  }
  return (
    <div className="set-row-voices" aria-hidden>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-found={i < shown || undefined} />
      ))}
    </div>
  )
}

/**
 * A note set as one row of the home page list: tick box, small cover, title,
 * how many voices are found, pages, and the status. Many sets fit on one
 * screen, also on a phone, so the director can see which sets are worth
 * working on. Presentational; see note-set-row.tsx. Layout lives in
 * globals.css (`.set-row`): one line on a wide screen, two on a tablet or a
 * phone. The title is never cut: it wraps.
 */
export function NoteSetRowView({
  id,
  title,
  edition,
  arranger,
  composer,
  fileCount,
  coverFileId,
  coverVersion,
  coverSrc,
  status,
  statusDetail,
  statusWarning,
  pagesAddedAfterSync,
  newMarker,
  staging,
  sync,
  selected,
  voicesFound,
  voicesTotal,
  checkbox,
  controls,
  rowAction,
  LinkComponent = PlainLink,
}: NoteSetRowViewProps) {
  const { main, subtitle } = displayTitle(title || "Uten tittel")
  const Link = LinkComponent
  const arrangers = cleanCreditNames(arranger ?? [])
  const credit = arrangers.length ? `Arr. ${arrangers.join(", ")}` : cleanCreditNames(composer ?? []).join(", ")
  const analyzed = !staging && !sync && status !== "collecting" && status !== "processing" && status !== "failed"

  let coverage: ReactNode = null
  if (staging) {
    coverage = (
      <span className="set-row-coverage-text">
        {staging.processed} av {staging.total} behandlet
      </span>
    )
  } else if (sync) {
    coverage =
      sync.percent === null ? (
        <span className="set-row-coverage-text">{sync.detail}</span>
      ) : (
        <Progress value={sync.percent} size="1" color="bronze" radius="full" aria-label={sync.detail} />
      )
  } else if (status === "processing" && statusDetail) {
    // The step it is at, in the words every other place uses (`processingStep`).
    coverage = <span className="set-row-coverage-text">{statusDetail}</span>
  } else if (analyzed && voicesTotal > 0) {
    coverage = <VoiceBar found={voicesFound} total={voicesTotal} />
  } else if (analyzed) {
    coverage = (
      <span className="set-row-coverage-text set-row-no-overview" role="note" title={NO_OVERVIEW_WHY}>
        ⓘ Ingen oversiktsside
      </span>
    )
  }

  return (
    <div className="set-row" data-selected={selected || undefined}>
      <div className="set-row-check">{checkbox}</div>

      <div className="set-row-thumb">
        {coverFileId && (
          <img
            src={coverSrc ?? fileImageUrl(coverFileId, "preview", coverVersion)}
            onError={fallBackToImageRoute(coverFileId, "preview", coverVersion)}
            alt=""
            loading="lazy"
          />
        )}
      </div>

      <div className="set-row-title">
        <Link href={`/notesett/${id}`} className="set-row-link">
          <Text
            as="span"
            size="2"
            weight="medium"
            className="set-row-name"
            style={{
              fontStyle: title ? "normal" : "italic",
              color: title ? "var(--gray-12)" : "var(--gray-9)",
            }}
          >
            {main}
            {edition && <span className="set-title-subtitle">{edition}</span>}
            {subtitle && <span className="set-title-subtitle">{subtitle}</span>}
          </Text>
        </Link>
        {newMarker && !staging && (
          <Badge color="amber" variant="solid" size="1" title="Ingen har sett på dette ennå">
            {NEW_MARKER_TEXT[newMarker]}
          </Badge>
        )}
        {credit && (
          <Text as="span" size="1" color="gray" truncate className="set-row-credit">
            {credit}
          </Text>
        )}
      </div>

      {/* Its own grid cells on a wide screen; one shared line on a phone. */}
      <div className="set-row-meta">
        <div className="set-row-count">
          {analyzed && voicesTotal > 0 && (
            <span className="set-row-count-main">
              {Math.min(voicesFound, voicesTotal)}/{voicesTotal}
            </span>
          )}
          <span className="set-row-count-sub">
            {fileCount} {fileCount === 1 ? "side" : "sider"}
          </span>
        </div>
        <div className="set-row-coverage" title={statusDetail ?? undefined}>
          {coverage}
        </div>

        <div className="set-row-badges">
          {staging?.status === "closed" && (
            <Badge color="amber" variant="soft" size="1">
              Sorteres…
            </Badge>
          )}
          {rowAction}
          {pagesAddedAfterSync && (
            <Badge
              color="amber"
              variant="soft"
              size="1"
              title="Notesettet har fått nye sider etter at det ble synkronisert"
            >
              Nye sider etter synk
            </Badge>
          )}
          {!staging && statusWarning && (
            <Badge color="amber" variant="soft" size="1" title="Sidene ligger under Ukategorisert i notesettet">
              {statusWarning}
            </Badge>
          )}
          {!staging && <NoteSetStatusBadge status={status} detail={statusDetail} size="1" />}
        </div>
      </div>

      <div className="set-row-controls">{controls}</div>
    </div>
  )
}
