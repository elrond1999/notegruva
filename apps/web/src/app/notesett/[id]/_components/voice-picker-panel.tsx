"use client"

import { useEffect, useRef, useState } from "react"
import { Button, Flex, Heading, IconButton, Spinner, Text, TextField } from "@radix-ui/themes"
import { useLightboxLayout } from "@/app/_components/use-lightbox-layout"
import { errorMessage } from "@/lib/error-message"
import {
  filterPickerGroups,
  pickerVoiceStatus,
  type PickerGroup,
  type PickerVoice,
} from "./voice-picker-model"

/** What is being saved: a voice's row key, or the move off every voice. Any
 *  other text (`SAVING_ANOTHER_PAGE`) locks the list without marking a row. */
export type VoicePickerPending = string | "unassign" | null

/** A save of the page the reviewer just left is still running. */
const SAVING_ANOTHER_PAGE = ""

export interface VoicePickerPanelViewProps {
  /** Every voice of the set (`pickerGroups`). */
  groups: readonly PickerGroup[]
  /** The voices the band usually has that the set does not
   *  (`otherPickerGroups`), under "Andre stemmer". */
  otherGroups?: readonly PickerGroup[]
  /** The voice the page is on now. Null for a page with no voice. */
  currentRowKey: string | null
  query: string
  onQueryChange: (query: string) => void
  pending: VoicePickerPending
  error: string | null
  onPick: (rowKey: string) => void
  /** "Ny stemme": the set has no voice for the page. Gets what was typed in
   *  the search, as a first guess at the name. */
  onNewVoice: (name: string) => void
  /** "Flytt til Ukategorisert". Absent for a page that has no voice. */
  onUnassign?: () => void
  onClose: () => void
  /** Rows a finger high, and no focus on the search: a focused field would
   *  open the keyboard over the list. */
  touch?: boolean
  /** A phone on its side, where the panel is low: no title, the search and
   *  the close button share a row, and the buttons under the list scroll
   *  with it. */
  compact?: boolean
}

/**
 * "Velg stemme" (docs/use-cases.md, UC-6): the list of the set's voices that
 * stands beside the page in the full-screen page view, so the person reads
 * the part's name on the page itself while they choose. A click on a voice
 * puts the page there. The page view gives it its place (a panel on the right
 * on a big screen, a sheet at the bottom on a phone); this is what is in it.
 * Presentational, so its states can be storied; `VoicePickerPanel` holds the
 * state.
 */
