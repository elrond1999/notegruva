"use client"

import type { ComponentType, CSSProperties, ReactNode } from "react"
import { Badge, Flex, Table, Text } from "@radix-ui/themes"
import { NoteSpinner } from "@/app/_components/note-spinner"
import { CHANNEL_LABEL, formatBytes, formatWhen } from "@/lib/batch-labels"
import { NEW_MARKER_TEXT } from "@/lib/new-marker"
import { NoteSetStatusBadge } from "@/app/_components/note-set-status-badge"
import type {
  BatchDocumentSummary,
  BatchSetSummary,
  BatchState,
  BatchSummary,
} from "@/lib/batch-summary"
import { REVIEW_REASON_TEXT } from "@/app/notesett/_components/review-card"
import { ScanCutNotice } from "@/app/_components/scan-cut-notice"
import { STAGING_HREF } from "@/lib/staging-href"

type BadgeColor = "orange" | "blue" | "green" | "gray" | "amber" | "red"

export const BATCH_STATE_TEXT: Record<BatchState, { label: string; color: BadgeColor }> = {
  receiving: { label: "tar imot", color: "orange" },
  sorting: { label: "sorteres", color: "blue" },
  processing: { label: "behandles", color: "orange" },
  ready: { label: "klar", color: "green" },
  empty: { label: "ingen lesbare filer", color: "gray" },
}

/** What the batch did to the set. Shown once the "Ny" marker has cleared;
 *  until then the marker says the same thing louder. */
const KIND_TEXT: Record<BatchSetSummary["kind"], { label: string; color: BadgeColor } | null> = {
  new: { label: "nytt notesett", color: "green" },
  added: { label: "fikk nye sider", color: "blue" },
  // A review set carries its reason instead.
  review: null,
}

/** Stages where the set is still moving on its own, shown with a spinner. */
const MOVING = new Set(["collecting", "processing", "syncing"])

type LinkLike = ComponentType<{ href: string; style?: CSSProperties; children: ReactNode }>

function PlainLink({ href, style, children }: { href: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <a href={href} style={style}>
      {children}
    </a>
  )
}

export interface BatchCardProps {
  batch: BatchSummary
  /** The page passes Next's `Link`; stories use the plain anchor. */
  LinkComponent?: LinkLike
  /** "Sorter nå" for a batch still receiving. A slot: it needs a server action. */
  sortNow?: ReactNode
  /** Controls for every unsorted page of the batch at once. */
  unsortedActions?: ReactNode
  /** Controls per uploaded file (retry failed pages, place unsorted ones). */
  documentActions?: (document: BatchDocumentSummary) => ReactNode
  /** Controls per note set (the review decisions). */
  setActions?: (set: BatchSetSummary) => ReactNode
}

/**
 * One ingest batch in the files view: when and where it came from, what it
 * is doing, each uploaded file with its pages and where they went, and the
 * note sets it produced. Presentational; interactive controls come in as
 * slots so this stays storyable (see .claude/skills/preview-ui).
 */
