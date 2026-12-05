"use client"

import { errorMessage } from "@/lib/error-message"
import { useMemo, useState, useTransition } from "react"
import { Button, Dialog, Flex, ScrollArea, Text, TextField } from "@radix-ui/themes"
import { placeUnsorted } from "../actions"
import type { PickableSet } from "@/app/notesett/_components/review-actions"

function label(set: PickableSet): string {
  const title = set.title?.trim() || "Uten tittel"
  return set.arranger && set.arranger.length > 0 ? `${title} (arr. ${set.arranger.join(", ")})` : title
}

/**
 * The two ways to place a batch's unsorted pages by hand: all of them, or
 * one uploaded file's (`documentId`), into a new note set or into one the
 * director picks (docs/use-cases.md, UC-7). The picker lists every set,
 * filtered as the director types.
 */
export function UnsortedActions({
  batchId,
  documentId = null,
  pages,
  sets,
  onPlaced,
}: {
  batchId: string
  documentId?: string | null
  pages: number
  sets: PickableSet[]
  /** After a move: the pages live in `noteSetId` now; the view refreshes. */
  onPlaced?: (noteSetId: string) => void
}) {
  const [pending, startTransition] = useTransition()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [error, setError] = useState<string | null>(null)

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? sets.filter((s) => label(s).toLowerCase().includes(q)) : sets
  }, [sets, query])

  function run(target: Parameters<typeof placeUnsorted>[2]) {
    startTransition(async () => {
      try {
        const { noteSetId } = await placeUnsorted(batchId, documentId, target)
        setError(null)
        setOpen(false)
        onPlaced?.(noteSetId)
      } catch (err) {
        setError(errorMessage(err, "Noe gikk galt"))
      }
    })
  }

  const scope = documentId ? "Sidene i denne filen" : `Alle ${pages} usorterte sidene`

  return (
    <Flex direction="column" gap="1" align="end">
      <Flex gap="2" wrap="wrap" justify="end">
        <Button
          size="1"
          variant="soft"
          loading={pending && !open}
          title={`${scope} blir et nytt notesett`}
          onClick={() => run({ kind: "new" })}
        >
          {documentId ? "Nytt notesett" : "Nytt notesett av alle"}
        </Button>
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger>
            <Button size="1" variant="soft" color="gray" title={`${scope} legges i et notesett som finnes`}>
              {documentId ? "Hører til…" : "Alle hører til…"}
            </Button>
          </Dialog.Trigger>
          <Dialog.Content maxWidth="480px">
            <Dialog.Title>Hvilket notesett hører sidene til?</Dialog.Title>
            <Dialog.Description size="2" color="gray" mb="3">
              {scope} flyttes dit, og notesettet blir analysert på nytt.
            </Dialog.Description>
            <TextField.Root
              placeholder="Søk på tittel eller arrangør"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
            <ScrollArea style={{ maxHeight: 320, marginTop: "var(--space-3)" }}>
              <Flex direction="column" gap="1" pr="3">
                {matching.map((set) => (
                  <Button
                    key={set.id}
                    variant="ghost"
                    color="gray"
                    style={{ justifyContent: "flex-start", width: "100%" }}
                    onClick={() => run({ kind: "existing", noteSetId: set.id })}
                    disabled={pending}
                  >
                    {label(set)}
                  </Button>
                ))}
                {matching.length === 0 && (
                  <Text size="2" color="gray">
                    Ingen notesett passer søket.
                  </Text>
                )}
              </Flex>
            </ScrollArea>
            {error && (
              <Text size="2" color="red" mt="2" as="p">
                {error}
              </Text>
            )}
            <Flex justify="end" mt="3">
              <Dialog.Close>
                <Button variant="soft" color="gray">
                  Avbryt
                </Button>
              </Dialog.Close>
            </Flex>
          </Dialog.Content>
        </Dialog.Root>
      </Flex>
      {error && !open && (
        <Text size="1" color="red">
          {error}
        </Text>
      )}
    </Flex>
  )
}
