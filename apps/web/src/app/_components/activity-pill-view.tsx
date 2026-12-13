"use client"

import type { ComponentType, CSSProperties, ReactNode } from "react"
import { Button, Flex, IconButton, Popover, Progress, Text } from "@radix-ui/themes"
import { NoteSpinner } from "./note-spinner"
import { queueRows, type SyncQueueItem, type SyncQueueRow } from "./sync-queue-model"
import { SyncConfirm } from "./sync-confirm"
import type { EntryTargets } from "./external-sync"
import {
  canStopRun,
  intakeLine,
  processingLine,
  type Activity,
  type ActivityPill,
  type IntakeItem,
  type ProcessingItem,
} from "./activity-model"

export interface ActivityPillViewProps {
  pill: ActivityPill
  activity: Activity
  open: boolean
  onOpenChange: (open: boolean) => void
  /** A set whose upload was just queued from its page: its row is marked. */
  focusId?: string | null
  /** Directors may stop a run and take a set out of the upload queue; members only watch. */
  canCancel: boolean
  onCancel: (id: string) => void
  onStopRun: (id: string) => void
  /** The answer to a set whose check waits for one: upload, creating the
   *  voices in `keys` first, into the entry chosen in `targets`. */
  onConfirm: (item: SyncQueueItem, keys: string[], targets: EntryTargets) => void
  /** Link component for a set's title. Defaults to a plain `<a>` so stories
   *  render; the app passes Next's `Link`. */
  LinkComponent?: ComponentType<{ href: string; style?: CSSProperties; children: ReactNode }>
}

function PlainLink({ href, style, children }: { href: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <a href={href} style={style}>
      {children}
    </a>
  )
}

const PILL_COLOR = {
  confirm: "amber",
  intake: "bronze",
  processing: "bronze",
  uploading: "bronze",
  failed: "red",
  done: "green",
} as const

/**
 * Everything the server is doing for the org, in the top bar, on every page:
 * one pill while files arrive, sets are read or sets go to Styreportalen
 * (or an upload just ended), and a popover with one group per kind of work.
 * The work runs on the server, so this only follows it. The one thing it
 * asks for is the answer to an upload whose check found something to choose
 * (voices to create, an entry to add to): the same form as on the set's
 * page, so the upload can go on from any page. A bulk upload is one row
 * until its sets are queued, with one form for all of them. Presentational, so
 * every state can be storied; `ActivityPill` polls and holds the state.
 */
export function ActivityPillView({
  pill,
  activity,
  open,
  onOpenChange,
  focusId = null,
  canCancel,
  onCancel,
  onStopRun,
  onConfirm,
  LinkComponent = PlainLink,
}: ActivityPillViewProps) {
  const rows = queueRows(activity.sync)
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger>
        <Button size="1" variant="soft" color={PILL_COLOR[pill.kind]} radius="full" aria-label={pill.label}>
          <PillMark kind={pill.kind} />
          {/* On a phone the mark and the number say it (globals.css). */}
          <span className="sync-pill-label">{pill.label}</span>
          <span className="sync-pill-count">{pill.count}</span>
        </Button>
      </Popover.Trigger>
      <Popover.Content
        size="2"
        align="end"
        // Focus would land on the first row's cancel button and look selected.
        onOpenAutoFocus={(event) => event.preventDefault()}
        style={{ width: 380, maxWidth: "calc(100vw - 32px)", maxHeight: "min(80vh, 640px)", overflowY: "auto" }}
      >
        <Flex direction="column" gap="4">
          {activity.intake.length > 0 && (
            <Group title="Kommer inn" note="Notegruva sorterer sidene i notesett når filene har kommet.">
              {activity.intake.map((item) => (
                <IntakeRow key={item.id} item={item} />
              ))}
            </Group>
          )}
          {activity.processing.length > 0 && (
            <Group title="Behandles" note="Notegruva leser sidene og finner stemmene.">
              {activity.processing.map((item) => (
                <ProcessingRow
                  key={item.id}
                  item={item}
                  canStop={canCancel && canStopRun(item)}
                  onStop={onStopRun}
                  LinkComponent={LinkComponent}
                  onNavigate={() => onOpenChange(false)}
                />
              ))}
            </Group>
          )}
          {rows.length > 0 && (
            <Group title="Til Styreportalen" note="Opplastingen går i bakgrunnen. Du kan jobbe med andre notesett, eller lukke siden.">
              {rows.map((row) => (
                <QueueRow
                  key={row.item.id}
                  row={row}
                  focused={row.item.id === focusId}
                  canCancel={canCancel}
                  onCancel={onCancel}
                  onConfirm={onConfirm}
                  LinkComponent={LinkComponent}
                  onNavigate={() => onOpenChange(false)}
                />
              ))}
            </Group>
          )}
        </Flex>
      </Popover.Content>
    </Popover.Root>
  )
}

