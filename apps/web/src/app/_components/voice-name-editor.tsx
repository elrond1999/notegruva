"use client"

import { useState, useTransition } from "react"
import { Button, Flex, Text, TextField } from "@radix-ui/themes"
import { getInstrumentGroup } from "@notegruva/parser"
import { splitVoiceHeading } from "@/lib/voice-heading"
import { VOICE_NAME_MAX_LENGTH, voiceNameId } from "@/lib/voice-names"
import type { LibraryName, RenameResult, SetVoice } from "@/lib/voice-similar"

/** A button whose label is a voice name: it may wrap in the narrow name column. */
const WRAPPING_BUTTON = { height: "auto", minHeight: "var(--space-5)", whiteSpace: "normal", textAlign: "left", maxWidth: "100%" } as const

/** "Gi stemmen nytt navn" for one voice. Built by the voice table's host
 *  (category-view.tsx), used by its row and by the lightbox. */
export interface VoiceRename {
  /** The text the edit field starts with: the whole heading, list included. */
  value: string
  /** True when a member renamed the voice; offers the reset. */
  renamed: boolean
  /** How many pages the voice has, for the merge button's words. */
  pageCount: number
  /** Save the name; an empty one resets the voice to the detected name. Without
   *  `keep` a new name is first checked against the set's other voices and the
   *  library, and held back on a match. */
  onSave: (name: string, opts?: { keep?: boolean }) => Promise<RenameResult>
  /** "Flytt sidene dit": move this voice's pages into a voice the name matched. */
  onMerge: (target: SetVoice) => Promise<void>
}

/** One line, cut with "…" when there is no room. */
const ONE_LINE = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } as const

/**
 * The lightbox's title: the voice's name. It reads from the left, because it
 * stands above the page's top left corner, where a part prints its own name
 * (on touch: top left in the header, over the same corner). On a voice's page
 * with `rename` it has the ✎ and turns into the name field. Its own leaf, with
 * no server imports, so a story can show it (lightbox.tsx cannot have one).
 *
 * Above the page it never wraps: a name too long for its row is cut with "…"
 * (the whole name is its tooltip). The row's height decides how much room the
 * page gets, and the page's width decides where the row starts, so a name that
 * wrapped would make the page smaller, the row narrower, and wrap again.
 */
export function LightboxTitle({
  text,
  detail,
  rename,
  compact,
}: {
  text: string
  /** The part's instrument list, shown as a second line. */
  detail: string | null
  rename?: VoiceRename | null
  /** Touch layout: smaller, takes the header's width, and the ✎ big enough for
   *  a finger. */
  compact?: boolean
}) {
  const [editing, setEditing] = useState(false)
  if (rename && editing) {
    return (
      <Flex data-lightbox-title justify={compact ? "center" : "start"} style={{ flex: 1, minWidth: 0 }}>
        <div style={{ width: 320, maxWidth: "100%" }}>
          <VoiceNameEditor rename={rename} onDone={() => setEditing(false)} />
        </div>
      </Flex>
    )
  }
  const pencil = rename && (
    <Button
      size={compact ? "2" : "1"}
      variant="ghost"
      color="gray"
      aria-label="Endre stemmenavn"
      title="Endre stemmenavn"
      onClick={() => setEditing(true)}
      style={{
        marginLeft: 8,
        flexShrink: 0,
        color: "rgba(255, 255, 255, 0.75)",
        ...(compact ? { minWidth: 36, minHeight: 36, marginTop: -8, marginBottom: -8 } : {}),
      }}
    >
      ✎
    </Button>
  )
  if (!compact) {
    return (
      // It shares its row with the verdict at the other end, so it takes only
      // the room it needs.
      <Flex data-lightbox-title direction="column" style={{ flex: "0 1 auto", minWidth: 0 }}>
        <Flex align="center" style={{ minWidth: 0 }}>
          <Text size="4" weight="medium" title={text} style={{ color: "white", letterSpacing: "0.01em", ...ONE_LINE }}>
            {text}
          </Text>
          {pencil}
        </Flex>
        {detail && (
          // A low second line: the page then sits nearly as high as on a voice
          // with a one-line name.
          <Text title={detail} style={{ fontSize: 13, lineHeight: "18px", color: "rgba(255, 255, 255, 0.65)", ...ONE_LINE }}>
            {detail}
          </Text>
        )}
      </Flex>
    )
  }
  return (
    <Text
      data-lightbox-title
      size="2"
      weight="medium"
      style={{
        color: "white",
        letterSpacing: "0.01em",
        textAlign: "left",
        lineHeight: 1.2,
        flex: 1,
        minWidth: 0,
      }}
    >
      {text}
      {pencil}
      {detail && (
        <span
          style={{
            display: "block",
            fontSize: 12,
            fontWeight: 400,
            color: "rgba(255, 255, 255, 0.65)",
            ...ONE_LINE,
          }}
        >
          {detail}
        </span>
      )}
    </Text>
  )
}

/**
 * The inline name field of a voice, on its row and in the lightbox. Enter or "Lagre" saves, Escape or
 * "Avbryt" leaves it as it was, "Bruk oppdaget navn" drops the rename.
 *
 * When the new name matches a voice that already exists (lib/voice-similar.ts)
 * nothing is saved yet and the field offers what to do instead: move the
 * pages to the set's voice, take the name other sets use, or keep the name.
 */
