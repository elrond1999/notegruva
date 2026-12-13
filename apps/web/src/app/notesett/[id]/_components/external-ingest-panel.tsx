"use client"

import { Callout, Flex, Text } from "@radix-ui/themes"
import { PortalLogin } from "@/app/_components/portal-login"
import { SyncCheckCard } from "@/app/_components/sync-flow-card"
import { SyncConfirm } from "@/app/_components/sync-confirm"
import { stoppedAtSummary } from "@/app/_components/external-sync"
import type { EntryTargets, LoginResult, SetMatch } from "@/app/_components/external-sync"
import type {
  IngestError,
  IngestPhase,
  IngestWarning,
  ProposedVoice,
  SyncChanges,
} from "./use-external-ingest"

export type { ExternalIngestStatus } from "./use-external-ingest"

interface ExternalIngestStatusRowProps {
  phase: IngestPhase
  externalUrl: string | null
  error: IngestError | null
  /** Parts the last sync left out. */
  warnings: IngestWarning[]
  /** Voices the band's portal lacks, while the director decides. */
  proposedVoices: ProposedVoice[]
  /** On a re-sync, what it would send, while the director decides. */
  changes: SyncChanges | null
  /** On a first upload, the existing entry it may go into, while the director decides. */
  match: SetMatch | null
  /** The last check found nothing to send since the previous sync. */
  upToDate: boolean
  /** The check waits its turn behind another Styreportalen job. */
  waiting: boolean
  pipelineDone: boolean
  hasTitle: boolean
  /** The human sign-off that gates the sync (lib/note-set-approval.ts). */
  approved: boolean
  onCancel: () => void
  /** The login form finished (logging-in phase). */
  onLoginDone: (result: LoginResult) => void
  /** Upload, creating these voices (keys) first, into the chosen entries. */
  onConfirmVoices: (keys: string[], targets: EntryTargets) => void
}

/**
 * Inline status row that sits directly beneath the hero. Renders nothing
 * when nothing useful needs saying:
 *  - idle and never-ingested → null
 *  - logging-in → the login form (email + password)
 *  - checking-voices → the sync card's check step: "Sjekker stemmer…" (or
 *    "Venter på tur" while another job runs) + cancel
 *  - confirm → on a first upload, the existing entry it goes into (or the
 *    choice between several); on a re-sync, the parts it sends; the voices
 *    to create, each with a checkbox
 *  - queued / running → nothing: the page shows `SyncProgressView` instead
 *  - done → any parts that were left out, or that nothing changed since
 *    (when and where it was published is on the status line)
 *  - failed → red callout
 *  - pipeline not done → small hint
 */
export function ExternalIngestStatusRow({
  phase,
  externalUrl,
  error,
  warnings,
  proposedVoices,
  changes,
  match,
  upToDate,
  waiting,
  pipelineDone,
  hasTitle,
  approved,
  onCancel,
  onLoginDone,
  onConfirmVoices,
}: ExternalIngestStatusRowProps) {
  if (phase === "logging-in") {
    return <PortalLogin onDone={onLoginDone} onCancel={onCancel} />
  }

  if (phase === "checking-voices") {
    return <SyncCheckCard waiting={waiting} onCancel={onCancel} />
  }

  if (phase === "confirm") {
    return (
      <SyncConfirm
        voices={proposedVoices}
        changes={changes}
        matches={match ? [match] : []}
        onConfirm={onConfirmVoices}
        onCancel={onCancel}
      />
    )
  }

  if (phase === "failed" && error) {
    // Parts are saved as they land, so a sync that stopped halfway left them
    // in the portal, and the next one sends only the rest.
    const summary = stoppedAtSummary(error.stoppedAt)
    const partial = (error.stoppedAt?.sent ?? 0) > 0
    return (
      <Callout.Root color="red" size="1">
        <Flex direction="column" gap="1">
          <Text size="2">
            {error.sessionExpired ? (
              <>
                <strong>Sesjon utløpt.</strong> Klikk "Last opp" igjen. Du blir bedt om å logge
                inn på nytt før opplastingen fortsetter.
              </>
            ) : (
              <>
                <strong>{partial ? "Opplastingen ble ikke fullført" : "Opplasting feilet"}</strong>
                {error.code ? ` (${error.code})` : ""}: {error.message}
              </>
            )}
          </Text>
          {summary && (
            <Text size="2">
              {summary}.{partial && " Last opp igjen for å sende resten."}
            </Text>
          )}
        </Flex>
      </Callout.Root>
    )
  }

  // When and where it was published is on the status line (status-line.tsx).
  if (phase === "done" && externalUrl && (upToDate || warnings.length > 0)) {
    // A voice sent without its unapproved pages is the upload doing what the
    // director asked: a success line, not a warning, and no list of what stayed.
    const approvedOnly = warnings.some((w) => w.kind === "pages-left-out")
    const problems = warnings.filter((w) => w.kind !== "pages-left-out")
    return (
      <Flex direction="column" gap="2">
        {upToDate && (
          <Text size="2" color="gray">
            Ingen endringer siden forrige opplasting.
          </Text>
        )}
        {approvedOnly && <ApprovedPagesUploaded />}
        {problems.length > 0 && <WarningsCallout warnings={problems} />}
      </Flex>
    )
  }

  // Render a small disabled-reason hint when the button is disabled but the
  // user hasn't done anything yet, so they know why they can't ingest.
  if (phase === "idle") {
    const hint = !pipelineDone
      ? "Notesettet er ikke ferdig prosessert ennå."
      : !hasTitle
        ? "Notesettet trenger en tittel før det kan lastes opp."
        : !approved
          ? "Godkjenn notesettet før det lastes opp til Styreportalen."
          : null
    if (hint) {
      // On a phone the pinned "Godkjenn" button already says this.
      return (
        <Text size="2" color="gray" className={!approved && pipelineDone && hasTitle ? "hide-on-mobile" : undefined}>
          {hint}
        </Text>
      )
    }
  }

  return null
}