export function BatchCard({
  batch,
  LinkComponent = PlainLink,
  sortNow,
  unsortedActions,
  documentActions,
  setActions,
}: BatchCardProps) {
  const Link = LinkComponent
  const state = BATCH_STATE_TEXT[batch.state]
  const fileCount = batch.documents.length

  return (
    <Flex
      direction="column"
      gap="3"
      p="4"
      style={{
        background: "var(--gray-1)",
        border: "1px solid var(--gray-a5)",
        borderRadius: "var(--radius-4)",
      }}
    >
      <Flex align="center" gap="3" wrap="wrap">
        <Text size="3" weight="medium">
          {CHANNEL_LABEL[batch.channel] ?? batch.channel}
        </Text>
        <Text size="2" color="gray">
          {formatWhen(batch.createdAt)} · {fileCount} {fileCount === 1 ? "fil" : "filer"}
        </Text>
        <Badge color={state.color} variant="soft" size="1">
          {state.label}
        </Badge>
        {batch.unsortedPages > 0 && (
          <Badge color="amber" variant="soft" size="1">
            {batch.unsortedPages} {batch.unsortedPages === 1 ? "side" : "sider"} usortert
          </Badge>
        )}
        {batch.notifiedAt && (
          <Text size="1" color="gray">
            varslet {formatWhen(batch.notifiedAt)}
          </Text>
        )}
        {sortNow && <div style={{ marginLeft: "auto" }}>{sortNow}</div>}
      </Flex>

      {batch.scanCutPages > 0 && <ScanCutNotice pages={batch.scanCutPages} />}

      {batch.unsortedPages > 0 && (
        <Flex align="center" gap="3" wrap="wrap">
          <Text size="2" color="gray" style={{ maxWidth: "60ch" }}>
            Ingen tittel kunne leses på {batch.unsortedPages === 1 ? "én side" : "disse sidene"}. De
            venter under <Link href={STAGING_HREF}>Usorterte sider</Link>, der du kan se dem side for
            side, til noen legger dem i et notesett eller en senere skanning gjør det mulig å sortere
            dem.
          </Text>
          {unsortedActions && <div style={{ marginLeft: "auto" }}>{unsortedActions}</div>}
        </Flex>
      )}

      {batch.documents.length > 0 && (
        <Table.Root variant="surface" size="1">
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeaderCell>Fil</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Størrelse</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Sider</Table.ColumnHeaderCell>
              <Table.ColumnHeaderCell>Havnet i</Table.ColumnHeaderCell>
              {documentActions && <Table.ColumnHeaderCell />}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {batch.documents.map((document) => (
              <Table.Row key={document.id}>
                <Table.Cell>
                  <Text
                    size="2"
                    style={{
                      display: "block",
                      maxWidth: 320,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={document.name}
                  >
                    {document.name}
                  </Text>
                </Table.Cell>
                <Table.Cell>
                  <Text size="2" color="gray">
                    {formatBytes(document.size)}
                  </Text>
                </Table.Cell>
                <Table.Cell>
                  <Flex align="center" gap="2" wrap="wrap">
                    <Text size="2" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {document.pages.total === 0
                        ? "–"
                        : `${document.pages.done} av ${document.pages.total}`}
                    </Text>
                    {document.pages.active > 0 && <NoteSpinner size={14} />}
                    {document.pages.failed > 0 && (
                      <Badge color="red" variant="soft" size="1">
                        {document.pages.failed} feilet
                      </Badge>
                    )}
                  </Flex>
                </Table.Cell>
                <Table.Cell>
                  {batch.status !== "grouped" ? (
                    <Text size="2" color="gray">
                      {batch.status === "open" ? "venter på sortering" : "sorteres"}
                    </Text>
                  ) : document.destinations.length === 0 && document.unsorted === 0 ? (
                    <Text size="2" color="gray">
                      –
                    </Text>
                  ) : (
                    <Flex direction="column" gap="1" align="start">
                      {document.destinations.map((d) => (
                        <Text key={d.id} size="2">
                          <Link href={`/notesett/${d.id}`}>{d.title ?? "Uten tittel"}</Link>
                          {(document.destinations.length > 1 || document.unsorted > 0) && (
                            <Text size="1" color="gray">
                              {" "}
                              ({d.pages} {d.pages === 1 ? "side" : "sider"})
                            </Text>
                          )}
                        </Text>
                      ))}
                      {document.unsorted > 0 && (
                        <Badge color="amber" variant="soft" size="1">
                          {document.destinations.length > 0
                            ? `${document.unsorted} ${document.unsorted === 1 ? "side" : "sider"} usortert`
                            : "usortert"}
                        </Badge>
                      )}
                    </Flex>
                  )}
                </Table.Cell>
                {documentActions && <Table.Cell>{documentActions(document)}</Table.Cell>}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      )}

      {batch.sets.length > 0 && (
        <Flex direction="column" gap="2">
          <Text size="1" color="gray" weight="medium">
            Notesett
          </Text>
          {batch.sets.map((set) => {
            const kind = set.newMarker ? null : KIND_TEXT[set.kind]
            return (
              <Flex key={set.id} align="center" gap="2" wrap="wrap">
                <Link href={`/notesett/${set.id}`}>
                  <Text size="2" weight="medium" style={{ fontStyle: set.title ? "normal" : "italic" }}>
                    {set.title ?? "Uten tittel"}
                  </Text>
                </Link>
                {kind && (
                  <Badge color={kind.color} variant="soft" size="1">
                    {kind.label}
                  </Badge>
                )}
                {set.reviewReason && (
                  <Badge color="amber" variant="soft" size="1">
                    trenger tilsyn: {REVIEW_REASON_TEXT[set.reviewReason] ?? set.reviewReason}
                  </Badge>
                )}
                {set.newMarker && (
                  <Badge color="amber" variant="solid" size="1">
                    {NEW_MARKER_TEXT[set.newMarker]}
                  </Badge>
                )}
                <Flex align="center" gap="1">
                  {MOVING.has(set.status) && <NoteSpinner size={14} />}
                  <NoteSetStatusBadge status={set.status} detail={set.statusDetail} />
                </Flex>
                {set.statusWarning && (
                  <Badge color="amber" variant="soft" size="1">
                    {set.statusWarning}
                  </Badge>
                )}
                {set.pagesAddedAfterSync && (
                  <Badge color="amber" variant="soft" size="1">
                    nye sider etter synk
                  </Badge>
                )}
                {setActions && <div style={{ marginLeft: "auto" }}>{setActions(set)}</div>}
              </Flex>
            )
          })}
        </Flex>
      )}
    </Flex>
  )
}
