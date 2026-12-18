"use client"

import { Button, Callout, Flex, Text } from "@radix-ui/themes"
import { gatheredText } from "@/app/_components/text-gather-model"
import type { UndoableGather } from "@/lib/text-gather-types"

/** The pages the last gather by a line of text brought here, with "Angre"
 *  (docs/use-cases.md, UC-6c). Presentational; gathered-item.tsx wires it. */
export function GatheredBanner({
  gather,
  busy,
  error,
  onUndo,
}: {
  gather: UndoableGather
  busy: boolean
  error: string | null
  onUndo: () => void
}) {
  return (
    <Callout.Root color="green" size="1">
      <Flex align="center" justify="between" gap="3" wrap="wrap">
        <Callout.Text>
          {gatheredText(gather)}
          {!gather.ready && " Du kan angre når notesettet er ferdig behandlet."}
          {error && (
            <Text as="span" color="red" role="alert" style={{ display: "block" }}>
              {error}
            </Text>
          )}
        </Callout.Text>
        <Button size="1" variant="soft" disabled={!gather.ready} loading={busy} onClick={onUndo}>
          Angre
        </Button>
      </Flex>
    </Callout.Root>
  )
}
