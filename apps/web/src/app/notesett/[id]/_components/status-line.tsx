"use client"

import type { ReactNode } from "react"
import { Button, Flex, Text } from "@radix-ui/themes"
import { CheckMark, NoteSetStatusBadge } from "@/app/_components/note-set-status-badge"
import { noteSetStatusHint, type NoteSetStatus } from "@/lib/note-set-status"

export interface ApprovalInfo {
  approvedAt: string
  approvedBy: string | null
}

/** The set's entry in Styreportalen, once it has been uploaded there. */
export interface PublishedInfo {
  url: string
  /** When the last upload finished. */
  at: string | null
}

export interface StatusLineProps {
  status: NoteSetStatus
  /** One line of context: "mangler Tuba, Horn 2". Falls back to the stage's hint. */
  detail: string | null
  /** The sign-off, when it still covers every page of the set. */
  approval: ApprovalInfo | null
  /** The last upload to Styreportalen, if there was one. */
  published?: PublishedInfo | null
  /** Voices with pages flagged "Trenger ny skann" (lib/rescan.ts). A
   *  warning only: approving and uploading still work. The voice table's
   *  chips list them; this line only says how many. */
  rescan?: readonly string[]
  /** Pages with no voice: "5 sider uten stemme" (`noteSetStatusWarning`). A
   *  warning only, like `rescan`. */
  warning?: string | null
  /** The approve / un-approve control; a slot, since it needs server actions. */
  actions?: ReactNode
}

function formatWhen(iso: string): string {
  // Oslo time on both server and browser, or hydration fails; see batch-labels.ts.
  return new Intl.DateTimeFormat("nb-NO", {
    timeZone: "Europe/Oslo",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso))
}

/**
 * The status line under the set's action bar: the stage badge, one line on
 * what that means for this set, and who signed it off. A published set gets
 * a panel instead, with when it went up and a link to it, so "this is done"
 * reads at a glance. A set that was published before and has changed since
 * keeps the plain line, with the last upload at the end. Presentational; see
 * note-set-detail.tsx for the wiring and .claude/skills/preview-ui for why
 * the control comes in as a slot.
 */
/** "Trenger ny skann: Horn 2, Tuba" for a few voices, "24 stemmer trenger
 *  ny skann" for more, so the line stays one line. */
export function rescanText(voices: readonly string[]): string | null {
  if (voices.length === 0) return null
  if (voices.length <= 3) return `Trenger ny skann: ${voices.join(", ")}`
  return `${voices.length} stemmer trenger ny skann`
}

function RescanNote({ voices }: { voices: readonly string[] }) {
  const text = rescanText(voices)
  if (!text) return null
  return (
    <Text size="2" color="orange" weight="medium">
      {text}
    </Text>
  )
}

export function StatusLine({
  status,
  detail,
  approval,
  published,
  rescan = [],
  warning = null,
  actions,
}: StatusLineProps) {
  const hint = noteSetStatusHint(status, warning !== null || rescan.length > 0)
  const approvedText = approval
    ? `Godkjent ${formatWhen(approval.approvedAt)}${approval.approvedBy ? ` av ${approval.approvedBy}` : ""}`
    : null

  if (status === "synced" && published) {
    return (
      <Flex
        align="center"
        gap="4"
        wrap="wrap"
        p="4"
        style={{
          background: "var(--bronze-a3)",
          border: "1px solid var(--bronze-a6)",
          borderRadius: "var(--radius-3)",
        }}
      >
        <Flex
          align="center"
          justify="center"
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            background: "var(--bronze-9)",
            color: "var(--bronze-contrast)",
            flexShrink: 0,
          }}
        >
          <CheckMark size={22} />
        </Flex>
        <Flex direction="column" gap="1" style={{ flex: 1, minWidth: 220 }}>
          <Text size="3" weight="medium">
            Publisert i Styreportalen
          </Text>
          <Text size="2" color="gray">
            {[published.at ? `Lastet opp ${formatWhen(published.at)}` : null, approvedText]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          <RescanNote voices={rescan} />
          {warning && (
            <Text size="2" color="orange" weight="medium">
              {warning}
            </Text>
          )}
        </Flex>
        {actions}
        <Button asChild size="2" variant="surface" color="bronze">
          <a href={published.url} target="_blank" rel="noreferrer">
            Åpne i Styreportalen ↗
          </a>
        </Button>
      </Flex>
    )
  }

  // On a phone the line wraps into a column (globals.css, .status-line), so
  // the "·" separators are hidden there.
  const sep = <span className="status-line-sep">· </span>
  return (
    <Flex align="center" gap="3" wrap="wrap" className="status-line">
      <NoteSetStatusBadge status={status} detail={detail} size="2" />
      <Text size="2" color="gray">
        {detail ?? hint}
      </Text>
      {approvedText && (
        <Text size="2" color="gray">
          {sep}
          {approvedText}
        </Text>
      )}
      {published && (
        <Text size="2" color="gray">
          {sep}Sist publisert{published.at ? ` ${formatWhen(published.at)}` : ""}:{" "}
          <a href={published.url} target="_blank" rel="noreferrer">
            åpne i Styreportalen
          </a>
        </Text>
      )}
      {rescan.length > 0 && (
        <Text size="2" color="orange" weight="medium">
          {sep}
          {rescanText(rescan)}
        </Text>
      )}
      {warning && (
        <Text size="2" color="orange" weight="medium">
          {sep}
          {warning}
        </Text>
      )}
      {actions && <div style={{ marginLeft: "auto" }}>{actions}</div>}
    </Flex>
  )
}
