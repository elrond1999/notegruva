"use client"

import { Button, Callout, Flex, Text } from "@radix-ui/themes"
import { PortalLogin } from "@/app/_components/portal-login"
import { SyncCheckCard } from "@/app/_components/sync-flow-card"
import type { EntryTargets, LoginResult } from "@/app/_components/external-sync"
import { SyncConfirm } from "@/app/_components/sync-confirm"
import type { BulkSyncState } from "./use-bulk-sync"

interface BulkSyncViewProps {
  state: BulkSyncState
  onConfirmVoices: (keys: string[], targets: EntryTargets) => void
  onCancel: () => void
  onDismiss: () => void
  /** The login form finished (logging-in phase). */
  onLoginDone: (result: LoginResult) => void
}

/**
 * The run that "Last opp til Styreportalen" in the selection bar starts for
 * the ticked sets: the login form, the voice check and confirmation for every
 * set at once. While
 * the sets upload, the header's queue pill shows them. Presentational, so
 * every phase can be storied.
 */
export function BulkSyncView({
  state,
  onConfirmVoices,
  onCancel,
  onDismiss,
  onLoginDone,
}: BulkSyncViewProps) {
  const { phase } = state

  if (phase === "idle") return null

  if (phase === "logging-in") {
    return <PortalLogin onDone={onLoginDone} onCancel={onCancel} />
  }

  if (phase === "checking-voices") {
    return <SyncCheckCard note={`(${state.items.length} notesett)`} waiting={state.waiting} onCancel={onCancel} />
  }

  if (phase === "confirm-voices") {
    return (
      <SyncConfirm
        voices={state.proposedVoices}
        changes={null}
        matches={state.matches}
        titles={Object.fromEntries(state.items.map((i) => [i.id, i.title]))}
        onConfirm={onConfirmVoices}
        onCancel={onCancel}
      />
    )
  }

  // Running and finished: the header's queue pill follows the upload
  // (app/_components/sync-queue-pill.tsx), and `BulkSync` clears a finished
  // run. Only a run that stopped as a whole (login, the voice check, an
  // expired session) says so here, since the director has to act on it, and
  // so do sets left out because none of their voices is approved.
  if (phase !== "failed") {
    if (state.notApproved.length === 0) return null
    return (
      <Callout.Root color="amber" size="1">
        <Flex direction="column" gap="2">
          <Callout.Text>
            <strong>
              {state.notApproved.length === 1
                ? "1 notesett ble ikke lastet opp"
                : `${state.notApproved.length} notesett ble ikke lastet opp`}
            </strong>
            , fordi ingen sider er godkjent:{" "}
            {state.notApproved.map((s) => s.title).join(", ")}
          </Callout.Text>
          {phase === "finished" && (
            <Flex>
              <Button variant="soft" size="1" color="gray" onClick={onDismiss}>
                Lukk
              </Button>
            </Flex>
          )}
        </Flex>
      </Callout.Root>
    )
  }
  return (
    <Callout.Root color="red" size="1">
      <Flex direction="column" gap="2">
        <Callout.Text>
          <RunError state={state} />
        </Callout.Text>
        <Flex>
          <Button variant="soft" size="1" color="gray" onClick={onDismiss}>
            Lukk
          </Button>
        </Flex>
      </Flex>
    </Callout.Root>
  )
}

function RunError({ state }: { state: BulkSyncState }) {
  const error = state.error
  if (error?.sessionExpired) {
    return (
      <>
        <strong>Sesjon utløpt.</strong> Velg notesettene og klikk «Last opp til Styreportalen» igjen. Du blir bedt om å
        logge inn på nytt, og opplastingen fortsetter med notesettene som gjenstår.
      </>
    )
  }
  if (error?.code === "NOTHING_APPROVED") {
    return (
      <>
        <strong>Ingenting å laste opp.</strong> Ingen av notesettene har godkjente
        sider. Godkjenn sidene, eller velg «Alle stemmer».
      </>
    )
  }
  if (error?.code === "BUSY") {
    return (
      <>
        <strong>En annen opplasting kjører.</strong> Prøv igjen når den er ferdig.
      </>
    )
  }
  return (
    <>
      <strong>Opplastingen stoppet</strong>
      {error?.code ? ` (${error.code})` : ""}: {error?.message ?? "Ukjent feil"}
    </>
  )
}
