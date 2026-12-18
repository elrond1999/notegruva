"use client"

import type { ComponentType, CSSProperties, ReactNode } from "react"
import { Badge, Flex, Progress, Text } from "@radix-ui/themes"
import { cleanCreditNames } from "@notegruva/core/credit-names"
import { displayTitle } from "@/lib/display-title"
import { fallBackToImageRoute, fileImageUrl } from "@/lib/file-image"
import { NEW_MARKER_TEXT, type NewMarker } from "@/lib/new-marker"
import type { NoteSetStatus } from "@/lib/note-set-status"
import { NoteSetStatusBadge } from "./note-set-status-badge"
import { NoteSpinner } from "./note-spinner"

/** A batch's staging set: pages are still arriving (`open`) or about to be
 *  sorted (`closed`). The card shows progress instead of a file count. */
export interface StagingState {
  batchId: string
  status: "open" | "closed"
  /** Pages that reached a terminal state (done or failed). */
  processed: number
  total: number
}

/** A set the Styreportalen queue holds: the step it is on, and how far (null while it waits). */
export interface CardSync {
  detail: string
  percent: number | null
}

export interface NoteSetCardViewProps {
  id: string
  title: string | null
  composer: string[] | null
  lyricist: string[] | null
  arranger: string[] | null
  recordingArtist: string[] | null
  fileCount: number
  coverFileId: string | null
  /** Cache-bust token for the cover thumbnail — the note set's updatedAt (epoch
   *  ms), which bumps whenever a page in the set is edited/reprocessed. */
  coverVersion?: number | null
  /** Signed link to the cover's preview (lib/page-image-links.ts). Without
   *  it the image route is used. */
  coverSrc?: string
  /** Where the set stands in the workflow (lib/note-set-status.ts). */
  status: NoteSetStatus
  /** One line of context for the status, shown on hover: "mangler Tuba". */
  statusDetail?: string | null
  /** A warning shown beside the status: "5 ukategorisert"
   *  (`noteSetStatusWarning`). */
  statusWarning?: string | null
  /** Synced, then given new pages by batch sorting: the archive is behind. */
  pagesAddedAfterSync?: boolean
  /** "Ny" / "Nye sider": arrived by batch and nobody opened it since. */
  newMarker?: NewMarker
  /** Set when this card is a batch's staging set. */
  staging?: StagingState
  /** Set while the set uploads to Styreportalen, or waits in the queue to. */
  sync?: CardSync
  /** Ticked for "Slå sammen": the card gets an accent outline. */
  selected?: boolean
  /** Top-right controls (merge tick box, delete); a slot so the view stays
   *  storyable. */
  controls?: ReactNode
  /** An action in the footer, e.g. "Sorter nå" on an open batch. */
  footerAction?: ReactNode
  /** The page passes Next's `Link`; stories use the plain anchor. */
  LinkComponent?: ComponentType<{ href: string; style?: CSSProperties; children: ReactNode }>
}

const CREDIT_LABELS: Record<string, string> = {
  composer: "Komponist",
  lyricist: "Tekst",
  arranger: "Arr.",
  recordingArtist: "Originalartist",
}

const footerLabel = {
  fontSize: 10,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
} as const

function PlainLink({ href, style, children }: { href: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <a href={href} style={style}>
      {children}
    </a>
  )
}

/** The note set card as the home page grid shows it: cover, title, credits,
 *  and a footer with its states. Presentational; see note-set-card.tsx. */
