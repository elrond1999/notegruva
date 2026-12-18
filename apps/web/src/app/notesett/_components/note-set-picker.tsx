"use client"

import { errorMessage } from "@/lib/error-message"
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { unstable_rethrow } from "next/navigation"
import { Button, Dialog, Flex, Kbd, Text, TextField } from "@radix-ui/themes"
import {
  initialHighlight,
  moveHighlight,
  pickerRows,
  type PickableSet,
  type PickerRow,
} from "./note-set-picker-model"

export { pickableSetLabel, type PickableSet } from "./note-set-picker-model"

/**
 * A dialog that picks one of the org's note sets: the likely matches first,
 * then every set, filtered as the director types. Used by "Hører til…" in
 * review (review-actions.tsx), by "Flytt til…" for some pages of a set
 * (notesett/[id]) and by the staging area, also over its lightbox (a Radix
 * dialog opened after the lightbox lands on top of it) and by "Slå sammen
 * med…" in a set's menu (more-actions-button.tsx). `onPickNew`, when
 * given, adds "Nytt notesett" at the top. The caller owns `open` and runs
 * the action; a thrown error is shown here.
 *
 * Keys, with the focus in the search: ↑ ↓ move the marked row, Enter picks
 * it, Escape closes. The rules are in note-set-picker-model.ts.
 */
export function NoteSetPicker({
  open,
  onOpenChange,
  title,
  description,
  sets,
  excludeId,
  candidateIds = [],
  onPick,
  onPickNew,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  sets: PickableSet[]
  /** The set the pages are in now; it is left out of the list. */
  excludeId: string
  /** Sets to list first, under "Mest sannsynlig". */
  candidateIds?: string[]
  onPick: (set: PickableSet) => Promise<void>
  onPickNew?: () => Promise<void>
}) {
  const [query, setQuery] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listId = useId()
  const rowRefs = useRef(new Map<number, HTMLElement>())

  // Hosts pass a fresh `candidateIds` array and `onPickNew` function each
  // render; the rows (and the marked row) must only change when they do.
  const candidateKey = candidateIds.join(" ")
  const withNew = onPickNew !== undefined
  const rows = useMemo(
    () => pickerRows(sets, { excludeId, candidateIds: candidateKey ? candidateKey.split(" ") : [], query, withNew }),
    [sets, excludeId, candidateKey, query, withNew],
  )
  const [highlight, setHighlight] = useState<number | null>(null)

  // A fresh start each time it opens, and the marked row follows the search.
  useEffect(() => {
    if (open) {
      setQuery("")
      setError(null)
    }
  }, [open])
  useEffect(() => {
    setHighlight(initialHighlight(rows, query))
  }, [rows, query])
  useEffect(() => {
    if (highlight !== null) rowRefs.current.get(highlight)?.scrollIntoView({ block: "nearest" })
  }, [highlight])

  async function run(action: () => Promise<void>) {
    setPending(true)
    try {
      await action()
      setError(null)
      onOpenChange(false)
    } catch (err) {
      // An action that redirects (the set this page shows is gone) rejects
      // with Next's redirect error: let it through instead of showing it.
      unstable_rethrow(err)
      setError(errorMessage(err, "Noe gikk galt"))
    } finally {
      setPending(false)
    }
  }

  const pick = (row: PickerRow) => {
    if (pending) return
    if (row.kind === "new") {
      if (onPickNew) void run(onPickNew)
    } else {
      void run(() => onPick(row.set))
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      setHighlight((h) => moveHighlight(rows.length, h, e.key === "ArrowDown" ? 1 : -1))
    } else if (e.key === "Enter") {
      e.preventDefault()
      if (highlight !== null && rows[highlight]) pick(rows[highlight])
    }
  }

  const optionId = (i: number) => `${listId}-${i}`
  const setCount = rows.filter((r) => r.kind === "set").length
  const hasCandidates = rows.some((r) => r.kind === "set" && r.group === "candidate")

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Content maxWidth="520px">
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Description size="2" color="gray" mb="3">
          {description}
        </Dialog.Description>
        <TextField.Root
          placeholder="Søk på tittel eller arrangør"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={highlight !== null ? optionId(highlight) : undefined}
        />
        <div
          id={listId}
          role="listbox"
          aria-label="Notesett"
          style={{
            maxHeight: 340,
            overflowY: "auto",
            marginTop: "var(--space-3)",
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          {rows.map((row, i) => {
            const prev = rows[i - 1]
            const heading =
              row.kind === "set" && hasCandidates && (prev === undefined || prev.kind === "new" || prev.group !== row.group)
                ? row.group === "candidate"
                  ? "Mest sannsynlig"
                  : "Alle notesett"
                : null
            const marked = highlight === i
            return (
              <div key={row.kind === "new" ? "new" : row.set.id} style={{ display: "contents" }}>
                {heading && (
                  <Text size="1" color="gray" weight="medium" mt={i > 0 ? "2" : "0"} mb="1" role="presentation">
                    {heading}
                  </Text>
                )}
                <div
                  id={optionId(i)}
                  role="option"
                  aria-selected={marked}
                  aria-disabled={pending || undefined}
                  ref={(el) => {
                    if (el) rowRefs.current.set(i, el)
                    else rowRefs.current.delete(i)
                  }}
                  onMouseMove={() => setHighlight(i)}
                  // Keep the focus in the search, so the keys go on working.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(row)}
                  style={{
                    padding: "var(--space-2) var(--space-3)",
                    borderRadius: "var(--radius-2)",
                    cursor: pending ? "default" : "pointer",
                    background: marked ? "var(--accent-a4)" : undefined,
                    opacity: pending ? 0.6 : 1,
                    borderBottom: row.kind === "new" ? "var(--hairline)" : undefined,
                    marginBottom: row.kind === "new" ? "var(--space-1)" : undefined,
                  }}
                >
                  <Flex align="center" justify="between" gap="3">
                    {row.kind === "new" ? (
                      <Flex direction="column" gap="0">
                        <Text size="2" weight="medium" color="bronze">
                          + Nytt notesett
                        </Text>
                        <Text size="1" color="gray">
                          Sidene blir et eget notesett
                        </Text>
                      </Flex>
                    ) : (
                      <Flex direction="column" gap="0">
                        <Text size="2" weight="medium">
                          {row.set.title?.trim() || "Uten tittel"}
                        </Text>
                        {row.set.arranger && row.set.arranger.length > 0 && (
                          <Text size="1" color="gray">
                            arr. {row.set.arranger.join(", ")}
                          </Text>
                        )}
                        {row.set.versionLabel && (
                          <Text size="1" color="gray">{row.set.versionLabel}</Text>
                        )}
                      </Flex>
                    )}
                    {/* The key that picks the marked row, on the row. */}
                    {marked && <Kbd size="1" style={{ flexShrink: 0 }}>Enter</Kbd>}
                  </Flex>
                </div>
              </div>
            )
          })}
          {setCount === 0 && (
            <Text size="2" color="gray" mt="2">
              Ingen notesett passer søket.
            </Text>
          )}
        </div>
        {error && (
          <Text size="2" color="red" mt="2" as="p">
            {error}
          </Text>
        )}
        <Flex justify="between" align="center" mt="3" gap="3">
          <Text size="1" color="gray">
            <Kbd size="1">↑</Kbd> <Kbd size="1">↓</Kbd> for å velge
          </Text>
          <Dialog.Close>
            <Button variant="soft" color="gray" disabled={pending} aria-keyshortcuts="Escape">
              Avbryt <Kbd size="1">Esc</Kbd>
            </Button>
          </Dialog.Close>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  )
}