function Group({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <Flex direction="column">
      <Flex direction="column" gap="1" mb="2">
        <Text size="2" weight="medium">
          {title}
        </Text>
        <Text size="1" color="gray">
          {note}
        </Text>
      </Flex>
      <Flex direction="column" asChild>
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{children}</ul>
      </Flex>
    </Flex>
  )
}

const ROW_STYLE: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "18px minmax(0, 1fr) auto",
  gap: 10,
  alignItems: "center",
  padding: "10px 0",
  borderTop: "1px solid var(--gray-a4)",
}

function IntakeRow({ item }: { item: IntakeItem }) {
  const { title, detail, percent } = intakeLine(item)
  return (
    <li style={ROW_STYLE}>
      <NoteSpinner size={18} label="Pågår" />
      <Flex direction="column" gap="1" style={{ minWidth: 0 }}>
        <Text size="2" truncate>
          {title}
        </Text>
        <Text size="1" color="gray" style={{ fontVariantNumeric: "tabular-nums" }}>
          {detail}
        </Text>
        {percent !== null && <Progress value={percent} size="1" color="bronze" radius="full" />}
      </Flex>
      <span />
    </li>
  )
}

function ProcessingRow({
  item,
  canStop,
  onStop,
  LinkComponent,
  onNavigate,
}: {
  item: ProcessingItem
  canStop: boolean
  onStop: (id: string) => void
  LinkComponent: NonNullable<ActivityPillViewProps["LinkComponent"]>
  onNavigate: () => void
}) {
  const { title, detail } = processingLine(item)
  return (
    <li style={ROW_STYLE}>
      <NoteSpinner size={18} label="Pågår" />
      <Flex direction="column" gap="1" style={{ minWidth: 0 }}>
        <Text size="2" truncate onClick={onNavigate}>
          <LinkComponent href={`/notesett/${item.id}`} style={{ color: "inherit" }}>
            {title}
          </LinkComponent>
        </Text>
        <Text size="1" color="gray">
          {detail}
        </Text>
      </Flex>
      {canStop ? (
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          aria-label="Stopp behandlingen"
          title="Stopp behandlingen"
          onClick={() => onStop(item.id)}
        >
          <CrossIcon />
        </IconButton>
      ) : (
        <span />
      )}
    </li>
  )
}

function CrossIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function QueueRow({
  row,
  focused,
  canCancel,
  onCancel,
  onConfirm,
  LinkComponent,
  onNavigate,
}: {
  row: SyncQueueRow
  focused: boolean
  canCancel: boolean
  onCancel: (id: string) => void
  onConfirm: ActivityPillViewProps["onConfirm"]
  LinkComponent: NonNullable<ActivityPillViewProps["LinkComponent"]>
  onNavigate: () => void
}) {
  const { item, detail, percent } = row
  const active = item.status === "checking" || item.status === "queued" || item.status === "running"
  const cancelLabel =
    item.status === "running" ? "Avbryt opplastingen" : item.status === "checking" ? "Avbryt" : "Fjern fra køen"
  return (
    <li
      aria-current={focused ? "true" : undefined}
      style={
        focused
          ? // The upload just started from its page: a soft band so the eye finds it.
            { ...ROW_STYLE, background: "var(--accent-a3)", margin: "0 -8px", padding: "10px 8px", borderRadius: "var(--radius-2)" }
          : ROW_STYLE
      }
    >
      <RowMark status={item.status === "checking" && item.waiting ? "queued" : item.status} />
      <Flex direction="column" gap="1" style={{ minWidth: 0 }}>
        <Text size="2" truncate onClick={onNavigate}>
          {/* A bulk upload's row stands for several sets: it leads to the list. */}
          <LinkComponent href={item.bulk ? "/notesett" : `/notesett/${item.id}`} style={{ color: "inherit" }}>
            {item.title ?? "Uten tittel"}
          </LinkComponent>
        </Text>
        <Text size="1" color={item.status === "failed" ? "red" : "gray"} style={{ fontVariantNumeric: "tabular-nums" }}>
          {detail}
        </Text>
        {percent !== null && <Progress value={percent} size="1" color="bronze" radius="full" />}
      </Flex>
      {active && canCancel ? (
        <IconButton
          size="1"
          variant="ghost"
          color="gray"
          aria-label={cancelLabel}
          title={cancelLabel}
          onClick={() => onCancel(item.id)}
        >
          <CrossIcon />
        </IconButton>
      ) : item.status === "done" && item.externalUrl ? (
        <IconButton size="1" variant="ghost" color="gray" asChild>
          <a href={item.externalUrl} target="_blank" rel="noreferrer" aria-label="Åpne i Styreportalen" title="Åpne i Styreportalen">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none">
              <path
                d="M5 2.5H2.5v7h7V7M7 2h3v3M10 2L5.5 6.5"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </a>
        </IconButton>
      ) : (
        <span />
      )}
      {/* The answer the upload waits for, under the row and as wide as it. */}
      {item.status === "confirm" && item.confirm && (
        <div style={{ gridColumn: "1 / -1", paddingTop: 4 }}>
          <SyncConfirm
            plain
            voices={item.confirm.voices}
            changes={item.confirm.changes}
            matches={item.bulk ? item.bulk.matches : item.confirm.match ? [item.confirm.match] : []}
            titles={item.bulk ? Object.fromEntries(item.bulk.sets.map((s) => [s.id, s.title])) : undefined}
            onConfirm={(keys, targets) => onConfirm(item, keys, targets)}
            onCancel={() => onCancel(item.id)}
          />
        </div>
      )}
    </li>
  )
}

function PillMark({ kind }: { kind: ActivityPill["kind"] }) {
  if (kind === "intake" || kind === "processing" || kind === "uploading") return <NoteSpinner size={14} label="Pågår" />
  if (kind === "done") return <CheckMark />
  if (kind === "confirm") return <AlertMark label="Venter på svar" />
  return <AlertMark />
}

function RowMark({ status }: { status: SyncQueueItem["status"] }) {
  if (status === "running" || status === "checking") return <NoteSpinner size={18} label="Pågår" />
  if (status === "confirm")
    return (
      <span style={{ color: "var(--amber-11)", display: "flex" }}>
        <AlertMark size={18} label="Venter på svar" />
      </span>
    )
  if (status === "done")
    return (
      <span style={{ color: "var(--green-11)", display: "flex" }}>
        <CheckMark size={18} />
      </span>
    )
  if (status === "failed")
    return (
      <span style={{ color: "var(--red-11)", display: "flex" }}>
        <AlertMark size={18} />
      </span>
    )
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-label="Venter">
      <circle cx="9" cy="9" r="8" fill="none" stroke="var(--gray-a7)" strokeWidth="1.5" />
    </svg>
  )
}

function CheckMark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-label="Ferdig" fill="none">
      <circle cx="9" cy="9" r="8" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.5 9.2l2.3 2.3 4.7-4.9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function AlertMark({ size = 14, label = "Feilet" }: { size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-label={label} fill="none">
      <circle cx="9" cy="9" r="8" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9 5v5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="9" cy="12.7" r="1" fill="currentColor" />
    </svg>
  )
}
