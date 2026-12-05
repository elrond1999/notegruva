import { useState } from "react"
import type { Meta, StoryFn } from "@storybook/nextjs-vite"
import { Button, Flex, Text } from "@radix-ui/themes"
import { NoteSpinner } from "./note-spinner"
import { useLeaveGuard } from "./use-leave-guard"
import { useWakeLock } from "./use-wake-lock"

export default { title: "Leave Guard" } satisfies Meta

/**
 * Both hooks as a long upload uses them. Start, then press back, click the
 * link or reload: each asks first. Leaving anyway runs `onLeave` (counted),
 * which stops it, as cancelling the upload does.
 */
export const Guarded: StoryFn = () => {
  const [active, setActive] = useState(false)
  const [left, setLeft] = useState(0)
  useLeaveGuard(active, "Opplastingen pågår. Vil du gå likevel?", () => {
    // Like the upload's cancel: leaving stops the work.
    setLeft((n) => n + 1)
    setActive(false)
  })
  useWakeLock(active)
  return (
    <Flex direction="column" gap="3" p="4" align="start">
      <Button data-testid="toggle" onClick={() => setActive((v) => !v)}>
        {active ? "Stopp" : "Start"}
      </Button>
      <Text data-testid="state">
        {active ? (
          <>
            <NoteSpinner /> Aktiv
          </>
        ) : (
          "Av"
        )}
      </Text>
      <Text data-testid="left">Forlot: {left}</Text>
      <a data-testid="link" href="?story=leave-guard--other">
        Til en annen side
      </a>
    </Flex>
  )
}

export const Other: StoryFn = () => <Text>En annen side</Text>