export function VoicePickerPanelView({
  groups,
  otherGroups = NO_GROUPS,
  currentRowKey,
  query,
  onQueryChange,
  pending,
  error,
  onPick,
  onNewVoice,
  onUnassign,
  onClose,
  touch = false,
  compact = false,
}: VoicePickerPanelViewProps) {
  const busy = pending !== null
  const shown = filterPickerGroups(groups, query)
  const shownOther = filterPickerGroups(otherGroups, query)
  const typed = query.trim()
  const noMatch = shown.length === 0 && shownOther.length === 0 && typed !== ""
  const current = groups.flatMap((g) => g.voices).find((v) => v.rowKey === currentRowKey)
  const title = current ? "Flytt til annen stemme" : "Velg stemme"

  const close = (
    <IconButton
      type="button"
      variant="ghost"
      color="gray"
      size="3"
      aria-label="Lukk stemmelisten"
      title="Lukk"
      disabled={busy}
      onClick={onClose}
      style={{ flexShrink: 0, fontSize: 20 }}
    >
      ✕
    </IconButton>
  )
  // "+ Ny stemme" and "Flytt til Ukategorisert": under the list. In the low
  // panel they scroll with it, and when the search finds nothing they stand
  // right under that message, where the eye is.
  const actionsInList = compact || noMatch
  const actions = (
    <Flex gap="2" align="center" wrap="wrap" style={{ flexShrink: 0 }} mt={actionsInList ? "3" : undefined}>
      {/* The way on when the search finds nothing: then it stands out and
          carries the typed name. */}
      <Button
        type="button"
        size={touch ? "3" : "2"}
        variant="soft"
        color={noMatch ? undefined : "gray"}
        disabled={busy}
        title="Stemmen finnes ikke i listen"
        onClick={() => onNewVoice(typed)}
        style={{ maxWidth: "100%", height: "auto", minHeight: touch ? 44 : "var(--space-6)", whiteSpace: "normal" }}
      >
        + Ny stemme{noMatch ? ` «${typed}»` : ""}
      </Button>
      {onUnassign && (
        <Button
          type="button"
          size={touch ? "3" : "2"}
          variant="soft"
          color="gray"
          disabled={busy}
          loading={pending === "unassign"}
          title="Siden tas ut av stemmen og legges under Ukategorisert"
          onClick={onUnassign}
        >
          Flytt til Ukategorisert
        </Button>
      )}
    </Flex>
  )

  return (
    // `data-voice-picker` keeps the keys typed here from the page view: Enter
    // on a voice must not approve the page (isShortcutBlocked in lightbox.tsx).
    // A region, not a dialog: it stands beside the page and traps no focus.
    <Flex
      role="region"
      aria-label={title}
      data-voice-picker=""
      direction="column"
      gap="3"
      style={{ height: "100%", minHeight: 0 }}
    >
      {!compact && (
        <Flex align="start" justify="between" gap="3" style={{ flexShrink: 0 }}>
          <Flex direction="column" gap="1" style={{ minWidth: 0 }}>
            <Heading as="h2" size="5">
              {title}
            </Heading>
            {current && (
              <Text as="p" size="2" color="gray">
                Siden ligger i «{current.heading}».
              </Text>
            )}
          </Flex>
          {close}
        </Flex>
      )}

      <Flex align="center" gap="3" style={{ flexShrink: 0 }}>
        <TextField.Root
          size={touch ? "3" : "2"}
          value={query}
          placeholder="Søk etter stemme"
          aria-label="Søk etter stemme"
          disabled={busy}
          autoFocus={!touch}
          onChange={(event) => onQueryChange(event.target.value)}
          style={{ flex: 1, minWidth: 0 }}
        />
        {compact && close}
      </Flex>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          overscrollBehavior: "contain",
          // Room for the focus rings the scroll box would cut.
          margin: "0 -4px",
          padding: "0 4px",
        }}
      >
        {shown.map((group) => (
          <VoiceGroup
            key={group.key}
            group={group}
            currentRowKey={currentRowKey}
            pending={pending}
            busy={busy}
            touch={touch}
            onPick={onPick}
          />
        ))}

        {shown.length === 0 && (
          <Text as="p" size="2" color="gray" mt="3">
            {noMatch ? `Ingen stemmer heter «${typed}».` : typed ? `Settet har ingen stemme som heter «${typed}».` : "Notesettet har ingen stemmer ennå."}
          </Text>
        )}

        {/* The voices the band usually has, so a page whose voice the set
            lacks gets it in one click (docs/use-cases.md, UC-6). */}
        {shownOther.length > 0 && (
          <div role="group" aria-label="Andre stemmer" style={{ marginTop: 16, paddingTop: 8, borderTop: "1px solid var(--gray-a5)" }}>
            <Text as="div" size="2" weight="medium">
              Andre stemmer
            </Text>
            <Text as="p" size="1" color="gray">
              Stemmer korpset pleier å ha. Velg en, så får settet stemmen.
            </Text>
            {shownOther.map((group) => (
              <VoiceGroup
                key={group.key}
                group={group}
                currentRowKey={currentRowKey}
                pending={pending}
                busy={busy}
                touch={touch}
                onPick={onPick}
              />
            ))}
          </div>
        )}
        {actionsInList && actions}
      </div>

      {error && (
        <Text as="p" size="2" color="red" style={{ flexShrink: 0 }}>
          {error}
        </Text>
      )}

      {!actionsInList && actions}
    </Flex>
  )
}

const NO_GROUPS: readonly PickerGroup[] = []

/** One family's heading and its voices. */
function VoiceGroup({
  group,
  currentRowKey,
  pending,
  busy,
  touch,
  onPick,
}: {
  group: PickerGroup
  currentRowKey: string | null
  pending: VoicePickerPending
  busy: boolean
  touch: boolean
  onPick: (rowKey: string) => void
}) {
  return (
    <div role="group" aria-label={group.displayName}>
      <div
        style={{
          padding: "10px 0 4px",
          fontSize: 10,
          fontWeight: 500,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "var(--gray-10)",
        }}
      >
        {group.displayName}
      </div>
      {group.voices.map((voice) => (
        <VoiceRow
          key={voice.rowKey}
          voice={voice}
          isCurrent={voice.rowKey === currentRowKey}
          saving={pending === voice.rowKey}
          disabled={busy}
          touch={touch}
          onPick={() => onPick(voice.rowKey)}
        />
      ))}
    </div>
  )
}