export function NoteSetCardView({
  id,
  title,
  composer,
  lyricist,
  arranger,
  recordingArtist,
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
  controls,
  footerAction,
  LinkComponent = PlainLink,
}: NoteSetCardViewProps) {
  const { main, subtitle } = displayTitle(title || "Uten tittel")
  const Link = LinkComponent
  const credits: Array<[string, string[]]> = [
    ["composer", cleanCreditNames(composer ?? [])],
    ["lyricist", cleanCreditNames(lyricist ?? [])],
    ["arranger", cleanCreditNames(arranger ?? [])],
    ["recordingArtist", cleanCreditNames(recordingArtist ?? [])],
  ].filter(([, v]) => v.length > 0) as Array<[string, string[]]>

  const hasTitle = !!title

  return (
    <div
      className="editorial-card"
      style={{
        position: "relative",
        ...(selected && { borderColor: "var(--accent-9)", boxShadow: "0 0 0 1px var(--accent-9)" }),
      }}
    >
      <Link href={`/notesett/${id}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
        <div className="poster-frame" style={{ position: "relative" }}>
          {coverFileId ? (
            <img
              src={coverSrc ?? fileImageUrl(coverFileId, "preview", coverVersion)}
              onError={fallBackToImageRoute(coverFileId, "preview", coverVersion)}
              alt=""
            />
          ) : (
            <Text size="2" color="gray" style={{ fontStyle: "italic" }}>
              Tomt
            </Text>
          )}
          {sync && <SyncBand sync={sync} />}
        </div>

        <Flex direction="column" gap="1" p="4" style={{ minHeight: 110 }}>
          <Text
            as="p"
            className="editorial-title"
            style={{
              fontSize: "var(--font-size-5)",
              fontStyle: hasTitle ? "normal" : "italic",
              color: hasTitle ? "var(--gray-12)" : "var(--gray-9)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              margin: 0,
            }}
          >
            {main}
            {subtitle && <span className="set-title-subtitle">{subtitle}</span>}
          </Text>

          <Flex direction="column" gap="0" mt="1">
            {credits.map(([field, names]) => (
              <Text
                key={field}
                as="p"
                size="1"
                color="gray"
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  margin: 0,
                  lineHeight: 1.4,
                }}
              >
                <span
                  style={{
                    fontFamily: "var(--heading-font-family)",
                    fontStyle: "italic",
                    color: "var(--gray-11)",
                    marginRight: 6,
                  }}
                >
                  {CREDIT_LABELS[field]}
                </span>
                {names.join(", ")}
              </Text>
            ))}
          </Flex>

          <Flex
            align="center"
            justify="between"
            gap="2"
            wrap="wrap"
            style={{ marginTop: "auto", paddingTop: "var(--space-2)" }}
          >
            <span
              style={{
                ...footerLabel,
                letterSpacing: "0.18em",
                color: "var(--gray-10)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {staging
                ? `${staging.processed} av ${staging.total} ${staging.total === 1 ? "side" : "sider"} behandlet`
                : `${fileCount} ${fileCount === 1 ? "fil" : "filer"}`}
            </span>
            {staging?.status === "closed" && (
              <Badge color="amber" variant="soft" size="2">
                Sorteres…
              </Badge>
            )}
            {footerAction}
            {/* A staging set says what it is doing in its own words above. */}
            {(pagesAddedAfterSync || !staging) && (
              <Flex gap="1" wrap="wrap" justify="end">
                {pagesAddedAfterSync && (
                  <Badge
                    color="amber"
                    variant="soft"
                    size="2"
                    title="Notesettet har fått nye sider etter at det ble synkronisert"
                  >
                    Nye sider etter synk
                  </Badge>
                )}
                {!staging && statusWarning && (
                  <Badge color="amber" variant="soft" size="2" title="Sidene ligger under Ukategorisert i notesettet">
                    {statusWarning}
                  </Badge>
                )}
                {!staging && <NoteSetStatusBadge status={status} detail={statusDetail} size="2" />}
              </Flex>
            )}
          </Flex>
        </Flex>
      </Link>

      {newMarker && !staging && (
        <div style={{ position: "absolute", top: 8, left: 8 }}>
          <Badge color="amber" variant="solid" size="1" title="Ingen har sett på dette ennå">
            {NEW_MARKER_TEXT[newMarker]}
          </Badge>
        </div>
      )}

      {controls && <div style={{ position: "absolute", top: 8, right: 8 }}>{controls}</div>}
    </div>
  )
}

/** Across the foot of the cover while the set uploads: what the sync is doing now. */
function SyncBand({ sync }: { sync: CardSync }) {
  const waiting = sync.percent === null
  return (
    <Flex
      direction="column"
      gap="2"
      p="3"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        background: "var(--color-panel-solid)",
        borderTop: "var(--hairline)",
      }}
    >
      <Flex align="center" gap="2" style={{ minWidth: 0 }}>
        <span style={{ color: waiting ? "var(--gray-9)" : "var(--accent-11)", display: "flex", flexShrink: 0 }}>
          {waiting ? (
            <svg width="16" height="16" viewBox="0 0 18 18" aria-label="Venter">
              <circle cx="9" cy="9" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          ) : (
            <NoteSpinner size={16} label="Laster opp" />
          )}
        </span>
        <Text size="1" color="gray" truncate style={{ fontVariantNumeric: "tabular-nums" }}>
          {sync.detail}
        </Text>
      </Flex>
      {!waiting && <Progress value={sync.percent ?? 0} size="1" color="bronze" radius="full" />}
    </Flex>
  )
}