/** A part key as the director reads it: the cover and the score have keys
 *  of their own. */
function partName(key: string): string {
  return key === "cover" ? "Forside" : key === "score" ? "Partitur" : key
}

/** Voices went up with only their approved pages: the upload did what the
 *  director asked, so say that it worked and nothing about what stayed. */
function ApprovedPagesUploaded() {
  return (
    <Text size="3" weight="medium" color="green">
      <span aria-hidden="true">✓</span> De godkjente sidene ble lastet opp.
    </Text>
  )
}

function WarningsCallout({ warnings }: { warnings: IngestWarning[] }) {
  const leftOut = warnings.filter((w) => w.kind === "missing-voice" || w.kind === "create-failed")
  const notApproved = warnings.filter((w) => w.kind === "not-approved")
  const keptOld = warnings.filter((w) => w.kind === "old-file-kept")
  const already = warnings.filter((w) => w.kind === "kept-existing")
  return (
    <Callout.Root color="amber" size="1">
      <Flex direction="column" gap="1">
        {leftOut.length > 0 && (
          <Text size="2">
            <strong>
              {leftOut.length === 1
                ? "1 stemme ble ikke lastet opp."
                : `${leftOut.length} stemmer ble ikke lastet opp.`}
            </strong>
          </Text>
        )}
        {leftOut.map((w) => (
          <Text key={`${w.kind}:${w.voice}`} size="2">
            {w.voice}: {w.message}
          </Text>
        ))}
        {notApproved.length > 0 && (
          <Text size="2">
            <strong>
              {notApproved.length === 1
                ? "1 stemme ble holdt tilbake:"
                : `${notApproved.length} stemmer ble holdt tilbake:`}
            </strong>
          </Text>
        )}
        {notApproved.map((w) => (
          <Text key={`${w.kind}:${w.voice}`} size="2">
            {partName(w.voice)}: {w.message}
          </Text>
        ))}
        {keptOld.length > 0 && (
          <Text size="2">
            <strong>
              {keptOld.length === 1
                ? "1 stemme har nå både ny og gammel fil i Styreportalen."
                : `${keptOld.length} stemmer har nå både ny og gammel fil i Styreportalen.`}
            </strong>
          </Text>
        )}
        {keptOld.map((w) => (
          <Text key={`${w.kind}:${w.voice}`} size="2">
            {partName(w.voice)}: {w.message}
          </Text>
        ))}
        {already.length > 0 && (
          <Text size="2">
            <strong>
              {already.length === 1
                ? "1 stemme fantes allerede i oppføringen og ble ikke lastet opp."
                : `${already.length} stemmer fantes allerede i oppføringen og ble ikke lastet opp.`}
            </strong>
          </Text>
        )}
        {already.map((w) => (
          <Text key={`${w.kind}:${w.voice}`} size="2">
            {partName(w.voice)}: {w.message}
          </Text>
        ))}
      </Flex>
    </Callout.Root>
  )
}