export function VoiceNameEditor({ rename, onDone }: { rename: VoiceRename; onDone: () => void }) {
  const { value: initial, renamed, pageCount, onSave, onMerge } = rename
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [similar, setSimilar] = useState<{ name: string; sameSet: SetVoice[]; library: LibraryName[] } | null>(null)
  const [pending, startSave] = useTransition()

  const run = (action: () => Promise<boolean>) =>
    startSave(async () => {
      try {
        if (await action()) onDone()
      } catch {
        setError("Navnet ble ikke lagret. Prøv igjen.")
      }
    })

  const save = (name: string, keep = false) =>
    run(async () => {
      if (name.trim() === initial.trim()) return true
      const result = await onSave(name, { keep })
      if (result.saved) return true
      setSimilar({ name: name.trim(), sameSet: result.sameSet, library: result.library })
      return false
    })

  const merge = (target: SetVoice) =>
    run(async () => {
      await onMerge(target)
      return true
    })

  return (
    <Flex
      direction="column"
      gap="1"
      data-voice-name-editor
      onKeyDown={(e) => {
        if (e.key !== "Escape") return
        // The lightbox around it reads this as "not for me" and stays open.
        e.preventDefault()
        onDone()
      }}
    >
      <TextField.Root
        size="1"
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        value={value}
        maxLength={VOICE_NAME_MAX_LENGTH}
        disabled={pending}
        aria-label="Stemmenavn"
        onChange={(e) => {
          setValue(e.target.value)
          setSimilar(null)
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") save(value)
        }}
      />
      {similar ? (
        <SimilarVoiceChoice
          similar={similar}
          pageCount={pageCount}
          pending={pending}
          onMerge={merge}
          onUseName={(name) => save(name, true)}
          onKeep={() => save(similar.name, true)}
          onCancel={onDone}
        />
      ) : (
        <Flex gap="2" wrap="wrap" align="center">
          <Button size="1" disabled={pending} onClick={() => save(value)}>
            Lagre
          </Button>
          <Button size="1" variant="soft" color="gray" disabled={pending} onClick={onDone}>
            Avbryt
          </Button>
          {renamed && (
            <Button size="1" variant="ghost" color="gray" disabled={pending} onClick={() => save("")}>
              Bruk oppdaget navn
            </Button>
          )}
        </Flex>
      )}
      {error && (
        <Text size="1" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}

/** A voice's name without its instrument list, as its row's headline shows it. */
function shortName(v: SetVoice): string {
  return splitVoiceHeading(v.heading, getInstrumentGroup(v.instrument.name)).name
}

/** What to do when a new voice name matches a voice that already exists. */
function SimilarVoiceChoice({
  similar,
  pageCount,
  pending,
  onMerge,
  onUseName,
  onKeep,
  onCancel,
}: {
  similar: { name: string; sameSet: SetVoice[]; library: LibraryName[] }
  pageCount: number
  pending: boolean
  onMerge: (target: SetVoice) => void
  onUseName: (name: string) => void
  onKeep: () => void
  onCancel: () => void
}) {
  return (
    <Flex
      direction="column"
      gap="2"
      p="2"
      style={{ background: "var(--amber-a2)", border: "1px solid var(--amber-a5)", borderRadius: "var(--radius-2)" }}
    >
      {similar.sameSet.length > 0 && (
        <Flex direction="column" gap="1" align="start">
          <Text size="1">
            Notesettet har allerede {similar.sameSet.map((v) => `«${shortName(v)}»`).join(" og ")}.
          </Text>
          {similar.sameSet.map((v) => (
            <Button key={voiceNameId(v.instrument)} size="1" disabled={pending} onClick={() => onMerge(v)} style={WRAPPING_BUTTON}>
              {pageCount > 0 ? `Flytt sidene til «${shortName(v)}»` : `Slå sammen med «${shortName(v)}»`}
            </Button>
          ))}
        </Flex>
      )}
      {similar.library.length > 0 && (
        <Flex direction="column" gap="1" align="start">
          <Text size="1">
            Andre notesett kaller stemmen{" "}
            {similar.library
              .map((n) => (n.sets > 1 ? `«${n.name}» (${n.sets} notesett)` : `«${n.name}»`))
              .join(" eller ")}
            .
          </Text>
          {similar.library.map((n) => (
            <Button
              key={n.name}
              size="1"
              variant={similar.sameSet.length > 0 ? "soft" : "solid"}
              disabled={pending}
              onClick={() => onUseName(n.name)}
              style={WRAPPING_BUTTON}
            >
              Bruk «{n.name}»
            </Button>
          ))}
        </Flex>
      )}
      <Flex gap="2" wrap="wrap" align="center">
        <Button size="1" variant="soft" color="gray" disabled={pending} onClick={onKeep} style={WRAPPING_BUTTON}>
          Behold «{similar.name}»
        </Button>
        <Button size="1" variant="ghost" color="gray" disabled={pending} onClick={onCancel}>
          Avbryt
        </Button>
      </Flex>
    </Flex>
  )
}