/** One voice: its name, and to the right how many pages it has. A voice the
 *  overview lists but no page has is orange, since a page with no voice often
 *  is it. The look is `.voice-pick-row` in globals.css. */
function VoiceRow({
  voice,
  isCurrent,
  saving,
  disabled,
  touch,
  onPick,
}: {
  voice: PickerVoice
  isCurrent: boolean
  saving: boolean
  disabled: boolean
  touch: boolean
  onPick: () => void
}) {
  return (
    <button
      type="button"
      className="voice-pick-row"
      data-missing={voice.empty === "missing" ? "" : undefined}
      data-current={isCurrent ? "" : undefined}
      aria-current={isCurrent ? "true" : undefined}
      disabled={disabled || isCurrent}
      title={voice.heading}
      onClick={onPick}
      style={{ minHeight: touch ? 44 : 38, fontSize: touch ? 15 : 14 }}
    >
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>
        {voice.heading}
      </span>
      <span style={{ flexShrink: 0, fontSize: 12, opacity: 0.8 }}>
        {saving ? <Spinner size="1" /> : pickerVoiceStatus(voice, isCurrent)}
      </span>
    </button>
  )
}

/**
 * The list with its state. `onPick` and `onUnassign` run the server action
 * and throw when it fails; the list then stays open with the error.
 *
 * It is one instance for every page the reviewer walks past with the list
 * open (do not give it a `key` per page), so what it holds is tagged with its
 * page. A search belongs to the page it was typed on. A save that ends after
 * the reviewer moved on must not close the list of the page they are on now,
 * and when it failed they are still told.
 */
export function VoicePickerPanel({
  pageId,
  groups,
  otherGroups,
  currentRowKey,
  onPick,
  onUnassign,
  onNewVoice,
  onClose,
  onBusyChange,
}: {
  /** The page the list is for: the one on screen. */
  pageId: string
  groups: readonly PickerGroup[]
  otherGroups?: readonly PickerGroup[]
  currentRowKey: string | null
  onPick: (rowKey: string) => Promise<void>
  onUnassign?: () => Promise<void>
  onNewVoice: (name: string) => void
  onClose: () => void
  /** A save started or ended: the host keeps the list open while one runs. */
  onBusyChange?: (busy: boolean) => void
}) {
  const { touch, short } = useLightboxLayout()
  const [search, setSearch] = useState({ pageId, text: "" })
  const [saving, setSaving] = useState<{ pageId: string; what: string } | null>(null)
  const [failed, setFailed] = useState<{ pageId: string; message: string } | null>(null)
  const shownPage = useRef(pageId)
  useEffect(() => {
    shownPage.current = pageId
  }, [pageId])

  async function run(what: string, save: () => Promise<void>) {
    const savedPage = pageId
    setSaving({ pageId: savedPage, what })
    setFailed(null)
    onBusyChange?.(true)
    let message: string | null = null
    try {
      await save()
    } catch (err) {
      message = errorMessage(err, "Siden ble ikke flyttet. Prøv igjen.")
    }
    setSaving(null)
    onBusyChange?.(false)
    if (message) setFailed({ pageId: savedPage, message })
    else if (shownPage.current === savedPage) onClose()
  }

  const pending = saving ? (saving.pageId === pageId ? saving.what : SAVING_ANOTHER_PAGE) : null
  const error = failed ? (failed.pageId === pageId ? failed.message : `Forrige side: ${failed.message}`) : null

  return (
    <VoicePickerPanelView
      groups={groups}
      otherGroups={otherGroups}
      currentRowKey={currentRowKey}
      query={search.pageId === pageId ? search.text : ""}
      onQueryChange={(text) => {
        setSearch({ pageId, text })
        setFailed(null)
      }}
      pending={pending}
      error={error}
      onPick={(rowKey) => run(rowKey, () => onPick(rowKey))}
      onUnassign={onUnassign ? () => run("unassign", onUnassign) : undefined}
      onNewVoice={onNewVoice}
      onClose={() => {
        if (saving === null) onClose()
      }}
      touch={touch}
      compact={short}
    />
  )
}
